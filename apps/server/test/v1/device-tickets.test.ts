/**
 * My tickets in the event's app through /v1: an install claims an order with its link (every
 * ticket, `manage`), several installs claim the same link, revoking links cuts every install off
 * at once, erasing the buyer drops the claims, and a checkout an app opened with a claim code is
 * claimed with the code once paid: waiting before, once, for one install.
 */
import { randomBytes } from "node:crypto";
import { accessToken, solveFormChallenge } from "@openodeon/core";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeStripe } from "./fake-stripe.ts";
import { sliceServer, type SliceServer } from "./helpers.ts";

type Body = Record<string, any>;

const stripe = fakeStripe();
let s: SliceServer;
let owner: pg.Pool;
let eventId: string;
let editionId: string;
let adultId: string;
let passId: string;
let entryId: string;
let freeId: string;
const S: Record<string, string> = {};

const call = async (
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
  cookie: string | undefined = s.cookie,
): Promise<{ status: number; body: Body; headers: Headers }> => {
  const res = await s.request(path, {
    method,
    ...(cookie ? { cookie } : {}),
    headers,
    ...(body !== undefined ? { json: body } : {}),
  });
  const text = await res.text();
  let parsed: Body = {};
  try {
    parsed = text ? (JSON.parse(text) as Body) : {};
  } catch {
    parsed = { text };
  }
  return { status: res.status, body: parsed, headers: res.headers };
};
const ok = async (p: Promise<{ status: number; body: Body }>, status = 200) => {
  const r = await p;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
};
const fails = async (p: Promise<{ status: number; body: Body }>, status: number) => {
  const r = await p;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body.error as Body;
};

let ipSeq = 0;
const nextIp = () => `198.51.${++ipSeq % 250}.${(ipSeq % 200) + 1}`;
const key = () => randomBytes(18).toString("base64url");

interface Install {
  id: string;
  secret: string;
}

async function install(event = eventId): Promise<Install> {
  const ch = await ok(
    call("GET", `/v1/devices/challenge?event=${event}`, undefined, {}, undefined),
  );
  const pow = await solveFormChallenge(ch.challenge, ch.bits);
  const d = await ok(
    call(
      "POST",
      `/v1/devices?event=${event}`,
      { pow, platform: "ios", appVersion: "1.0.0", locale: "en" },
      { "x-forwarded-for": nextIp() },
      undefined,
    ),
    201,
  );
  return { id: d.id, secret: d.secret };
}

/** A call of an install, with its secret. */
const as = (d: Install, method: string, path: string, body?: unknown) =>
  call(
    method,
    `/v1/devices/${d.id}${path}`,
    body,
    { authorization: `Bearer ${d.secret}`, "x-forwarded-for": nextIp() },
    undefined,
  );

/** A staff order: its id, its order token and each ticket's view and manage tokens. */
async function order(
  lines: Body[],
  o: { paid?: boolean; email?: string; locale?: string } = {},
): Promise<{ id: string; token: string; tickets: { id: string; view: string; manage: string }[] }> {
  const d = await ok(
    call("POST", "/v1/orders", {
      editionId,
      requestKey: key(),
      email: o.email ?? "buyer@example.test",
      name: "Ana Buyer",
      ...(o.locale ? { locale: o.locale } : {}),
      ...(o.paid === false ? { paid: false } : {}),
      sendMail: false,
      lines,
    }),
    201,
  );
  return tokensOf(d.order.id as string);
}

async function tokensOf(orderId: string) {
  const row = (await owner.query("SELECT * FROM orders WHERE id = $1", [orderId])).rows[0] as Body;
  const tickets = (
    await owner.query(
      "SELECT * FROM tickets WHERE order_id = $1 AND booked_with IS NULL ORDER BY position",
      [orderId],
    )
  ).rows as Body[];
  const tok = (kind: "order" | "view" | "manage", r: Body) =>
    accessToken(kind, { id: r.id, accessSecret: r.access_secret, tokenVersion: r.token_version });
  return {
    id: orderId,
    token: tok("order", row),
    tickets: tickets.map((t) => ({ id: t.id, view: tok("view", t), manage: tok("manage", t) })),
  };
}

const ids = (b: Body) => (b.tickets as Body[]).map((t) => t.id as string).sort();
const item = (b: Body, id: string) => (b.tickets as Body[]).find((t) => t.id === id)!;

beforeAll(async () => {
  s = await sliceServer("device-tickets-org", undefined, {
    config: {
      authSecret: "device-tickets-secret-device-tickets-secret-0123",
      mail: { kind: "smtp", url: "smtp://localhost:2525", from: "tickets@example.test" },
      site: { url: "https://site.test" },
      push: { powBits: 8 },
    },
    paymentProviders: { stripe },
    signInLimits: false,
  });
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  const newEvent = async (slug: string) =>
    (
      await ok(
        call("POST", "/v1/events", {
          name: { en: slug },
          slug,
          perpetual: false,
          locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
        }),
        201,
      )
    ).id as string;
  eventId = await newEvent("device-fest");
  await newEvent("device-other");
  editionId = (
    await ok(
      call("POST", `/v1/editions?event=${eventId}`, {
        name: { en: "2099" },
        timeZone: "UTC",
        startsOn: "2099-07-08",
        endsOn: "2099-07-14",
      }),
      201,
    )
  ).id;
  const place = await ok(
    call("POST", `/v1/places?event=${eventId}`, { kind: "room", name: { en: "Big Top" } }),
    201,
  );
  for (const [name, day] of [
    ["A", 8],
    ["B", 9],
    ["C", 10],
  ] as const) {
    S[name] = (
      await ok(
        call("POST", "/v1/sessions", {
          editionId,
          label: { en: `Film ${name}`, fr: `Film ${name} fr` },
          status: "published",
          placeId: place.id,
          startsAt: `2099-07-${String(day).padStart(2, "0")}T20:00:00Z`,
          endsAt: `2099-07-${String(day).padStart(2, "0")}T22:00:00Z`,
        }),
        201,
      )
    ).id;
  }
  const a = await ok(
    call("POST", "/v1/payment-accounts", {
      name: "Stripe",
      mode: "live",
      provider: "stripe",
      legalName: "Fest SL",
      streetAddress: "Calle 1, Madrid",
    }),
    201,
  );
  await ok(
    call("PUT", `/v1/payment-accounts/${a.id}/credentials`, {
      restrictedKey: "rk_live_abcd1234",
      webhookSecret: "whsec_live",
    }),
  );
  const type = async (body: Body) =>
    (
      await ok(
        call("POST", "/v1/ticket-types", {
          editionId,
          kind: "admission",
          status: "published",
          ...body,
        }),
        201,
      )
    ).id as string;
  adultId = await type({ name: { en: "Adult" }, scope: "session", price: 0 });
  passId = await type({
    name: { en: "Festival pass", fr: "Pass festival" },
    scope: "edition",
    price: 5000,
    personalized: true,
    booking: { ticketTypeIds: [adultId] },
  });
  entryId = await type({ name: { en: "Entry" }, scope: "edition", price: 1000 });
  freeId = await type({ name: { en: "Free entry" }, scope: "edition", price: 0 });
  const list = await ok(
    call("POST", "/v1/price-lists", {
      editionId,
      name: "Standard",
      prices: [{ ticketTypeId: adultId, price: 900 }],
    }),
    201,
  );
  for (const sid of Object.values(S)) {
    await ok(
      call("POST", "/v1/session-tickets", {
        editionId,
        sessionId: sid,
        priceListId: list.id,
        capacity: 100,
      }),
      201,
    );
  }
  await ok(
    call("POST", "/v1/ticket-settings", {
      editionId,
      currency: "EUR",
      liveAccountId: a.id,
      salesOpen: true,
    }),
    201,
  );
});

afterAll(async () => {
  await owner?.end();
  await s?.close();
});

describe("claiming", () => {
  it("claims a whole order with its link, for several installs, each ticket managed", async () => {
    const o = await order([
      { ticketTypeId: passId, quantity: 1, holders: ["Ana Holder"] },
      { ticketTypeId: adultId, sessionId: S.A, quantity: 2 },
    ]);
    const phone = await install();
    const tablet = await install();
    const r = await call(
      "POST",
      `/v1/devices/${phone.id}/orders`,
      { token: o.token },
      { authorization: `Bearer ${phone.secret}` },
      undefined,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.headers.get("cache-control")).toBe("private, no-store");
    expect(r.headers.get("referrer-policy")).toBe("no-referrer");
    expect(r.body.claimed.sort()).toEqual(o.tickets.map((t) => t.id).sort());
    const code = (await owner.query("SELECT code FROM orders WHERE id = $1", [o.id])).rows[0]!.code;
    for (const t of r.body.tickets as Body[]) {
      expect(t).toMatchObject({ capability: "manage", orderCode: code, state: "valid" });
      expect(t.secret).toMatch(/^[0-9A-Z $%*+\-./:]+$/);
      expect(t.shareUrl).toMatch(/^https:\/\/site\.test\/ticket\//);
    }
    const pass = item(r.body, o.tickets[0]!.id);
    expect(pass).toMatchObject({
      name: "Festival pass",
      holderName: "Ana Holder",
      personalized: true,
      pass: { uses: 0 },
    });
    // A pass's share link manages it; a plain ticket's views it.
    expect(pass.shareUrl).toContain(o.tickets[0]!.manage);
    const seat = item(r.body, o.tickets[1]!.id);
    expect(seat.shareUrl).toContain(o.tickets[1]!.view);
    expect(seat.session).toMatchObject({ id: S.A, title: "Film A", placeName: "Big Top" });
    expect(seat.sessionId).toBe(S.A);
    // The same link on a second install; claiming again changes nothing.
    await ok(as(tablet, "POST", "/orders", { token: o.token }));
    await ok(as(phone, "POST", "/orders", { token: o.token }));
    expect(ids(await ok(as(tablet, "GET", "/tickets")))).toEqual(ids(r.body));
    // Names in the locale asked for.
    const fr = await ok(as(phone, "GET", "/tickets?locale=fr"));
    expect(item(fr, o.tickets[0]!.id).name).toBe("Pass festival");
    expect(item(fr, o.tickets[1]!.id).session.title).toBe("Film A fr");
  });

  it("cuts every install off when the links are revoked, until a new link is claimed", async () => {
    const o = await order([{ ticketTypeId: passId, quantity: 1, holders: ["Rev"] }]);
    const byOrder = await install();
    const byTicket = await install();
    await ok(as(byOrder, "POST", "/orders", { token: o.token }));
    await ok(as(byTicket, "POST", "/tickets", { token: o.tickets[0]!.manage }));
    await ok(call("PATCH", `/v1/orders/${o.id}`, { email: "new@example.test", revokeLinks: true }));
    expect((await ok(as(byOrder, "GET", "/tickets"))).tickets).toEqual([]);
    expect((await ok(as(byTicket, "GET", "/tickets"))).tickets).toEqual([]);
    expect(
      (await fails(as(byTicket, "GET", `/tickets/${o.tickets[0]!.id}/sessions`), 404)).code,
    ).toBe("claim_not_found");
    expect(
      (
        await fails(
          as(byTicket, "POST", `/tickets/${o.tickets[0]!.id}/bookings`, { sessionId: S.B }),
          404,
        )
      ).code,
    ).toBe("claim_not_found");
    // The old link claims nothing; the new one does.
    expect((await fails(as(byOrder, "POST", "/orders", { token: o.token }), 404)).code).toBe(
      "order_not_found",
    );
    const fresh = await tokensOf(o.id);
    expect(ids(await ok(as(byOrder, "POST", "/orders", { token: fresh.token })))).toEqual([
      o.tickets[0]!.id,
    ]);
    // A ticket claim renewed after a revocation takes the new link's kind.
    const renewed = await ok(as(byTicket, "POST", "/tickets", { token: fresh.tickets[0]!.view }));
    expect(item(renewed, o.tickets[0]!.id).capability).toBe("view");
  });
});

describe("removing", () => {
  it("drops every claim of an order whose buyer is erased, and claims it no more", async () => {
    const o = await order([{ ticketTypeId: entryId, quantity: 1 }], {
      email: "erase-me@example.test",
    });
    const d = await install();
    await ok(as(d, "POST", "/orders", { token: o.token }));
    await ok(as(d, "POST", "/tickets", { token: o.tickets[0]!.view }));
    await ok(call("POST", "/v1/orders/erase", { email: "erase-me@example.test" }));
    expect(
      (await owner.query("SELECT 1 FROM device_orders WHERE order_id = $1", [o.id])).rowCount,
    ).toBe(0);
    expect(
      (await owner.query("SELECT 1 FROM device_tickets WHERE order_id = $1", [o.id])).rowCount,
    ).toBe(0);
    expect((await ok(as(d, "GET", "/tickets"))).tickets).toEqual([]);
    expect((await fails(as(d, "POST", "/orders", { token: o.token }), 409)).code).toBe(
      "order_anonymized",
    );
  });
});

describe("a checkout's claim code", () => {
  const claimCode = () => randomBytes(32).toString("base64url");

  /** Holds a free entry through the buyer's endpoint, as the checkout an app opened does. */
  async function holdFree(
    o: { code?: string; source?: "web" | "app" | "go"; replace?: string; event?: string } = {},
  ): Promise<{ id: string; token: string }> {
    const event = o.event ?? eventId;
    const ch = await ok(
      call("GET", `/v1/events/${event}/orders/challenge`, undefined, {}, undefined),
    );
    const pow = await solveFormChallenge(ch.challenge, ch.bits);
    for (;;) {
      const r = await call(
        "POST",
        `/v1/events/${event}/orders`,
        {
          basketId: key(),
          lines: [{ ticketTypeId: freeId, quantity: 1 }],
          pow,
          source: o.source ?? "app",
          ...(o.code ? { claimCode: o.code } : {}),
          ...(o.replace ? { replaceOrderToken: o.replace } : {}),
        },
        { "x-forwarded-for": nextIp() },
        undefined,
      );
      if (r.status === 429 && r.body.error?.code === "sales_busy") continue;
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      return { id: r.body.id, token: r.body.token };
    }
  }

  const payFree = (token: string, extra: Body = {}) =>
    ok(
      call(
        "POST",
        `/v1/events/${eventId}/orders/${token}/pay`,
        { email: "buyer@example.test", name: "Ana Buyer", acceptTerms: true, ...extra },
        {},
        undefined,
      ),
    );

  const ask = (d: Install, code: string) => as(d, "POST", "/claims", { code });

  it("waits while the order is held, then claims it once paid, once, for one install", async () => {
    const code = claimCode();
    const phone = await install();
    // Before the checkout made any order: nothing tells it from a code never made.
    expect(await ok(ask(phone, code))).toEqual({ state: "waiting" });
    const o = await holdFree({ code });
    const stored = (await owner.query("SELECT claim_hash FROM orders WHERE id = $1", [o.id]))
      .rows[0]!.claim_hash as string;
    expect(stored).toMatch(/^[0-9a-f]{64}$/);
    expect(stored).not.toContain(code);
    const waiting = await ask(phone, code);
    expect(waiting.status).toBe(200);
    expect(waiting.headers.get("cache-control")).toBe("private, no-store");
    // Nothing of the order shows before it is paid.
    expect(waiting.body).toEqual({ state: "waiting" });
    await payFree(o.token);
    const claimed = await ok(ask(phone, code));
    expect(claimed.state).toBe("claimed");
    expect(claimed.claimed).toHaveLength(1);
    expect(item(claimed, claimed.claimed[0]).capability).toBe("manage");
    // As the order's link claims it: the install's list shows it.
    expect(ids(await ok(as(phone, "GET", "/tickets")))).toContain(claimed.claimed[0]);
    // The same install again: the same answer. Another: refused for good.
    const again = await ok(ask(phone, code));
    expect(again.state).toBe("claimed");
    expect(again.claimed).toEqual(claimed.claimed);
    const thief = await install();
    expect(await ok(ask(thief, code))).toEqual({ state: "ended" });
    expect((await ok(as(thief, "GET", "/tickets"))).tickets).toEqual([]);
    // The order's link still works on any install ("Save to the app"), and after the code too.
    await ok(as(phone, "POST", "/orders", { token: o.token }));
    expect((await ok(ask(phone, code))).claimed).toEqual(claimed.claimed);
  });
});
