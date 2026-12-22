/**
 * Staff's orders through /v1, on a fake Stripe: who may (sales yes; editors, viewers and support
 * access no), the buyer's address and its links, cancelling a ticket (stock and codes' uses back
 * exactly once), comps at zero, refunds (per-ticket tax reversed exactly, a repeated request),
 * disputes (blocked, mailed, unblocked once won), and erasing an address.
 */
import { randomBytes } from "node:crypto";
import { solveFormChallenge } from "@openodeon/core";
import { withOrg } from "@openodeon/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ticketsDisputeMailTask } from "../../src/jobs/index.ts";
import type { MailMessage } from "../../src/mail.ts";
import { fakeStripe } from "./fake-stripe.ts";
import { sliceServer, type SliceServer } from "./helpers.ts";

type Body = Record<string, any>;

const WHSEC = "whsec_live_staff_secret";
const WHSEC_TEST = "whsec_test_staff_secret";

const stripe = fakeStripe();
let s: SliceServer;
let owner: pg.Pool;
let eventId: string;
let editionId: string;
let liveAccount: string;
let adultId: string;
let passId: string;
let freeId: string;
let hiddenId: string;
let dayId: string;
const sessions: string[] = [];
const pools: Record<string, string> = {};
let sales: string;
let editor: string;
let viewer: string;
let support: string;

const call = async (
  method: string,
  path: string,
  body?: unknown,
  cookie: string | undefined = s.cookie,
  headers: Record<string, string> = {},
): Promise<{ status: number; body: Body; headers: Headers; text: string }> => {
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
  return { status: res.status, body: parsed, headers: res.headers, text };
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

const key = () => randomBytes(18).toString("base64url");
let ipSeq = 0;
const nextIp = () => `198.18.${(++ipSeq % 200) + 1}.${(ipSeq % 250) + 1}`;

type Line = { ticketTypeId: string; sessionId?: string; quantity: number };

async function hold(lines: Line[], event = eventId) {
  const c = await ok(call("GET", `/v1/events/${event}/orders/challenge`, undefined, undefined));
  const pow = (await solveFormChallenge(c.challenge, c.bits))!;
  for (;;) {
    const r = await call(
      "POST",
      `/v1/events/${event}/orders`,
      { basketId: key(), lines, pow, source: "web" },
      undefined,
      { "x-forwarded-for": nextIp() },
    );
    if (r.status === 429 && r.body.error?.code === "sales_busy") continue;
    return ok(Promise.resolve(r), 201);
  }
}

async function webhook(type: string, object: Record<string, unknown>) {
  const d = stripe.deliver(WHSEC, type, object);
  const res = await s.request(`/v1/webhooks/stripe/${liveAccount}`, {
    method: "POST",
    headers: d.headers,
    body: d.body,
  });
  expect(res.status).toBe(200);
}

/** A paid order: held, paid at Stripe, the webhook delivered. */
async function paidOrder(lines: Line[], o: { email?: string; name?: string } = {}) {
  const held = await hold(lines);
  const holders = (held.lines as Body[]).map((l) => ({
    lineId: l.id,
    names: Array.from({ length: l.quantity }, (_, i) => `Holder ${l.ticketTypeId.slice(0, 4)}${i}`),
  }));
  const started = await ok(
    call(
      "POST",
      `/v1/events/${eventId}/orders/${held.token}/pay`,
      {
        email: o.email ?? "buyer@example.test",
        name: o.name ?? "Ana Buyer",
        acceptTerms: true,
        holders,
      },
      undefined,
    ),
  );
  if (started.url) {
    const sid = new URL(started.url).pathname.slice(1);
    stripe.pay(sid);
    await webhook("checkout.session.completed", stripe.object(sid));
    return { ...held, sessionId: sid, charge: stripe.sessions.get(sid)!.chargeId! } as Body;
  }
  return held as Body;
}

const read = (id: string, cookie = s.cookie) =>
  ok(call("GET", `/v1/orders/${id}`, undefined, cookie));
const taken = async (poolId: string) =>
  (await owner.query("SELECT taken FROM allocations WHERE id = $1", [poolId])).rows[0]!
    .taken as number;
const jobsOf = async (task: string) =>
  (
    await owner.query(
      `SELECT j.payload FROM graphile_worker._private_jobs j
       JOIN graphile_worker._private_tasks t ON t.id = j.task_id WHERE t.identifier = $1`,
      [task],
    )
  ).rows.map((r) => (r.payload as Body).data as Body);
const refundCalls = () => stripe.calls.filter((c) => c.method === "refund");

function taskContext(mailer: { configured: boolean; send: (m: MailMessage) => Promise<void> }) {
  return {
    log: s.log,
    deps: { ...s.container.taskDeps, mailer: { ...mailer, sendSignInCode: async () => {} } },
    jobs: s.jobs,
    db: s.db,
    job: { id: "1", attempts: 1, maxAttempts: 1 },
    signal: new AbortController().signal,
    orgId: s.orgId,
    withOrg: <T>(fn: (tx: any) => Promise<T>) => withOrg(s.db, s.orgId, fn),
  } as any;
}

/** A member of the organization with support access, as the operator grants it. */
async function supportMember(email: string): Promise<string> {
  const cookie = await s.signIn(email);
  await owner.query(
    `INSERT INTO members (id, organization_id, user_id, role, created_at, support_expires_at)
     SELECT $1, $2, id, 'support', now(), now() + interval '1 day' FROM users WHERE email = $3`,
    [`m-${Math.random().toString(36).slice(2)}`, s.orgId, email],
  );
  const res = await s.request("/api/auth/organization/set-active", {
    method: "POST",
    cookie,
    json: { organizationId: s.orgId },
  });
  expect(res.status).toBe(200);
  return cookie;
}

beforeAll(async () => {
  s = await sliceServer("staff-orders-org", undefined, {
    config: {
      authSecret: "staff-orders-secret-staff-orders-secret-0123456789",
      forms: { powBits: 4 },
      mail: { kind: "smtp", url: "smtp://localhost:2525", from: "tickets@example.test" },
      site: { url: "https://site.test" },
    },
    paymentProviders: { stripe },
    signInLimits: false,
  });
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  sales = await s.memberWithRole("sales@example.test", s.orgId, "sales");
  editor = await s.memberWithRole("editor@example.test", s.orgId, "editor");
  viewer = await s.memberWithRole("viewer@example.test", s.orgId, "viewer");
  support = await supportMember("support@example.test");

  const event = async (slug: string, perpetual: boolean) =>
    await ok(
      call("POST", "/v1/events", {
        name: { en: slug },
        slug,
        perpetual,
        locales: { defaultLocale: "en", enabledLocales: ["en"] },
        ...(perpetual ? { edition: { timeZone: "Europe/Madrid" } } : {}),
      }),
      201,
    );
  eventId = (await event("staff-fest", false)).id;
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
  for (let i = 0; i < 3; i++) {
    const session = await ok(
      call("POST", "/v1/sessions", {
        editionId,
        label: { en: `Film ${i + 1}` },
        startsAt: `2099-07-${String(8 + i).padStart(2, "0")}T20:00:00Z`,
        endsAt: `2099-07-${String(8 + i).padStart(2, "0")}T22:00:00Z`,
        status: "published",
      }),
      201,
    );
    sessions.push(session.id);
  }
  liveAccount = (
    await ok(
      call("POST", "/v1/payment-accounts", {
        name: "Stripe live",
        mode: "live",
        provider: "stripe",
        legalName: "Fest SL",
        streetAddress: "Calle 1, Madrid",
      }),
      201,
    )
  ).id;
  const testAccount = (
    await ok(
      call("POST", "/v1/payment-accounts", {
        name: "Stripe test",
        mode: "test",
        provider: "stripe",
        legalName: "Fest SL",
        streetAddress: "Calle 1, Madrid",
      }),
      201,
    )
  ).id;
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
  const type = async (body: Body, edition = editionId) =>
    (
      await ok(
        call("POST", "/v1/ticket-types", {
          editionId: edition,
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
  hiddenId = await type({ name: { en: "Crew" }, scope: "edition", price: 900, hidden: true });
  dayId = await type({
    name: { en: "Friday" },
    scope: "days",
    days: ["2099-07-10"],
    price: 2500,
    taxRate: 10,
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
        capacity: [50, 50, 2][i],
      }),
      201,
    );
    pools[sid] = sales.allocationId;
  }
  pools.pass = (
    await ok(
      call("POST", "/v1/allocations", {
        editionId,
        size: 500,
        ticketTypeIds: [passId, freeId, hiddenId, dayId],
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
});

afterAll(async () => {
  await owner?.end();
  await s?.close();
});

describe("who may", () => {
  it("lets owners and the sales role in, and refuses editors, viewers and support access", async () => {
    const order = await paidOrder([{ ticketTypeId: passId, quantity: 1 }]);
    expect((await read(order.id, sales)).order.code).toBe(order.code);
    for (const cookie of [editor, viewer, support]) {
      for (const [method, path, body] of [
        ["GET", "/v1/orders", undefined],
        ["GET", `/v1/orders/${order.id}`, undefined],
        ["GET", `/v1/orders/report?edition=${editionId}`, undefined],
        ["POST", `/v1/orders/${order.id}/resend`, undefined],
        ["POST", `/v1/orders/${order.id}/mark-paid`, undefined],
        ["POST", `/v1/orders/${order.id}/refunds`, { requestKey: key() }],
        ["POST", "/v1/orders", { editionId }],
      ] as const) {
        const r = await call(method, path, body, cookie);
        expect(r.status, `${method} ${path}`).toBe(403);
        expect(r.body.error.code).toBe("forbidden");
      }
    }
    // The sales role refunds.
    const refund = await ok(
      call("POST", `/v1/orders/${order.id}/refunds`, { requestKey: key() }, sales),
      201,
    );
    expect(refund).toMatchObject({ state: "succeeded", source: "staff", amount: 5000 });
  });
});

describe("the buyer's address", () => {
  it("moves 'find my orders' to the new address, revokes the old links on request, and audits no address", async () => {
    const o = await paidOrder([{ ticketTypeId: passId, quantity: 1 }], {
      email: "old@example.test",
    });
    const ticket = (
      await ok(call("GET", `/v1/events/${eventId}/orders/${o.token}`, undefined, undefined))
    ).tickets[0];
    const lookup = (email: string) =>
      call("POST", `/v1/events/${eventId}/orders/lookup`, { email }, undefined, {
        "x-forwarded-for": nextIp(),
      });
    await ok(
      call("PATCH", `/v1/orders/${o.id}`, {
        email: "new@example.test",
        revokeLinks: true,
        resend: true,
      }),
    );
    const before = (await jobsOf("tickets.lookup")).length;
    await lookup("old@example.test");
    expect((await jobsOf("tickets.lookup")).length).toBe(before);
    await lookup("new@example.test");
    expect((await jobsOf("tickets.lookup")).at(-1)!.orderIds).toEqual([o.id]);
    // The links given before answer 404; the confirmation goes out again with the new ones.
    expect(
      (await call("GET", `/v1/events/${eventId}/orders/${o.token}`, undefined, undefined)).status,
    ).toBe(404);
    expect(
      (await call("GET", `/v1/events/${eventId}/tickets/${ticket.viewToken}`, undefined, undefined))
        .status,
    ).toBe(404);
    expect((await jobsOf("tickets.confirmation")).filter((j) => j.orderId === o.id)).toHaveLength(
      2,
    );
    const d = await read(o.id);
    expect(d.order.email).toBe("new@example.test");
    expect(d.order.tokenVersion).toBe(2);
    expect(d.audit).toMatchObject([
      { action: "order.update_email", summary: { revokeLinks: true, resend: true } },
    ]);
    expect(JSON.stringify(d.audit)).not.toContain("example.test");
    expect((await fails(call("PATCH", `/v1/orders/${o.id}`, { email: "nope" }), 400)).field).toBe(
      "email",
    );
  });
});

describe("cancelling", () => {
  it("cancels a ticket: its secret revoked, its stock and its code's use back once", async () => {
    const c = await ok(
      call("POST", "/v1/codes", {
        editionId,
        code: "STAFF-CANCEL",
        effect: "subtract",
        value: 200,
        appliesTo: "allTypes",
      }),
      201,
    );
    const held = await (async () => {
      const ch = await ok(
        call("GET", `/v1/events/${eventId}/orders/challenge`, undefined, undefined),
      );
      const pow = (await solveFormChallenge(ch.challenge, ch.bits))!;
      return ok(
        call(
          "POST",
          `/v1/events/${eventId}/orders`,
          {
            basketId: key(),
            lines: [{ ticketTypeId: adultId, sessionId: sessions[1], quantity: 2 }],
            pow,
            source: "web",
            code: "STAFF-CANCEL",
          },
          undefined,
          { "x-forwarded-for": nextIp() },
        ),
        201,
      );
    })();
    const started = await ok(
      call(
        "POST",
        `/v1/events/${eventId}/orders/${held.token}/pay`,
        { email: "c@example.test", name: "C", acceptTerms: true },
        undefined,
      ),
    );
    const sid = new URL(started.url).pathname.slice(1);
    stripe.pay(sid);
    await webhook("checkout.session.completed", stripe.object(sid));
    const pool = pools[sessions[1]!]!;
    const used = async () =>
      (await owner.query("SELECT used FROM codes WHERE id = $1", [c.id])).rows[0]!.used as number;
    const before = await taken(pool);
    expect(await used()).toBe(2);
    const t = (await read(held.id)).tickets[0];
    const d = await ok(call("POST", `/v1/orders/${held.id}/tickets/${t.id}/cancel`));
    expect(d.tickets[0]).toMatchObject({ state: "cancelled", stockReleased: true });
    expect(await taken(pool)).toBe(before - 1);
    expect(await used()).toBe(1);
    const revoked = await owner.query(
      "SELECT reason, lifted_at FROM ticket_revocations WHERE ticket_id = $1",
      [t.id],
    );
    expect(revoked.rows).toEqual([{ reason: "cancelled", lifted_at: null }]);
    expect(
      (await fails(call("POST", `/v1/orders/${held.id}/tickets/${t.id}/cancel`), 409)).code,
    ).toBe("ticket_cancelled");
    // Refunding the cancelled ticket returns money and frees nothing twice.
    await ok(
      call("POST", `/v1/orders/${held.id}/refunds`, { requestKey: key(), ticketIds: [t.id] }),
      201,
    );
    expect(await taken(pool)).toBe(before - 1);
    expect(await used()).toBe(1);
    // The other, without giving its stock back.
    const other = (await read(held.id)).tickets[1];
    await ok(
      call("POST", `/v1/orders/${held.id}/tickets/${other.id}/cancel`, { releaseStock: false }),
    );
    expect(await taken(pool)).toBe(before - 1);
    expect((await read(held.id)).audit.map((a: Body) => a.action)).toEqual([
      "ticket.cancel",
      "order.refund",
      "ticket.cancel",
    ]);
  });
});

describe("orders staff make", () => {
  it("issues a comp at zero of a hidden type: paid at once, no receipt number, mailed, stock taken", async () => {
    const before = await taken(pools.pass!);
    const requestKey = key();
    const body = {
      editionId,
      requestKey,
      email: "guest@example.test",
      name: "Press Guest",
      lines: [{ ticketTypeId: hiddenId, quantity: 2, price: 0, holders: ["One", "Two"] }],
    };
    const d = await ok(call("POST", "/v1/orders", body), 201);
    expect(d.order).toMatchObject({
      source: "staff",
      state: "paid",
      total: 0,
      paymentStatus: "paid",
    });
    expect(d.order.receiptNumber).toBeUndefined();
    expect(d.payments).toEqual([]);
    expect(d.tickets.map((t: Body) => t.holderName)).toEqual(["One", "Two"]);
    expect(await taken(pools.pass!)).toBe(before + 2);
    expect(
      (await jobsOf("tickets.confirmation")).filter((j) => j.orderId === d.order.id),
    ).toHaveLength(1);
    // The same request again: the same order, nothing taken again.
    const again = await ok(call("POST", "/v1/orders", body), 201);
    expect(again.order.id).toBe(d.order.id);
    expect(await taken(pools.pass!)).toBe(before + 2);
    expect(d.audit).toMatchObject([
      { action: "order.create", summary: { total: 0, state: "paid" } },
    ]);
  });
});

describe("refunds", () => {
  it("refunds one ticket through Stripe, reversing exactly its tax, then the rest", async () => {
    const o = await paidOrder([
      { ticketTypeId: adultId, sessionId: sessions[0], quantity: 1 },
      { ticketTypeId: passId, quantity: 2 },
    ]);
    const d0 = await read(o.id);
    const adult = d0.tickets.find((t: Body) => t.ticketTypeId === adultId);
    const pool = pools[sessions[0]!]!;
    const before = await taken(pool);
    const first = await ok(
      call("POST", `/v1/orders/${o.id}/refunds`, {
        requestKey: key(),
        ticketIds: [adult.id],
        reason: "Cannot come",
      }),
      201,
    );
    expect(first).toMatchObject({
      amount: 1200,
      state: "succeeded",
      source: "staff",
      manual: false,
      ticketIds: [adult.id],
      reason: "Cannot come",
    });
    expect(first.receiptNumber).toBeGreaterThan(0);
    expect(refundCalls().at(-1)!.key).toBe(`refund:${first.id}`);
    expect(await taken(pool)).toBe(before - 1);
    const d1 = await read(o.id);
    expect(d1.order).toMatchObject({
      paymentStatus: "partlyRefunded",
      refunded: 1200,
      refundable: 10_000,
    });
    const rows = d1.ledger.filter((l: Body) => l.kind === "refunded");
    expect(rows).toMatchObject([
      { ticketId: adult.id, amount: -1200, tax: -109, taxRate: 10, refundId: first.id },
    ]);
    expect((await jobsOf("tickets.refund_mail")).map((j) => j.refundId)).toContain(first.id);
    // The rest: every ticket whose money was not returned.
    const rest = await ok(call("POST", `/v1/orders/${o.id}/refunds`, { requestKey: key() }), 201);
    expect(rest.amount).toBe(10_000);
    expect(rest.receiptNumber).toBe(first.receiptNumber + 1);
    const d2 = await read(o.id);
    expect(d2.order).toMatchObject({ paymentStatus: "refunded", refundable: 0, tickets: 0 });
    const sum = d2.ledger.reduce(
      (n: number, l: Body) => n + (l.kind === "cancelled" ? 0 : l.amount),
      0,
    );
    const tax = d2.ledger.reduce(
      (n: number, l: Body) => n + (l.kind === "cancelled" ? 0 : l.tax),
      0,
    );
    expect([sum, tax]).toEqual([0, 0]);
    expect(
      (await fails(call("POST", `/v1/orders/${o.id}/refunds`, { requestKey: key() }), 409)).code,
    ).toBe("nothing_to_refund");
    expect(
      (
        await fails(
          call("POST", `/v1/orders/${o.id}/refunds`, { requestKey: key(), ticketIds: [adult.id] }),
          409,
        )
      ).code,
    ).toBe("ticket_refunded");
    // The provider's webhook of our own refunds books nothing twice.
    await webhook("charge.refunded", { id: o.charge, object: "charge" });
    expect((await read(o.id)).ledger).toEqual(d2.ledger);
  });

  it("answers a repeated request with the first refund, even at once", async () => {
    const o = await paidOrder([{ ticketTypeId: passId, quantity: 2 }]);
    const requestKey = key();
    const n = refundCalls().length;
    const both = await Promise.all([
      call("POST", `/v1/orders/${o.id}/refunds`, { requestKey }),
      call("POST", `/v1/orders/${o.id}/refunds`, { requestKey }),
    ]);
    expect(both.map((r) => r.status)).toEqual([201, 201]);
    expect(both[0]!.body.id).toBe(both[1]!.body.id);
    expect(refundCalls().length).toBe(n + 1);
    expect((await read(o.id)).refunds).toHaveLength(1);
  });
});

describe("disputes", () => {
  const dispute = (id: string, charge: string, type: string, status: string) =>
    webhook(type, { id, object: "dispute", charge, amount: 5000, currency: "eur", status });

  it("blocks, mails the members who handle orders, and unblocks only once won", async () => {
    const o = await paidOrder([{ ticketTypeId: passId, quantity: 1 }]);
    await dispute("dp_staff_1", o.charge, "charge.dispute.created", "needs_response");
    let d = await read(o.id);
    expect(d.tickets[0].state).toBe("blocked");
    expect(d.order).toMatchObject({ needsReview: true, dispute: "needs_response" });
    const mails = (await jobsOf("tickets.dispute_mail")).filter(
      (j) => j.disputeId === d.disputes[0].id,
    );
    expect(mails.map((j) => j.change)).toEqual(["created"]);
    // Mailed to the owner and the sales member, not to editors, viewers or support access.
    const sent: MailMessage[] = [];
    await ticketsDisputeMailTask.run(
      { disputeId: d.disputes[0].id, change: "created" },
      taskContext({ configured: true, send: async (m) => void sent.push(m) }),
    );
    expect(sent.flatMap((m) => m.to).sort()).toEqual([
      "sales@example.test",
      "staff-orders-org@example.test",
    ]);
    expect(sent[0]!.subject).toBe(`A payment was disputed: order ${o.code}`);
    expect(sent[0]!.text).toContain(`/admin/o/staff-orders-org/go/order/${o.id}`);
    expect((await fails(call("POST", `/v1/orders/${o.id}/unblock`), 409)).code).toBe(
      "dispute_not_won",
    );
    const listed = await ok(call("GET", `/v1/orders?edition=${editionId}&state=disputed`));
    expect(listed.items.map((x: Body) => x.id)).toContain(o.id);
    await dispute("dp_staff_1", o.charge, "charge.dispute.closed", "won");
    expect(
      (await jobsOf("tickets.dispute_mail"))
        .filter((j) => j.disputeId === d.disputes[0].id)
        .map((j) => j.change),
    ).toEqual(["created", "closed"]);
    d = await ok(call("POST", `/v1/orders/${o.id}/unblock`));
    expect(d.tickets[0].state).toBe("valid");
    const revocations = await owner.query(
      "SELECT reason, lifted_at IS NOT NULL AS lifted FROM ticket_revocations WHERE ticket_id = $1",
      [d.tickets[0].id],
    );
    expect(revocations.rows).toEqual([{ reason: "blocked", lifted: true }]);
    const view = await ok(
      call("GET", `/v1/events/${eventId}/orders/${o.token}`, undefined, undefined),
    );
    expect(view.tickets[0].secret).toBeDefined();
  });
});

describe("mailing a session's buyers", () => {
  it("queues one job per address with its orders", async () => {
    const line = [{ ticketTypeId: adultId, sessionId: sessions[1]!, quantity: 1 }];
    const a = await paidOrder(line, { email: "mailed-a@example.test" });
    const a2 = await paidOrder(line, { email: "Mailed-A@example.test" });
    const b = await paidOrder(line, { email: "mailed-b@example.test" });
    const mail = { subject: "Doors  move", body: "The doors open at 19:00." };
    const r = await call("POST", `/v1/sessions/${sessions[1]}/mail-holders`, mail);
    expect(r.status, JSON.stringify(r.body)).toBe(202);
    const queued = await jobsOf("tickets.holder_mail");
    expect(queued).toHaveLength(r.body.recipients);
    const of = (email: string) => queued.filter((j) => j.email.toLowerCase() === email);
    expect(of("mailed-a@example.test")).toEqual([
      {
        sessionId: sessions[1],
        email: expect.any(String),
        orderIds: [a.id, a2.id],
        subject: "Doors move",
        body: mail.body,
      },
    ]);
    expect(of("mailed-b@example.test")).toMatchObject([{ orderIds: [b.id] }]);
  });
});

describe("erasing", () => {
  it("erases an address's orders, keeping the money and the ledger", async () => {
    const o = await paidOrder([{ ticketTypeId: passId, quantity: 1 }], {
      email: "Erase.Me@example.test",
    });
    const kept = await paidOrder([{ ticketTypeId: passId, quantity: 1 }]);
    const r = await ok(call("POST", "/v1/orders/erase", { email: "erase.me@EXAMPLE.test" }));
    expect(r.orders).toBe(1);
    const d = await read(o.id);
    expect(d.order.email).toBeUndefined();
    expect(d.order.name).toBeUndefined();
    expect(d.order.anonymizedAt).toBeDefined();
    expect(d.tickets[0].holderName).toBeUndefined();
    expect(d.order.state).toBe("paid");
    expect(d.payments).toHaveLength(1);
    expect(d.ledger).toHaveLength(1);
    expect((await read(kept.id)).order.email).toBe("buyer@example.test");
    expect(d.audit.map((a: Body) => a.action)).toEqual(["order.erase"]);
    expect((await ok(call("GET", "/v1/orders?q=Erase.Me"))).items).toEqual([]);
  });
});
