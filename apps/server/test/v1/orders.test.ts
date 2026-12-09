/**
 * Selling through /v1, on a fake Stripe (`fake-stripe.ts`): holds and stock (the last seat under
 * concurrency, partial stock, replacement, the basket id), the proof of work and the sender's
 * cap, paying (two-phase start, at most 3 starts, superseded checkouts), fulfilment by webhook and
 * on return (idempotent and concurrent), the sweeper and late payment, receipts numbered without
 * gaps, refunds and disputes the provider reports, tokens and the order and ticket pages, "find
 * my orders", test orders, free orders, suspended organizations (503 to buyers, money from Stripe
 * still recorded and refunded), the confirmation mail, and the hourly reconciliation.
 */
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import {
  forgetSoldOut,
  orderMail,
  orderPages,
  readMailIdentity,
  reconcileStock,
  redactTokens,
  refreshRecentSales,
  runAutomaticRefund,
  solveFormChallenge,
  sweepHolds,
} from "@openodeon/core";
import { withOrg } from "@openodeon/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ticketsConfirmationTask } from "../../src/jobs/index.ts";
import { ticketsReconcileTask } from "../../src/jobs/tasks/tickets.ts";
import type { MailMessage } from "../../src/mail.ts";
import { fakeStripe, fakeStripeApp } from "./fake-stripe.ts";
import { sliceServer, type SliceServer } from "./helpers.ts";

type Body = Record<string, any>;

const core = createRequire(new URL("../../../../packages/core/package.json", import.meta.url))(
  "@openodeon/core-node",
) as {
  parseTicketSecret(secret: string): string;
  verifyTicketSecret(secret: string, editionId: string, keys: string): boolean;
};

const SECRET = "orders-test-secret-orders-test-secret-0123456789";
const BITS = 4;
const WHSEC = "whsec_live_test_secret";
const WHSEC_TEST = "whsec_test_test_secret";

const stripe = fakeStripe();
const APP_WHSEC = "whsec_app_live_secret";
// The install's Stripe App takes live accounts only.
const stripeApp = fakeStripeApp({ live: APP_WHSEC });
let s: SliceServer;
let owner: pg.Pool;
let eventId: string;
let otherEventId: string;
let editionId: string;
let liveAccount: string;
let testAccount: string;
let adultId: string;
let passId: string;
let freeId: string;
let namedId: string;
let tinyId: string;
let dayId: string;
const sessions: string[] = [];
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

const basket = () => randomBytes(18).toString("base64url");
let ipSeq = 0;
const nextIp = () => `198.51.${100 + (++ipSeq % 100)}.${(ipSeq % 250) + 1}`;

async function pow(event = eventId): Promise<string> {
  const c = await ok(call("GET", `/v1/events/${event}/orders/challenge`, undefined, {}, undefined));
  return (await solveFormChallenge(c.challenge, c.bits))!;
}

interface HoldOptions {
  basketId?: string;
  ip?: string;
  replaceOrderToken?: string;
  test?: boolean;
  testKey?: string;
  event?: string;
  pow?: string | null;
  source?: "web" | "app" | "go";
}

async function hold(
  lines: { ticketTypeId: string; sessionId?: string; quantity: number }[],
  o: HoldOptions = {},
) {
  const event = o.event ?? eventId;
  const proof = o.pow === null ? "x" : (o.pow ?? (await pow(event)));
  return call(
    "POST",
    `/v1/events/${event}/orders`,
    {
      basketId: o.basketId ?? basket(),
      lines,
      pow: proof,
      source: o.source ?? "web",
      ...(o.replaceOrderToken ? { replaceOrderToken: o.replaceOrderToken } : {}),
      ...(o.test ? { test: true } : {}),
      ...(o.testKey ? { testKey: o.testKey } : {}),
    },
    { "x-forwarded-for": o.ip ?? nextIp() },
    undefined,
  );
}

/** Holds, retrying while admission control says busy. */
async function holdRetrying(
  lines: { ticketTypeId: string; sessionId?: string; quantity: number }[],
  o: HoldOptions = {},
) {
  for (;;) {
    const r = await hold(lines, o);
    if (r.status !== 429 || r.body.error?.code !== "sales_busy") return r;
    await new Promise((res) => setTimeout(res, 50));
  }
}

const details = (extra: Body = {}) => ({
  email: "buyer@example.test",
  name: "Ana Buyer",
  acceptTerms: true,
  ...extra,
});

const payOrder = (token: string, body: Body = details(), event = eventId) =>
  call("POST", `/v1/events/${event}/orders/${token}/pay`, body, {}, undefined);
const readOrder = (token: string, event = eventId) =>
  call("GET", `/v1/events/${event}/orders/${token}`, undefined, {}, undefined);

async function webhook(
  type: string,
  object: Record<string, unknown>,
  o: { id?: string; account?: string; secret?: string } = {},
) {
  const d = stripe.deliver(o.secret ?? WHSEC, type, object, o.id ? { id: o.id } : {});
  const res = await s.request(`/v1/webhooks/stripe/${o.account ?? liveAccount}`, {
    method: "POST",
    headers: d.headers,
    body: d.body,
  });
  return { status: res.status, body: (await res.json()) as Body };
}

const taken = async (poolId: string) =>
  (await owner.query("SELECT taken FROM allocations WHERE id = $1", [poolId])).rows[0]!
    .taken as number;
const orderRow = async (id: string) =>
  (await owner.query("SELECT * FROM orders WHERE id = $1", [id])).rows[0] as Body;
const lapse = (id: string) =>
  owner.query("UPDATE orders SET held_until = now() - interval '5 minutes' WHERE id = $1", [id]);
const jobsOf = async (task: string) =>
  (
    await owner.query(
      `SELECT j.payload FROM graphile_worker._private_jobs j
       JOIN graphile_worker._private_tasks t ON t.id = j.task_id WHERE t.identifier = $1`,
      [task],
    )
  ).rows.map((r) => (r.payload as Body).data as Body);
const payments = () => s.container.orders.payments;

/** A paid order: held, its checkout created, paid at Stripe, the webhook delivered. */
async function paidOrder(lines: { ticketTypeId: string; sessionId?: string; quantity: number }[]) {
  const held = await ok(holdRetrying(lines), 201);
  const holders = (held.lines as Body[]).map((l) => ({
    lineId: l.id,
    names: Array.from({ length: l.quantity }, (_, i) => `Holder ${i + 1}`),
  }));
  const started = await ok(payOrder(held.token, details({ answers: { diet: "veggie" }, holders })));
  const sid = new URL(started.url).pathname.slice(1);
  stripe.pay(sid);
  expect((await webhook("checkout.session.completed", stripe.object(sid))).status).toBe(200);
  return { ...held, sessionId: sid } as Body;
}

beforeAll(async () => {
  s = await sliceServer("orders-org", undefined, {
    config: {
      authSecret: SECRET,
      forms: { powBits: BITS },
      mail: { kind: "smtp", url: "smtp://localhost:2525", from: "tickets@example.test" },
      site: { url: "https://site.test" },
    },
    paymentProviders: { stripe, stripeApp },
    signInLimits: false,
  });
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  const event = await ok(
    call("POST", "/v1/events", {
      name: { en: "Fest" },
      slug: "orders-fest",
      perpetual: false,
      locales: { defaultLocale: "en", enabledLocales: ["en"] },
    }),
    201,
  );
  eventId = event.id;
  otherEventId = (
    await ok(
      call("POST", "/v1/events", {
        name: { en: "Other" },
        slug: "other-fest",
        perpetual: false,
        locales: { defaultLocale: "en", enabledLocales: ["en"] },
      }),
      201,
    )
  ).id;
  editionId = (
    await ok(
      call("POST", `/v1/editions?event=${eventId}`, {
        name: { en: "2099" },
        timeZone: "Europe/Madrid",
        startsOn: "2099-07-08",
        endsOn: "2099-07-11",
      }),
      201,
    )
  ).id;
  for (let i = 0; i < 4; i++) {
    const session = await ok(
      call("POST", "/v1/sessions", {
        editionId,
        label: { en: `Film ${i + 1}` },
        startsAt: `2099-07-0${8 + (i % 2)}T20:00:00Z`,
        endsAt: `2099-07-0${8 + (i % 2)}T22:00:00Z`,
        status: "published",
      }),
      201,
    );
    sessions.push(session.id);
  }
  const account = (mode: "live" | "test") =>
    ok(
      call("POST", "/v1/payment-accounts", {
        name: `Stripe ${mode}`,
        mode,
        provider: "stripe",
        legalName: "Fest SL",
        streetAddress: "Calle 1, Madrid",
        taxId: "ESB12345678",
      }),
      201,
    );
  liveAccount = (await account("live")).id;
  testAccount = (await account("test")).id;
  await ok(
    call("PUT", `/v1/payment-accounts/${liveAccount}/credentials`, {
      restrictedKey: "rk_live_abcd1234",
      webhookSecret: WHSEC,
    }),
  );
  await ok(
    call("PUT", `/v1/payment-accounts/${testAccount}/credentials`, {
      restrictedKey: "rk_test_abcd1234",
      webhookSecret: WHSEC_TEST,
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
  adultId = await type({ name: { en: "Adult" }, scope: "session", price: 1200, taxRate: 10 });
  passId = await type({ name: { en: "Pass" }, scope: "edition", price: 5000, taxRate: 21 });
  freeId = await type({ name: { en: "Guest" }, scope: "edition", price: 0 });
  namedId = await type({
    name: { en: "Named pass" },
    scope: "edition",
    price: 3000,
    personalized: true,
  });
  tinyId = await type({ name: { en: "Tiny" }, scope: "edition", price: 20 });
  dayId = await type({
    name: { en: "Friday" },
    scope: "days",
    days: ["2099-07-09", "2099-07-11"],
    price: 2500,
  });
  const list = await ok(
    call("POST", "/v1/price-lists", {
      editionId,
      name: "Standard",
      prices: [{ ticketTypeId: adultId, price: 1200 }],
    }),
    201,
  );
  for (const [i, sid] of sessions.entries()) {
    const sales = await ok(
      call("POST", "/v1/session-tickets", {
        editionId,
        sessionId: sid,
        priceListId: list.id,
        capacity: [3, 2, 100, 100][i],
      }),
      201,
    );
    pools[sid] = sales.allocationId;
  }
  pools.pass = (
    await ok(
      call("POST", "/v1/allocations", { editionId, size: 200, ticketTypeIds: [passId, namedId] }),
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
      questions: [
        {
          key: "diet",
          type: "select",
          label: { en: "Diet" },
          required: true,
          options: [
            { value: "any", label: { en: "Any" } },
            { value: "veggie", label: { en: "Veggie" } },
          ],
        },
      ],
    }),
    201,
  );
});

afterAll(async () => {
  await owner?.end();
  await s?.close();
});

const answers = { diet: "veggie" };
const pay = (token: string) => payOrder(token, details({ answers }));

describe("holding", () => {
  it("takes stock, answers the held order with its token, and shows a full pool in checkout", async () => {
    const pool = pools[sessions[1]!]!;
    const held = await ok(
      hold([{ ticketTypeId: adultId, sessionId: sessions[1], quantity: 2 }]),
      201,
    );
    expect(held).toMatchObject({
      state: "held",
      test: false,
      currency: "EUR",
      total: 2400,
      missing: [],
      lines: [
        { ticketTypeId: adultId, sessionId: sessions[1], quantity: 2, price: 1200, tax: 109 },
      ],
    });
    expect(held.code).toMatch(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/);
    expect(held.token).toMatch(new RegExp(`^${held.id}\\.[A-Za-z0-9_-]{22}$`));
    expect(Date.parse(held.heldUntil) - Date.now()).toBeGreaterThan(9 * 60_000);
    expect(await taken(pool)).toBe(2);
    const a = await ok(call("GET", `/v1/events/${eventId}/availability`, undefined, {}, undefined));
    expect(a.sessions[sessions[1]!].availability).toBe("inCheckout");
    // Given up: the stock goes back.
    expect(
      (await call("DELETE", `/v1/events/${eventId}/orders/${held.token}`, undefined, {}, undefined))
        .status,
    ).toBe(204);
    expect(await taken(pool)).toBe(0);
    expect((await orderRow(held.id)).state).toBe("expired");
  });

  it("answers a repeated basket id with the order it made, taking nothing again", async () => {
    const id = basket();
    const lines = [{ ticketTypeId: passId, quantity: 1 }];
    const before = await taken(pools.pass!);
    const first = await ok(hold(lines, { basketId: id }), 201);
    const again = await ok(hold(lines, { basketId: id, pow: null }), 201);
    expect(again.id).toBe(first.id);
    expect(again.token).toBe(first.token);
    expect(await taken(pools.pass!)).toBe(before + 1);
    // Two at once: one order.
    const id2 = basket();
    const both = await Promise.all([
      hold(lines, { basketId: id2 }),
      hold(lines, { basketId: id2 }),
    ]);
    expect(both.map((r) => r.status)).toEqual([201, 201]);
    expect(both[0]!.body.id).toBe(both[1]!.body.id);
    expect(await taken(pools.pass!)).toBe(before + 2);
  });

  it("asks a proof of work, spent once by the order it made", async () => {
    const lines = [{ ticketTypeId: passId, quantity: 1 }];
    expect((await fails(hold(lines, { pow: null }), 422)).code).toBe("challenge_invalid");
    const proof = await pow();
    await ok(hold(lines, { pow: proof }), 201);
    expect((await fails(hold(lines, { pow: proof }), 422)).code).toBe("challenge_invalid");
    // Another event's challenge is not this event's.
    expect((await fails(hold(lines, { pow: await pow(otherEventId) }), 422)).code).toBe(
      "challenge_invalid",
    );
  });

  it("never sells the last seat twice, and frees every seat when the holds lapse", async () => {
    const sid = sessions[0]!;
    const pool = pools[sid]!;
    const results = await Promise.all(
      Array.from({ length: 12 }, () =>
        holdRetrying([{ ticketTypeId: adultId, sessionId: sid, quantity: 1 }]),
      ),
    );
    const won = results.filter((r) => r.status === 201);
    expect(won).toHaveLength(3);
    for (const r of results.filter((x) => x.status !== 201)) {
      expect(r.status).toBe(409);
      expect(r.body.error).toMatchObject({ code: "sold_out", lines: [{ index: 0, available: 0 }] });
    }
    expect(await taken(pool)).toBe(3);
    for (const r of won) await lapse(r.body.id);
    const swept = await sweepHolds(payments());
    expect(swept.expired).toBeGreaterThanOrEqual(3);
    expect(await taken(pool)).toBe(0);
    for (const r of won) expect((await orderRow(r.body.id)).state).toBe("expired");
  });

  it("holds the lines that have stock and names those that have none, never cutting one short", async () => {
    const full = sessions[1]!;
    const blocker = await ok(hold([{ ticketTypeId: adultId, sessionId: full, quantity: 2 }]), 201);
    const partial = await ok(
      hold([
        { ticketTypeId: adultId, sessionId: full, quantity: 1 },
        { ticketTypeId: adultId, sessionId: sessions[2], quantity: 2 },
      ]),
      201,
    );
    expect(partial.missing).toEqual([{ index: 0, available: 0 }]);
    expect(partial.lines).toHaveLength(1);
    expect(partial.total).toBe(2400);
    // One seat left of two asked: refused, with what is left.
    await call("DELETE", `/v1/events/${eventId}/orders/${blocker.token}`, undefined, {}, undefined);
    const one = await ok(hold([{ ticketTypeId: adultId, sessionId: full, quantity: 1 }]), 201);
    const short = await fails(hold([{ ticketTypeId: adultId, sessionId: full, quantity: 2 }]), 409);
    expect(short).toEqual({ code: "stock_short", lines: [{ index: 0, available: 1 }] });
    // What is left is held at once: a pool short of two is not taken for sold out.
    const rest = await ok(hold([{ ticketTypeId: adultId, sessionId: full, quantity: 1 }]), 201);
    for (const o of [one, partial, rest]) {
      await call("DELETE", `/v1/events/${eventId}/orders/${o.token}`, undefined, {}, undefined);
    }
  });

  it("replaces the buyer's own hold in one transaction, the same seats included", async () => {
    const sid = sessions[1]!;
    const first = await ok(hold([{ ticketTypeId: adultId, sessionId: sid, quantity: 2 }]), 201);
    // Without replacing, the room is full.
    expect(
      (await fails(hold([{ ticketTypeId: adultId, sessionId: sid, quantity: 2 }]), 409)).code,
    ).toBe("sold_out");
    const second = await ok(
      hold([{ ticketTypeId: adultId, sessionId: sid, quantity: 2 }], {
        replaceOrderToken: first.token,
      }),
      201,
    );
    expect(await taken(pools[sid]!)).toBe(2);
    expect(await orderRow(first.id)).toMatchObject({ state: "expired", replaced_by: second.id });
    // Two replacements of one order at once: one wins, nothing deadlocks or oversells.
    const racing = await Promise.all([
      holdRetrying([{ ticketTypeId: adultId, sessionId: sid, quantity: 2 }], {
        replaceOrderToken: second.token,
      }),
      holdRetrying([{ ticketTypeId: adultId, sessionId: sid, quantity: 2 }], {
        replaceOrderToken: second.token,
      }),
    ]);
    expect(racing.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await taken(pools[sid]!)).toBe(2);
    const winner = racing.find((r) => r.status === 201)!.body;
    await call("DELETE", `/v1/events/${eventId}/orders/${winner.token}`, undefined, {}, undefined);
    expect(await taken(pools[sid]!)).toBe(0);
  });

  it("checks the catalog: the session, the scope, the minimum charge, the sender's cap", async () => {
    expect((await fails(hold([{ ticketTypeId: adultId, quantity: 1 }]), 400)).field).toBe(
      "lines.0.sessionId",
    );
    expect((await fails(hold([{ ticketTypeId: tinyId, quantity: 1 }]), 422)).code).toBe(
      "total_below_minimum",
    );
    const ip = "203.0.113.77";
    await ok(hold([{ ticketTypeId: passId, quantity: 30 }], { ip }), 201);
    expect((await fails(hold([{ ticketTypeId: passId, quantity: 20 }], { ip }), 429)).code).toBe(
      "too_many_held",
    );
    // Days need an edition with dates.
    const venue = await ok(
      call("POST", "/v1/events", {
        name: { en: "Venue" },
        slug: "venue",
        perpetual: true,
        edition: { timeZone: "UTC" },
        locales: { defaultLocale: "en", enabledLocales: ["en"] },
      }),
      201,
    );
    const dateless = { id: venue.resolvedEditionId as string };
    const refused = await fails(
      call("POST", "/v1/ticket-types", {
        editionId: dateless.id,
        kind: "admission",
        name: { en: "Day" },
        scope: "days",
        days: ["2099-01-01"],
        price: 100,
      }),
      422,
    );
    expect(refused).toMatchObject({ code: "edition_dates_required", field: "days" });
    const outside = await fails(
      call("POST", "/v1/ticket-types", {
        editionId,
        kind: "admission",
        name: { en: "Day" },
        scope: "days",
        days: ["2099-07-20"],
        price: 100,
      }),
      422,
    );
    expect(outside.code).toBe("ticket_days_outside_edition");
  });

  it("refuses a day ticket once its last day is over, and before that once an earlier window ends", async () => {
    const make = async (body: Body) =>
      (
        await ok(
          call("POST", "/v1/ticket-types", {
            editionId,
            kind: "admission",
            status: "published",
            name: { en: "Day" },
            scope: "days",
            days: ["2099-07-08", "2099-07-09"],
            price: 2500,
            ...body,
          }),
          201,
        )
      ).id as string;
    const over = await make({});
    // Its days as if they had gone by: the server takes no day outside the edition.
    await owner.query("UPDATE ticket_types SET days = '{2020-07-08,2020-07-09}' WHERE id = $1", [
      over,
    ]);
    expect(await fails(hold([{ ticketTypeId: over, quantity: 1 }]), 409)).toMatchObject({
      code: "sale_ended",
      index: 0,
    });
    const windowed = await make({ saleUntil: "2020-01-01T00:00:00Z" });
    expect((await fails(hold([{ ticketTypeId: windowed, quantity: 1 }]), 409)).code).toBe(
      "sale_ended",
    );
    for (const id of [over, windowed]) await ok(call("DELETE", `/v1/ticket-types/${id}`), 204);
  });
});

describe("paying", () => {
  it("starts a checkout in two phases, pays it by webhook, and issues signed tickets", async () => {
    const held = await ok(
      hold([
        { ticketTypeId: adultId, sessionId: sessions[2], quantity: 2 },
        { ticketTypeId: dayId, quantity: 1 },
      ]),
      201,
    );
    // The buyer's questions and details are checked first.
    const bad = await fails(payOrder(held.token, details()), 422);
    expect(bad).toMatchObject({
      code: "invalid_details",
      fields: [{ key: "diet", code: "required" }],
    });
    const started = await ok(pay(held.token));
    expect(started.state).toBe("held");
    const sid = new URL(started.url).pathname.slice(1);
    const session = stripe.sessions.get(sid)!;
    expect(session.input).toMatchObject({
      orderId: held.id,
      amount: 4900,
      currency: "EUR",
      email: "buyer@example.test",
      successUrl: `https://site.test/order/${eventId}/${held.token}`,
      cancelUrl: `https://site.test/tickets/${eventId}`,
    });
    expect(session.input.idempotencyKey).toBe(`checkout:${held.id}:${session.metadata.attemptId}`);
    expect(session.input.expiresAt * 1000 - Date.now()).toBeGreaterThan(30 * 60_000);
    const row = await orderRow(held.id);
    expect(Date.parse(row.held_until) - Date.now()).toBeGreaterThan(29 * 60_000);
    expect(row).toMatchObject({ email: "buyer@example.test", name: "Ana Buyer", answers });

    stripe.pay(sid);
    const before = stripe.calls.length;
    expect((await webhook("checkout.session.completed", stripe.object(sid))).status).toBe(200);
    expect(stripe.calls.slice(before).map((c) => c.method)).toEqual(["fetchPayment"]);
    const view = await ok(readOrder(held.token));
    expect(view).toMatchObject({ state: "paid", paymentStatus: "paid", settling: false });
    expect(view.tickets).toHaveLength(3);
    expect(view.receipt).toMatchObject({
      number: 1,
      total: 4900,
      currency: "EUR",
      seller: { legalName: "Fest SL", streetAddress: "Calle 1, Madrid", taxId: "ESB12345678" },
    });
    const keys = (
      await owner.query("SELECT kid, public_key FROM edition_signing_keys WHERE edition_id = $1", [
        editionId,
      ])
    ).rows.map((k) => ({ kid: k.kid, publicKey: k.public_key }));
    expect(keys).toHaveLength(1);
    const parsed = view.tickets.map((t: Body) => JSON.parse(core.parseTicketSecret(t.secret)));
    for (const t of view.tickets) {
      expect(core.verifyTicketSecret(t.secret, editionId, JSON.stringify(keys))).toBe(true);
    }
    const shortIds = (
      await owner.query("SELECT short_id FROM sessions WHERE id = $1", [sessions[2]])
    ).rows[0]!.short_id;
    expect(parsed[0].scope).toEqual({ kind: "session", sessionShortId: Number(shortIds) });
    // Friday and Sunday: days 1 and 3 of the edition, a mask from the first.
    expect(parsed[2].scope).toEqual({ kind: "days", editionDayOffset: 1, dayMask: 0b101 });
    expect(parsed.every((p: Body) => !p.test)).toBe(true);
    // The ledger has a row per ticket; the confirmation mail is a job.
    const ledger = (
      await owner.query("SELECT kind, amount, tax FROM ticket_ledger WHERE order_id = $1", [
        held.id,
      ])
    ).rows;
    expect(ledger.map((l) => l.kind)).toEqual(["sold", "sold", "sold"]);
    expect((await jobsOf("tickets.confirmation")).some((p) => p.orderId === held.id)).toBe(true);

    // The same event again, and another event of the same session: nothing changes.
    const n = stripe.calls.length;
    const id = "evt_repeat_1";
    expect((await webhook("checkout.session.completed", stripe.object(sid), { id })).status).toBe(
      200,
    );
    expect((await webhook("checkout.session.completed", stripe.object(sid), { id })).status).toBe(
      200,
    );
    expect(stripe.calls.length).toBe(n + 1);
    const again = await ok(readOrder(held.token));
    expect(again.tickets.map((t: Body) => t.id)).toEqual(view.tickets.map((t: Body) => t.id));
  });

  it("settles the same checkout from the webhook and the return page at once, once", async () => {
    const held = await ok(hold([{ ticketTypeId: passId, quantity: 2 }]), 201);
    const started = await ok(pay(held.token));
    const sid = new URL(started.url).pathname.slice(1);
    stripe.pay(sid);
    await Promise.all([
      webhook("checkout.session.completed", stripe.object(sid)),
      call("POST", `/v1/events/${eventId}/orders/${held.token}/confirm`, undefined, {}, undefined),
      webhook("checkout.session.completed", stripe.object(sid)),
      call("POST", `/v1/events/${eventId}/orders/${held.token}/confirm`, undefined, {}, undefined),
    ]);
    const count = (
      await owner.query("SELECT count(*)::int AS n FROM tickets WHERE order_id = $1", [held.id])
    ).rows[0]!.n;
    expect(count).toBe(2);
    expect((await orderRow(held.id)).receipt_number).not.toBeNull();
  });

  it("numbers receipts without a gap, and gives a free order none", async () => {
    const paid = await Promise.all(
      Array.from({ length: 5 }, () => paidOrder([{ ticketTypeId: passId, quantity: 1 }])),
    );
    const numbers = (
      await owner.query(
        "SELECT receipt_number::int AS n FROM orders WHERE receipt_number IS NOT NULL ORDER BY 1",
      )
    ).rows.map((r) => r.n as number);
    expect(numbers).toEqual(Array.from({ length: numbers.length }, (_, i) => i + 1));
    expect(paid).toHaveLength(5);
    const free = await ok(hold([{ ticketTypeId: freeId, quantity: 2 }]), 201);
    const n = stripe.calls.length;
    expect(await ok(pay(free.token))).toEqual({ state: "paid" });
    expect(stripe.calls.length).toBe(n);
    const row = await orderRow(free.id);
    expect(row).toMatchObject({ state: "paid", receipt_number: null });
    expect((await ok(readOrder(free.token))).receipt).toMatchObject({ total: 0 });
  });

  it("expires the open checkout before a new one, never lets a superseded one free stock, and stops at 3 starts", async () => {
    const pool = pools[sessions[3]!]!;
    const held = await ok(
      hold([{ ticketTypeId: adultId, sessionId: sessions[3], quantity: 1 }]),
      201,
    );
    const first = new URL((await ok(pay(held.token))).url).pathname.slice(1);
    const second = new URL((await ok(pay(held.token))).url).pathname.slice(1);
    expect(stripe.sessions.get(first)!.status).toBe("expired");
    expect(first).not.toBe(second);
    // The first one's expiry arrives: the order keeps its stock.
    expect((await webhook("checkout.session.expired", stripe.object(first))).status).toBe(200);
    expect((await orderRow(held.id)).state).toBe("held");
    expect(await taken(pool)).toBe(1);
    await ok(pay(held.token));
    expect((await fails(pay(held.token), 409)).code).toBe("payment_attempts_exhausted");
    // The current one's expiry frees it.
    const current = (
      await owner.query(
        "SELECT checkout_session_id FROM payment_attempts WHERE order_id = $1 ORDER BY number DESC LIMIT 1",
        [held.id],
      )
    ).rows[0]!.checkout_session_id as string;
    await stripe.expirePayment({ apiKey: "", webhookSecret: "" }, current, "x");
    expect((await webhook("checkout.session.expired", stripe.object(current))).status).toBe(200);
    expect((await orderRow(held.id)).state).toBe("expired");
    expect(await taken(pool)).toBe(0);
  });

  it("answers 200 without calling Stripe for an event of no order, and refuses a bad signature", async () => {
    const n = stripe.calls.length;
    const stranger = {
      id: "cs_unknown",
      object: "checkout.session",
      status: "complete",
      payment_status: "paid",
      metadata: { orderId: "00000000-0000-4000-8000-000000000000" },
    };
    expect((await webhook("checkout.session.completed", stranger)).status).toBe(200);
    expect(stripe.calls.length).toBe(n);
    const bad = await webhook("checkout.session.completed", stranger, { secret: "whsec_other" });
    expect(bad).toEqual({ status: 400, body: { error: { code: "invalid_signature" } } });
    // An order of the live account is no order of the test account's webhook.
    const held = await ok(hold([{ ticketTypeId: passId, quantity: 1 }]), 201);
    const sid = new URL((await ok(pay(held.token))).url).pathname.slice(1);
    stripe.pay(sid);
    const m = stripe.calls.length;
    const wrong = await webhook("checkout.session.completed", stripe.object(sid), {
      account: testAccount,
      secret: WHSEC_TEST,
    });
    expect(wrong.status).toBe(200);
    expect(stripe.calls.length).toBe(m);
    expect((await orderRow(held.id)).state).toBe("held");
  });

  it("answers a refund of a charge of no order with 200, calling Stripe zero times", async () => {
    const n = stripe.calls.length;
    const before = (await owner.query("SELECT count(*)::int AS n FROM order_refunds")).rows[0]!.n;
    for (const [type, object] of [
      ["charge.refunded", { id: "ch_nobody", object: "charge", payment_intent: "pi_nobody" }],
      [
        "refund.updated",
        {
          id: "re_nobody",
          object: "refund",
          charge: "ch_nobody",
          metadata: { orderId: "00000000-0000-4000-8000-000000000000" },
        },
      ],
    ] as const) {
      expect((await webhook(type, object)).status).toBe(200);
    }
    expect(stripe.calls.length).toBe(n);
    expect((await owner.query("SELECT count(*)::int AS n FROM order_refunds")).rows[0]!.n).toBe(
      before,
    );
  });

  it("keeps the stock of a payment that confirms later, and frees it when it fails", async () => {
    const pool = pools[sessions[3]!]!;
    const before = await taken(pool);
    const held = await ok(
      hold([{ ticketTypeId: adultId, sessionId: sessions[3], quantity: 2 }]),
      201,
    );
    const sid = new URL((await ok(pay(held.token))).url).pathname.slice(1);
    stripe.pay(sid, { delayed: true });
    await webhook("checkout.session.completed", stripe.object(sid));
    expect((await orderRow(held.id)).state).toBe("pending");
    expect(await taken(pool)).toBe(before + 2);
    await webhook("checkout.session.async_payment_failed", stripe.object(sid));
    expect((await orderRow(held.id)).state).toBe("expired");
    expect(await taken(pool)).toBe(before);
  });
});

describe("the sweeper and late payment", () => {
  it("skips a young start and a payment still running, expires an open checkout at Stripe first, and settles a paid one", async () => {
    const pool = pools[sessions[3]!]!;
    const mk = async () =>
      ok(hold([{ ticketTypeId: adultId, sessionId: sessions[3], quantity: 1 }]), 201);
    const young = await mk();
    await owner.query(
      "INSERT INTO payment_attempts (org_id, order_id, number, state) VALUES ($1, $2, 1, 'creating')",
      [s.orgId, young.id],
    );
    const running = await mk();
    const runningSid = new URL((await ok(pay(running.token))).url).pathname.slice(1);
    stripe.sessions.get(runningSid)!.intentStatus = "requires_action";
    const open = await mk();
    const openSid = new URL((await ok(pay(open.token))).url).pathname.slice(1);
    const paid = await mk();
    const paidSid = new URL((await ok(pay(paid.token))).url).pathname.slice(1);
    stripe.pay(paidSid);
    for (const o of [young, running, open, paid]) await lapse(o.id);
    const before = await taken(pool);
    await sweepHolds(payments());
    expect((await orderRow(young.id)).state).toBe("held");
    expect((await orderRow(running.id)).state).toBe("held");
    expect(stripe.sessions.get(openSid)!.status).toBe("expired");
    expect((await orderRow(open.id)).state).toBe("expired");
    expect((await orderRow(paid.id)).state).toBe("paid");
    expect(await taken(pool)).toBe(before - 1);
    stripe.sessions.get(runningSid)!.intentStatus = "requires_payment_method";
    await owner.query("DELETE FROM payment_attempts WHERE order_id = $1", [young.id]);
    await owner.query("UPDATE orders SET payment_starts = 0 WHERE id = $1", [young.id]);
    await sweepHolds(payments());
    expect((await orderRow(young.id)).state).toBe("expired");
    expect((await orderRow(running.id)).state).toBe("expired");
  });

  it("goes on to the other holds when a provider does not answer for the oldest", async () => {
    await sweepHolds(payments());
    const mk = async () =>
      ok(hold([{ ticketTypeId: adultId, sessionId: sessions[3], quantity: 1 }]), 201);
    const stuck = [await mk(), await mk()];
    for (const o of stuck) {
      await ok(pay(o.token));
      await owner.query(
        "UPDATE orders SET held_until = now() - interval '10 minutes' WHERE id = $1",
        [o.id],
      );
    }
    const plain = await mk();
    await lapse(plain.id);
    stripe.failing.add("fetchPayment");
    try {
      // A run that looks at two takes the two oldest, and can end neither.
      expect(await sweepHolds(payments(), 2)).toMatchObject({ expired: 0, skipped: 2 });
      expect((await orderRow(plain.id)).state).toBe("held");
      // The next takes the one it has not looked at, then one of those it left.
      expect(await sweepHolds(payments(), 2)).toMatchObject({ expired: 1, skipped: 1 });
      expect((await orderRow(plain.id)).state).toBe("expired");
      for (const o of stuck) expect((await orderRow(o.id)).state).toBe("held");
    } finally {
      stripe.failing.delete("fetchPayment");
    }
    // Once the provider answers, they end.
    await sweepHolds(payments());
    for (const o of stuck) expect((await orderRow(o.id)).state).toBe("expired");
  });

  it("takes the stock again for money that came late, and refunds it when none is left", async () => {
    const sid = sessions[1]!;
    const late = await ok(hold([{ ticketTypeId: adultId, sessionId: sid, quantity: 2 }]), 201);
    const lateSid = new URL((await ok(pay(late.token))).url).pathname.slice(1);
    await owner.query("UPDATE orders SET state = 'expired', held_until = NULL WHERE id = $1", [
      late.id,
    ]);
    await owner.query("UPDATE allocations SET taken = taken - 2 WHERE id = $1", [pools[sid]]);
    stripe.pay(lateSid);
    await webhook("checkout.session.completed", stripe.object(lateSid));
    expect((await orderRow(late.id)).state).toBe("paid");
    expect(await taken(pools[sid]!)).toBe(2);

    // The room is full now: the next late payment is refunded and the buyer mailed.
    const other = await ok(
      hold([{ ticketTypeId: adultId, sessionId: sessions[2], quantity: 1 }]),
      201,
    );
    const otherSid = new URL((await ok(pay(other.token))).url).pathname.slice(1);
    // Its stock went to someone else meanwhile.
    await owner.query("UPDATE orders SET state = 'expired', held_until = NULL WHERE id = $1", [
      other.id,
    ]);
    await owner.query("UPDATE allocations SET size = taken - 1 WHERE id = $1", [
      pools[sessions[2]!],
    ]);
    stripe.pay(otherSid);
    await webhook("checkout.session.completed", stripe.object(otherSid));
    await owner.query("UPDATE allocations SET size = 100, taken = taken - 1 WHERE id = $1", [
      pools[sessions[2]!],
    ]);
    // Staff's change of size through the API forgets the pool's sold-out mark; this one did not.
    forgetSoldOut([pools[sessions[2]!]!]);
    expect((await orderRow(other.id)).state).toBe("expired");
    const refunds = (
      await owner.query("SELECT * FROM order_refunds WHERE order_id = $1", [other.id])
    ).rows;
    expect(refunds).toMatchObject([
      { state: "pending", source: "automatic", reason: "late_payment", amount: 1200 },
    ]);
    const job = (await jobsOf("tickets.refund")).find((p) => p.refundId === refunds[0]!.id);
    expect(job).toBeDefined();
    const mailed: string[] = [];
    const done = await runAutomaticRefund(payments(), s.orgId, refunds[0]!.id, async (_tx, r) => {
      mailed.push(r.refundId);
    });
    expect(done).toMatchObject({ state: "succeeded", amount: 1200, reason: "late_payment" });
    expect(mailed).toEqual([refunds[0]!.id]);
    expect(stripe.calls.filter((c) => c.method === "refund").at(-1)!.key).toBe(
      `refund:${refunds[0]!.id}`,
    );
    // Twice: nothing more.
    expect(await runAutomaticRefund(payments(), s.orgId, refunds[0]!.id)).toBeNull();
  });
});

describe("refunds and disputes the provider reports", () => {
  it("cancels the tickets of an order refunded in full in the dashboard and frees their stock", async () => {
    const pool = pools[sessions[2]!]!;
    const order = await paidOrder([{ ticketTypeId: adultId, sessionId: sessions[2], quantity: 2 }]);
    const before = await taken(pool);
    const charge = stripe.sessions.get(order.sessionId)!.chargeId!;
    const r = stripe.dashboardRefund(charge, 2400);
    await webhook("charge.refunded", {
      id: charge,
      object: "charge",
      payment_intent: stripe.sessions.get(order.sessionId)!.paymentIntentId,
    });
    const tickets = (
      await owner.query("SELECT state, stock_released FROM tickets WHERE order_id = $1", [order.id])
    ).rows;
    expect(tickets).toEqual([
      { state: "cancelled", stock_released: true },
      { state: "cancelled", stock_released: true },
    ]);
    expect(await taken(pool)).toBe(before - 2);
    const refunds = (
      await owner.query(
        "SELECT state, source, receipt_number FROM order_refunds WHERE provider_refund_id = $1",
        [r.id],
      )
    ).rows;
    expect(refunds[0]).toMatchObject({ state: "succeeded", source: "provider" });
    expect(refunds[0]!.receipt_number).not.toBeNull();
    const ledger = (
      await owner.query("SELECT kind FROM ticket_ledger WHERE order_id = $1 ORDER BY created_at", [
        order.id,
      ])
    ).rows.map((x) => x.kind);
    // Each ticket's money is booked as refunded.
    expect(ledger).toEqual(["sold", "sold", "cancelled", "cancelled", "refunded", "refunded"]);
    expect((await ok(readOrder(order.token))).paymentStatus).toBe("refunded");
    // Again: nothing more.
    await webhook("charge.refunded", { id: charge, object: "charge" });
    expect(await taken(pool)).toBe(before - 2);
  });

  it("flags a part refund for staff", async () => {
    const order = await paidOrder([{ ticketTypeId: passId, quantity: 2 }]);
    const charge = stripe.sessions.get(order.sessionId)!.chargeId!;
    stripe.dashboardRefund(charge, 1000);
    await webhook("refund.updated", { id: "re_x", object: "refund", charge });
    expect((await orderRow(order.id)).needs_review).toBe(true);
    const states = (await owner.query("SELECT state FROM tickets WHERE order_id = $1", [order.id]))
      .rows;
    expect(states.every((t) => t.state === "valid")).toBe(true);
  });

  it("blocks the tickets of a disputed charge, revoking their secrets, and finds an unknown charge with one fetch", async () => {
    const order = await paidOrder([{ ticketTypeId: passId, quantity: 1 }]);
    const charge = stripe.sessions.get(order.sessionId)!.chargeId!;
    // As if fulfilment had not stored the charge yet.
    await owner.query(
      "UPDATE order_payments SET charge_id = NULL, payment_intent_id = NULL WHERE order_id = $1",
      [order.id],
    );
    const n = stripe.calls.length;
    await webhook("charge.dispute.created", {
      id: "dp_1",
      object: "dispute",
      charge,
      amount: 5000,
      currency: "eur",
      status: "needs_response",
      reason: "fraudulent",
    });
    expect(stripe.calls.slice(n).map((c) => c.method)).toEqual(["fetchCharge"]);
    expect(
      (await owner.query("SELECT state FROM tickets WHERE order_id = $1", [order.id])).rows,
    ).toEqual([{ state: "blocked" }]);
    expect(
      (
        await owner.query(
          "SELECT reason, lifted_at FROM ticket_revocations r JOIN tickets t ON t.id = r.ticket_id WHERE t.order_id = $1",
          [order.id],
        )
      ).rows,
    ).toEqual([{ reason: "blocked", lifted_at: null }]);
    const view = await ok(readOrder(order.token));
    expect(view.tickets[0].secret).toBeUndefined();
    await webhook("charge.dispute.closed", {
      id: "dp_1",
      object: "dispute",
      charge,
      amount: 5000,
      currency: "eur",
      status: "won",
    });
    expect(
      (
        await owner.query(
          "SELECT status, closed_at IS NOT NULL AS closed FROM order_disputes WHERE dispute_id = 'dp_1'",
        )
      ).rows,
    ).toEqual([{ status: "won", closed: true }]);
    // A dispute of a charge of no order: one fetch, then 200.
    const m = stripe.calls.length;
    expect(
      (
        await webhook("charge.dispute.created", {
          id: "dp_2",
          object: "dispute",
          charge: "ch_nobody",
        })
      ).status,
    ).toBe(200);
    expect(stripe.calls.slice(m).map((c) => c.method)).toEqual(["fetchCharge"]);
  });
});

describe("tokens and pages", () => {
  let order: Body;
  beforeAll(async () => {
    order = await paidOrder([{ ticketTypeId: namedId, quantity: 2 }]);
  });

  it("serves the order page privately, and only through its own event", async () => {
    const r = await readOrder(order.token);
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("private, no-store");
    expect(r.headers.get("referrer-policy")).toBe("no-referrer");
    expect(r.headers.get("x-robots-tag")).toBe("noindex");
    expect((await fails(readOrder(order.token, otherEventId), 404)).code).toBe("order_not_found");
    const tampered = order.token.slice(0, -2) + (order.token.endsWith("AA") ? "BB" : "AA");
    const bad = await readOrder(tampered);
    expect(bad.status).toBe(404);
    expect(bad.headers.get("cache-control")).toBe("private, no-store");
  });

  it("opens one ticket with its view token, edits its holder with its manage token, and revokes by version", async () => {
    const view = await ok(readOrder(order.token));
    const t = view.tickets[0];
    expect(t.viewToken).toMatch(new RegExp(`^${t.id}\\.v\\.`));
    expect(t.manageToken).toMatch(new RegExp(`^${t.id}\\.m\\.`));
    expect(t.shareToken).toBe(t.manageToken);
    const page = await ok(
      call("GET", `/v1/events/${eventId}/tickets/${t.viewToken}`, undefined, {}, undefined),
    );
    expect(page).toMatchObject({ capability: "view", personalized: true, ticket: { id: t.id } });
    expect(page.ticket.secret).toBe(t.secret);
    expect(page.ticket.manageToken).toBeUndefined();
    expect(page).not.toHaveProperty("receipt");
    expect(
      (
        await fails(
          call(
            "PATCH",
            `/v1/events/${eventId}/tickets/${t.viewToken}`,
            { holderName: "X" },
            {},
            undefined,
          ),
          403,
        )
      ).code,
    ).toBe("manage_token_required");
    const named = await ok(
      call(
        "PATCH",
        `/v1/events/${eventId}/tickets/${t.manageToken}`,
        { holderName: " Bea  Friend " },
        {},
        undefined,
      ),
    );
    expect(named.ticket.holderName).toBe("Bea Friend");
    expect(
      (
        await fails(
          call(
            "PATCH",
            `/v1/events/${eventId}/tickets/${t.manageToken}`,
            { holderName: "" },
            {},
            undefined,
          ),
          422,
        )
      ).code,
    ).toBe("invalid_details");
    // Another event's address shows no ticket of this one.
    expect(
      (
        await call(
          "GET",
          `/v1/events/${otherEventId}/tickets/${t.viewToken}`,
          undefined,
          {},
          undefined,
        )
      ).status,
    ).toBe(404);
    await owner.query("UPDATE tickets SET token_version = token_version + 1 WHERE id = $1", [t.id]);
    expect(
      (await call("GET", `/v1/events/${eventId}/tickets/${t.viewToken}`, undefined, {}, undefined))
        .status,
    ).toBe(404);
    await owner.query("UPDATE orders SET token_version = token_version + 1 WHERE id = $1", [
      order.id,
    ]);
    expect((await readOrder(order.token)).status).toBe(404);
    await owner.query("UPDATE orders SET token_version = token_version - 1 WHERE id = $1", [
      order.id,
    ]);
  });

  it("names holders at checkout for a personalized type, and edits them and the answers later", async () => {
    const held = await ok(hold([{ ticketTypeId: namedId, quantity: 2 }]), 201);
    const lineId = held.lines[0].id;
    const missing = await fails(pay(held.token), 422);
    expect(missing.fields).toEqual([{ key: lineId, code: "required" }]);
    const started = await ok(
      payOrder(held.token, details({ answers, holders: [{ lineId, names: ["Ana", "Bea"] }] })),
    );
    expect(started.url).toBeDefined();
    const view = await ok(readOrder(held.token));
    expect(view.lines[0].holders).toEqual(["Ana", "Bea"]);
    const sid = new URL(started.url).pathname.slice(1);
    stripe.pay(sid);
    await webhook("checkout.session.completed", stripe.object(sid));
    const paid = await ok(readOrder(held.token));
    expect(paid.tickets.map((t: Body) => t.holderName)).toEqual(["Ana", "Bea"]);
    const edited = await ok(
      call(
        "PATCH",
        `/v1/events/${eventId}/orders/${held.token}`,
        { answers: { diet: "any" }, holders: [{ ticketId: paid.tickets[1].id, name: "Cleo" }] },
        {},
        undefined,
      ),
    );
    expect(edited.answers).toEqual({ diet: "any" });
    expect(edited.tickets[1].holderName).toBe("Cleo");
  });

  it("gives each session of the order as a calendar file", async () => {
    const o = await paidOrder([{ ticketTypeId: adultId, sessionId: sessions[3], quantity: 1 }]);
    const res = await s.request(
      `/v1/events/${eventId}/orders/${o.token}/calendar?session=${sessions[3]}`,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/calendar");
    const text = await res.text();
    expect(text).toContain("SUMMARY:Film 4");
    expect(text).toContain("DTSTART:20990709T200000Z");
    expect(
      (await s.request(`/v1/events/${eventId}/orders/${o.token}/calendar?session=${sessions[0]}`))
        .status,
    ).toBe(404);
  });

  it("keeps tokens out of log lines", () => {
    const token = `${order.id}.${"A".repeat(22)}`;
    expect(redactTokens(`/v1/events/x/orders/${token}/pay`)).toBe(
      `/v1/events/x/orders/${order.id}.[redacted]/pay`,
    );
    expect(redactTokens(`${order.id}.v.${"b".repeat(22)}`)).toBe(`${order.id}.v.[redacted]`);
  });
});

describe("find my orders", () => {
  it("answers the same whatever the address, mails only a match, and limits by address", async () => {
    const lookup = (email: string, ip = "192.0.2.10") =>
      call(
        "POST",
        `/v1/events/${eventId}/orders/lookup`,
        { email },
        { "x-forwarded-for": ip },
        undefined,
      );
    const before = (await jobsOf("tickets.lookup")).length;
    expect((await lookup("nobody@example.test")).status).toBe(202);
    expect((await jobsOf("tickets.lookup")).length).toBe(before);
    expect((await lookup("BUYER@example.test")).status).toBe(202);
    const jobs = await jobsOf("tickets.lookup");
    expect(jobs.length).toBe(before + 1);
    expect((jobs.at(-1)!.orderIds as string[]).length).toBeGreaterThan(0);
    await lookup("buyer@example.test", "192.0.2.11");
    await lookup("buyer@example.test", "192.0.2.12");
    const limited = await lookup("buyer@example.test", "192.0.2.13");
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBeTruthy();
    expect((await lookup("not an address")).status).toBe(400);
  });
});

describe("test orders", () => {
  it("need the edition's test key, which staff read and rotate", async () => {
    const checkout = await ok(call("GET", `/v1/editions/${editionId}/test-checkout`));
    expect(checkout.key).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(checkout.url).toBe(`https://site.test/tickets/${eventId}?test=${checkout.key}`);
    const lines = [{ ticketTypeId: passId, quantity: 1 }];
    expect((await fails(hold(lines, { test: true }), 403)).code).toBe("test_key_required");
    expect(
      (await fails(hold(lines, { test: true, testKey: "AAAAAAAAAAAAAAAAAAAAAA" }), 403)).code,
    ).toBe("test_key_invalid");
    // Without a session: the address is the staff's, not the public's.
    expect(
      (await call("GET", `/v1/editions/${editionId}/test-checkout`, undefined, {}, "")).status,
    ).toBe(401);
    const rotated = await ok(call("POST", `/v1/editions/${editionId}/test-checkout/rotate`));
    expect(rotated.key).not.toBe(checkout.key);
    expect((await fails(hold(lines, { test: true, testKey: checkout.key }), 403)).code).toBe(
      "test_key_invalid",
    );
    const held = await ok(hold(lines, { test: true, testKey: rotated.key }), 201);
    expect(held.test).toBe(true);
    const audit = await owner.query(
      "SELECT 1 FROM audit_log WHERE action = 'tickets.test_key_rotate' AND entity_id = $1",
      [editionId],
    );
    expect(audit.rowCount).toBe(1);
  });

  it("take no stock, pay with the test account, and carry the test flag in their secrets", async () => {
    const before = await taken(pools.pass!);
    const { key } = await ok(call("GET", `/v1/editions/${editionId}/test-checkout`));
    const held = await ok(
      hold([{ ticketTypeId: passId, quantity: 2 }], { test: true, testKey: key }),
      201,
    );
    expect(held.test).toBe(true);
    expect(await taken(pools.pass!)).toBe(before);
    expect((await orderRow(held.id)).payment_account_id).toBe(testAccount);
    const sid = new URL((await ok(pay(held.token))).url).pathname.slice(1);
    stripe.pay(sid);
    expect(
      (
        await webhook("checkout.session.completed", stripe.object(sid), {
          account: testAccount,
          secret: WHSEC_TEST,
        })
      ).status,
    ).toBe(200);
    const view = await ok(readOrder(held.token));
    expect(view.state).toBe("paid");
    for (const t of view.tickets)
      expect(JSON.parse(core.parseTicketSecret(t.secret)).test).toBe(true);
    const ledger = (
      await owner.query("SELECT DISTINCT test FROM ticket_ledger WHERE order_id = $1", [held.id])
    ).rows;
    expect(ledger).toEqual([{ test: true }]);
    expect(await taken(pools.pass!)).toBe(before);
  });
});

describe("payment starts the provider refuses", () => {
  it("record why, say it to a test order's staff only, and leave the next start its number", async () => {
    const { key } = await ok(call("GET", `/v1/editions/${editionId}/test-checkout`));
    const held = await ok(
      hold([{ ticketTypeId: passId, quantity: 1 }], { test: true, testKey: key, source: "go" }),
      201,
    );
    stripe.refusing.set("createPayment", {
      status: 401,
      code: "api_key_expired",
      message: "Expired API Key provided: rk_test_****1234",
    });
    try {
      const refused = await fails(pay(held.token), 502);
      expect(refused).toMatchObject({
        code: "payment_provider_unavailable",
        providerCode: "api_key_expired",
        providerMessage: "Expired API Key provided: rk_test_****1234",
      });
      // A live order says nothing of the provider's answer.
      const live = await ok(holdRetrying([{ ticketTypeId: passId, quantity: 1 }]), 201);
      const quiet = await fails(pay(live.token), 502);
      expect(quiet.code).toBe("payment_provider_unavailable");
      expect(quiet.providerMessage).toBeUndefined();
      expect(quiet.providerCode).toBeUndefined();
      const detail = await ok(call("GET", `/v1/orders/${live.id}`));
      expect(detail.attempts).toMatchObject([
        { number: 1, state: "failed", failureCode: "api_key_expired" },
      ]);
    } finally {
      stripe.refusing.delete("createPayment");
    }
    // No answer at all: the attempt fails with nothing recorded.
    stripe.failing.add("createPayment");
    try {
      expect((await fails(pay(held.token), 502)).providerMessage).toBeUndefined();
    } finally {
      stripe.failing.delete("createPayment");
    }
    // Failed starts do not count: the next one opens, numbered after them, and returns to Go.
    const started = await ok(pay(held.token));
    const sid = new URL(started.url).pathname.slice(1);
    expect(stripe.sessions.get(sid)!.input).toMatchObject({
      successUrl: `https://site.test/order/${eventId}/${held.token}?source=go`,
      cancelUrl: `https://site.test/tickets/${eventId}?test=${key}&source=go`,
    });
    const detail = await ok(call("GET", `/v1/orders/${held.id}`));
    expect(detail.order.source).toBe("go");
    expect(
      (detail.attempts as Body[]).map((a) => [a.number, a.state, a.failureCode ?? null]),
    ).toEqual([
      [1, "failed", "api_key_expired"],
      [2, "failed", null],
      [3, "open", null],
    ]);
    expect((detail.attempts as Body[])[0]!.failureMessage).toBe(
      "Expired API Key provided: rk_test_****1234",
    );
  });
});

describe("mail", () => {
  it("sends the confirmation as HTML and text, each QR code a cid: PNG on white", async () => {
    const o = await paidOrder([{ ticketTypeId: passId, quantity: 2 }]);
    const sent: MailMessage[] = [];
    const mailer = {
      configured: true,
      sendSignInCode: async () => {},
      send: async (m: MailMessage) => void sent.push(m),
    };
    await ticketsConfirmationTask.run(
      { orderId: o.id },
      {
        log: s.log,
        deps: { ...s.container.taskDeps, mailer },
        jobs: s.jobs,
        job: { id: "1", attempts: 1, maxAttempts: 1 },
        signal: new AbortController().signal,
        orgId: s.orgId,
        withOrg: (fn) => withOrg(s.db, s.orgId, fn),
      },
    );
    expect(sent).toHaveLength(1);
    const m = sent[0]!;
    expect(m.to).toEqual(["buyer@example.test"]);
    expect(m.subject).toBe("Your tickets: Fest");
    expect(m.inline).toHaveLength(2);
    for (const a of m.inline!) {
      expect(Array.from(a.content.subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
      expect(m.html).toContain(`src="cid:${a.cid}"`);
    }
    expect(m.html).not.toContain("data:");
    expect(m.text).toContain(`https://site.test/order/${eventId}/${o.token}`);
    expect(m.text).toMatch(/Share this ticket: https:\/\/site\.test\/ticket\//);
    expect(m.text).toContain("Receipt ");
    const mail = await withOrg(s.db, s.orgId, async (tx) => ({
      m: await orderMail(tx, s.container.taskDeps.tickets.site, o.id),
      i: await readMailIdentity(tx),
    }));
    expect(mail.m!.tickets).toHaveLength(2);
  });

  it("name the order's locale in its addresses, unless it is the default or not the event's", async () => {
    await owner.query("UPDATE events SET enabled_locales = '{en,es}' WHERE id = $1", [eventId]);
    try {
      const site = s.container.taskDeps.tickets.site;
      const pages = (locale: string | null) =>
        withOrg(s.db, s.orgId, (tx) => orderPages(tx, site, eventId, locale));
      const es = (await pages("es"))!;
      expect(es.order("t")).toBe(`https://site.test/order/${eventId}/es/t`);
      expect(es.ticket("t")).toBe(`https://site.test/ticket/${eventId}/es/t`);
      expect(es.checkout).toBe(`https://site.test/tickets/${eventId}/es`);
      for (const locale of ["en", "fr", null]) {
        expect((await pages(locale))!.order("t")).toBe(`https://site.test/order/${eventId}/t`);
      }
    } finally {
      await owner.query("UPDATE events SET enabled_locales = '{en}' WHERE id = $1", [eventId]);
    }
  });
});

describe("suspended organizations", () => {
  it("answer 503 on the buyer's pages and still record money from Stripe", async () => {
    const held = await ok(hold([{ ticketTypeId: passId, quantity: 1 }]), 201);
    const sid = new URL((await ok(pay(held.token))).url).pathname.slice(1);
    // A paid order, refunded in part and disputed while suspended.
    const paid = await paidOrder([{ ticketTypeId: passId, quantity: 1 }]);
    const charge = stripe.sessions.get(paid.sessionId)!.chargeId!;
    const ticket = (await ok(readOrder(paid.token))).tickets[0] as Body;
    // Money that comes after its hold lapsed, with no seat left: refunded automatically.
    const pool = pools[sessions[2]!]!;
    const late = await ok(
      holdRetrying([{ ticketTypeId: adultId, sessionId: sessions[2], quantity: 1 }]),
      201,
    );
    const lateSid = new URL((await ok(pay(late.token))).url).pathname.slice(1);
    await owner.query("UPDATE orders SET state = 'expired', held_until = NULL WHERE id = $1", [
      late.id,
    ]);
    await owner.query("UPDATE allocations SET taken = taken - 1 WHERE id = $1", [pool]);
    const size = (await owner.query("SELECT size FROM allocations WHERE id = $1", [pool])).rows[0]!
      .size as number;
    await owner.query("UPDATE allocations SET size = taken WHERE id = $1", [pool]);
    await owner.query("UPDATE organizations SET suspended_at = now() WHERE id = $1", [s.orgId]);
    try {
      expect((await fails(readOrder(held.token), 503)).code).toBe("organization_suspended");
      expect(
        (await fails(hold([{ ticketTypeId: passId, quantity: 1 }], { pow: "x" }), 503)).code,
      ).toBe("organization_suspended");
      expect((await fails(pay(held.token), 503)).code).toBe("organization_suspended");
      expect(
        (
          await fails(
            call("POST", `/v1/events/${eventId}/orders/${held.token}/confirm`, {}, {}, undefined),
            503,
          )
        ).code,
      ).toBe("organization_suspended");
      expect(
        (
          await fails(
            call(
              "POST",
              `/v1/events/${eventId}/tickets/${ticket.manageToken ?? ticket.viewToken}/bookings`,
              { sessionId: sessions[2] },
              {},
              undefined,
            ),
            503,
          )
        ).code,
      ).toBe("organization_suspended");
      // A payment in flight when the suspension began fulfils.
      stripe.pay(sid);
      expect((await webhook("checkout.session.completed", stripe.object(sid))).status).toBe(200);
      expect((await orderRow(held.id)).state).toBe("paid");
      // A refund made in the dashboard and a dispute are recorded.
      const refund = stripe.dashboardRefund(charge, 1000);
      expect((await webhook("charge.refunded", { id: charge, object: "charge" })).status).toBe(200);
      expect(
        (
          await owner.query(
            "SELECT state, source FROM order_refunds WHERE provider_refund_id = $1",
            [refund.id],
          )
        ).rows,
      ).toEqual([{ state: "succeeded", source: "provider" }]);
      expect(
        (
          await webhook("charge.dispute.created", {
            id: "dp_suspended",
            object: "dispute",
            charge,
            amount: 5000,
            currency: "eur",
            status: "needs_response",
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await owner.query("SELECT order_id, status FROM order_disputes WHERE dispute_id = $1", [
            "dp_suspended",
          ])
        ).rows,
      ).toEqual([{ order_id: paid.id, status: "needs_response" }]);
      // The late payment is refunded and the buyer mailed.
      stripe.pay(lateSid);
      expect((await webhook("checkout.session.completed", stripe.object(lateSid))).status).toBe(
        200,
      );
      const [r] = (
        await owner.query("SELECT id, state, reason FROM order_refunds WHERE order_id = $1", [
          late.id,
        ])
      ).rows;
      expect(r).toMatchObject({ state: "pending", reason: "late_payment" });
      const mailed: string[] = [];
      const done = await runAutomaticRefund(payments(), s.orgId, r!.id, async (_tx, x) => {
        mailed.push(x.refundId);
      });
      expect(done).toMatchObject({ state: "succeeded", amount: 1200 });
      expect(mailed).toEqual([r!.id]);
    } finally {
      await owner.query("UPDATE organizations SET suspended_at = NULL WHERE id = $1", [s.orgId]);
      await owner.query("UPDATE allocations SET size = $2 WHERE id = $1", [pool, size]);
      forgetSoldOut([pool]);
    }
  });
});

describe("what sessions show", () => {
  it("follows sales in the sessions' derived availability, without touching the session", async () => {
    const sid = sessions[0]!;
    const seq = async () =>
      (await owner.query("SELECT seq::text AS seq FROM sessions WHERE id = $1", [sid])).rows[0]!
        .seq;
    const before = await seq();
    await paidOrder([{ ticketTypeId: adultId, sessionId: sid, quantity: 3 }]);
    await refreshRecentSales(s.db, new Date(Date.now() - 60_000));
    const derived = (
      await owner.query("SELECT derived_availability FROM session_tickets WHERE session_id = $1", [
        sid,
      ])
    ).rows[0]!.derived_availability;
    expect(derived).toBe("soldOut");
    expect(await seq()).toBe(before);
  });
});

describe("a cancelled session", () => {
  it("stops new holds and the payment of an order held before, at once", async () => {
    const sid = (
      await ok(
        call("POST", "/v1/sessions", {
          editionId,
          label: { en: "Film called off" },
          startsAt: "2099-07-10T20:00:00Z",
          status: "published",
        }),
        201,
      )
    ).id as string;
    await ok(
      call("POST", "/v1/session-tickets", {
        editionId,
        sessionId: sid,
        overrides: [{ ticketTypeId: adultId, price: 1200 }],
      }),
      201,
    );
    const held = await ok(
      holdRetrying([{ ticketTypeId: adultId, sessionId: sid, quantity: 1 }]),
      201,
    );
    await ok(call("PATCH", `/v1/sessions/${sid}`, { cancelledAt: new Date().toISOString() }));
    expect(
      await fails(holdRetrying([{ ticketTypeId: adultId, sessionId: sid, quantity: 1 }]), 409),
    ).toMatchObject({ code: "session_cancelled", index: 0 });
    expect(await fails(pay(held.token), 409)).toMatchObject({ code: "session_cancelled" });
  });
});

describe("reconciliation", () => {
  it("finds every pool's taken equal to what orders hold", async () => {
    const mismatches = await withOrg(s.db, s.orgId, (tx) => reconcileStock(tx));
    expect(mismatches).toEqual([]);
  });

  it("reports a pool's taken and a code's used that differ from what orders hold, and repairs neither", async () => {
    const pool = pools.pass!;
    const code = await ok(
      call("POST", "/v1/codes", {
        editionId,
        code: "RECONCILE-ME",
        effect: "percent",
        value: 10,
        appliesTo: "allTypes",
      }),
      201,
    );
    const before = await taken(pool);
    await owner.query("UPDATE allocations SET taken = taken + 3 WHERE id = $1", [pool]);
    await owner.query("UPDATE codes SET used = used + 2 WHERE id = $1", [code.id]);
    const logged: { event: string; data: Body }[] = [];
    const log = {
      error: (event: string, data: Body) => void logged.push({ event, data }),
      warn() {},
      info() {},
      debug() {},
    };
    try {
      await ticketsReconcileTask.run({}, { db: s.db, log, deps: s.container.taskDeps } as any);
      expect(logged.filter((l) => l.data.orgId === s.orgId)).toEqual([
        {
          event: "tickets.stock_mismatch",
          data: { orgId: s.orgId, allocationId: pool, taken: before + 3, expected: before },
        },
        {
          event: "tickets.code_mismatch",
          data: { orgId: s.orgId, codeId: code.id, used: 2, expected: 0 },
        },
      ]);
      expect(await taken(pool)).toBe(before + 3);
    } finally {
      await owner.query("UPDATE allocations SET taken = taken - 3 WHERE id = $1", [pool]);
      await owner.query("UPDATE codes SET used = used - 2 WHERE id = $1", [code.id]);
    }
    expect(await withOrg(s.db, s.orgId, (tx) => reconcileStock(tx))).toEqual([]);
  });
});

// Last: it connects the live account another way, which the tests above do not expect.
describe("the install's Stripe App", () => {
  const credentials = (id = liveAccount) =>
    ok(call("GET", `/v1/payment-accounts/${id}/credentials`));
  const callback = async (query: Record<string, string>, cookie: string | null = s.cookie) => {
    const res = await s.request(
      `/v1/stripe-app/callback?${new URLSearchParams(query)}`,
      cookie ? { cookie } : {},
    );
    return { status: res.status, location: res.headers.get("location") ?? "" };
  };
  const start = async (id = liveAccount) => {
    const { url } = await ok(call("POST", `/v1/payment-accounts/${id}/stripe-app`));
    return new URL(url as string);
  };
  const appWebhook = async (
    type: string,
    object: Record<string, unknown>,
    o: { account?: string; secret?: string; livemode?: boolean } = {},
  ) => {
    const d = stripe.deliver(o.secret ?? APP_WHSEC, type, object, {
      account: o.account ?? "acct_fest",
      ...(o.livemode === undefined ? {} : { livemode: o.livemode }),
    });
    const res = await s.request("/v1/webhooks/stripe-app", {
      method: "POST",
      headers: d.headers,
      body: d.body,
    });
    return res.status;
  };
  const expire = () =>
    owner.query(
      "UPDATE payment_account_credentials SET token_expires_at = now() - interval '1 minute' WHERE payment_account_id = $1",
      [liveAccount],
    );

  it("is offered per mode, and starts with an address only the caller can finish", async () => {
    expect(await credentials()).toMatchObject({ connection: "key", stripeApp: true });
    expect(await credentials(testAccount)).toMatchObject({ connection: "key", stripeApp: false });
    expect(
      (await fails(call("POST", `/v1/payment-accounts/${testAccount}/stripe-app`), 409)).code,
    ).toBe("stripe_app_unavailable");

    const url = await start();
    expect(url.pathname).toBe("/install/live");
    expect(url.searchParams.get("redirect_uri")).toMatch(/\/v1\/stripe-app\/callback$/);
    const state = url.searchParams.get("state")!;
    expect(state).not.toContain(liveAccount);

    expect((await callback({ code: "c", state }, null)).status).toBe(401);
    const adminPath = `/admin/o/orders-org/payment-accounts/${liveAccount}`;
    expect((await callback({ code: "c", state: "nope" })).location).toMatch(/\/admin$/);
    expect((await callback({ error: "access_denied", state })).location).toMatch(
      new RegExp(`${adminPath}\\?stripe=cancelled$`),
    );
    expect((await callback({ code: "unknown", state })).location).toMatch(
      /\?stripe=stripe_app_refused$/,
    );
    stripeApp.codes.set("ac_test", { stripeAccountId: "acct_fest", livemode: false });
    expect((await callback({ code: "ac_test", state })).location).toMatch(
      /\?stripe=stripe_app_mode_mismatch$/,
    );
    // Another member's session does not finish it.
    const other = await s.signIn("someone-else@example.test");
    await s.createOrg(other, "someone-else");
    stripeApp.codes.set("ac_other", { stripeAccountId: "acct_fest", livemode: true });
    expect((await callback({ code: "ac_other", state }, other)).location).toMatch(/\/admin$/);
    expect(await credentials()).toMatchObject({ connection: "key" });
  });

  it("connects the account in place of its key, sealing the tokens", async () => {
    const state = (await start()).searchParams.get("state")!;
    stripeApp.codes.set("ac_live", { stripeAccountId: "acct_fest", livemode: true });
    const done = await callback({ code: "ac_live", state });
    expect(done.status).toBe(302);
    expect(done.location).toMatch(/\?stripe=connected$/);
    const c = await credentials();
    expect(c).toMatchObject({
      connected: true,
      connection: "app",
      stripeAccountId: "acct_fest",
      keySet: false,
      webhook: "none",
    });
    expect(c.keyLast4).toBeUndefined();
    expect((await ok(call("GET", `/v1/payment-accounts/${liveAccount}`))).connected).toBe(true);
    const row = (
      await owner.query(
        "SELECT sealed FROM payment_account_credentials WHERE payment_account_id = $1",
        [liveAccount],
      )
    ).rows[0] as Body;
    expect(row.sealed).not.toContain(stripeApp.current.get("acct_fest"));
    // A webhook of its own has nothing to go with.
    expect(
      (await fails(call("POST", `/v1/payment-accounts/${liveAccount}/webhook`), 409)).code,
    ).toBe("restricted_key_missing");
    expect((await ok(call("POST", `/v1/payment-accounts/${liveAccount}/verify`))).ok).toBe(true);
  });

  it("is paid through the app's webhook, and refreshes a lapsed token once for callers at once", async () => {
    const held = await ok(holdRetrying([{ ticketTypeId: passId, quantity: 1 }]), 201);
    await expire();
    const before = stripeApp.refreshes;
    const started = await ok(payOrder(held.token, details({ answers: { diet: "veggie" } })));
    expect(stripeApp.refreshes).toBe(before + 1);
    const sid = new URL(started.url).pathname.slice(1);
    stripe.pay(sid);

    // A delivery another secret signed is refused.
    expect(
      await appWebhook("checkout.session.completed", stripe.object(sid), { secret: WHSEC }),
    ).toBe(400);
    // Another Stripe account's event, and one of the other mode, change nothing.
    expect(
      await appWebhook("checkout.session.completed", stripe.object(sid), { account: "acct_x" }),
    ).toBe(200);
    expect(
      await appWebhook("checkout.session.completed", stripe.object(sid), { livemode: false }),
    ).toBe(200);
    expect((await orderRow(held.id)).state).toBe("held");

    await expire();
    const refreshed = stripeApp.refreshes;
    const [a, b] = await Promise.all([
      appWebhook("checkout.session.completed", stripe.object(sid)),
      ok(call("POST", `/v1/payment-accounts/${liveAccount}/verify`)),
    ]);
    expect(a).toBe(200);
    expect(b.ok).toBe(true);
    expect(stripeApp.refreshes).toBe(refreshed + 1);
    expect((await orderRow(held.id)).state).toBe("paid");
  });

  it("reports a connection Stripe no longer refreshes, and forgets it when the app is uninstalled", async () => {
    await expire();
    const kept = stripeApp.current.get("acct_fest")!;
    stripeApp.current.set("acct_fest", "rt_revoked");
    const check = await ok(call("POST", `/v1/payment-accounts/${liveAccount}/verify`));
    expect(check).toMatchObject({ ok: false, problems: ["key_invalid"] });
    stripeApp.current.set("acct_fest", kept);

    expect(await appWebhook("account.application.deauthorized", { id: "ca_1" })).toBe(200);
    expect(await credentials()).toMatchObject({ connected: false, connection: "none" });
    expect((await ok(call("GET", `/v1/payment-accounts/${liveAccount}`))).connected).toBe(false);
  });
});
