/**
 * Selling through /v1, on a fake Stripe (`fake-stripe.ts`): holds and stock (the last seat under
 * concurrency), paying (two-phase start), fulfilment by webhook and on return (idempotent and
 * concurrent), a webhook's signature, late payment, refunds and disputes the provider reports, the
 * order page, and "find my orders".
 */
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { forgetSoldOut, runAutomaticRefund, solveFormChallenge, sweepHolds } from "@openodeon/core";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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
let namedId: string;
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
  await type({ name: { en: "Guest" }, scope: "edition", price: 0 });
  namedId = await type({
    name: { en: "Named pass" },
    scope: "edition",
    price: 3000,
    personalized: true,
  });
  await type({ name: { en: "Tiny" }, scope: "edition", price: 20 });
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
});

describe("the sweeper and late payment", () => {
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
