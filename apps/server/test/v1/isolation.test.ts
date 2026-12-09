/**
 * Isolation through /v1: what a handler must refuse after the gate let the caller in
 * (`access.test.ts` covers the gate). Three worlds on one server, each an event with an edition
 * that sells, a paid order, a pass with a booking, an app install that claimed the order, a
 * check-in list and a paired check-in device: `a1` and `a2` are two events of organization A, `b1`
 * is an event of organization B. Every table below sends a credential of one world at what
 * belongs to another and expects a refusal, with a call through the credential's own world last,
 * which proves the request itself was one the route serves.
 */
import { randomBytes } from "node:crypto";
import { accessToken, solveFormChallenge } from "@openodeon/core";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeStripe } from "./fake-stripe.ts";
import { sliceServer, type SliceServer } from "./helpers.ts";

type Body = Record<string, any>;
interface Answer {
  status: number;
  body: Body;
  text: string;
}

const stripe = fakeStripe();
const DAY = 86_400_000;
const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);
const key = () => randomBytes(18).toString("base64url");
let ipSeq = 0;
const nextIp = () => `198.51.${++ipSeq % 250}.${(ipSeq % 200) + 1}`;

let s: SliceServer;
let owner: pg.Pool;
/** The owners' sessions of organizations A and B. */
let cookieA: string;
let cookieB: string;
let orgA: string;
let orgB: string;

interface Caller {
  cookie?: string;
  bearer?: string;
}

async function call(method: string, path: string, body?: unknown, as: Caller = {}) {
  const res = await s.request(path, {
    method,
    ...(as.cookie ? { cookie: as.cookie } : {}),
    headers: {
      "x-forwarded-for": nextIp(),
      ...(as.bearer ? { authorization: `Bearer ${as.bearer}` } : {}),
    },
    ...(body !== undefined ? { json: body } : {}),
  });
  const text = await res.text();
  let parsed: Body = {};
  try {
    parsed = text ? (JSON.parse(text) as Body) : {};
  } catch {
    parsed = {};
  }
  return { status: res.status, body: parsed, text } satisfies Answer;
}
const ok = async (p: Promise<Answer>, status = 200) => {
  const r = await p;
  expect(r.status, r.text).toBe(status);
  return r.body;
};

interface Tokens {
  id: string;
  token: string;
  tickets: { id: string; view: string; manage: string; secret: string }[];
}

/** An order's token and its tickets' tokens, as the rows make them now. */
async function tokensOf(orderId: string): Promise<Tokens> {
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
    tickets: tickets.map((t) => ({
      id: t.id,
      view: tok("view", t),
      manage: tok("manage", t),
      secret: t.secret,
    })),
  };
}

interface World {
  name: string;
  orgId: string;
  cookie: string;
  eventId: string;
  editionId: string;
  /** Three published sessions on sale: the pass booked the first. */
  sessions: string[];
  adultId: string;
  passId: string;
  accountId: string;
  /** A paid order of a pass and a ticket of the second session. */
  order: Tokens;
  /** The order's pass and its booking of the first session. */
  pass: Tokens["tickets"][number];
  bookingId: string;
  /** An app install that claimed the order. */
  install: { id: string; secret: string };
  /** A day list of today, and a check-in device paired with the edition. */
  listId: string;
  scanner: { id: string; token: string };
  /** A pairing code nobody used yet. */
  pairingId: string;
}

/** A staff order, paid: its tokens. */
async function order(w: Pick<World, "cookie" | "editionId" | "name">, lines: Body[]) {
  const d = await ok(
    call(
      "POST",
      "/v1/orders",
      {
        editionId: w.editionId,
        requestKey: key(),
        email: `buyer@${w.name}.test`,
        name: `Buyer ${w.name}`,
        sendMail: false,
        lines,
      },
      { cookie: w.cookie },
    ),
    201,
  );
  return tokensOf(d.order.id as string);
}

async function install(eventId: string) {
  const ch = await ok(call("GET", `/v1/devices/challenge?event=${eventId}`));
  const pow = await solveFormChallenge(ch.challenge, ch.bits);
  const d = await ok(
    call("POST", `/v1/devices?event=${eventId}`, {
      pow,
      platform: "ios",
      appVersion: "1.0.0",
      locale: "en",
    }),
    201,
  );
  return { id: d.id as string, secret: d.secret as string };
}

async function pair(w: Pick<World, "cookie" | "editionId">, name: string) {
  const p = await ok(
    call(
      "POST",
      "/v1/checkin/pairings",
      { editionId: w.editionId, name, profile: "names" },
      { cookie: w.cookie },
    ),
    201,
  );
  const paired = await ok(call("POST", "/v1/checkin/pair", { token: p.token }), 201);
  return { id: paired.device.id as string, token: paired.token as string };
}

async function world(name: string, cookie: string, orgId: string): Promise<World> {
  const as = { cookie };
  const now = Date.now();
  const eventId = (
    await ok(
      call(
        "POST",
        "/v1/events",
        {
          name: { en: `Fest ${name}` },
          slug: `iso-${name}`,
          perpetual: false,
          locales: { defaultLocale: "en", enabledLocales: ["en"] },
        },
        as,
      ),
      201,
    )
  ).id as string;
  const editionId = (
    await ok(
      call(
        "POST",
        `/v1/editions?event=${eventId}`,
        {
          name: { en: `Edition ${name}` },
          timeZone: "UTC",
          startsOn: isoDay(now - DAY),
          endsOn: isoDay(now + 5 * DAY),
        },
        as,
      ),
      201,
    )
  ).id as string;
  const sessions: string[] = [];
  for (const day of [1, 2, 3]) {
    const start = now + day * DAY;
    sessions.push(
      (
        await ok(
          call(
            "POST",
            "/v1/sessions",
            {
              editionId,
              label: { en: `Film ${name} ${day}` },
              status: "published",
              startsAt: new Date(start).toISOString(),
              endsAt: new Date(start + 2 * 3600_000).toISOString(),
            },
            as,
          ),
          201,
        )
      ).id as string,
    );
  }
  const accountId = (
    await ok(
      call(
        "POST",
        "/v1/payment-accounts",
        {
          name: `Stripe ${name}`,
          mode: "live",
          provider: "stripe",
          legalName: `Fest ${name} SL`,
          streetAddress: "Calle 1, Madrid",
        },
        as,
      ),
      201,
    )
  ).id as string;
  await ok(
    call(
      "PUT",
      `/v1/payment-accounts/${accountId}/credentials`,
      { restrictedKey: "rk_live_abcd1234", webhookSecret: `whsec_${name}` },
      as,
    ),
  );
  const type = async (b: Body) =>
    (
      await ok(
        call(
          "POST",
          "/v1/ticket-types",
          { editionId, kind: "admission", status: "published", price: 0, ...b },
          as,
        ),
        201,
      )
    ).id as string;
  const adultId = await type({ name: { en: `Adult ${name}` }, scope: "session" });
  const passId = await type({
    name: { en: `Pass ${name}` },
    scope: "edition",
    booking: { ticketTypeIds: [adultId] },
  });
  const list = await ok(
    call(
      "POST",
      "/v1/price-lists",
      { editionId, name: `Standard ${name}`, prices: [{ ticketTypeId: adultId, price: 0 }] },
      as,
    ),
    201,
  );
  for (const sessionId of sessions) {
    await ok(
      call(
        "POST",
        "/v1/session-tickets",
        { editionId, sessionId, priceListId: list.id, capacity: 100 },
        as,
      ),
      201,
    );
  }
  await ok(
    call(
      "POST",
      "/v1/ticket-settings",
      { editionId, currency: "EUR", liveAccountId: accountId, salesOpen: true },
      as,
    ),
    201,
  );
  const base = { name, cookie, orgId, eventId, editionId };
  const o = await order(base, [
    { ticketTypeId: passId, quantity: 1 },
    { ticketTypeId: adultId, sessionId: sessions[1], quantity: 1 },
  ]);
  const pass = o.tickets[0]!;
  const booked = await ok(
    call("POST", `/v1/events/${eventId}/tickets/${pass.manage}/bookings`, {
      sessionId: sessions[0],
    }),
    201,
  );
  const device = await install(eventId);
  await ok(
    call("POST", `/v1/devices/${device.id}/orders`, { token: o.token }, { bearer: device.secret }),
  );
  const listId = (
    await ok(
      call(
        "POST",
        `/v1/checkin-lists?event=${eventId}`,
        { editionId, name: `Gate ${name}`, admits: "day", day: isoDay(now) },
        as,
      ),
      201,
    )
  ).id as string;
  return {
    ...base,
    sessions,
    adultId,
    passId,
    accountId,
    order: o,
    pass,
    bookingId: booked.pass.bookings[0].id as string,
    install: device,
    listId,
    scanner: await pair(base, `Door ${name}`),
    pairingId: (
      await ok(
        call(
          "POST",
          "/v1/checkin/pairings",
          { editionId, name: `Spare ${name}`, profile: "gate" },
          as,
        ),
        201,
      )
    ).id as string,
  };
}

let a1: World;
let a2: World;
let b1: World;

beforeAll(async () => {
  s = await sliceServer("iso-a", undefined, {
    config: {
      authSecret: "isolation-test-secret-isolation-test-secret-0123",
      forms: { powBits: 4 },
      push: { powBits: 4 },
      mail: { kind: "smtp", url: "smtp://localhost:2525", from: "tickets@example.test" },
      site: { url: "https://site.test" },
    },
    paymentProviders: { stripe },
    signInLimits: false,
  });
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  cookieA = s.cookie;
  orgA = s.orgId;
  cookieB = await s.signIn("iso-b@example.test");
  orgB = await s.createOrg(cookieB, "iso-b");
  a1 = await world("a1", cookieA, orgA);
  a2 = await world("a2", cookieA, orgA);
  b1 = await world("b1", cookieB, orgB);
});

afterAll(async () => {
  await owner?.end();
  await s?.close();
});

/** Every row of `orgId`'s orders, tickets and claims, to compare before and after. */
async function sales(orgId: string): Promise<string> {
  const r = await owner.query(
    `SELECT md5(coalesce(string_agg(x, '|' ORDER BY x), '')) AS digest FROM (
       SELECT 'o' || o::text AS x FROM orders o WHERE org_id = $1
       UNION ALL SELECT 'l' || l::text FROM order_lines l WHERE org_id = $1
       UNION ALL SELECT 't' || t::text FROM tickets t WHERE org_id = $1
       UNION ALL SELECT 'c' || c::text FROM device_tickets c WHERE org_id = $1
     ) rows`,
    [orgId],
  );
  return r.rows[0]!.digest as string;
}

const suspend = (orgId: string, on: boolean) =>
  owner.query(`UPDATE organizations SET suspended_at = ${on ? "now()" : "NULL"} WHERE id = $1`, [
    orgId,
  ]);

describe("a buyer's token", () => {
  interface Row {
    name: string;
    method: string;
    /** The path under `/v1/events/{event}` for world `w`'s order. */
    path: (w: World) => string;
    body?: (w: World) => unknown;
    /** What the route answers its own event. */
    own: number;
  }
  const details = (w: World) => ({
    email: `buyer@${w.name}.test`,
    name: `Buyer ${w.name}`,
    acceptTerms: true,
  });
  // The order's routes, then the ticket's, then the pass's; the last two change the pass.
  const ROWS: Row[] = [
    { name: "GET order", method: "GET", path: (w) => `/orders/${w.order.token}`, own: 200 },
    {
      name: "PATCH order",
      method: "PATCH",
      path: (w) => `/orders/${w.order.token}`,
      body: (w) => ({ holders: [{ ticketId: w.order.tickets[1]!.id, name: "Someone Else" }] }),
      own: 200,
    },
    { name: "DELETE order", method: "DELETE", path: (w) => `/orders/${w.order.token}`, own: 204 },
    {
      name: "POST order pay",
      method: "POST",
      path: (w) => `/orders/${w.order.token}/pay`,
      body: details,
      own: 200,
    },
    {
      name: "POST order confirm",
      method: "POST",
      path: (w) => `/orders/${w.order.token}/confirm`,
      own: 200,
    },
    {
      name: "GET order calendar",
      method: "GET",
      path: (w) => `/orders/${w.order.token}/calendar?session=${w.sessions[1]}`,
      own: 200,
    },
    { name: "GET ticket (view)", method: "GET", path: (w) => `/tickets/${w.pass.view}`, own: 200 },
    {
      name: "GET ticket (manage)",
      method: "GET",
      path: (w) => `/tickets/${w.pass.manage}`,
      own: 200,
    },
    {
      name: "PATCH ticket",
      method: "PATCH",
      path: (w) => `/tickets/${w.pass.manage}`,
      body: () => ({ holderName: "Someone Else" }),
      own: 200,
    },
    {
      name: "GET pass sessions",
      method: "GET",
      path: (w) => `/tickets/${w.pass.manage}/sessions`,
      own: 200,
    },
    {
      name: "POST pass booking",
      method: "POST",
      path: (w) => `/tickets/${w.pass.manage}/bookings`,
      body: (w) => ({ sessionId: w.sessions[2] }),
      own: 201,
    },
    {
      name: "DELETE pass booking",
      method: "DELETE",
      path: (w) => `/tickets/${w.pass.manage}/bookings/${w.bookingId}`,
      own: 200,
    },
  ];
  const send = (row: Row, through: World, of: World) =>
    call(row.method, `/v1/events/${through.eventId}${row.path(of)}`, row.body?.(of));

  it("covers every buyer route that takes a token", async () => {
    const res = await s.request("/v1/openapi.json");
    const paths = Object.entries(((await res.json()) as Body).paths as Body)
      .filter(([p]) => p.includes("{token}"))
      .flatMap(([p, item]) => Object.keys(item).map((m) => `${m.toUpperCase()} ${p}`));
    const shape = (r: Row) =>
      `${r.method} /events/{id}${r.path(a1).split("?")[0]}`
        .replace(a1.order.token, "{token}")
        .replace(a1.pass.view, "{token}")
        .replace(a1.pass.manage, "{token}")
        .replace(a1.bookingId, "{bookingId}");
    expect([...new Set(ROWS.map(shape))].sort()).toEqual(paths.sort());
  });

  it("opens nothing through another event, of its organization or of another", async () => {
    const before = [await sales(orgA), await sales(orgB)];
    for (const row of ROWS) {
      for (const [through, of] of [
        [a2, a1],
        [b1, a1],
        [a1, b1],
      ] as const) {
        const r = await send(row, through, of);
        const what = `${row.name}: ${of.name}'s through ${through.name}: ${r.text}`;
        expect(r.status, what).toBe(404);
        expect(r.body.error.code, what).toBe("order_not_found");
      }
    }
    expect([await sales(orgA), await sales(orgB)]).toEqual(before);
  });

  it("opens nothing once its links are revoked", async () => {
    const bump = (by: number) =>
      Promise.all(
        ["orders", "tickets"].map((t) =>
          owner.query(
            `UPDATE ${t} SET token_version = token_version + $2
             WHERE ${t === "orders" ? "id" : "order_id"} = $1`,
            [a1.order.id, by],
          ),
        ),
      );
    await bump(1);
    try {
      const before = await sales(orgA);
      for (const row of ROWS) {
        const r = await send(row, a1, a1);
        expect(r.status, `${row.name}: ${r.text}`).toBe(404);
        expect(r.body.error.code, row.name).toBe("order_not_found");
      }
      expect(await sales(orgA)).toBe(before);
    } finally {
      await bump(-1);
    }
  });

  it("answers 503 while its organization is suspended", async () => {
    await suspend(orgA, true);
    try {
      const before = await sales(orgA);
      for (const row of ROWS) {
        const r = await send(row, a1, a1);
        expect(r.status, `${row.name}: ${r.text}`).toBe(503);
        expect(r.body.error.code, row.name).toBe("organization_suspended");
      }
      expect(await sales(orgA)).toBe(before);
    } finally {
      await suspend(orgA, false);
    }
  });

  it("opens its own order through its own event", async () => {
    for (const row of ROWS) {
      const r = await send(row, a1, a1);
      expect(r.status, `${row.name}: ${r.text}`).toBe(row.own);
    }
  });
});

/** The operations of the document that declare `caller`, with their path templates. */
async function operations(caller: string) {
  const doc = (await (await s.request("/v1/openapi.json")).json()) as Body;
  return Object.entries(doc.paths as Record<string, Body>).flatMap(([path, item]) =>
    Object.entries(item)
      .filter(([, op]) => (op as Body)["x-odeon-access"]?.caller === caller)
      .map(([method]) => ({ method: method.toUpperCase(), path, name: "" }))
      .map((o) => ({ ...o, name: `${o.method} ${o.path}` })),
  );
}
const withBody = (method: string) => ["POST", "PUT", "PATCH"].includes(method);
const uuid = () => crypto.randomUUID();
/** `path` with `first` as its first parameter and a fresh uuid as every other. */
const fill = (path: string, first: string) => {
  let n = 0;
  return path.replaceAll(/\{[^}]+\}/g, () => (n++ === 0 ? first : uuid()));
};

describe("an app install's secret", () => {
  const as = (d: World["install"], method: string, path: string, body?: unknown) =>
    call(method, `/v1/devices/${d.id}${path}`, body, { bearer: d.secret });

  it("opens no other install, on any of an install's routes", async () => {
    const ops = await operations("device");
    expect(ops.length).toBeGreaterThanOrEqual(19);
    const neighbour = await install(a1.eventId);
    for (const o of ops) {
      for (const other of [neighbour, a2.install, b1.install]) {
        const r = await call(
          o.method,
          `/v1${fill(o.path, other.id)}`,
          withBody(o.method) ? {} : undefined,
          { bearer: a1.install.secret },
        );
        expect(r.status, `${o.name}: ${r.text}`).toBe(401);
        expect(r.body.error.code, o.name).toBe("device_unauthorized");
      }
    }
    // Its own it opens.
    expect((await as(a1.install, "GET", "")).status).toBe(200);
  });

  it("claims and reaches no order or ticket of another event, or one it did not claim", async () => {
    // An install of a1 that claimed nothing, against a1's order; a1's install against the others'.
    const unclaimed = await install(a1.eventId);
    const before = [await sales(orgA), await sales(orgB)];
    for (const [d, of, claims] of [
      [a1.install, a2, true],
      [a1.install, b1, true],
      [unclaimed, a1, false],
    ] as const) {
      const what = (r: Answer, name: string) => `${name}: ${of.name}'s: ${r.text}`;
      const refused = async (name: string, p: Promise<Answer>, code: string) => {
        const r = await p;
        expect(r.status, what(r, name)).toBe(404);
        expect(r.body.error.code, what(r, name)).toBe(code);
      };
      if (claims) {
        await refused(
          "claim an order",
          as(d, "POST", "/orders", { token: of.order.token }),
          "order_not_found",
        );
        await refused(
          "claim a ticket",
          as(d, "POST", "/tickets", { token: of.pass.manage }),
          "order_not_found",
        );
      }
      await refused(
        "a pass's sessions",
        as(d, "GET", `/tickets/${of.pass.id}/sessions`),
        "claim_not_found",
      );
      await refused(
        "book with a pass",
        as(d, "POST", `/tickets/${of.pass.id}/bookings`, { sessionId: of.sessions[2] }),
        "claim_not_found",
      );
      await refused(
        "cancel a booking",
        as(d, "DELETE", `/tickets/${of.pass.id}/bookings/${of.bookingId}`),
        "claim_not_found",
      );
      // Removing what it does not hold removes nothing.
      for (const path of [`/orders/${of.order.id}`, `/tickets/${of.pass.id}`]) {
        const r = await as(d, "DELETE", path);
        expect([204, 404], what(r, `DELETE ${path}`)).toContain(r.status);
      }
      const mine = await ok(as(d, "GET", "/tickets"));
      const shown = (mine.tickets as Body[]).map((t) => t.id as string);
      for (const t of of.order.tickets) expect(shown).not.toContain(t.id);
      expect(shown).not.toContain(of.bookingId);
    }
    expect([await sales(orgA), await sales(orgB)]).toEqual(before);
  });

  it("books and cancels nothing of another event with its own pass", async () => {
    const before = [await sales(orgA), await sales(orgB)];
    for (const of of [a2, b1]) {
      const book = await as(a1.install, "POST", `/tickets/${a1.pass.id}/bookings`, {
        sessionId: of.sessions[2],
      });
      expect(book.status, book.text).toBeGreaterThanOrEqual(400);
      expect(book.status, book.text).toBeLessThan(500);
      const cancel = await as(
        a1.install,
        "DELETE",
        `/tickets/${a1.pass.id}/bookings/${of.bookingId}`,
      );
      expect(cancel.status, cancel.text).toBe(404);
      expect(cancel.body.error.code).toBe("booking_not_found");
    }
    expect([await sales(orgA), await sales(orgB)]).toEqual(before);
  });

  it("answers 503 on every route while its organization is suspended", async () => {
    const ops = await operations("device");
    await suspend(orgA, true);
    try {
      for (const o of ops) {
        const r = await call(
          o.method,
          `/v1${fill(o.path, a1.install.id)}`,
          withBody(o.method) ? {} : undefined,
          { bearer: a1.install.secret },
        );
        expect(r.status, `${o.name}: ${r.text}`).toBe(503);
        expect(r.body.error.code, o.name).toBe("organization_suspended");
      }
    } finally {
      await suspend(orgA, false);
    }
  });
});

describe("a buyer's request", () => {
  async function hold(w: World, body: Body) {
    const c = await ok(call("GET", `/v1/events/${w.eventId}/orders/challenge`));
    return call("POST", `/v1/events/${w.eventId}/orders`, {
      basketId: key(),
      pow: await solveFormChallenge(c.challenge, c.bits),
      source: "web",
      ...body,
    });
  }
  const ordersOf = async (eventId: string) =>
    (await owner.query("SELECT count(*)::int AS n FROM orders WHERE event_id = $1", [eventId]))
      .rows[0]!.n as number;

  it("holds nothing of another event's catalog", async () => {
    const before = [await sales(orgA), await sales(orgB)];
    for (const of of [a2, b1]) {
      for (const lines of [
        [{ ticketTypeId: of.passId, quantity: 1 }],
        [{ ticketTypeId: of.adultId, sessionId: of.sessions[1], quantity: 1 }],
        [{ ticketTypeId: a1.adultId, sessionId: of.sessions[1], quantity: 1 }],
        [{ ticketTypeId: of.adultId, sessionId: a1.sessions[1], quantity: 1 }],
      ]) {
        const r = await hold(a1, { lines });
        expect(r.status, `${of.name}: ${r.text}`).toBeGreaterThanOrEqual(400);
        expect(r.status, `${of.name}: ${r.text}`).toBeLessThan(500);
      }
    }
    expect([await sales(orgA), await sales(orgB)]).toEqual(before);
  });

  it("replaces no held order of another event", async () => {
    for (const of of [a2, b1]) {
      const theirs = await ok(hold(of, { lines: [{ ticketTypeId: of.passId, quantity: 1 }] }), 201);
      const n = await ordersOf(of.eventId);
      const mine = await ok(
        hold(a1, {
          lines: [{ ticketTypeId: a1.passId, quantity: 1 }],
          replaceOrderToken: theirs.token,
        }),
        201,
      );
      const row = (
        await owner.query("SELECT state, replaced_by FROM orders WHERE id = $1", [theirs.id])
      ).rows[0] as Body;
      expect(row).toEqual({ state: "held", replaced_by: null });
      expect(await ordersOf(of.eventId)).toBe(n);
      for (const [w, o] of [
        [of, theirs],
        [a1, mine],
      ] as const) {
        expect((await call("DELETE", `/v1/events/${w.eventId}/orders/${o.token}`)).status).toBe(
          204,
        );
      }
    }
  });

  it("names no ticket, session or booking of another order", async () => {
    const before = [await sales(orgA), await sales(orgB)];
    const neighbour = await order(a1, [{ ticketTypeId: a1.passId, quantity: 1 }]);
    const after = await sales(orgA);
    const base = `/v1/events/${a1.eventId}`;
    for (const of of [
      { name: "a1 (another order)", pass: neighbour.tickets[0]!, sessions: [], bookingId: null },
      a2,
      b1,
    ]) {
      const holders = await call("PATCH", `${base}/orders/${a1.order.token}`, {
        holders: [{ ticketId: of.pass.id, name: "Mallory" }],
      });
      expect(holders.status, `${of.name}: ${holders.text}`).toBe(400);
      if (of.sessions.length) {
        const ics = await call(
          "GET",
          `${base}/orders/${a1.order.token}/calendar?session=${of.sessions[1]}`,
        );
        expect(ics.status, `${of.name}: ${ics.text}`).toBe(404);
        const book = await call("POST", `${base}/tickets/${a1.pass.manage}/bookings`, {
          sessionId: of.sessions[2],
        });
        expect(book.status, `${of.name}: ${book.text}`).toBeGreaterThanOrEqual(400);
        expect(book.status, `${of.name}: ${book.text}`).toBeLessThan(500);
      }
      if (of.bookingId) {
        const cancel = await call(
          "DELETE",
          `${base}/tickets/${a1.pass.manage}/bookings/${of.bookingId}`,
        );
        expect(cancel.status, `${of.name}: ${cancel.text}`).toBe(404);
        expect(cancel.body.error.code).toBe("booking_not_found");
      }
    }
    expect(before[1]).toBe(await sales(orgB));
    expect(await sales(orgA)).toBe(after);
  });
});

describe("a check-in device's token", () => {
  const nonce = () => randomBytes(16).toString("base64url");
  const as = (w: World, method: string, path: string, body?: unknown) =>
    call(method, `/v1/checkin/device${path}`, body, { bearer: w.scanner.token });
  const scans = async (orgId: string) =>
    (
      await owner.query(
        `SELECT md5(coalesce(string_agg(c::text, '|' ORDER BY c::text), '')) AS d
       FROM checkin_scans c WHERE org_id = $1`,
        [orgId],
      )
    ).rows[0]!.d as string;

  it("scans, searches and counts nothing of another edition", async () => {
    // The others' devices each admitted their own pass: scans this device must not undo.
    const theirs: Record<string, string> = {};
    for (const of of [a2, b1]) {
      theirs[of.name] = nonce();
      const r = await ok(
        as(of, "POST", "/scans", {
          secret: of.pass.secret,
          listId: of.listId,
          nonce: theirs[of.name],
        }),
      );
      expect(r, JSON.stringify(r)).toMatchObject({ outcome: "ok", recorded: true });
    }
    const before = [await scans(orgA), await scans(orgB)];
    for (const of of [a2, b1]) {
      const what = (r: Answer, name: string) => `${name}: ${of.name}'s: ${r.text}`;
      const refused = async (name: string, p: Promise<Answer>, code: string) => {
        const r = await p;
        expect(r.status, what(r, name)).toBe(404);
        expect(r.body.error.code, what(r, name)).toBe(code);
      };
      await refused(
        "scan on another edition's list",
        as(a1, "POST", "/scans", { secret: a1.pass.secret, listId: of.listId, nonce: nonce() }),
        "list_not_found",
      );
      await refused(
        "scan another edition's ticket by id",
        as(a1, "POST", "/scans", { ticketId: of.pass.id, listId: a1.listId, nonce: nonce() }),
        "ticket_not_found",
      );
      await refused(
        "search another edition's list",
        as(a1, "GET", `/search?list=${of.listId}&q=Buyer`),
        "list_not_found",
      );
      await refused(
        "count another edition's list",
        as(a1, "GET", `/lists/${of.listId}/counts`),
        "list_not_found",
      );
      // Another edition's QR code is no ticket here.
      const foreign = await ok(
        as(a1, "POST", "/scans", { secret: of.pass.secret, listId: a1.listId, nonce: nonce() }),
      );
      expect(foreign.outcome, JSON.stringify(foreign)).not.toBe("ok");
      expect(foreign.recorded).toBe(false);
      expect(foreign.ticket).toBeUndefined();
      // Another device's scan is not this one's to undo.
      const undo = await ok(as(a1, "POST", "/undo", { nonce: theirs[of.name] }));
      expect(undo.result, what({ status: 200, body: undo, text: "" }, "undo")).toBe("not_found");
      const at = new Date().toISOString();
      const up = await ok(
        as(a1, "POST", "/uploads", {
          items: [
            { kind: "scan", nonce: nonce(), listId: of.listId, secret: a1.pass.secret, at },
            { kind: "scan", nonce: nonce(), listId: a1.listId, secret: of.pass.secret, at },
            { kind: "undo", nonce: theirs[of.name], at },
          ],
        }),
      );
      expect((up.results as Body[]).map((r) => r.result)).toEqual([
        "unknown_list",
        "unknown_ticket",
        "not_found",
      ]);
    }
    expect([await scans(orgA), await scans(orgB)]).toEqual(before);
    // What it reads names nothing of the others.
    const texts = [
      (await as(a1, "GET", "")).text,
      (await as(a1, "GET", "/sync")).text,
      (await as(a1, "GET", `/search?list=${a1.listId}&q=Buyer`)).text,
    ].join("\n");
    expect(texts).toContain(a1.pass.id);
    for (const of of [a2, b1]) {
      for (const id of [of.pass.id, of.listId, of.editionId, of.order.id]) {
        expect(texts).not.toContain(id);
      }
    }
  });

  it("is refused on every route once revoked, and while its organization is suspended", async () => {
    const ops = await operations("scanner");
    expect(ops.length).toBeGreaterThanOrEqual(7);
    const send = (o: { method: string; path: string }, token: string) =>
      call(o.method, `/v1${fill(o.path, uuid())}`, withBody(o.method) ? {} : undefined, {
        bearer: token,
      });
    const gone = await pair(a1, "Lost");
    await ok(call("POST", `/v1/checkin/devices/${gone.id}/revoke`, undefined, { cookie: cookieA }));
    for (const o of ops) {
      const r = await send(o, gone.token);
      expect(r.status, `${o.name}: ${r.text}`).toBe(401);
      expect(r.body.error.code, o.name).toBe("device_revoked");
      // An app install's secret and a pairing code are not a device's token.
      for (const other of [a1.install.secret, "odeon_cd_" + "0".repeat(43)]) {
        expect((await send(o, other)).status, o.name).toBe(401);
      }
    }
    await suspend(orgA, true);
    try {
      for (const o of ops) {
        const r = await send(o, a1.scanner.token);
        expect(r.status, `${o.name}: ${r.text}`).toBe(503);
        expect(r.body.error.code, o.name).toBe("organization_suspended");
      }
    } finally {
      await suspend(orgA, false);
    }
  });
});

describe("a member of another organization", () => {
  /** Tables of an organization's rows that requests of another organization may not change. */
  async function tenant(orgId: string): Promise<Record<string, string>> {
    const tables = (
      await owner.query(
        `SELECT table_name FROM information_schema.columns
         WHERE table_schema = 'public' AND column_name = 'org_id'
           AND table_name NOT IN (${UNSTABLE.map((t) => `'${t}'`).join(", ")})
         ORDER BY table_name`,
      )
    ).rows.map((r) => r.table_name as string);
    const out: Record<string, string> = {};
    for (const t of tables) {
      const r = await owner.query(
        `SELECT md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) AS d
         FROM ${t} x WHERE org_id = $1`,
        [orgId],
      );
      out[t] = r.rows[0]!.d as string;
    }
    return out;
  }
  /** Rows the server writes on its own while the tests run. */
  const UNSTABLE = ["job_runs", "audit_log"];

  /** A row of organization A for the first parameter of each path that starts so. */
  async function rowsOfA(): Promise<Record<string, string>> {
    const known: Record<string, string> = {
      "/events/{id}": a1.eventId,
      "/editions/{id}": a1.editionId,
      "/sessions/{id}": a1.sessions[0]!,
      "/ticket-types/{id}": a1.passId,
      "/payment-accounts/{id}": a1.accountId,
      "/orders/{id}": a1.order.id,
      "/checkin-lists/{id}": a1.listId,
      "/checkin/lists/{id}": a1.listId,
      "/checkin/devices/{id}": a1.scanner.id,
      "/checkin/pairings/{id}": a1.pairingId,
    };
    const tables: Record<string, string> = {
      "/checkin/scans/{id}": "checkin_scans",
      "/glossary/{id}": "glossary_terms",
      "/page-blocks/{pageId}": "pages",
    };
    const ops = await operations("member");
    for (const o of ops) {
      const prefix = /^[^{]*\{[^}]+\}/.exec(o.path)?.[0];
      if (!prefix || known[prefix]) continue;
      const table = tables[prefix] ?? prefix.split("/")[1]!.replaceAll("-", "_");
      const exists = await owner.query(
        `SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1 AND column_name IN ('id', 'org_id')
         GROUP BY table_name HAVING count(*) = 2`,
        [table],
      );
      if (!exists.rowCount) continue;
      const row = await owner.query(`SELECT id::text FROM ${table} WHERE org_id = $1 LIMIT 1`, [
        orgA,
      ]);
      if (row.rowCount) known[prefix] = row.rows[0]!.id as string;
    }
    return known;
  }

  /** What only organization A's answers hold. */
  const marks = () => [
    a1.order.id,
    a1.pass.id,
    a1.sessions[0]!,
    a1.listId,
    a1.scanner.id,
    "buyer@a1.test",
    "Fest a1",
    "Film a1",
  ];
  const scope = () =>
    `event=${a1.eventId}&edition=${a1.editionId}&session=${a1.sessions[0]}&list=${a1.listId}` +
    `&ticket=${a1.pass.id}&order=${a1.order.id}`;

  beforeAll(async () => {
    // More of A to reach: content, a code, a scan.
    const as = { cookie: cookieA };
    const q = `?event=${a1.eventId}`;
    const made = async (path: string, body: Body) =>
      (await ok(call("POST", path, body, as), 201)).id as string;
    const place = await made(`/v1/places${q}`, { kind: "room", name: { en: "Room a1" } });
    await made("/v1/place-entries", { editionId: a1.editionId, placeId: place });
    const partner = await made(`/v1/partners${q}`, { name: { en: "Partner a1" } });
    await made("/v1/partner-entries", { editionId: a1.editionId, partnerId: partner });
    await made(`/v1/tags${q}`, { kind: "genre", name: { en: "Tag a1" } });
    await made(`/v1/categories${q}`, { name: { en: "Category a1" } });
    await made(`/v1/faqs${q}`, { question: { en: "Q a1" }, answer: { en: "A a1" } });
    await made(`/v1/pages${q}`, { title: { en: "Page a1" }, slug: { en: "page-a1" } });
    await made("/v1/maps", { editionId: a1.editionId, name: { en: "Map a1" }, basemap: "none" });
    await made(`/v1/glossary${q}`, { term: "a1", translations: {} });
    const person = await made(`/v1/participants${q}`, { kind: "person", name: { en: "Ana a1" } });
    await made("/v1/lineup-entries", { editionId: a1.editionId, participantId: person });
    await ok(
      call(
        "POST",
        "/v1/codes",
        {
          editionId: a1.editionId,
          code: "ISO-A1",
          effect: "percent",
          appliesTo: "allTypes",
          value: 50,
        },
        as,
      ),
      201,
    );
    await ok(call("POST", "/v1/checkin/admit", { listId: a1.listId, ticketId: a1.pass.id }, as));
  });

  it("reaches no row of this one by its id, on any member route", async () => {
    const known = await rowsOfA();
    const ops = (await operations("member")).filter((o) => o.path.includes("{"));
    const prefix = (path: string) => /^[^{]*\{[^}]+\}/.exec(path)![0];
    const unswept = [...new Set(ops.map((o) => prefix(o.path)).filter((p) => !known[p]))].sort();
    expect(unswept).toEqual(NOT_SWEPT);
    const before = await tenant(orgA);
    let swept = 0;
    for (const o of ops) {
      const id = known[prefix(o.path)];
      if (!id) continue;
      swept++;
      const r = await call(
        o.method,
        `/v1${fill(o.path, id)}?${scope()}`,
        withBody(o.method) ? {} : undefined,
        { cookie: cookieB },
      );
      const what = `${o.name}: ${r.status} ${r.text.slice(0, 300)}`;
      // A body the route refuses before it looks is refused too; nothing is served or changed.
      expect(withBody(o.method) ? [400, 404, 409, 422] : [404], what).toContain(r.status);
      for (const m of marks()) expect(r.text, what).not.toContain(m);
    }
    expect(swept).toBeGreaterThan(150);
    expect(await tenant(orgA)).toEqual(before);
  });

  it("lists nothing of this one, whatever its queries name", async () => {
    const ops = (await operations("member")).filter(
      (o) => o.method === "GET" && !o.path.includes("{"),
    );
    expect(ops.length).toBeGreaterThan(70);
    for (const o of ops) {
      const r = await call("GET", `/v1${o.path}?${scope()}`, undefined, { cookie: cookieB });
      const what = `${o.name}: ${r.status} ${r.text.slice(0, 300)}`;
      expect(r.status, what).toBeLessThan(500);
      for (const m of marks()) expect(r.text, what).not.toContain(m);
    }
    // The same queries, as a member of A, do name them.
    const own = await ok(
      call("GET", `/v1/orders?edition=${a1.editionId}`, undefined, { cookie: cookieA }),
    );
    expect(JSON.stringify(own)).toContain(a1.order.id);
  });
});

/**
 * The member routes whose first parameter names nothing organization A has in these worlds. Give
 * a world one and take its path out of here.
 */
const NOT_SWEPT = [
  "/activities/{id}",
  "/activity-entries/{id}",
  "/activity-types/{id}",
  "/app-blocks/{screenId}",
  "/app-identity/credentials/{kind}",
  "/app-screens/{screenId}",
  "/app-versions/{version}",
  "/articles/{id}",
  "/builds/{id}",
  "/collection-items/{id}",
  "/collections/{id}",
  "/files/{id}",
  "/form-settings/{id}",
  "/form-submissions/{id}",
  "/forms/{id}",
  "/imports/{id}",
  "/job-runs/{id}",
  "/map-features/{id}",
  "/media/{id}",
  "/promo-entries/{id}",
  "/promos/{id}",
  "/push-credentials/{platform}",
  "/push-notifications/{id}",
  "/seasons/{id}",
  "/site-versions/{version}",
  "/string-overrides/{catalog}",
  "/translations/imports/{id}",
];
