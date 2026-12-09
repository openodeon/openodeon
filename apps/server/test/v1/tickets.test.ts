/**
 * The ticket catalog through /v1: its resources, the `tickets` product, the `sales` role and the
 * ticketing permissions, short ids, the `ticket-types` feed, what sessions that sell natively show
 * in the sessions feed and when that touches them, the public availability, putting prices on many
 * sessions, copying an edition's catalog, and payment accounts with their sealed credentials and
 * the connection check (on a fake provider).
 */
import { createHash, randomBytes } from "node:crypto";
import type { PaymentConnection, PaymentProviderClient } from "@openodeon/core";
import { eventAvailability, TOKEN_SCOPES } from "@openodeon/core";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { toolList } from "../../src/mcp/tools.ts";
import { availabilityCache } from "../../src/v1/tickets.ts";
import { fakeStripe } from "./fake-stripe.ts";
import { feedSettled, json, sliceServer, type SliceServer } from "./helpers.ts";

type Body = Record<string, any>;

let s: SliceServer;
let owner: pg.Pool;
let eventId: string;
let editionId: string;
let placeId: string;
let accountId: string;
const sessions: string[] = [];
let opToken: string;

/** What the fake provider was asked, and what it answers. */
const verified: {
  key: string;
  mode: string;
  url: string;
  webhook: string | null;
  endpointId?: string;
}[] = [];
const connection: PaymentConnection = {
  ok: true,
  problems: [],
  notes: [],
  livemode: true,
  webhook: {
    url: "",
    found: true,
    kind: "webhook_endpoint",
    id: "we_1",
    enabled: true,
    missingEvents: [],
  },
  permissions: { missing: [], unchecked: [], webhookWrite: true },
};
const fake = fakeStripe();
const stripe: PaymentProviderClient = {
  ...fake,
  async verifyConnection(credentials, expect) {
    verified.push({
      key: credentials.apiKey,
      mode: expect.mode,
      url: expect.webhookUrl,
      webhook: expect.webhook,
      ...(expect.endpointId ? { endpointId: expect.endpointId } : {}),
    });
    return { ...connection, webhook: { ...connection.webhook, url: expect.webhookUrl } };
  },
};

const call = async (
  method: string,
  path: string,
  body?: unknown,
  cookie: string = s.cookie,
): Promise<{ status: number; body: Body }> => {
  const res = await s.request(path, {
    method,
    cookie,
    ...(body !== undefined ? { json: body } : {}),
  });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as Body };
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
const pickName = (t: Body) => String(Object.values(t.name as Record<string, string>)[0]);
const sessionSeq = async (id: string) =>
  (await owner.query("SELECT seq::text AS seq FROM sessions WHERE id = $1", [id])).rows[0]!.seq;

async function feed(name: string) {
  await feedSettled(s.pool);
  const res = await s.request(`/v1/feeds/${name}?edition=${editionId}`);
  expect(res.status, await res.clone().text()).toBe(200);
  return json<{ upserts: Body[]; tombstones: { id: string }[] }>(res);
}

beforeAll(async () => {
  s = await sliceServer("tickets-org", undefined, {
    config: { mail: { kind: "smtp", url: "smtp://localhost:2525", from: "tickets@example.test" } },
    paymentProviders: { stripe },
    // Its own auth, whose sign-in codes go to the log whatever the install's mail.
    signInLimits: false,
  });
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  opToken = `odeon_op_${randomBytes(32).toString("base64url")}`;
  await owner.query("INSERT INTO operator_tokens (name, token_hash) VALUES ('console', $1)", [
    createHash("sha256").update(opToken).digest("hex"),
  ]);
  const event = await ok(
    call("POST", "/v1/events", {
      name: { en: "Fest" },
      slug: "fest",
      perpetual: false,
      locales: { defaultLocale: "en", enabledLocales: ["en"] },
    }),
    201,
  );
  eventId = event.id;
  const edition = await ok(
    call("POST", `/v1/editions?event=${eventId}`, {
      name: { en: "2027" },
      timeZone: "Europe/Madrid",
      startsOn: "2027-07-08",
      endsOn: "2027-07-11",
    }),
    201,
  );
  editionId = edition.id;
  const place = await ok(
    call("POST", `/v1/places?event=${eventId}`, {
      kind: "room",
      name: { en: "Screen 1" },
      capacity: 200,
    }),
    201,
  );
  placeId = place.id;
  for (let i = 0; i < 3; i++) {
    const session = await ok(
      call("POST", "/v1/sessions", {
        editionId,
        label: { en: `Film ${i + 1}` },
        startsAt: `2099-07-${String(8 + i).padStart(2, "0")}T20:00:00Z`,
        endsAt: `2099-07-${String(8 + i).padStart(2, "0")}T22:00:00Z`,
        ...(i < 2 ? { placeId } : {}),
        priceMin: 5,
        currency: "EUR",
        status: "published",
      }),
      201,
    );
    sessions.push(session.id);
  }
});
afterAll(async () => {
  await owner?.end();
  await s?.close();
});

let adultId: string;
let studentId: string;
let passId: string;
let hiddenId: string;
let listId: string;
let salesId: string;

describe("the catalog", () => {
  it("numbers sessions and ticket types per edition, and keeps the numbers out of feeds", async () => {
    const got = await Promise.all(sessions.map((id) => ok(call("GET", `/v1/sessions/${id}`))));
    expect(got.map((x) => x.shortId)).toEqual([1, 2, 3]);
    const create = (body: Body) =>
      ok(call("POST", "/v1/ticket-types", { editionId, kind: "admission", ...body }), 201);
    const adult = await create({ name: { en: "Adult" }, scope: "session", price: 1200 });
    const student = await create({ name: { en: "Student" }, scope: "session", price: 800 });
    const pass = await create({
      name: { en: "Pass" },
      scope: "edition",
      price: 9000,
      checkInText: { en: "Wristband" },
      status: "published",
    });
    const hidden = await create({
      name: { en: "Press" },
      scope: "session",
      price: 0,
      hidden: true,
      status: "published",
    });
    [adultId, studentId, passId, hiddenId] = [adult.id, student.id, pass.id, hidden.id];
    expect([adult, student, pass, hidden].map((t) => t.shortId)).toEqual([1, 2, 3, 4]);
    // A client never sets a number: an update leaves it out.
    const patched = await ok(call("PATCH", `/v1/ticket-types/${adultId}`, { shortId: 9 }));
    expect(patched.shortId).toBe(1);
    await ok(call("POST", `/v1/ticket-types/${adultId}/publish`));
    await ok(call("POST", `/v1/ticket-types/${studentId}/publish`));

    const items = (await feed("ticket-types")).upserts;
    expect(items.map((t) => t.id).sort()).toEqual([adultId, studentId, passId].sort());
    for (const t of items) {
      expect(t).not.toHaveProperty("shortId");
      expect(t).not.toHaveProperty("checkInText");
      expect(t).not.toHaveProperty("hidden");
    }
    for (const sess of (await feed("sessions")).upserts) expect(sess).not.toHaveProperty("shortId");
  });

  it("checks what a price list, a session's sales and a pool name", async () => {
    const bad = await fails(
      call("POST", "/v1/price-lists", {
        editionId,
        name: "Standard",
        prices: [{ ticketTypeId: passId, price: 100 }],
      }),
      422,
    );
    expect(bad).toEqual({ code: "reference_not_found", field: "prices" });
    const list = await ok(
      call("POST", "/v1/price-lists", {
        editionId,
        name: "Standard",
        prices: [
          { ticketTypeId: adultId, price: 1400 },
          { ticketTypeId: studentId, price: 900 },
          { ticketTypeId: hiddenId, price: 0 },
        ],
      }),
      201,
    );
    listId = list.id;
    // The place's capacity, when none is given; the session's own pool, made with it.
    const sales = await ok(
      call("POST", "/v1/session-tickets", {
        editionId,
        sessionId: sessions[0],
        priceListId: listId,
      }),
      201,
    );
    salesId = sales.id;
    expect(sales).toMatchObject({ capacity: 200, priceListId: listId });
    const pool = await ok(call("GET", `/v1/allocations/${sales.allocationId}`));
    expect(pool).toMatchObject({ sessionId: sessions[0], size: 200, allTypes: true });
    expect(pool).not.toHaveProperty("taken");
    const twice = await fails(
      call("POST", "/v1/session-tickets", { editionId, sessionId: sessions[0] }),
      409,
    );
    expect(twice.code).toBe("session_tickets_exist");
    // The session's own pool is not deleted while its sales are live; nor a price list in use.
    expect((await fails(call("DELETE", `/v1/allocations/${sales.allocationId}`), 409)).code).toBe(
      "in_use",
    );
    expect((await fails(call("DELETE", `/v1/price-lists/${listId}`), 409)).code).toBe("in_use");
    // A pool of the edition lists its types; a client never makes one of every type.
    const edition = await ok(
      call("POST", "/v1/allocations", {
        editionId,
        name: "Passes",
        size: 500,
        ticketTypeIds: [passId],
      }),
      201,
    );
    expect(edition).not.toHaveProperty("allTypes");
    const capacity = await ok(call("PATCH", `/v1/session-tickets/${salesId}`, { capacity: 150 }));
    expect(capacity.capacity).toBe(150);
    expect((await ok(call("GET", `/v1/allocations/${sales.allocationId}`))).size).toBe(150);
  });
});

describe("sessions that sell natively", () => {
  it("open sales only with a connected live account and an install that sends mail", async () => {
    const live = await ok(
      call("POST", "/v1/payment-accounts", {
        name: "Main",
        mode: "live",
        provider: "stripe",
        legalName: "Fest SL",
        streetAddress: "Calle Mayor 1, Madrid",
        taxId: "B12345678",
      }),
      201,
    );
    accountId = live.id;
    expect(live.connected).toBe(false);
    const test = await ok(
      call("POST", "/v1/payment-accounts", {
        name: "Sandbox",
        mode: "test",
        provider: "stripe",
        legalName: "Fest SL",
        streetAddress: "Calle Mayor 1, Madrid",
      }),
      201,
    );
    const wrongMode = await fails(
      call("POST", "/v1/ticket-settings", { editionId, currency: "EUR", liveAccountId: test.id }),
      422,
    );
    expect(wrongMode).toMatchObject({ code: "payment_account_mode", field: "liveAccountId" });
    const settings = await ok(
      call("POST", "/v1/ticket-settings", {
        editionId,
        currency: "EUR",
        liveAccountId: accountId,
        testAccountId: test.id,
      }),
      201,
    );
    const notConnected = await fails(
      call("PATCH", `/v1/ticket-settings/${settings.id}`, { salesOpen: true }),
      409,
    );
    expect(notConnected.code).toBe("payment_account_not_connected");
    await ok(
      call("PUT", `/v1/payment-accounts/${accountId}/credentials`, {
        restrictedKey: "rk_live_abcdefghijkl1234",
        webhookSecret: "whsec_secret",
      }),
    );
    // Stored fields until sales open.
    const before = (await feed("sessions")).upserts.find((x) => x.id === sessions[0])!;
    expect(before).toMatchObject({ priceMin: 5, currency: "EUR" });
    const seq = await sessionSeq(sessions[0]!);
    await ok(call("PATCH", `/v1/ticket-settings/${settings.id}`, { salesOpen: true }));
    expect(await sessionSeq(sessions[0]!)).not.toBe(seq);
  });

  it("show their derived prices, window and availability in the sessions feed", async () => {
    const items = (await feed("sessions")).upserts;
    const selling = items.find((x) => x.id === sessions[0])!;
    expect(selling).toMatchObject({
      priceMin: 9,
      priceMax: 14,
      currency: "EUR",
      availability: "onSale",
      saleUntil: "2099-07-08T22:00:00Z",
    });
    // Not selling natively: as stored.
    expect(items.find((x) => x.id === sessions[1])).toMatchObject({ priceMin: 5 });
  });

  it("serve no external tickets link for a session that sells natively", async () => {
    const links = [
      { kind: "tickets", url: "https://elsewhere.example/buy" },
      { kind: "website", url: "https://film.example" },
    ];
    for (const id of sessions.slice(0, 2)) {
      await ok(call("PATCH", `/v1/sessions/${id}`, { links: { en: links } }));
    }
    const items = (await feed("sessions")).upserts;
    expect(items.find((x) => x.id === sessions[0])!.links).toEqual([links[1]]);
    expect(items.find((x) => x.id === sessions[1])!.links).toEqual(links);
    for (const id of sessions.slice(0, 2)) {
      await ok(call("PATCH", `/v1/sessions/${id}`, { links: null }));
    }
  });

  it("touch a session for a new price, never for availability alone", async () => {
    const seq = await sessionSeq(sessions[0]!);
    await ok(
      call("PATCH", `/v1/price-lists/${listId}`, {
        prices: [
          { ticketTypeId: adultId, price: 1500 },
          { ticketTypeId: studentId, price: 900 },
        ],
      }),
    );
    const afterPrice = await sessionSeq(sessions[0]!);
    expect(afterPrice).not.toBe(seq);
    const sales = await ok(call("GET", `/v1/session-tickets/${salesId}`));
    // Few left: availability changes, the session is not touched.
    await owner.query("UPDATE allocations SET taken = 140 WHERE id = $1", [sales.allocationId]);
    await ok(call("PATCH", `/v1/session-tickets/${salesId}`, { capacity: 145 }));
    expect(await sessionSeq(sessions[0]!)).toBe(afterPrice);
    const derived = await owner.query(
      "SELECT derived_availability FROM session_tickets WHERE id = $1",
      [salesId],
    );
    expect(derived.rows[0]!.derived_availability).toBe("fewLeft");
    // Back above the threshold (16 of 160), within the margin (8): still few left.
    await ok(call("PATCH", `/v1/session-tickets/${salesId}`, { capacity: 160 }));
    expect(
      (
        await owner.query("SELECT derived_availability FROM session_tickets WHERE id = $1", [
          salesId,
        ])
      ).rows[0]!.derived_availability,
    ).toBe("fewLeft");
    await ok(call("PATCH", `/v1/session-tickets/${salesId}`, { capacity: 200 }));
    expect(
      (
        await owner.query("SELECT derived_availability FROM session_tickets WHERE id = $1", [
          salesId,
        ])
      ).rows[0]!.derived_availability,
    ).toBe("onSale");
    await owner.query("UPDATE allocations SET taken = 0 WHERE id = $1", [sales.allocationId]);
  });

  it("answer the public availability: states only, of the moment", async () => {
    const res = await s.request(`/v1/events/${eventId}/availability?edition=${editionId}`);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=20");
    const body = await json<Body>(res);
    expect(body).toMatchObject({ eventId, editionId, open: true });
    expect(body.sessions[sessions[0]!]).toEqual({
      availability: "onSale",
      types: { [adultId]: "onSale", [studentId]: "onSale" },
    });
    expect(body.ticketTypes).toEqual({ [passId]: "onSale" });
    expect(JSON.stringify(body)).not.toContain(hiddenId);
    expect(
      (await s.request(`/v1/events/${randomBytes(4).toString("hex")}/availability`)).status,
    ).toBe(404);
  });

  it("end sales of a cancelled session", async () => {
    await ok(call("PATCH", `/v1/sessions/${sessions[0]}`, { cancelledAt: "2027-07-01T10:00:00Z" }));
    // Read past the endpoint's cache.
    const fresh = await eventAvailability(s.container.db, eventId, { editionId });
    expect(fresh.sessions[sessions[0]!]!.availability).toBe("ended");
    const item = (await feed("sessions")).upserts.find((x) => x.id === sessions[0])!;
    expect(item.availability).toBe("ended");
    await ok(call("PATCH", `/v1/sessions/${sessions[0]}`, { cancelledAt: null }));
  });

  it("end a day ticket's sale when its last day ends, and a pass's when the edition does", async () => {
    const create = (body: Body) =>
      ok(
        call("POST", "/v1/ticket-types", {
          editionId,
          kind: "admission",
          scope: "days",
          status: "published",
          ...body,
        }),
        201,
      );
    const day = await create({
      name: { en: "Thursday and Friday" },
      days: ["2027-07-09", "2027-07-08"],
      price: 4000,
    });
    const early = await create({
      name: { en: "Thursday, sold until Wednesday" },
      days: ["2027-07-08"],
      price: 3000,
      saleUntil: "2027-07-07T10:00:00Z",
    });
    const served = async () =>
      new Map((await feed("ticket-types")).upserts.map((t) => [t.id as string, t]));
    // Days start at local midnight in Madrid, UTC+2 in July.
    let items = await served();
    expect(items.get(day.id)!.saleUntil).toBe("2027-07-09T22:00:00Z");
    expect(items.get(early.id)!.saleUntil).toBe("2027-07-07T10:00:00Z");
    expect(items.get(passId)!.saleUntil).toBe("2027-07-11T22:00:00Z");
    // The type keeps what staff set: no window.
    expect(await ok(call("GET", `/v1/ticket-types/${day.id}`))).not.toHaveProperty("saleUntil");

    const at = async (now: string) =>
      (await eventAvailability(s.container.db, eventId, { editionId, now: Date.parse(now) }))
        .ticketTypes;
    // On its second day it still lets its holder in: on sale.
    expect((await at("2027-07-09T10:00:00Z"))[day.id]).toBe("onSale");
    expect((await at("2027-07-09T21:59:59Z"))[day.id]).toBe("onSale");
    expect(await at("2027-07-09T22:00:00Z")).toMatchObject({
      [day.id]: "ended",
      [passId]: "onSale",
    });
    expect((await at("2027-07-11T22:00:00Z"))[passId]).toBe("ended");

    // Days that start later move the end, and serve the passes and day tickets again.
    const seq = async (id: string) =>
      (await owner.query("SELECT seq::text AS seq FROM ticket_types WHERE id = $1", [id])).rows[0]!
        .seq;
    const [daySeq, adultSeq] = [await seq(day.id), await seq(adultId)];
    await ok(call("PATCH", `/v1/editions/${editionId}`, { dayStartsAt: "06:00" }));
    expect(await seq(day.id)).not.toBe(daySeq);
    expect(await seq(adultId)).toBe(adultSeq);
    items = await served();
    expect(items.get(day.id)!.saleUntil).toBe("2027-07-10T04:00:00Z");
    expect(items.get(passId)!.saleUntil).toBe("2027-07-12T04:00:00Z");
    expect((await at("2027-07-10T03:00:00Z"))[day.id]).toBe("onSale");
    await ok(call("PATCH", `/v1/editions/${editionId}`, { dayStartsAt: null }));
    for (const t of [day, early]) await ok(call("DELETE", `/v1/ticket-types/${t.id}`), 204);
  });

  it("refuse catalog writes while the tickets product is off, and stop selling natively", async () => {
    const set = (tickets: boolean | null) =>
      s.request(`/v1/instance/organizations/${s.orgId}/events/${eventId}/products`, {
        method: "PUT",
        headers: { authorization: `Bearer ${opToken}` },
        json: { tickets },
      });
    expect((await set(false)).status).toBe(200);
    const refused = await fails(
      call("POST", "/v1/ticket-types", {
        editionId,
        kind: "admission",
        scope: "edition",
        name: { en: "Late pass" },
        price: 100,
      }),
      403,
    );
    expect(refused).toEqual({ code: "product_disabled", product: "tickets" });
    expect((await ok(call("GET", `/v1/events/${eventId}`))).products.tickets).toBe(false);
    expect((await feed("sessions")).upserts.find((x) => x.id === sessions[0])).toMatchObject({
      priceMin: 5,
    });
    const closed = await s.request(`/v1/events/${eventId}/availability`);
    expect((await json<Body>(closed)).open).toBe(false);
    expect((await set(null)).status).toBe(200);
  });
});

describe("bulk apply and copy", () => {
  it("put a price list and a capacity on the sessions the filters keep", async () => {
    const out = await ok(
      call("POST", "/v1/tickets/bulk-apply", {
        edition: editionId,
        place: placeId,
        priceListId: listId,
        capacity: 80,
      }),
    );
    expect(out.created).toEqual([sessions[1]]);
    expect(out.updated).toEqual([sessions[0]]);
    const listed = await ok(
      call("GET", `/v1/session-tickets?edition=${editionId}&session=${sessions[1]}`),
    );
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0]).toMatchObject({ priceListId: listId, capacity: 80 });
    expect(
      (await fails(call("POST", "/v1/tickets/bulk-apply", { edition: editionId }), 400)).code,
    ).toBe("invalid_body");
  });

  it("copy an edition's catalog as drafts, its days and windows moved", async () => {
    await ok(
      call("POST", "/v1/ticket-types", {
        editionId,
        kind: "admission",
        scope: "days",
        days: ["2027-07-09", "2027-07-11"],
        saleFrom: "2027-03-01T10:00:00Z",
        name: { en: "Weekend" },
        price: 5000,
      }),
      201,
    );
    const next = await ok(
      call("POST", `/v1/editions?event=${eventId}`, {
        name: { en: "2028" },
        timeZone: "Europe/Madrid",
        startsOn: "2028-07-13",
        endsOn: "2028-07-16",
      }),
      201,
    );
    const out = await ok(call("POST", "/v1/tickets/copy", { from: editionId, to: next.id }));
    expect(out).toEqual({ ticketTypes: 5, priceLists: 1, allocations: 1, settings: true });
    const types = await ok(call("GET", `/v1/ticket-types?edition=${next.id}&sort=position`));
    expect(types.items.map((t: Body) => t.status)).toEqual(Array(5).fill("draft"));
    // `q` finds a type by its name.
    const named = pickName(types.items[0]);
    const searched = await ok(
      call("GET", `/v1/ticket-types?edition=${next.id}&q=${encodeURIComponent(named)}`),
    );
    expect(searched.items.map((t: Body) => t.id)).toContain(types.items[0].id);
    expect(types.items.map((t: Body) => t.shortId)).toEqual([1, 2, 3, 4, 5]);
    const weekend = types.items.find((t: Body) => t.scope === "days");
    expect(weekend).toMatchObject({
      days: ["2028-07-14", "2028-07-16"],
      saleFrom: "2028-03-06T10:00:00Z",
    });
    const settings = await ok(call("GET", `/v1/ticket-settings?edition=${next.id}`));
    expect(settings.items[0]).toMatchObject({ currency: "EUR", liveAccountId: accountId });
    expect(settings.items[0]).not.toHaveProperty("salesOpen");
    expect(
      (await fails(call("POST", "/v1/tickets/copy", { from: editionId, to: next.id }), 409)).code,
    ).toBe("tickets_exist");
  });
});

describe("payment accounts", () => {
  it("seal credentials of the account's mode and never give them back", async () => {
    const put = (body: Body) => call("PUT", `/v1/payment-accounts/${accountId}/credentials`, body);
    expect(
      await fails(put({ restrictedKey: "sk_live_abc", webhookSecret: "whsec_x" }), 422),
    ).toMatchObject({ code: "restricted_key_required", field: "restrictedKey" });
    expect(
      await fails(put({ restrictedKey: "rk_test_abc", webhookSecret: "whsec_x" }), 422),
    ).toMatchObject({ code: "key_mode_mismatch", field: "restrictedKey" });
    expect(
      await fails(put({ restrictedKey: "rk_live_abc", webhookSecret: "secret" }), 422),
    ).toMatchObject({ code: "invalid_webhook_secret" });
    const view = await ok(put({ restrictedKey: "rk_live_zzzzzzzz9876", webhookSecret: "whsec_y" }));
    expect(view).toMatchObject({
      connected: true,
      keyLast4: "9876",
      webhookUrl: `http://localhost:3000/v1/webhooks/stripe/${accountId}`,
    });
    expect(view.webhookEvents).toContain("charge.dispute.created");
    const text = JSON.stringify(
      await ok(call("GET", `/v1/payment-accounts/${accountId}/credentials`)),
    );
    expect(text).not.toContain("rk_live_zzzz");
    expect(text).not.toContain("whsec_y");
    const stored = (await owner.query("SELECT sealed FROM payment_account_credentials")).rows;
    for (const r of stored) expect(r.sealed).not.toContain("whsec");
    expect((await ok(call("GET", `/v1/payment-accounts/${accountId}`))).connected).toBe(true);
  });

  it("check the connection with the provider, after the credentials are read", async () => {
    const out = await ok(call("POST", `/v1/payment-accounts/${accountId}/verify`));
    expect(out.ok).toBe(true);
    expect(verified.at(-1)).toEqual({
      key: "rk_live_zzzzzzzz9876",
      mode: "live",
      url: `http://localhost:3000/v1/webhooks/stripe/${accountId}`,
      webhook: "manual",
    });
    const creds = await ok(call("GET", `/v1/payment-accounts/${accountId}/credentials`));
    expect(creds.lastCheck).toMatchObject({ ok: true });
    expect(creds).toMatchObject({ webhook: "manual", keySet: true, keyMode: "live" });
  });

  it("notes, not as a problem, a manual webhook Stripe cannot reach and lists for no endpoint", async () => {
    const before = structuredClone(connection);
    Object.assign(connection, {
      ok: false,
      problems: ["webhook_missing"],
      webhook: { url: "", found: false, missingEvents: [] },
    });
    try {
      // The install answers on http://localhost:3000: Stripe cannot send there.
      const out = await ok(call("POST", `/v1/payment-accounts/${accountId}/verify`));
      expect(out).toMatchObject({ ok: true, problems: [], notes: ["webhook_not_public"] });
    } finally {
      Object.assign(connection, before);
    }
  });

  describe("set up in two parts", () => {
    let other: string;
    const address = (id: string) => `http://localhost:3000/v1/webhooks/stripe/${id}`;
    const newAccount = async (name: string) =>
      (
        await ok(
          call("POST", "/v1/payment-accounts", {
            name,
            mode: "live",
            provider: "stripe",
            legalName: "Fest SL",
            streetAddress: "Calle Mayor 1, Madrid",
          }),
          201,
        )
      ).id as string;
    const put = (id: string, body: Body) =>
      call("PUT", `/v1/payment-accounts/${id}/credentials`, body);
    const setup = (id: string) => call("POST", `/v1/payment-accounts/${id}/webhook`);
    const ofAddress = (id: string) =>
      [...fake.endpoints.values()].filter((e) => e.url === address(id));
    const settingsId = async () =>
      (await ok(call("GET", `/v1/ticket-settings?edition=${editionId}`))).items[0].id as string;
    const deliver = (id: string, secret: string) => {
      const d = fake.deliver(secret, "checkout.session.expired", { id: "cs_nobody", metadata: {} });
      return s.request(`/v1/webhooks/stripe/${id}`, {
        method: "POST",
        body: d.body,
        headers: Object.fromEntries(d.headers),
      });
    };

    it("take the key alone, which connects nothing until the webhook is set", async () => {
      other = await newAccount("Second");
      expect((await fails(put(other, { webhookSecret: "whsec_a" }), 409)).code).toBe(
        "restricted_key_missing",
      );
      expect((await fails(put(other, {}), 400)).code).toBe("invalid_body");
      const view = await ok(put(other, { restrictedKey: "rk_live_onlythekey4321" }));
      expect(view).toMatchObject({
        connected: false,
        keySet: true,
        keyLast4: "4321",
        keyMode: "live",
        webhook: "none",
        webhookUrl: address(other),
      });
      expect((await ok(call("GET", `/v1/payment-accounts/${other}`))).connected).toBe(false);
      // Sales stay closed on it, and its webhook takes nothing.
      const refused = await fails(
        call("PATCH", `/v1/ticket-settings/${await settingsId()}`, { liveAccountId: other }),
        409,
      );
      expect(refused.code).toBe("payment_account_not_connected");
      expect((await deliver(other, "whsec_a")).status).toBe(400);
      // The check runs, and says the webhook is not set up yet.
      await ok(call("POST", `/v1/payment-accounts/${other}/verify`));
      expect(verified.at(-1)).toMatchObject({ key: "rk_live_onlythekey4321", webhook: null });
    });

    it("create the webhook in Stripe with the key, and keep its secret sealed", async () => {
      const view = await ok(setup(other));
      const [endpoint] = ofAddress(other);
      expect(endpoint).toBeDefined();
      expect(view).toMatchObject({
        connected: true,
        webhook: "automatic",
        webhookEndpointId: endpoint!.id,
      });
      expect([...endpoint!.events].sort()).toEqual([...view.webhookEvents].sort());
      expect(endpoint!.description).toContain("openodeon");
      expect(endpoint!.description).toContain("Second");
      expect(JSON.stringify(view)).not.toContain(endpoint!.secret);
      const sealed = (
        await owner.query(
          "SELECT sealed, webhook, webhook_endpoint_id FROM payment_account_credentials WHERE payment_account_id = $1",
          [other],
        )
      ).rows[0];
      expect(sealed).toMatchObject({ webhook: "automatic", webhook_endpoint_id: endpoint!.id });
      expect(sealed.sealed).not.toContain("whsec");
      // Stripe's deliveries signed with that secret are taken; others are not.
      expect((await deliver(other, endpoint!.secret)).status).toBe(200);
      expect((await deliver(other, "whsec_other")).status).toBe(400);
      // Audited, never with the secret.
      const audit = (
        await owner.query(
          "SELECT action, summary FROM audit_log WHERE entity_id = $1 ORDER BY id",
          [other],
        )
      ).rows;
      expect(audit.map((r) => r.action)).toContain("payment_account_webhook.create");
      expect(JSON.stringify(audit)).not.toContain(endpoint!.secret);
      // The check now expects the server's endpoint.
      await ok(call("POST", `/v1/payment-accounts/${other}/verify`));
      expect(verified.at(-1)).toMatchObject({ webhook: "automatic", endpointId: endpoint!.id });
      // Sales may open on it.
      const id = await settingsId();
      await ok(call("PATCH", `/v1/ticket-settings/${id}`, { liveAccountId: other }));
      await ok(call("PATCH", `/v1/ticket-settings/${id}`, { liveAccountId: accountId }));
    });

    it("make it again in place of the one made before, never two", async () => {
      const before = ofAddress(other)[0]!.id;
      const view = await ok(setup(other));
      const after = ofAddress(other);
      expect(after).toHaveLength(1);
      expect(after[0]!.id).not.toBe(before);
      expect(view.webhookEndpointId).toBe(after[0]!.id);
      expect(fake.endpoints.has(before)).toBe(false);
    });

    it("keep the webhook when the key is replaced", async () => {
      const view = await ok(put(other, { restrictedKey: "rk_live_anotherkey8765" }));
      expect(view).toMatchObject({ connected: true, webhook: "automatic", keyLast4: "8765" });
      expect(view.lastCheck).toBeUndefined();
      expect((await fails(put(other, { webhookSecret: "whsec_mine" }), 409)).code).toBe(
        "webhook_automatic",
      );
    });

    it("refuse to make one where another endpoint already sends, whose secret Stripe keeps", async () => {
      const third = await newAccount("Third");
      await ok(put(third, { restrictedKey: "rk_live_thirdaccount111" }));
      fake.endpoints.set("we_someone", {
        id: "we_someone",
        url: address(third),
        events: [],
        description: "",
        secret: "whsec_unknown",
      });
      expect(await fails(setup(third), 409)).toMatchObject({
        code: "webhook_exists",
        endpointId: "we_someone",
      });
      expect(fake.endpoints.has("we_someone")).toBe(true);
      // The manual path stays open: its secret pasted.
      expect(await ok(put(third, { webhookSecret: "whsec_unknown" }))).toMatchObject({
        connected: true,
        webhook: "manual",
      });
      fake.endpoints.delete("we_someone");
    });

    it("say why Stripe refused: a permission, the address, or no answer", async () => {
      const fourth = await newAccount("Fourth");
      await ok(put(fourth, { restrictedKey: "rk_live_fourthaccount22" }));
      fake.refusing.set("createWebhookEndpoint", { status: 403, code: "permission_denied" });
      expect(await fails(setup(fourth), 422)).toMatchObject({
        code: "webhook_permission_missing",
        permission: "webhook_endpoints_write",
      });
      fake.refusing.set("listWebhookEndpoints", { status: 403, code: "permission_denied" });
      expect(await fails(setup(fourth), 422)).toMatchObject({
        code: "webhook_permission_missing",
        permission: "webhook_endpoints_read",
      });
      fake.refusing.delete("listWebhookEndpoints");
      fake.refusing.set("createWebhookEndpoint", { status: 400, code: "url_invalid" });
      expect(await fails(setup(fourth), 422)).toMatchObject({
        code: "webhook_refused",
        providerCode: "url_invalid",
      });
      fake.refusing.delete("createWebhookEndpoint");
      fake.failing.add("createWebhookEndpoint");
      expect((await fails(setup(fourth), 502)).code).toBe("payment_provider_unavailable");
      fake.failing.delete("createWebhookEndpoint");
      expect(ofAddress(fourth)).toEqual([]);
      const creds = await ok(call("GET", `/v1/payment-accounts/${fourth}/credentials`));
      expect(creds).toMatchObject({ connected: false, webhook: "none" });
    });

    it("delete the server's endpoint in Stripe when the webhook, the credentials or the account go", async () => {
      // The webhook alone: the key stays.
      const gone = ofAddress(other)[0]!.id;
      const view = await ok(call("DELETE", `/v1/payment-accounts/${other}/webhook`));
      expect(view).toMatchObject({ connected: false, keySet: true, webhook: "none" });
      expect(fake.endpoints.has(gone)).toBe(false);
      await fails(call("DELETE", `/v1/payment-accounts/${other}/webhook`), 404);
      // The credentials.
      await ok(setup(other));
      const second = ofAddress(other)[0]!.id;
      await ok(call("DELETE", `/v1/payment-accounts/${other}/credentials`), 204);
      expect(fake.endpoints.has(second)).toBe(false);
      // The account, removed for good.
      await ok(put(other, { restrictedKey: "rk_live_onlythekey4321" }));
      await ok(setup(other));
      const third = ofAddress(other)[0]!.id;
      await ok(call("DELETE", `/v1/payment-accounts/${other}`), 204);
      expect(fake.endpoints.has(third)).toBe(true);
      await ok(call("POST", `/v1/payment-accounts/${other}/purge`), 204);
      expect(fake.endpoints.has(third)).toBe(false);
      const actions = (
        await owner.query("SELECT action, summary FROM audit_log WHERE entity_id = $1", [other])
      ).rows.map((r) => r.action);
      expect(actions).toEqual(
        expect.arrayContaining([
          "payment_account_webhook.delete",
          "payment_account_credentials.delete",
        ]),
      );
    });
  });

  it("are not deleted while an edition names them", async () => {
    expect((await fails(call("DELETE", `/v1/payment-accounts/${accountId}`), 409)).code).toBe(
      "in_use",
    );
  });
});

describe("permissions", () => {
  it("give ticketing to owners, admins and sales, never to editors", async () => {
    const editor = await s.memberWithRole("editor@tickets.test", s.orgId, "editor");
    const sales = await s.memberWithRole("sales@tickets.test", s.orgId, "sales");
    const body = { editionId, kind: "admission", scope: "edition", name: { en: "X" }, price: 1 };
    expect(await fails(call("POST", "/v1/ticket-types", body, editor), 403)).toEqual({
      code: "forbidden",
      permission: "tickets:write",
    });
    await ok(call("POST", "/v1/ticket-types", body, sales), 201);
    // Sales reads content, and writes none.
    await ok(call("GET", `/v1/sessions?edition=${editionId}`, undefined, sales));
    expect(
      (
        await fails(
          call("PATCH", `/v1/sessions/${sessions[2]}`, { label: { en: "Y" } }, sales),
          403,
        )
      ).permission,
    ).toBe("content:write");
    // Sales holds no `credentials:manage`: an owner or an admin sets credentials.
    expect(
      (
        await fails(
          call(
            "PUT",
            `/v1/payment-accounts/${accountId}/credentials`,
            { restrictedKey: "rk_live_x", webhookSecret: "whsec_x" },
            sales,
          ),
          403,
        )
      ).permission,
    ).toBe("credentials:manage");
    await ok(call("GET", `/v1/payment-accounts/${accountId}/credentials`, undefined, sales));
    const me = await ok(call("GET", "/v1/me", undefined, sales));
    expect([...me.permissions].sort()).toEqual(
      [
        "checkin:scan",
        "codes:write",
        "content:read",
        "orders:issue",
        "orders:read",
        "orders:refund",
        "orders:write",
        "tickets:write",
      ].sort(),
    );
  });

  it("keep codes, order changes, free tickets and refunds out of tokens", () => {
    for (const p of ["codes:write", "orders:write", "orders:issue", "orders:refund"]) {
      expect(TOKEN_SCOPES as readonly string[]).not.toContain(p);
    }
    expect(TOKEN_SCOPES as readonly string[]).toContain("tickets:write");
  });

  it("give the catalog MCP tools, and credentials none", () => {
    const names = toolList().tools.map((t) => t.name);
    for (const n of ["ticket_types_create", "price_lists_update", "session_tickets_list"]) {
      expect(names).toContain(n);
    }
    expect(names).toContain("tickets_bulk_apply");
    expect(names).toContain("payment_accounts_create");
    expect(names.filter((n) => /credential|verify|availability/.test(n))).toEqual([]);
  });
});

describe("the availability cache", () => {
  it("reads once per key while an answer is fresh, and again once it is not", async () => {
    let now = 0;
    let reads = 0;
    const cached = availabilityCache(
      async (eventId) => {
        reads++;
        return { eventId, editionId: null, open: false, sessions: {}, ticketTypes: {} };
      },
      20_000,
      () => now,
    );
    await Promise.all([cached("E", undefined), cached("e", undefined), cached("E", undefined)]);
    expect(reads).toBe(1);
    now = 19_999;
    await cached("E", undefined);
    expect(reads).toBe(1);
    await cached("E", "ed");
    expect(reads).toBe(2);
    now = 20_000;
    await cached("E", undefined);
    expect(reads).toBe(3);
  });
});
