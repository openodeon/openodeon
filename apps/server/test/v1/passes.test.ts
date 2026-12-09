/**
 * Passes that book sessions (A9) through /v1: the booking rules on a type, booking with a pass's
 * manage token (a ticket of the session, free, its own secret, stock from every pool of the
 * session its type draws from, sub-pools included), one booking per session, the overlap rule
 * (back-to-back sessions, a session without an end), `maxUses` and the last seat under
 * concurrency, the closed window, cancelling once, the pass cancelled or blocked, the event of the
 * hostname, revoked links, and what the order, the staff's order, the ledger and the door list
 * show of bookings.
 */
import { randomBytes } from "node:crypto";
import { accessToken } from "@openodeon/core";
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
let seatId: string;
let packId: string;
let unlimitedId: string;
let overlapId: string;
let plainId: string;
let onePackId: string;
const S: Record<string, string> = {};
const pools: Record<string, string> = {};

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
const nextIp = () => `203.0.${++ipSeq % 250}.${(ipSeq % 200) + 1}`;
const key = () => randomBytes(18).toString("base64url");
const at = (day: number, hm: string) => `2099-07-${String(day).padStart(2, "0")}T${hm}:00Z`;

const taken = async (poolId: string) =>
  (await owner.query("SELECT taken FROM allocations WHERE id = $1", [poolId])).rows[0]!
    .taken as number;
const ticketRow = async (id: string) =>
  (await owner.query("SELECT * FROM tickets WHERE id = $1", [id])).rows[0] as Body;

/** What `get` answers once `ok` says so: a feed serves a write when no older transaction runs. */
async function eventually<T>(get: () => Promise<T>, ok: (t: T) => boolean, ms = 10_000) {
  const until = Date.now() + ms;
  for (;;) {
    const v = await get();
    if (ok(v) || Date.now() > until) return v;
    await new Promise((r) => setTimeout(r, 25));
  }
}

/** A paid staff order of one `typeId` ticket: the pass, its order, its manage and view tokens. */
async function buyPass(typeId: string, o: { test?: boolean } = {}) {
  const d = await ok(
    call("POST", "/v1/orders", {
      editionId,
      requestKey: key(),
      email: "holder@example.test",
      name: "Pass Holder",
      lines: [{ ticketTypeId: typeId, quantity: 1, holders: ["Ana Holder"] }],
      ...(o.test ? { test: true } : {}),
    }),
    201,
  );
  const t = d.tickets[0] as Body;
  const row = await ticketRow(t.id);
  const order = (await owner.query("SELECT * FROM orders WHERE id = $1", [d.order.id]))
    .rows[0] as Body;
  const tok = (kind: "view" | "manage") =>
    accessToken(kind, {
      id: row.id,
      accessSecret: row.access_secret,
      tokenVersion: row.token_version,
    });
  return {
    id: t.id as string,
    orderId: d.order.id as string,
    manage: tok("manage"),
    view: tok("view"),
    orderToken: accessToken("order", {
      id: order.id,
      accessSecret: order.access_secret,
      tokenVersion: order.token_version,
    }),
  };
}

const book = (token: string, sessionId: string, event = eventId, ip = nextIp()) =>
  call(
    "POST",
    `/v1/events/${event}/tickets/${token}/bookings`,
    { sessionId },
    { "x-forwarded-for": ip },
    undefined,
  );
const unbook = (token: string, bookingId: string) =>
  call(
    "DELETE",
    `/v1/events/${eventId}/tickets/${token}/bookings/${bookingId}`,
    undefined,
    { "x-forwarded-for": nextIp() },
    undefined,
  );
const page = (token: string) =>
  call("GET", `/v1/events/${eventId}/tickets/${token}`, undefined, {}, undefined);
const bookable = (token: string) =>
  call("GET", `/v1/events/${eventId}/tickets/${token}/sessions`, undefined, {}, undefined);

/** Books, retrying while admission control says busy. */
async function bookRetrying(token: string, sessionId: string) {
  for (;;) {
    const r = await book(token, sessionId);
    if (r.status !== 429 || r.body.error?.code !== "sales_busy") return r;
    await new Promise((res) => setTimeout(res, 50));
  }
}

const bookingOf = (p: Body, sessionId: string) =>
  (p.pass.bookings as Body[]).find((b) => b.sessionId === sessionId && b.state === "valid")!;

beforeAll(async () => {
  s = await sliceServer("passes-org", undefined, {
    config: {
      authSecret: "passes-test-secret-passes-test-secret-0123456789",
      mail: { kind: "smtp", url: "smtp://localhost:2525", from: "tickets@example.test" },
      site: { url: "https://site.test" },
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
          locales: { defaultLocale: "en", enabledLocales: ["en"] },
        }),
        201,
      )
    ).id as string;
  eventId = await newEvent("passes-fest");
  otherEventId = await newEvent("passes-other");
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
  const film = await ok(
    call("POST", `/v1/activities?event=${eventId}`, {
      title: { en: "Long film" },
      durationMinutes: 90,
    }),
    201,
  );
  const soon = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
  const sessions: Record<string, Body> = {
    A: { startsAt: at(8, "18:00"), endsAt: at(8, "20:00") },
    B: { startsAt: at(8, "20:00"), endsAt: at(8, "22:00") },
    C: { startsAt: at(8, "19:00"), endsAt: at(8, "21:00") },
    D: { startsAt: at(9, "20:00"), activityIds: [film.id] },
    E: { startsAt: at(9, "21:00") },
    F: { startsAt: at(10, "20:00"), endsAt: at(10, "22:00") },
    G: { startsAt: soon(30), endsAt: soon(150) },
    H: { startsAt: at(11, "20:00"), endsAt: at(11, "22:00") },
    I: { startsAt: at(12, "10:00"), endsAt: at(12, "11:00") },
    K: { startsAt: soon(120), endsAt: soon(180) },
  };
  for (let i = 1; i <= 6; i++) {
    sessions[`P${i}`] = { startsAt: at(13, `${String(i * 2).padStart(2, "0")}:00`) };
    sessions[`P${i}`]!.endsAt = at(13, `${String(i * 2 + 1).padStart(2, "0")}:00`);
  }
  for (const [name, body] of Object.entries(sessions)) {
    S[name] = (
      await ok(
        call("POST", "/v1/sessions", {
          editionId,
          label: { en: `Film ${name}` },
          status: "published",
          ...body,
        }),
        201,
      )
    ).id;
  }
  const account = async (mode: "live" | "test", whsec: string) => {
    const a = await ok(
      call("POST", "/v1/payment-accounts", {
        name: `Stripe ${mode}`,
        mode,
        provider: "stripe",
        legalName: "Fest SL",
        streetAddress: "Calle 1, Madrid",
      }),
      201,
    );
    await ok(
      call("PUT", `/v1/payment-accounts/${a.id}/credentials`, {
        restrictedKey: `rk_${mode}_abcd1234`,
        webhookSecret: whsec,
      }),
    );
    return a.id as string;
  };
  const liveAccount = await account("live", "whsec_live");
  const testAccount = await account("test", "whsec_test");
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
  adultId = await type({ name: { en: "Adult" }, scope: "session", price: 0, taxRate: 10 });
  seatId = await type({
    name: { en: "Pass seat" },
    scope: "session",
    price: 0,
    taxRate: 10,
    hidden: true,
  });
  const other = await type({ name: { en: "Workshop" }, scope: "session", price: 0 });
  packId = await type({
    name: { en: "Five films" },
    scope: "edition",
    price: 4000,
    taxRate: 10,
    booking: { ticketTypeIds: [seatId, adultId], maxUses: 5, closesBefore: 60 },
  });
  unlimitedId = await type({
    name: { en: "Festival pass" },
    scope: "edition",
    price: 9000,
    booking: { ticketTypeIds: [adultId] },
  });
  overlapId = await type({
    name: { en: "Press pass" },
    scope: "edition",
    price: 0,
    booking: { ticketTypeIds: [adultId], allowOverlap: true },
  });
  onePackId = await type({
    name: { en: "One film" },
    scope: "edition",
    price: 900,
    booking: { ticketTypeIds: [adultId], maxUses: 1 },
  });
  plainId = await type({ name: { en: "Entry" }, scope: "edition", price: 1000 });
  const list = await ok(
    call("POST", "/v1/price-lists", {
      editionId,
      name: "Standard",
      prices: [
        { ticketTypeId: adultId, price: 900 },
        { ticketTypeId: seatId, price: 0 },
      ],
    }),
    201,
  );
  const only = await ok(
    call("POST", "/v1/price-lists", {
      editionId,
      name: "Workshops",
      prices: [{ ticketTypeId: other, price: 500 }],
    }),
    201,
  );
  for (const [name, sid] of Object.entries(S)) {
    const sales = await ok(
      call("POST", "/v1/session-tickets", {
        editionId,
        sessionId: sid,
        priceListId: name === "I" ? only.id : list.id,
        capacity: name === "A" ? 200 : name === "F" ? 1 : 100,
      }),
      201,
    );
    pools[name] = sales.allocationId;
  }
  // Sub-pools (A8): 40 seats of the room kept for passes, the general types in the other 160.
  pools.Apass = (
    await ok(
      call("POST", "/v1/allocations", {
        editionId,
        sessionId: S.A,
        size: 40,
        ticketTypeIds: [seatId],
      }),
      201,
    )
  ).id;
  pools.Ageneral = (
    await ok(
      call("POST", "/v1/allocations", {
        editionId,
        sessionId: S.A,
        size: 160,
        ticketTypeIds: [adultId],
      }),
      201,
    )
  ).id;
  await ok(
    call("POST", "/v1/ticket-settings", {
      editionId,
      currency: "EUR",
      liveAccountId: liveAccount,
      testAccountId: testAccount,
      salesOpen: true,
    }),
    201,
  );
  await ok(call("PATCH", `/v1/sessions/${S.H}`, { cancelledAt: new Date().toISOString() }));
});

afterAll(async () => {
  await owner?.end();
  await s?.close();
});

describe("booking rules", () => {
  it("belong to an edition type and book live session types of the edition", async () => {
    expect(
      await fails(
        call("POST", "/v1/ticket-types", {
          editionId,
          kind: "admission",
          name: { en: "Bad" },
          scope: "session",
          price: 0,
          booking: { ticketTypeIds: [adultId] },
        }),
        400,
      ),
    ).toMatchObject({ code: "invalid_body", field: "booking" });
    expect(
      await fails(
        call("POST", "/v1/ticket-types", {
          editionId,
          kind: "admission",
          name: { en: "Bad" },
          scope: "edition",
          price: 0,
          booking: { ticketTypeIds: [plainId] },
        }),
        422,
      ),
    ).toMatchObject({ code: "reference_not_found", field: "booking" });
    // Never in the feed: what a pass books is read from its bookable sessions.
    const feed = await eventually(
      () =>
        ok(call("GET", `/v1/feeds/ticket-types?edition=${editionId}`, undefined, {}, undefined)),
      (f) => (f.upserts as Body[]).some((x) => x.id === packId),
    );
    const item = (feed.upserts as Body[]).find((x) => x.id === packId);
    expect(item).toBeDefined();
    expect(item!.booking).toBeUndefined();
  });
});

describe("booking", () => {
  it("makes a free ticket of the session from the pass sub-pool and the room, shown everywhere", async () => {
    const pass = await buyPass(packId);
    const before = {
      room: await taken(pools.A!),
      pass: await taken(pools.Apass!),
      general: await taken(pools.Ageneral!),
    };
    const p = await ok(book(pass.manage, S.A!), 201);
    expect(p.pass).toMatchObject({ uses: 1, maxUses: 5, usesLeft: 4, closesBefore: 60 });
    const b = bookingOf(p, S.A!);
    expect(b).toMatchObject({
      ticketTypeId: seatId,
      bookedWith: pass.id,
      price: 0,
      holderName: "Ana Holder",
      state: "valid",
    });
    expect(b.lineId).toBeUndefined();
    expect(b.secret).toMatch(/^[0-9A-Z $%*+\-./:]{128}$/);
    expect(p.ticket.pass).toMatchObject({ uses: 1, usesLeft: 4 });
    expect(p.pass.sessions.map((x: Body) => x.id)).toEqual([S.A]);
    expect(await taken(pools.A!)).toBe(before.room + 1);
    expect(await taken(pools.Apass!)).toBe(before.pass + 1);
    expect(await taken(pools.Ageneral!)).toBe(before.general);
    const row = await ticketRow(b.id);
    expect(row).toMatchObject({ booked_with: pass.id, line_id: null, code_id: null, price: 0 });
    expect((await ticketRow(pass.id)).uses).toBe(1);
    // The ledger books it at 0; the order keeps its receipt, without the booking.
    const ledger = (
      await owner.query("SELECT kind, amount FROM ticket_ledger WHERE ticket_id = $1", [b.id])
    ).rows;
    expect(ledger).toEqual([{ kind: "sold", amount: 0 }]);
    const view = await ok(
      call("GET", `/v1/events/${eventId}/orders/${pass.orderToken}`, undefined, {}, undefined),
    );
    expect(view.tickets.find((t: Body) => t.id === pass.id)).toMatchObject({
      pass: { uses: 1, maxUses: 5 },
    });
    expect(view.tickets.find((t: Body) => t.id === pass.id).manageToken).toBeDefined();
    expect(view.tickets.find((t: Body) => t.id === b.id)).toMatchObject({ bookedWith: pass.id });
    expect(view.sessions.map((x: Body) => x.id)).toContain(S.A);
    expect(view.receipt.lines).toHaveLength(1);
    expect(view.receipt.total).toBe(4000);
    // Staff see it under its pass, and the door list of its session holds it.
    const d = await ok(call("GET", `/v1/orders/${pass.orderId}`));
    expect(d.tickets.find((t: Body) => t.id === b.id)).toMatchObject({ bookedWith: pass.id });
    expect(d.tickets.find((t: Body) => t.id === pass.id)).toMatchObject({
      pass: { uses: 1, maxUses: 5 },
    });
    const door = await ok(call("GET", `/v1/orders/door-list?session=${S.A}&format=csv`));
    expect(door.text).toContain("Ana Holder");
    const report = await ok(call("GET", `/v1/orders/report?edition=${editionId}`));
    const bySession = (report.bySession as Body[]).find((r) => r.sessionId === S.A)!;
    expect(bySession.sold).toBeGreaterThanOrEqual(1);
    expect(bySession.gross).toBe(0);

    // One booking per session.
    expect(await fails(book(pass.manage, S.A!), 409)).toEqual({
      code: "already_booked",
      bookingId: b.id,
    });
  });

  it("falls back to the next type it books when the pass sub-pool is full", async () => {
    await owner.query("UPDATE allocations SET size = taken WHERE id = $1", [pools.Apass]);
    try {
      const pass = await buyPass(packId);
      const general = await taken(pools.Ageneral!);
      const p = await ok(book(pass.manage, S.A!), 201);
      expect(bookingOf(p, S.A!).ticketTypeId).toBe(adultId);
      expect(await taken(pools.Ageneral!)).toBe(general + 1);
    } finally {
      await owner.query("UPDATE allocations SET size = 40 WHERE id = $1", [pools.Apass]);
    }
  });

  it("books back-to-back sessions and refuses overlapping ones, naming the booking in the way", async () => {
    const pass = await buyPass(unlimitedId);
    await ok(book(pass.manage, S.A!), 201);
    await ok(book(pass.manage, S.B!), 201);
    const e = await fails(book(pass.manage, S.C!), 409);
    expect(e.code).toBe("booking_overlap");
    expect([S.A, S.B]).toContain(e.conflict.sessionId);
    expect(e.conflict).toMatchObject({ title: expect.stringMatching(/^Film [AB]$/) });
    expect(e.conflict.startsAt).toBeDefined();
    // A session without an end runs for its film's 90 minutes; one with neither is an instant.
    await ok(book(pass.manage, S.D!), 201);
    expect((await fails(book(pass.manage, S.E!), 409)).code).toBe("booking_overlap");
    const list = await ok(bookable(pass.manage));
    const state = (id: string) => (list.sessions as Body[]).find((x) => x.session.id === id);
    expect(state(S.A!)).toMatchObject({ state: "booked" });
    expect(state(S.C!)).toMatchObject({
      state: "overlaps",
      conflict: { bookingId: expect.any(String) },
    });
    expect(state(S.E!)).toMatchObject({ state: "overlaps", conflict: { sessionId: S.D } });
    expect(state(S.F!)).toMatchObject({ state: "bookable", ticketTypeId: adultId });
    expect(state(S.H!)).toMatchObject({ state: "cancelled" });
    expect(state(S.I!)).toBeUndefined();
    // A pass that allows overlap books them all.
    const press = await buyPass(overlapId);
    await ok(book(press.manage, S.A!), 201);
    await ok(book(press.manage, S.C!), 201);
  });

  it("refuses what the pass does not book, a cancelled session and a closed window", async () => {
    const pass = await buyPass(packId);
    expect((await fails(book(pass.manage, S.I!), 422)).code).toBe("session_not_bookable");
    expect((await fails(book(pass.manage, S.H!), 409)).code).toBe("session_cancelled");
    const closed = await fails(book(pass.manage, S.G!), 409);
    expect(closed.code).toBe("booking_closed");
    expect(Date.parse(closed.closesAt)).toBeLessThan(Date.now());
    const list = await ok(bookable(pass.manage));
    expect((list.sessions as Body[]).find((x) => x.session.id === S.G)).toMatchObject({
      state: "closed",
    });
    const plain = await buyPass(plainId);
    expect((await fails(book(plain.manage, S.A!), 409)).code).toBe("not_a_pass");
    expect((await fails(bookable(plain.manage), 409)).code).toBe("not_a_pass");
  });

  it("holds maxUses: the sixth booking of a pack of five is refused", async () => {
    const pass = await buyPass(packId);
    for (let i = 1; i <= 5; i++) await ok(book(pass.manage, S[`P${i}`]!), 201);
    expect((await fails(book(pass.manage, S.P6!), 409)).code).toBe("no_uses_left");
    const list = await ok(bookable(pass.manage));
    expect(list.uses).toEqual({ uses: 5, maxUses: 5, usesLeft: 0 });
    expect((list.sessions as Body[]).find((x) => x.session.id === S.P6)).toMatchObject({
      state: "noUsesLeft",
    });
  });

  it("gives the last use of a pack to one of many concurrent bookings", async () => {
    const pass = await buyPass(onePackId);
    const ids = [S.P1, S.P2, S.P3, S.P4, S.P5, S.P6] as string[];
    const before = await Promise.all(ids.map((id) => taken(pools[nameOf(id)]!)));
    const rs = await Promise.all(ids.map((id) => bookRetrying(pass.manage, id)));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    expect(rs.filter((r) => r.status === 409).map((r) => r.body.error.code)).toEqual(
      Array(5).fill("no_uses_left"),
    );
    const after = await Promise.all(ids.map((id) => taken(pools[nameOf(id)]!)));
    expect(after.reduce((a, b) => a + b, 0) - before.reduce((a, b) => a + b, 0)).toBe(1);
    expect((await ticketRow(pass.id)).uses).toBe(1);
  });

  it("gives the last seat to one of many passes booking at once", async () => {
    const passes = await Promise.all([1, 2, 3, 4].map(() => buyPass(unlimitedId)));
    const rs = await Promise.all(passes.map((p) => bookRetrying(p.manage, S.F!)));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    expect(rs.filter((r) => r.status === 409).map((r) => r.body.error.code)).toEqual(
      Array(3).fill("sold_out"),
    );
    expect(await taken(pools.F!)).toBe(1);
    const loser = passes[rs.findIndex((r) => r.status === 409)]!;
    const list = await ok(bookable(loser.manage));
    expect((list.sessions as Body[]).find((x) => x.session.id === S.F)).toMatchObject({
      state: "soldOut",
    });
    // A test pass books without stock.
    const test = await buyPass(unlimitedId, { test: true });
    const p = await ok(book(test.manage, S.F!), 201);
    expect(bookingOf(p, S.F!)).toMatchObject({ test: true });
    expect(await taken(pools.F!)).toBe(1);
  });
});

const nameOf = (id: string) => Object.entries(S).find(([, v]) => v === id)![0];

describe("cancelling a booking", () => {
  it("gives the use and the seat back once, and revokes its secret", async () => {
    const pass = await buyPass(packId);
    const p = await ok(book(pass.manage, S.K!), 201);
    const b = bookingOf(p, S.K!);
    expect(await taken(pools.K!)).toBe(1);
    const after = await ok(unbook(pass.manage, b.id));
    expect(after.pass.uses).toBe(0);
    expect(after.pass.bookings.find((x: Body) => x.id === b.id)).toMatchObject({
      state: "cancelled",
    });
    expect(after.pass.bookings.find((x: Body) => x.id === b.id).secret).toBeUndefined();
    expect(await taken(pools.K!)).toBe(0);
    const [rev] = (
      await owner.query("SELECT reason FROM ticket_revocations WHERE ticket_id = $1", [b.id])
    ).rows;
    expect(rev).toEqual({ reason: "cancelled" });
    // Twice, or at once: nothing goes back again.
    const again = await Promise.all([unbook(pass.manage, b.id), unbook(pass.manage, b.id)]);
    expect(again.map((r) => r.body.error.code)).toEqual(["ticket_cancelled", "ticket_cancelled"]);
    expect(await taken(pools.K!)).toBe(0);
    expect((await ticketRow(pass.id)).uses).toBe(0);
    expect((await fails(unbook(pass.manage, pass.id), 404)).code).toBe("booking_not_found");
    // Booked again, then the window closes: no cancelling.
    const p2 = await ok(book(pass.manage, S.K!), 201);
    await owner.query(
      "UPDATE sessions SET starts_at = now() + interval '30 minutes' WHERE id = $1",
      [S.K],
    );
    try {
      expect((await fails(unbook(pass.manage, bookingOf(p2, S.K!).id), 409)).code).toBe(
        "booking_closed",
      );
    } finally {
      await owner.query(
        "UPDATE sessions SET starts_at = now() + interval '2 hours' WHERE id = $1",
        [S.K],
      );
    }
  });
});

describe("the pass and its bookings", () => {
  it("cancelling the pass cancels its bookings and frees their seats", async () => {
    const pass = await buyPass(unlimitedId);
    const before = await taken(pools.B!);
    const p = await ok(book(pass.manage, S.B!), 201);
    const b = bookingOf(p, S.B!);
    expect(await taken(pools.B!)).toBe(before + 1);
    await ok(call("POST", `/v1/orders/${pass.orderId}/tickets/${pass.id}/cancel`, {}));
    expect((await ticketRow(b.id)).state).toBe("cancelled");
    expect(await taken(pools.B!)).toBe(before);
    expect((await fails(book(pass.manage, S.P1!), 409)).code).toBe("ticket_cancelled");
  });

  it("a staff cancel of one booking gives its pass the use back", async () => {
    const pass = await buyPass(packId);
    const p = await ok(book(pass.manage, S.P2!), 201);
    await ok(
      call("POST", `/v1/orders/${pass.orderId}/tickets/${bookingOf(p, S.P2!).id}/cancel`, {}),
    );
    expect((await ticketRow(pass.id)).uses).toBe(0);
  });

  it("a blocked pass books nothing", async () => {
    const pass = await buyPass(unlimitedId);
    await owner.query("UPDATE tickets SET state = 'blocked' WHERE id = $1", [pass.id]);
    expect((await fails(book(pass.manage, S.P3!), 409)).code).toBe("ticket_blocked");
  });

  it("is reached through its own event only, with a manage token, until its links are revoked", async () => {
    const pass = await buyPass(unlimitedId);
    expect((await fails(book(pass.manage, S.P4!, otherEventId), 404)).code).toBe("order_not_found");
    expect((await fails(book(pass.view, S.P4!), 403)).code).toBe("manage_token_required");
    expect((await fails(bookable(pass.view), 403)).code).toBe("manage_token_required");
    await ok(book(pass.manage, S.P4!), 201);
    // A view token shows the pass and its bookings, read-only.
    const viewed = await ok(page(pass.view));
    expect(viewed.capability).toBe("view");
    expect(viewed.ticket.manageToken).toBeUndefined();
    expect(viewed.pass.bookings).toHaveLength(1);
    expect(viewed.pass.bookings[0].secret).toBeDefined();
    const r = await call("GET", `/v1/events/${eventId}/tickets/${pass.manage}/sessions`);
    expect(r.headers.get("cache-control")).toBe("private, no-store");
    // Revoked links book nothing.
    await ok(
      call("PATCH", `/v1/orders/${pass.orderId}`, {
        email: "new@example.test",
        revokeLinks: true,
      }),
    );
    expect((await fails(book(pass.manage, S.P5!), 404)).code).toBe("order_not_found");
    expect((await fails(bookable(pass.manage), 404)).code).toBe("order_not_found");
  });

  it("books nothing while the event lacks tickets, and still cancels", async () => {
    const pass = await buyPass(unlimitedId);
    const p = await ok(book(pass.manage, S.P6!), 201);
    await owner.query(
      `INSERT INTO event_products (org_id, event_id, product, enabled)
       SELECT org_id, id, 'tickets', false FROM events WHERE id = $1`,
      [eventId],
    );
    try {
      expect((await fails(book(pass.manage, S.P5!), 403)).code).toBe("product_disabled");
      await ok(unbook(pass.manage, bookingOf(p, S.P6!).id));
    } finally {
      await owner.query(`DELETE FROM event_products WHERE event_id = $1`, [eventId]);
    }
  });
});
