/**
 * My tickets in the event's app (G3) through /v1: an install claims an order with its link (every
 * ticket, `manage`) or a ticket with its view or manage link (a manage link upgrades, a view link
 * never lowers), several installs claim the same link, a claim of another event's order is
 * refused, revoking links cuts every install off at once, an unpaid order serves nothing until it
 * is paid, cancelled tickets are served cancelled, a claimed pass books and cancels sessions with
 * the token routes' refusals, removing a ticket or an order, erasing the buyer drops the claims,
 * the app link to an order or a ticket redirects to its page, and the order and ticket pages carry
 * the "Save to app" button. A checkout an app opened with a claim code is claimed with the code once
 * paid: waiting before, once for one install, ended when the order ends.
 */
import { randomBytes } from "node:crypto";
import { accessToken, redactTokens, solveFormChallenge } from "@openodeon/core";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeStripe } from "./fake-stripe.ts";
import { sliceServer, type SliceServer } from "./helpers.ts";

type Body = Record<string, any>;

const stripe = fakeStripe();
let s: SliceServer;
let owner: pg.Pool;
let eventId: string;
let otherEventId: string;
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
  otherEventId = await newEvent("device-other");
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

  it("claims one ticket with its kind: a manage link upgrades, a view link never lowers", async () => {
    const o = await order([{ ticketTypeId: passId, quantity: 2, holders: ["One", "Two"] }]);
    const [first, second] = o.tickets as unknown as [Body, Body];
    const d = await install();
    const viewed = await ok(as(d, "POST", "/tickets", { token: first.view }));
    expect(viewed.claimed).toEqual([first.id]);
    expect(viewed.tickets).toHaveLength(1);
    expect(item(viewed, first.id)).toMatchObject({ capability: "view" });
    expect(item(viewed, first.id).manageToken).toBeUndefined();
    expect(item(viewed, first.id).shareUrl).toContain(first.view);
    const managed = await ok(as(d, "POST", "/tickets", { token: first.manage }));
    expect(item(managed, first.id).capability).toBe("manage");
    expect(item(managed, first.id).shareUrl).toContain(first.manage);
    await ok(as(d, "POST", "/tickets", { token: first.view }));
    expect(item(await ok(as(d, "GET", "/tickets")), first.id).capability).toBe("manage");
    // The other ticket of the order is not shown.
    expect(ids(await ok(as(d, "GET", "/tickets")))).toEqual([first.id]);
    expect(second.id).not.toBe(first.id);
  });

  it("refuses a link of another event, of the wrong kind, or none at all", async () => {
    const o = await order([{ ticketTypeId: entryId, quantity: 1 }]);
    const elsewhere = await install(otherEventId);
    expect((await fails(as(elsewhere, "POST", "/orders", { token: o.token }), 404)).code).toBe(
      "order_not_found",
    );
    expect(
      (await fails(as(elsewhere, "POST", "/tickets", { token: o.tickets[0]!.view }), 404)).code,
    ).toBe("order_not_found");
    const d = await install();
    expect((await fails(as(d, "POST", "/orders", { token: o.tickets[0]!.view }), 404)).code).toBe(
      "order_not_found",
    );
    expect((await fails(as(d, "POST", "/tickets", { token: o.token }), 404)).code).toBe(
      "order_not_found",
    );
    const forged = `${o.id}.${"A".repeat(22)}`;
    expect((await fails(as(d, "POST", "/orders", { token: forged }), 404)).code).toBe(
      "order_not_found",
    );
    expect((await fails(as(d, "POST", "/orders", {}), 400)).code).toBe("invalid_body");
    // Without the install's secret.
    const r = await call("GET", `/v1/devices/${d.id}/tickets`, undefined, {}, undefined);
    expect(r.status).toBe(401);
    expect(r.body.error.code).toBe("device_unauthorized");
  });

  it("serves nothing of an unpaid order until it is paid", async () => {
    const o = await order([{ ticketTypeId: entryId, quantity: 1 }], { paid: false });
    const d = await install();
    const claimed = await ok(as(d, "POST", "/orders", { token: o.token }));
    expect(claimed).toMatchObject({ tickets: [], claimed: [] });
    await ok(call("POST", `/v1/orders/${o.id}/mark-paid`, {}));
    const paid = await tokensOf(o.id);
    expect(ids(await ok(as(d, "GET", "/tickets")))).toEqual(paid.tickets.map((t) => t.id));
  });

  it("serves a cancelled ticket cancelled, without its QR code", async () => {
    const o = await order([{ ticketTypeId: entryId, quantity: 2 }]);
    const d = await install();
    await ok(as(d, "POST", "/orders", { token: o.token }));
    await ok(call("POST", `/v1/orders/${o.id}/tickets/${o.tickets[0]!.id}/cancel`, {}));
    const list = await ok(as(d, "GET", "/tickets"));
    expect(item(list, o.tickets[0]!.id).state).toBe("cancelled");
    expect(item(list, o.tickets[0]!.id).secret).toBeUndefined();
    expect(item(list, o.tickets[1]!.id).secret).toBeDefined();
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

describe("a claimed pass", () => {
  it("books and cancels sessions as its manage link does, its bookings items of their own", async () => {
    const o = await order([{ ticketTypeId: passId, quantity: 1, holders: ["Pat"] }]);
    const pass = o.tickets[0]!;
    const d = await install();
    await ok(as(d, "POST", "/orders", { token: o.token }));
    const sessions = await ok(as(d, "GET", `/tickets/${pass.id}/sessions`));
    expect(sessions.ticketId).toBe(pass.id);
    expect((sessions.sessions as Body[]).find((x) => x.session.id === S.B)?.state).toBe("bookable");
    const booked = await ok(as(d, "POST", `/tickets/${pass.id}/bookings`, { sessionId: S.B }), 201);
    const booking = (booked.tickets as Body[]).find((t) => t.bookedWith === pass.id)!;
    expect(booking).toMatchObject({
      sessionId: S.B,
      state: "valid",
      capability: "manage",
      session: { id: S.B },
    });
    expect(booking.secret).toBeDefined();
    expect(item(booked, pass.id).pass).toMatchObject({ uses: 1 });
    // The same refusal as the token route.
    expect(
      (await fails(as(d, "POST", `/tickets/${pass.id}/bookings`, { sessionId: S.B }), 409)).code,
    ).toBe("already_booked");
    // A booking is not a pass.
    expect(
      (await fails(as(d, "POST", `/tickets/${booking.id}/bookings`, { sessionId: S.C }), 404)).code,
    ).toBe("claim_not_found");
    // Another install that holds the pass by its view link sees the booking, and books nothing.
    const friend = await install();
    const seen = await ok(as(friend, "POST", "/tickets", { token: pass.view }));
    expect(seen.claimed.sort()).toEqual([pass.id, booking.id].sort());
    expect(item(seen, booking.id).capability).toBe("view");
    expect(
      (await fails(as(friend, "POST", `/tickets/${pass.id}/bookings`, { sessionId: S.C }), 403))
        .code,
    ).toBe("manage_token_required");
    expect((await fails(as(friend, "GET", `/tickets/${pass.id}/sessions`), 403)).code).toBe(
      "manage_token_required",
    );
    // Removing the booking alone is refused: it shows through its pass.
    expect((await fails(as(friend, "DELETE", `/tickets/${booking.id}`), 409)).code).toBe(
      "booking_of_pass",
    );
    const cancelled = await ok(as(d, "DELETE", `/tickets/${pass.id}/bookings/${booking.id}`));
    expect(item(cancelled, booking.id).state).toBe("cancelled");
    expect(item(cancelled, pass.id).pass).toMatchObject({ uses: 0 });
    expect(
      (await fails(as(d, "DELETE", `/tickets/${pass.id}/bookings/${booking.id}`), 409)).code,
    ).toBe("ticket_cancelled");
  });

  it("books nothing while the event lacks tickets, and is still shown", async () => {
    const o = await order([{ ticketTypeId: passId, quantity: 1, holders: ["Off"] }]);
    const d = await install();
    await ok(as(d, "POST", "/tickets", { token: o.tickets[0]!.manage }));
    await owner.query(
      `INSERT INTO event_products (org_id, event_id, product, enabled)
       SELECT org_id, id, 'tickets', false FROM events WHERE id = $1`,
      [eventId],
    );
    try {
      expect(ids(await ok(as(d, "GET", "/tickets")))).toEqual([o.tickets[0]!.id]);
      expect(
        (
          await fails(
            as(d, "POST", `/tickets/${o.tickets[0]!.id}/bookings`, { sessionId: S.C }),
            403,
          )
        ).code,
      ).toBe("product_disabled");
    } finally {
      await owner.query(`DELETE FROM event_products WHERE event_id = $1`, [eventId]);
    }
  });
});

describe("removing", () => {
  it("removes one ticket of a claimed order and keeps the others, then the order", async () => {
    const o = await order([{ ticketTypeId: passId, quantity: 3, holders: ["A", "B", "C"] }]);
    const d = await install();
    await ok(as(d, "POST", "/orders", { token: o.token }));
    const [a, b, c] = o.tickets as unknown as [Body, Body, Body];
    const r = await as(d, "DELETE", `/tickets/${a.id}`);
    expect(r.status).toBe(204);
    const left = await ok(as(d, "GET", "/tickets"));
    expect(ids(left)).toEqual([b.id, c.id].sort());
    expect((left.tickets as Body[]).every((t) => t.capability === "manage")).toBe(true);
    expect((await fails(as(d, "DELETE", `/tickets/${a.id}`), 404)).code).toBe("claim_not_found");
    expect((await as(d, "DELETE", `/orders/${o.id}`)).status).toBe(204);
    expect((await ok(as(d, "GET", "/tickets"))).tickets).toEqual([]);
    expect((await fails(as(d, "DELETE", `/orders/${o.id}`), 404)).code).toBe("claim_not_found");
  });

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

  it("goes with the install", async () => {
    const o = await order([{ ticketTypeId: entryId, quantity: 1 }]);
    const d = await install();
    await ok(as(d, "POST", "/orders", { token: o.token }));
    expect((await as(d, "DELETE", "")).status).toBe(204);
    expect(
      (await owner.query("SELECT 1 FROM device_orders WHERE device_id = $1", [d.id])).rowCount,
    ).toBe(0);
  });
});

describe("links and pages", () => {
  it("redirects the app link to an order or a ticket to its page, in the order's locale", async () => {
    const o = await order([{ ticketTypeId: entryId, quantity: 1 }], { locale: "fr" });
    const r = await s.request(`/app/${eventId}/order/${o.token}?source=app`);
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe(`https://site.test/order/${eventId}/fr/${o.token}`);
    expect(r.headers.get("cache-control")).toBe("private, no-store");
    const t = await s.request(`/app/${eventId}/ticket/${o.tickets[0]!.view}`);
    expect(t.headers.get("location")).toBe(
      `https://site.test/ticket/${eventId}/fr/${o.tickets[0]!.view}`,
    );
    // Another event's, or a forged token, is not found.
    expect((await s.request(`/app/${otherEventId}/order/${o.token}`)).status).toBe(404);
    expect((await s.request(`/app/${eventId}/order/${o.id}.${"A".repeat(22)}`)).status).toBe(404);
    // A ticket's token is no order's link.
    expect((await s.request(`/app/${eventId}/order/${o.tickets[0]!.view}`)).status).toBe(404);
  });

  it("gives the order and ticket pages a Save to app button when the event's app has a scheme", async () => {
    const o = await order([{ ticketTypeId: entryId, quantity: 1 }]);
    const page = () =>
      ok(call("GET", `/v1/events/${eventId}/orders/${o.token}`, undefined, {}, undefined));
    expect((await page()).saveToApp).toBeUndefined();
    await owner.query(
      `INSERT INTO app_identities (org_id, event_id, display_name, url_scheme, ios_bundle_id,
          android_application_id, android_store_listed)
        SELECT org_id, id, '{"en":"Fest"}', 'devicefest', 'org.fest.app', 'org.fest.app', false
        FROM events WHERE id = $1`,
      [eventId],
    );
    try {
      const app = (await page()).saveToApp;
      expect(app.ios).toBe(`devicefest://order/${o.token}`);
      expect(app.android).toBe(
        `intent://order/${o.token}#Intent;scheme=devicefest;package=org.fest.app;` +
          `S.browser_fallback_url=${encodeURIComponent(`https://site.test/order/${eventId}/${o.token}`)};end`,
      );
      const ticket = await ok(
        call(
          "GET",
          `/v1/events/${eventId}/tickets/${o.tickets[0]!.view}`,
          undefined,
          {},
          undefined,
        ),
      );
      expect(ticket.saveToApp.ios).toBe(`devicefest://ticket/${o.tickets[0]!.view}`);
      // Listed on Play, Chrome falls back to the listing, with no referrer.
      await owner.query(
        "UPDATE app_identities SET android_store_listed = true WHERE event_id = $1",
        [eventId],
      );
      const listed = (await page()).saveToApp.android as string;
      expect(listed).toContain(
        `S.browser_fallback_url=${encodeURIComponent("https://play.google.com/store/apps/details?id=org.fest.app")};end`,
      );
      expect(listed).not.toContain("referrer");
    } finally {
      await owner.query("DELETE FROM app_identities WHERE event_id = $1", [eventId]);
    }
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

  it("ties the order to the install that opened the checkout, with no ask after paying", async () => {
    // The app names its code when it opens the checkout; the hold that follows is the install's.
    const code = claimCode();
    const phone = await install();
    expect(await ok(ask(phone, code))).toEqual({ state: "waiting" });
    const o = await holdFree({ code });
    const row = async (id: string) =>
      (await owner.query("SELECT claimed_by_device FROM orders WHERE id = $1", [id])).rows[0]!
        .claimed_by_device as string | null;
    expect(await row(o.id)).toBe(phone.id);
    // Held, it shows nothing.
    expect((await ok(as(phone, "GET", "/tickets"))).tickets).toEqual([]);
    const page = (token: string) =>
      ok(call("GET", `/v1/events/${eventId}/orders/${token}`, undefined, {}, undefined));
    expect((await page(o.token)).savedInApp).toBe(true);
    // The browser closed, the app killed: paid, its tickets are the install's at its next read.
    await payFree(o.token);
    const mine = (await ok(as(phone, "GET", "/tickets"))).tickets as Body[];
    expect(mine).toHaveLength(1);
    expect(mine[0]!.capability).toBe("manage");
    // The order that replaces a hold is the install's too.
    const second = claimCode();
    await ok(ask(phone, second));
    const old = await holdFree({ code: second });
    const next = await holdFree({ replace: old.token });
    expect(await row(next.id)).toBe(phone.id);
    await payFree(next.token);
    expect((await ok(as(phone, "GET", "/tickets"))).tickets).toHaveLength(2);
    // A hold made before the install named its code is tied at the first ask, still unpaid.
    const late = claimCode();
    const l = await holdFree({ code: late });
    expect(await row(l.id)).toBeNull();
    expect((await page(l.token)).savedInApp).toBeUndefined();
    expect(await ok(ask(phone, late))).toEqual({ state: "waiting" });
    expect(await row(l.id)).toBe(phone.id);
    await payFree(l.token);
    expect((await ok(as(phone, "GET", "/tickets"))).tickets).toHaveLength(3);
    // A code is one install's: another that names it gets nothing, before or after.
    const other = await install();
    expect(await ok(ask(other, late))).toEqual({ state: "ended" });
    const taken = claimCode();
    await ok(ask(phone, taken));
    expect(await ok(ask(other, taken))).toEqual({ state: "ended" });
    const t = await holdFree({ code: taken });
    expect(await row(t.id)).toBe(phone.id);
    // An install of another event that names a code holds no order of this one.
    const foreign = claimCode();
    await ok(ask(await install(otherEventId), foreign));
    expect(await row((await holdFree({ code: foreign })).id)).toBeNull();
    // The codes named are forgotten with their install.
    await owner.query("DELETE FROM devices WHERE id = $1", [other.id]);
    expect(
      (await owner.query("SELECT 1 FROM device_checkouts WHERE device_id = $1", [other.id])).rows,
    ).toEqual([]);
  });

  it("is a no-op after the order's link claimed it, and keeps a revoked link revoked", async () => {
    const code = claimCode();
    const d = await install();
    const o = await holdFree({ code, source: "go" });
    await payFree(o.token);
    const byLink = await ok(as(d, "POST", "/orders", { token: o.token }));
    const byCode = await ok(ask(d, code));
    expect(byCode.state).toBe("claimed");
    expect(byCode.claimed).toEqual(byLink.claimed);
    await owner.query("UPDATE orders SET token_version = token_version + 1 WHERE id = $1", [o.id]);
    // Asking with the code again does not renew the claim the revocation cut.
    const after = await ok(ask(d, code));
    expect(after.state).toBe("claimed");
    expect(after.claimed).toEqual([]);
    expect((await ok(as(d, "GET", "/tickets"))).tickets).toEqual([]);
  });

  it("takes the code given when paying in place of the hold's", async () => {
    const first = claimCode();
    const second = claimCode();
    const d = await install();
    const o = await holdFree({ code: first });
    await payFree(o.token, { claimCode: second });
    expect(await ok(ask(d, first))).toEqual({ state: "waiting" });
    expect((await ok(ask(d, second))).state).toBe("claimed");
  });

  it("carries the code to the order that replaces a hold", async () => {
    const code = claimCode();
    const d = await install();
    const old = await holdFree({ code });
    const next = await holdFree({ replace: old.token });
    const rows = (
      await owner.query("SELECT id, claim_hash FROM orders WHERE id = ANY($1::uuid[])", [
        [old.id, next.id],
      ])
    ).rows as Body[];
    expect(rows.find((r) => r.id === old.id)!.claim_hash).toBeNull();
    expect(rows.find((r) => r.id === next.id)!.claim_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await ok(ask(d, code))).toEqual({ state: "waiting" });
    await payFree(next.token);
    const claimed = await ok(ask(d, code));
    expect(claimed.state).toBe("claimed");
    expect(claimed.claimed).toHaveLength(1);
  });

  it("ends for an expired, a cancelled or an old order, and keeps none for the web", async () => {
    const d = await install();
    const expired = claimCode();
    const e = await holdFree({ code: expired });
    await owner.query("UPDATE orders SET state = 'expired', ended_at = now() WHERE id = $1", [
      e.id,
    ]);
    expect(await ok(ask(d, expired))).toEqual({ state: "ended" });
    const cancelled = claimCode();
    const c = await holdFree({ code: cancelled });
    await payFree(c.token);
    await owner.query("UPDATE orders SET state = 'cancelled' WHERE id = $1", [c.id]);
    expect(await ok(ask(d, cancelled))).toEqual({ state: "ended" });
    // A new hold in the same checkout after an expired one: waiting again.
    await holdFree({ code: expired });
    expect(await ok(ask(d, expired))).toEqual({ state: "waiting" });
    const old = claimCode();
    const x = await holdFree({ code: old });
    await payFree(x.token);
    await owner.query("UPDATE orders SET created_at = now() - interval '7 hours' WHERE id = $1", [
      x.id,
    ]);
    expect(await ok(ask(d, old))).toEqual({ state: "ended" });
    const web = claimCode();
    const w = await holdFree({ code: web, source: "web" });
    expect(
      (await owner.query("SELECT claim_hash FROM orders WHERE id = $1", [w.id])).rows[0]!
        .claim_hash,
    ).toBeNull();
  });

  it("never claims another event's order, and refuses a code that is none", async () => {
    const code = claimCode();
    const o = await holdFree({ code });
    await payFree(o.token);
    const other = await install(otherEventId);
    expect(await ok(ask(other, code))).toEqual({ state: "waiting" });
    const d = await install();
    expect((await fails(ask(d, "short"), 400)).code).toBe("invalid_body");
    expect((await fails(as(d, "POST", "/claims", {}), 400)).code).toBe("invalid_body");
    // Unauthenticated.
    const r = await call("POST", `/v1/devices/${d.id}/claims`, { code }, {}, undefined);
    expect(r.status).toBe(401);
  });

  it("counts its calls apart, 240 per install in 10 minutes", async () => {
    const d = await install();
    const code = claimCode();
    for (let i = 0; i < 240; i++) await ok(ask(d, code));
    const limited = await ask(d, code);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toMatch(/^\d+$/);
    // The install's other calls still go through.
    await ok(as(d, "GET", "/tickets"));
  });

  it("keeps a code out of a log line", () => {
    const code = claimCode();
    expect(redactTokens(`/tickets?source=app#claim=${code}`)).toBe(
      "/tickets?source=app#claim=[redacted]",
    );
    expect(redactTokens(JSON.stringify({ claimCode: code }))).toBe('{"claimCode":"[redacted]"}');
    expect(redactTokens(JSON.stringify({ code }))).toBe('{"code":"[redacted]"}');
  });
});

describe("a suspended organization", () => {
  it("answers 503 organization_suspended", async () => {
    const d = await install();
    await owner.query("UPDATE organizations SET suspended_at = now() WHERE id = $1", [s.orgId]);
    try {
      expect((await fails(as(d, "GET", "/tickets"), 503)).code).toBe("organization_suspended");
      expect(
        (
          await fails(
            as(d, "POST", "/claims", { code: randomBytes(32).toString("base64url") }),
            503,
          )
        ).code,
      ).toBe("organization_suspended");
    } finally {
      await owner.query("UPDATE organizations SET suspended_at = NULL WHERE id = $1", [s.orgId]);
    }
  });
});
