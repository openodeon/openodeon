/**
 * Staff's orders through /v1, on a fake Stripe: who may (sales yes; editors, viewers and support
 * access no), the list and its filters, one order with its trail, the buyer's address and its
 * links, resending, cancelling a ticket or an order (stock and codes' uses back exactly once),
 * marking paid, orders staff make (comps at zero, prices of their own, stock and codes' limits,
 * test orders), refunds (per-ticket tax reversed exactly, part and full, a refusal, no answer, a
 * repeated request, a refund the dashboard made before or after, the webhook of our own refund),
 * disputes (blocked, mailed, unblocked once won), erasing an address, the reports against the ledger, test orders left out and removed,
 * and mailing a session's buyers.
 */
import { randomBytes } from "node:crypto";
import { runAutomaticRefund, solveFormChallenge } from "@openodeon/core";
import { withOrg } from "@openodeon/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ticketsDisputeMailTask,
  ticketsHolderMailTask,
  ticketsRefundMailTask,
} from "../../src/jobs/index.ts";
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

describe("the list", () => {
  it("searches by code, address, buyer and holder, filters by state, session, type and test, and pages", async () => {
    const a = await paidOrder([{ ticketTypeId: adultId, sessionId: sessions[0], quantity: 1 }], {
      email: "Zora@Example.test",
      name: "Zora Quill",
    });
    const b = await paidOrder([{ ticketTypeId: passId, quantity: 1 }], {
      email: "yuri@example.test",
    });
    const list = (q: string) => ok(call("GET", `/v1/orders?edition=${editionId}&${q}`));
    expect((await list(`q=${a.code.toLowerCase()}`)).items.map((o: Body) => o.id)).toEqual([a.id]);
    expect((await list("q=zora")).items.map((o: Body) => o.id)).toEqual([a.id]);
    expect((await list("q=quill")).items.map((o: Body) => o.id)).toEqual([a.id]);
    expect((await list(`email=ZORA@example.test`)).items.map((o: Body) => o.id)).toEqual([a.id]);
    const holder = (await read(a.id)).tickets[0].holderName as string;
    expect((await list(`q=${encodeURIComponent(holder)}`)).items.map((o: Body) => o.id)).toContain(
      a.id,
    );
    expect((await list(`session=${sessions[0]}`)).items.map((o: Body) => o.id)).toContain(a.id);
    expect((await list(`session=${sessions[0]}`)).items.map((o: Body) => o.id)).not.toContain(b.id);
    expect((await list(`type=${passId}`)).items.map((o: Body) => o.id)).toContain(b.id);
    expect((await list("state=paid")).items.every((o: Body) => o.state === "paid")).toBe(true);
    expect((await list("test=true")).items).toEqual([]);
    const item = (await list(`q=${a.code}`)).items[0];
    expect(item).toMatchObject({
      code: a.code,
      state: "paid",
      paymentStatus: "paid",
      email: "Zora@Example.test",
      total: 1200,
      paid: 1200,
      refunded: 0,
      refundable: 1200,
      tickets: 1,
      needsReview: false,
    });
    // Pages, newest first, without repeats.
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: Body = await list(`limit=2${cursor ? `&cursor=${cursor}` : ""}`);
      expect(page.items.length).toBeLessThanOrEqual(2);
      seen.push(...page.items.map((o: Body) => o.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(new Set(seen).size).toBe(seen.length);
    const all = await list("limit=200");
    expect(seen).toEqual(all.items.map((o: Body) => o.id));
    expect((await fails(call("GET", "/v1/orders?state=nope"), 400)).field).toBe("state");
    expect((await fails(call("GET", "/v1/orders?limit=0"), 400)).field).toBe("limit");
  });
});

describe("one order", () => {
  it("holds its lines, tickets, payments, attempts, ledger and trail", async () => {
    const o = await paidOrder([{ ticketTypeId: adultId, sessionId: sessions[0], quantity: 2 }]);
    const d = await read(o.id);
    expect(d.order).toMatchObject({ id: o.id, state: "paid", total: 2400, source: "web" });
    expect(d.lines).toHaveLength(1);
    expect(d.tickets).toHaveLength(2);
    expect(d.tickets[0]).toMatchObject({ name: "Adult", price: 1200, tax: 109, state: "valid" });
    expect(d.sessions[0]).toMatchObject({ id: sessions[0], label: "Film 1", title: "Film 1" });
    // The buyer's page says what each ticket is for, its receipt too.
    const view = await ok(
      call("GET", `/v1/events/${eventId}/orders/${o.token}`, undefined, undefined),
    );
    expect(view.sessions[0]).toMatchObject({
      title: "Film 1",
      startsAt: "2099-07-08T20:00:00Z",
      endsAt: "2099-07-08T22:00:00Z",
    });
    expect(view.receipt.lines[0]).toMatchObject({ description: "Adult", session: "Film 1" });
    expect(d.payments).toMatchObject([{ provider: "stripe", amount: 2400, state: "confirmed" }]);
    expect(d.attempts).toMatchObject([{ number: 1, state: "completed" }]);
    expect(d.ledger.map((l: Body) => l.kind)).toEqual(["sold", "sold"]);
    expect(d.audit).toEqual([]);
    expect((await fails(call("GET", `/v1/orders/${crypto.randomUUID()}`), 404)).code).toBe(
      "not_found",
    );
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

  it("revokes the links or sends the confirmation again without a new address, and wants one of the three", async () => {
    const o = await paidOrder([{ ticketTypeId: passId, quantity: 1 }], {
      email: "kept@example.test",
    });
    await ok(call("PATCH", `/v1/orders/${o.id}`, { revokeLinks: true }));
    expect(
      (await call("GET", `/v1/events/${eventId}/orders/${o.token}`, undefined, undefined)).status,
    ).toBe(404);
    await ok(call("PATCH", `/v1/orders/${o.id}`, { resend: true }));
    expect((await jobsOf("tickets.confirmation")).filter((j) => j.orderId === o.id)).toHaveLength(
      2,
    );
    const d = await read(o.id);
    expect(d.order.email).toBe("kept@example.test");
    expect(d.order.tokenVersion).toBe(2);
    expect(d.audit).toMatchObject([
      { action: "order.revoke_links", summary: { revokeLinks: true, resend: false } },
      { action: "order.resend" },
    ]);
    for (const body of [{}, { revokeLinks: false }, { resend: false }]) {
      expect((await fails(call("PATCH", `/v1/orders/${o.id}`, body), 400)).field).toBe("email");
    }
  });

  it("sends the confirmation again for a paid order only", async () => {
    const o = await paidOrder([{ ticketTypeId: passId, quantity: 1 }]);
    expect((await call("POST", `/v1/orders/${o.id}/resend`)).status).toBe(204);
    expect((await jobsOf("tickets.confirmation")).filter((j) => j.orderId === o.id)).toHaveLength(
      2,
    );
    const held = await hold([{ ticketTypeId: passId, quantity: 1 }]);
    expect((await fails(call("POST", `/v1/orders/${held.id}/resend`), 409)).code).toBe(
      "order_not_paid",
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

  it("cancels a pending or paid order, and refuses a held one", async () => {
    const o = await paidOrder([{ ticketTypeId: passId, quantity: 2 }]);
    const before = await taken(pools.pass!);
    const d = await ok(call("POST", `/v1/orders/${o.id}/cancel`));
    expect(d.order.state).toBe("cancelled");
    expect(d.tickets.every((t: Body) => t.state === "cancelled")).toBe(true);
    expect(await taken(pools.pass!)).toBe(before - 2);
    expect(d.order.paymentStatus).toBe("paid");
    expect((await fails(call("POST", `/v1/orders/${o.id}/cancel`), 409)).code).toBe(
      "order_not_cancellable",
    );
    const held = await hold([{ ticketTypeId: passId, quantity: 1 }]);
    expect((await fails(call("POST", `/v1/orders/${held.id}/cancel`), 409)).code).toBe(
      "order_not_cancellable",
    );
    // A cancelled order's money is refunded on its own.
    const r = await ok(call("POST", `/v1/orders/${o.id}/refunds`, { requestKey: key() }), 201);
    expect(r.amount).toBe(10_000);
    // The hold above still holds its one; the refund freed nothing again.
    expect(await taken(pools.pass!)).toBe(before - 1);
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

  it("sells at a price of its own, paid by hand with a receipt number, or pending until marked paid", async () => {
    const paid = await ok(
      call("POST", "/v1/orders", {
        editionId,
        requestKey: key(),
        email: "box@example.test",
        name: "Box Office",
        lines: [{ ticketTypeId: adultId, sessionId: sessions[0], quantity: 1, price: 1000 }],
        sendMail: false,
      }),
      201,
    );
    expect(paid.order).toMatchObject({ state: "paid", total: 1000, paid: 1000 });
    expect(paid.order.receiptNumber).toBeGreaterThan(0);
    expect(paid.payments).toMatchObject([{ provider: "manual", amount: 1000 }]);
    expect(paid.tickets[0]).toMatchObject({ price: 1000, tax: 91, taxRate: 10 });
    expect(
      (await jobsOf("tickets.confirmation")).filter((j) => j.orderId === paid.order.id),
    ).toEqual([]);
    const pending = await ok(
      call("POST", "/v1/orders", {
        editionId,
        requestKey: key(),
        email: "later@example.test",
        name: "Pays Later",
        lines: [{ ticketTypeId: passId, quantity: 1 }],
        paid: false,
      }),
      201,
    );
    expect(pending.order).toMatchObject({ state: "pending", total: 5000, tickets: 0 });
    // Marking it paid needs orders:issue, which the sales role holds.
    const marked = await ok(
      call("POST", `/v1/orders/${pending.order.id}/mark-paid`, undefined, sales),
    );
    expect(marked.order).toMatchObject({
      state: "paid",
      paid: 5000,
      paymentStatus: "paid",
      tickets: 1,
    });
    expect(marked.order.receiptNumber).toBeGreaterThan(paid.order.receiptNumber);
    expect(marked.audit.map((a: Body) => a.action)).toEqual(["order.create", "order.mark_paid"]);
    expect((await fails(call("POST", `/v1/orders/${pending.order.id}/mark-paid`), 409)).code).toBe(
      "order_paid",
    );
  });

  it("keeps the rules of stock and codes, and a test order takes no stock", async () => {
    const pool = pools[sessions[2]!]!;
    const line = { ticketTypeId: adultId, sessionId: sessions[2], quantity: 3 };
    const full = await fails(
      call("POST", "/v1/orders", {
        editionId,
        requestKey: key(),
        email: "a@example.test",
        name: "A",
        lines: [line],
      }),
      409,
    );
    expect(full).toMatchObject({ code: "sold_out", allocationId: pool });
    expect(await taken(pool)).toBe(0);
    const test = await ok(
      call("POST", "/v1/orders", {
        editionId,
        requestKey: key(),
        email: "t@example.test",
        name: "T",
        lines: [line],
        test: true,
      }),
      201,
    );
    expect(test.order).toMatchObject({ test: true, state: "paid" });
    expect(await taken(pool)).toBe(0);
    await ok(
      call("POST", "/v1/codes", {
        editionId,
        code: "ONCE-STAFF",
        effect: "percent",
        value: 50,
        appliesTo: "allTypes",
        maxUses: 1,
      }),
      201,
    );
    const coded = await ok(
      call("POST", "/v1/orders", {
        editionId,
        requestKey: key(),
        email: "c@example.test",
        name: "C",
        lines: [{ ticketTypeId: passId, quantity: 2 }],
        code: "once-staff",
      }),
      201,
    );
    expect(coded.lines.map((l: Body) => [l.quantity, l.price])).toEqual([
      [1, 2500],
      [1, 5000],
    ]);
    expect(
      (
        await fails(
          call("POST", "/v1/orders", {
            editionId,
            requestKey: key(),
            email: "c@example.test",
            name: "C",
            lines: [{ ticketTypeId: passId, quantity: 1 }],
            code: "ONCE-STAFF",
          }),
          422,
        )
      ).code,
    ).toBe("code_invalid");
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

  it("surfaces a refusal: the refund fails, its tickets stay cancelled and can be refunded again", async () => {
    const o = await paidOrder([{ ticketTypeId: passId, quantity: 1 }]);
    stripe.refusing.set("refund", { status: 400, code: "charge_already_refunded" });
    const err = await fails(call("POST", `/v1/orders/${o.id}/refunds`, { requestKey: key() }), 502);
    stripe.refusing.delete("refund");
    expect(err).toMatchObject({ code: "refund_refused", providerCode: "charge_already_refunded" });
    const d = await read(o.id);
    expect(d.refunds).toMatchObject([{ id: err.refundId, state: "failed" }]);
    expect(d.tickets[0]).toMatchObject({ state: "cancelled" });
    expect(d.tickets[0].refundId).toBeUndefined();
    expect(d.ledger.map((l: Body) => l.kind)).toEqual(["sold", "cancelled"]);
    expect(d.audit.map((a: Body) => a.action)).toEqual(["order.refund", "order.refund_refused"]);
    // Recorded by hand instead.
    const manual = await ok(
      call("POST", `/v1/orders/${o.id}/refunds`, { requestKey: key(), manual: true }),
      201,
    );
    expect(manual).toMatchObject({ state: "succeeded", manual: true, amount: 5000 });
  });

  it("leaves a refund pending when Stripe does not answer, and a job asks again with the same key", async () => {
    const o = await paidOrder([{ ticketTypeId: passId, quantity: 1 }]);
    stripe.failing.add("refund");
    const r = await ok(call("POST", `/v1/orders/${o.id}/refunds`, { requestKey: key() }), 201);
    stripe.failing.delete("refund");
    expect(r.state).toBe("pending");
    expect((await jobsOf("tickets.refund")).map((j) => j.refundId)).toContain(r.id);
    expect((await read(o.id)).order.refundable).toBe(0);
    const done = await runAutomaticRefund(s.container.orders.payments, s.orgId, r.id);
    expect(done!.state).toBe("succeeded");
    expect(refundCalls().filter((c) => c.key === `refund:${r.id}`)).toHaveLength(2);
    const d = await read(o.id);
    expect(d.refunds[0]).toMatchObject({ state: "succeeded" });
    expect(d.ledger.filter((l: Body) => l.kind === "refunded")).toMatchObject([
      { amount: -5000, tax: -868 },
    ]);
    expect((await jobsOf("tickets.refund_mail")).map((j) => j.refundId)).toContain(r.id);
  });

  it("books a part refund made in the dashboard without a ticket, then caps what staff refund after it", async () => {
    const o = await paidOrder([{ ticketTypeId: passId, quantity: 2 }]);
    stripe.dashboardRefund(o.charge, 1000);
    await webhook("charge.refunded", { id: o.charge, object: "charge" });
    let d = await read(o.id);
    expect(d.order).toMatchObject({
      needsReview: true,
      paymentStatus: "partlyRefunded",
      refundable: 9000,
    });
    expect(d.ledger.filter((l: Body) => l.kind === "refunded")).toMatchObject([
      { amount: -1000, tax: 0 },
    ]);
    expect(d.ledger.find((l: Body) => l.kind === "refunded").ticketId).toBeUndefined();
    const [a, b] = d.tickets;
    await ok(
      call("POST", `/v1/orders/${o.id}/refunds`, { requestKey: key(), ticketIds: [a.id] }),
      201,
    );
    const last = await ok(
      call("POST", `/v1/orders/${o.id}/refunds`, { requestKey: key(), ticketIds: [b.id] }),
      201,
    );
    expect(last.amount).toBe(4000);
    d = await read(o.id);
    expect(d.order).toMatchObject({ paymentStatus: "refunded", refundable: 0 });
    const refunded = d.ledger.filter((l: Body) => l.kind === "refunded");
    expect(refunded.reduce((n: number, l: Body) => n + l.amount, 0)).toBe(-10_000);
    await ok(call("POST", `/v1/orders/${o.id}/reviewed`));
    expect((await read(o.id)).order.needsReview).toBe(false);
  });

  it("books a full refund made in the dashboard after a staff refund on the tickets left", async () => {
    const o = await paidOrder([{ ticketTypeId: passId, quantity: 3 }]);
    const first = (await read(o.id)).tickets[0];
    await ok(
      call("POST", `/v1/orders/${o.id}/refunds`, { requestKey: key(), ticketIds: [first.id] }),
      201,
    );
    const before = await taken(pools.pass!);
    stripe.dashboardRefund(o.charge, 10_000);
    await webhook("charge.refunded", { id: o.charge, object: "charge" });
    const d = await read(o.id);
    expect(d.tickets.every((t: Body) => t.state === "cancelled" && t.refundId)).toBe(true);
    expect(await taken(pools.pass!)).toBe(before - 2);
    const rows = d.ledger.filter((l: Body) => l.kind === "refunded");
    expect(rows.map((l: Body) => [l.ticketId, l.amount])).toEqual(
      d.tickets.map((t: Body) => [t.id, -5000]),
    );
    expect(d.order.paymentStatus).toBe("refunded");
  });
});

describe("refund receipts", () => {
  it("give each refund a receipt of its own on the order page and in its mail, naming the receipt it refunds", async () => {
    const o = await paidOrder([
      { ticketTypeId: adultId, sessionId: sessions[0], quantity: 1 },
      { ticketTypeId: passId, quantity: 1 },
    ]);
    const page = () =>
      ok(call("GET", `/v1/events/${eventId}/orders/${o.token}`, undefined, undefined));
    expect((await page()).refunds).toBeUndefined();
    const adult = (await read(o.id)).tickets.find((t: Body) => t.ticketTypeId === adultId);
    const first = await ok(
      call("POST", `/v1/orders/${o.id}/refunds`, { requestKey: key(), ticketIds: [adult.id] }),
      201,
    );
    // Cancelled, then the rest refunded: the order keeps its receipt, and both refunds name it.
    await ok(call("POST", `/v1/orders/${o.id}/cancel`));
    const rest = await ok(call("POST", `/v1/orders/${o.id}/refunds`, { requestKey: key() }), 201);
    const view = await page();
    expect(view.state).toBe("cancelled");
    const receipt = view.receipt.number as number;
    expect(receipt).toBeGreaterThan(0);
    expect(view.refunds).toEqual([
      {
        id: first.id,
        number: first.receiptNumber,
        refunds: receipt,
        issuedAt: expect.stringMatching(/Z$/),
        lines: [
          {
            description: "Adult",
            session: "Film 1",
            quantity: 1,
            price: 1200,
            total: 1200,
            taxRate: 10,
          },
        ],
        taxes: [{ rate: 10, gross: 1200, tax: 109, net: 1091 }],
        amount: 1200,
        tax: 109,
        currency: "EUR",
      },
      {
        id: rest.id,
        number: rest.receiptNumber,
        refunds: receipt,
        issuedAt: expect.stringMatching(/Z$/),
        lines: [{ description: "Pass", quantity: 1, price: 5000, total: 5000, taxRate: 21 }],
        taxes: [{ rate: 21, gross: 5000, tax: 868, net: 4132 }],
        amount: 5000,
        tax: 868,
        currency: "EUR",
      },
    ]);
    expect(rest.receiptNumber).toBeGreaterThan(first.receiptNumber);
    expect(first.receiptNumber).toBeGreaterThan(receipt);
    // The plain-text mail says the same.
    const sent: MailMessage[] = [];
    await ticketsRefundMailTask.run(
      { refundId: first.id },
      taskContext({ configured: true, send: async (m) => void sent.push(m) }),
    );
    const text = sent[0]!.text;
    expect(text).toContain(`We refunded €12.00 of your order ${o.code}.`);
    expect(text).toContain(`Refund receipt ${first.receiptNumber}`);
    expect(text).toMatch(/Issued \w+ \d+, 20\d\d/);
    expect(text).toContain(`It refunds receipt ${receipt}.`);
    expect(text).toContain("Fest SL");
    expect(text).toContain("1 × Adult (Film 1)  €12.00");
    expect(text).toContain("Refunded: €12.00");
    expect(text).toContain("Tax refunded at 10 %: €1.09");
  });

  it("list a part refund made in the dashboard without tickets, and no automatic refund", async () => {
    const o = await paidOrder([{ ticketTypeId: passId, quantity: 2 }]);
    stripe.dashboardRefund(o.charge, 1000);
    await webhook("charge.refunded", { id: o.charge, object: "charge" });
    const view = await ok(
      call("GET", `/v1/events/${eventId}/orders/${o.token}`, undefined, undefined),
    );
    expect(view.refunds).toMatchObject([
      { refunds: view.receipt.number, lines: [], taxes: [], amount: 1000, tax: 0 },
    ]);
    expect(view.refunds[0].number).toBeGreaterThan(view.receipt.number);
  });
});

describe("checkouts staff supersede", () => {
  /** A held order whose buyer opened Stripe's checkout. */
  async function checkingOut(lines: Line[]) {
    const held = await hold(lines);
    const r = await ok(
      call(
        "POST",
        `/v1/events/${eventId}/orders/${held.token}/pay`,
        { email: "late@example.test", name: "Late Buyer", acceptTerms: true },
        undefined,
      ),
    );
    return { ...held, sid: new URL(r.url).pathname.slice(1) } as Body;
  }
  const attempt = async (sid: string) =>
    (
      await owner.query("SELECT id, state FROM payment_attempts WHERE checkout_session_id = $1", [
        sid,
      ])
    ).rows[0] as Body;
  /** A second checkout of a paid order, open at Stripe, as a payment start would leave it. */
  async function openCheckout(orderId: string) {
    const [a] = (
      await owner.query(
        `INSERT INTO payment_attempts (org_id, order_id, number, state)
         VALUES ($1, $2, 2, 'open') RETURNING id`,
        [s.orgId, orderId],
      )
    ).rows as Body[];
    const cs = await stripe.createPayment(
      { apiKey: "", webhookSecret: "" },
      {
        orderId,
        attemptId: a!.id,
        amount: 5000,
        currency: "EUR",
        lines: [],
        expiresAt: 0,
        successUrl: "",
        cancelUrl: "",
        idempotencyKey: key(),
      },
    );
    await owner.query("UPDATE payment_attempts SET checkout_session_id = $2 WHERE id = $1", [
      a!.id,
      cs.id,
    ]);
    return cs.id;
  }

  it("expire the open checkout at Stripe when staff mark the order paid, so the buyer cannot pay it", async () => {
    const o = await checkingOut([{ ticketTypeId: passId, quantity: 1 }]);
    const a = await attempt(o.sid);
    const d = await ok(call("POST", `/v1/orders/${o.id}/mark-paid`));
    expect(stripe.sessions.get(o.sid)!.status).toBe("expired");
    expect(d.attempts).toMatchObject([{ id: a.id, state: "expired" }]);
    expect(d.payments).toMatchObject([{ provider: "manual", amount: 5000 }]);
    expect(d.refunds).toEqual([]);
  });

  it("refund a payment made on the checkout before staff marked the order paid, keeping one", async () => {
    const o = await checkingOut([{ ticketTypeId: passId, quantity: 1 }]);
    // Paid at Stripe; its webhook has not come yet.
    stripe.pay(o.sid);
    const d = await ok(call("POST", `/v1/orders/${o.id}/mark-paid`));
    expect(d.order).toMatchObject({ state: "paid", tickets: 1 });
    expect(d.attempts).toMatchObject([{ state: "completed" }]);
    expect(d.payments.map((p: Body) => p.provider).sort()).toEqual(["manual", "stripe"]);
    expect(d.refunds).toMatchObject([
      { source: "automatic", reason: "duplicate", amount: 5000, state: "pending" },
    ]);
    // The webhook after it changes nothing.
    await webhook("checkout.session.completed", stripe.object(o.sid));
    expect((await read(o.id)).refunds).toHaveLength(1);
    const mailed: string[] = [];
    const done = await runAutomaticRefund(
      s.container.orders.payments,
      s.orgId,
      d.refunds[0].id,
      async (_tx, r) => void mailed.push(r.refundId),
    );
    expect(done).toMatchObject({ state: "succeeded", reason: "duplicate" });
    expect(mailed).toEqual([d.refunds[0].id]);
    const view = await ok(
      call("GET", `/v1/events/${eventId}/orders/${o.token}`, undefined, undefined),
    );
    expect(view.refunds).toBeUndefined();
  });

  it("refund a payment made while Stripe did not answer, after staff marked the order paid", async () => {
    const o = await checkingOut([{ ticketTypeId: passId, quantity: 1 }]);
    stripe.failing.add("expirePayment");
    const d = await ok(call("POST", `/v1/orders/${o.id}/mark-paid`)).finally(() =>
      stripe.failing.delete("expirePayment"),
    );
    expect(d.attempts).toMatchObject([{ state: "superseding" }]);
    expect(stripe.sessions.get(o.sid)!.status).toBe("open");
    stripe.pay(o.sid);
    await webhook("checkout.session.completed", stripe.object(o.sid));
    const after = await read(o.id);
    expect(after.order).toMatchObject({ state: "paid", tickets: 1 });
    expect(after.attempts).toMatchObject([{ state: "completed" }]);
    expect(after.refunds).toMatchObject([
      { source: "automatic", reason: "duplicate", amount: 5000, state: "pending" },
    ]);
    expect((await jobsOf("tickets.refund")).map((j) => j.refundId)).toContain(after.refunds[0].id);
  });

  it("expire an open checkout when staff cancel the order; paid while Stripe did not answer, it is refunded and the buyer mailed", async () => {
    const answered = await paidOrder([{ ticketTypeId: passId, quantity: 1 }]);
    const sid = await openCheckout(answered.id);
    const d = await ok(call("POST", `/v1/orders/${answered.id}/cancel`));
    expect(stripe.sessions.get(sid)!.status).toBe("expired");
    expect(d.attempts.find((a: Body) => a.number === 2)).toMatchObject({ state: "expired" });

    const o = await paidOrder([{ ticketTypeId: passId, quantity: 1 }]);
    const late = await openCheckout(o.id);
    stripe.failing.add("expirePayment");
    await ok(call("POST", `/v1/orders/${o.id}/cancel`)).finally(() =>
      stripe.failing.delete("expirePayment"),
    );
    expect((await attempt(late)).state).toBe("superseding");
    stripe.pay(late);
    await webhook("checkout.session.completed", stripe.object(late));
    const after = await read(o.id);
    expect(after.order.state).toBe("cancelled");
    expect((await attempt(late)).state).toBe("completed");
    const auto = after.refunds.find((r: Body) => r.source === "automatic");
    expect(auto).toMatchObject({ reason: "cancelled", amount: 5000, state: "pending" });
    const done = await runAutomaticRefund(s.container.orders.payments, s.orgId, auto.id);
    expect(done!.state).toBe("succeeded");
    const sent: MailMessage[] = [];
    await ticketsRefundMailTask.run(
      { refundId: auto.id },
      taskContext({ configured: true, send: async (m) => void sent.push(m) }),
    );
    expect(sent[0]!.text).toContain(
      `Your order ${o.code} was cancelled before your payment arrived, so we refunded €50.00.`,
    );
  });
});

describe("the tickets product off", () => {
  it("refuses new orders, codes and their checks, and keeps orders, their pages and refunds working", async () => {
    const o = await paidOrder([{ ticketTypeId: passId, quantity: 2 }]);
    const view = await ok(
      call("GET", `/v1/events/${eventId}/orders/${o.token}`, undefined, undefined),
    );
    await owner.query(
      `INSERT INTO event_products (org_id, event_id, product, enabled) VALUES ($1, $2, 'tickets', false)
       ON CONFLICT (org_id, event_id, product) DO UPDATE SET enabled = false`,
      [s.orgId, eventId],
    );
    try {
      const c = await ok(
        call("GET", `/v1/events/${eventId}/orders/challenge`, undefined, undefined),
      );
      const pow = (await solveFormChallenge(c.challenge, c.bits))!;
      const held = await call(
        "POST",
        `/v1/events/${eventId}/orders`,
        { basketId: key(), lines: [{ ticketTypeId: passId, quantity: 1 }], pow, source: "web" },
        undefined,
        { "x-forwarded-for": nextIp() },
      );
      expect(held.status).toBe(403);
      expect(held.body.error).toMatchObject({ code: "product_disabled" });
      const staffOrder = await fails(
        call("POST", "/v1/orders", {
          editionId,
          requestKey: key(),
          email: "off@example.test",
          name: "Off",
          lines: [{ ticketTypeId: passId, quantity: 1 }],
        }),
        403,
      );
      expect(staffOrder.code).toBe("product_disabled");
      const code = await fails(
        call("POST", "/v1/codes", {
          editionId,
          code: "PRODUCT-OFF",
          effect: "none",
          appliesTo: "allTypes",
        }),
        403,
      );
      expect(code.code).toBe("product_disabled");
      const check = await fails(
        call("POST", `/v1/events/${eventId}/codes/check`, { code: "ANY-CODE" }, undefined, {
          "x-forwarded-for": nextIp(),
        }),
        403,
      );
      expect(check.code).toBe("product_disabled");
      // What was sold keeps working: the order and ticket pages, and a refund.
      expect(
        (await ok(call("GET", `/v1/events/${eventId}/orders/${o.token}`, undefined, undefined)))
          .state,
      ).toBe("paid");
      const ticket = await ok(
        call(
          "GET",
          `/v1/events/${eventId}/tickets/${view.tickets[0].viewToken}`,
          undefined,
          undefined,
        ),
      );
      expect(ticket.ticket.id).toBe(view.tickets[0].id);
      const r = await ok(
        call("POST", `/v1/orders/${o.id}/refunds`, {
          requestKey: key(),
          ticketIds: [view.tickets[0].id],
        }),
        201,
      );
      expect(r).toMatchObject({ state: "succeeded", amount: 5000 });
    } finally {
      await owner.query("DELETE FROM event_products WHERE event_id = $1 AND product = 'tickets'", [
        eventId,
      ]);
    }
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

  it("keeps a lost dispute's tickets blocked", async () => {
    const o = await paidOrder([{ ticketTypeId: passId, quantity: 1 }]);
    await dispute("dp_staff_2", o.charge, "charge.dispute.created", "needs_response");
    await dispute("dp_staff_2", o.charge, "charge.dispute.closed", "lost");
    expect((await fails(call("POST", `/v1/orders/${o.id}/unblock`), 409)).status).toBe("lost");
    expect((await read(o.id)).tickets[0].state).toBe("blocked");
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

describe("reports", () => {
  it("sums the ledger by type, session, day and tax rate, leaving test orders out", async () => {
    const r = await ok(call("GET", `/v1/orders/report?edition=${editionId}`));
    const ledger = (
      await owner.query(
        `SELECT kind, amount, tax, ticket_type_id, session_id, tax_rate FROM ticket_ledger
         WHERE edition_id = $1 AND NOT test`,
        [editionId],
      )
    ).rows as Body[];
    const sum = (rows: Body[], f: (l: Body) => number) => rows.reduce((n, l) => n + f(l), 0);
    const expected = (rows: Body[]) => {
      const sold = rows.filter((l) => l.kind === "sold");
      const refunded = rows.filter((l) => l.kind === "refunded");
      return {
        sold: sold.length,
        cancelled: rows.filter((l) => l.kind === "cancelled").length,
        valid: sold.length - rows.filter((l) => l.kind === "cancelled").length,
        gross: sum(sold, (l) => l.amount),
        refunded: 0 - sum(refunded, (l) => l.amount) || 0,
        revenue: sum(sold, (l) => l.amount) + sum(refunded, (l) => l.amount),
        tax: sum([...sold, ...refunded], (l) => l.tax),
      };
    };
    expect(r.total).toEqual(expected(ledger));
    expect(r.currency).toBe("EUR");
    for (const g of r.byType) {
      expect(g, String(g.ticketTypeId)).toMatchObject(
        expected(ledger.filter((l) => l.ticket_type_id === g.ticketTypeId)),
      );
    }
    for (const g of r.bySession) {
      expect(g).toMatchObject(expected(ledger.filter((l) => l.session_id === g.sessionId)));
    }
    expect(r.byType.find((g: Body) => g.ticketTypeId === passId).name).toBe("Pass");
    expect(sum(r.byDay, (g) => g.revenue)).toBe(r.total.revenue);
    expect(sum(r.byTaxRate, (g) => g.revenue)).toBe(r.total.revenue);
    // A test order's rows are in the ledger and in no report.
    const testRows = await owner.query(
      "SELECT count(*)::int AS n FROM ticket_ledger WHERE edition_id = $1 AND test",
      [editionId],
    );
    expect(testRows.rows[0]!.n).toBeGreaterThan(0);
  });

  it("exports the orders as CSV, formula-safe and without test orders", async () => {
    const o = await paidOrder([{ ticketTypeId: passId, quantity: 1 }], { name: "=HYPERLINK(1)" });
    const r = await call("GET", `/v1/orders/export?edition=${editionId}`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("text/csv");
    const lines = r.text.replace(/^﻿/, "").split("\r\n");
    expect(lines[0]).toBe(
      "code,createdAt,state,paymentStatus,source,email,name,locale,currency,total,paid,refunded,tickets,receiptNumber,paidAt",
    );
    expect(lines.find((l) => l.startsWith(o.code))).toContain(",'=HYPERLINK(1),");
    const tests = (
      await owner.query("SELECT code FROM orders WHERE edition_id = $1 AND test", [editionId])
    ).rows as Body[];
    for (const t of tests) expect(r.text).not.toContain(t.code);
  });

  it("lists a session's and a day's valid tickets for the door, as CSV and as a page to print", async () => {
    const o = await paidOrder(
      [
        { ticketTypeId: adultId, sessionId: sessions[1], quantity: 1 },
        { ticketTypeId: dayId, quantity: 1 },
      ],
      { name: "<b>Door</b>" },
    );
    const csv = await call("GET", `/v1/orders/door-list?session=${sessions[1]}`);
    expect(csv.status).toBe(200);
    expect(csv.text.replace(/^﻿/, "").split("\r\n")[0]).toBe("holder,buyer,type,order,checked");
    expect(csv.text).toContain(o.code);
    const day = await call("GET", `/v1/orders/door-list?edition=${editionId}&day=2099-07-10`);
    expect(day.text).toContain(o.code);
    const otherDay = await call("GET", `/v1/orders/door-list?edition=${editionId}&day=2099-07-09`);
    expect(otherDay.text).not.toContain(`Friday,${o.code}`);
    const page = await call(
      "GET",
      `/v1/orders/door-list?session=${sessions[1]}&format=html`,
      undefined,
      sales,
    );
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toContain("text/html");
    expect(page.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(page.text).toContain(o.code);
    expect(page.text).not.toContain("<script");
    expect(
      (
        await call(
          "GET",
          `/v1/orders/door-list?session=${sessions[1]}&format=html`,
          undefined,
          editor,
        )
      ).status,
    ).toBe(403);
    expect((await fails(call("GET", `/v1/orders/door-list?edition=${editionId}`), 400)).field).toBe(
      "session",
    );
  });
});

describe("test orders", () => {
  it("are left out of the door list and the codes report", async () => {
    await ok(
      call("POST", "/v1/codes", {
        editionId,
        code: "TEST-OR-NOT",
        effect: "percent",
        value: 10,
        appliesTo: "allTypes",
        tag: "c10",
      }),
      201,
    );
    const order = (test: boolean) =>
      ok(
        call("POST", "/v1/orders", {
          editionId,
          requestKey: key(),
          email: "c10@example.test",
          name: test ? "Tess Test" : "Rea Real",
          lines: [{ ticketTypeId: adultId, sessionId: sessions[1], quantity: 1 }],
          code: "TEST-OR-NOT",
          test,
        }),
        201,
      );
    const test = await order(true);
    const real = await order(false);
    const door = await call("GET", `/v1/orders/door-list?session=${sessions[1]}`);
    expect(door.text).toContain(real.order.code);
    expect(door.text).not.toContain(test.order.code);
    expect(door.text).not.toContain("Tess Test");
    const report = await ok(call("GET", `/v1/codes/report?edition=${editionId}`));
    expect(report.items.find((i: Body) => i.tag === "c10")).toEqual({
      tag: "c10",
      codes: 1,
      used: 1,
      held: 0,
      sold: 1,
      discount: 120,
    });
  });

  it("removes an edition's test orders with their ledger rows, and only them", async () => {
    const real = (await owner.query("SELECT count(*)::int AS n FROM ticket_ledger WHERE NOT test"))
      .rows[0]!.n;
    const one = await ok(
      call("POST", "/v1/orders", {
        editionId,
        requestKey: key(),
        email: "t@example.test",
        name: "T",
        lines: [{ ticketTypeId: passId, quantity: 1 }],
        test: true,
      }),
      201,
    );
    const real2 = await paidOrder([{ ticketTypeId: passId, quantity: 1 }]);
    expect((await fails(call("DELETE", `/v1/orders/${real2.id}`), 409)).code).toBe(
      "not_test_order",
    );
    expect((await call("DELETE", `/v1/orders/${one.order.id}`)).status).toBe(204);
    expect((await call("GET", `/v1/orders/${one.order.id}`)).status).toBe(404);
    const r = await ok(call("POST", "/v1/orders/remove-test", { editionId }));
    expect(r.removed).toBeGreaterThan(0);
    expect((await ok(call("GET", `/v1/orders?edition=${editionId}&test=true`))).items).toEqual([]);
    const after = (await owner.query("SELECT count(*)::int AS n FROM ticket_ledger WHERE NOT test"))
      .rows[0]!.n;
    expect(after).toBe(real + 1);
    // Real orders stay, with their tickets.
    expect((await read(real2.id)).order).toMatchObject({ state: "paid", tickets: 1 });
    expect(
      (await owner.query("SELECT count(*)::int AS n FROM ticket_ledger WHERE test")).rows[0]!.n,
    ).toBe(0);
  });
});

describe("mail to a session's buyers", () => {
  it("enqueues one mail per address, under the organization's identity, a few times a day at most", async () => {
    const a = await paidOrder([{ ticketTypeId: adultId, sessionId: sessions[1], quantity: 1 }], {
      email: "one@example.test",
    });
    await paidOrder([{ ticketTypeId: adultId, sessionId: sessions[1], quantity: 1 }], {
      email: "ONE@example.test",
    });
    const before = (await jobsOf("tickets.holder_mail")).length;
    // Counted before sending: the addresses once each, whatever their case.
    const count = await ok(call("GET", `/v1/sessions/${sessions[1]}/mail-holders`));
    const r = await ok(
      call("POST", `/v1/sessions/${sessions[1]}/mail-holders`, {
        subject: "Film 2 moves\nto room B",
        body: "It starts at the same time.",
      }),
      202,
    );
    const jobs = (await jobsOf("tickets.holder_mail")).slice(before);
    expect(jobs.length).toBe(r.recipients);
    expect(count.recipients).toBe(r.recipients);
    const mine = jobs.find((j) => j.email.toLowerCase() === "one@example.test")!;
    expect(mine.orderIds).toHaveLength(2);
    expect(mine.subject).toBe("Film 2 moves to room B");
    const sent: MailMessage[] = [];
    await ticketsHolderMailTask.run(
      mine as any,
      taskContext({ configured: true, send: async (m) => void sent.push(m) }),
    );
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe("Film 2 moves to room B");
    expect(sent[0]!.text).toContain("It starts at the same time.");
    expect(sent[0]!.text).toContain(`Order ${a.code}: https://site.test/order/${eventId}/`);
    await ok(
      call("POST", `/v1/sessions/${sessions[1]}/mail-holders`, { subject: "x", body: "y" }),
      202,
    );
    await ok(
      call("POST", `/v1/sessions/${sessions[1]}/mail-holders`, { subject: "x", body: "y" }),
      202,
    );
    const limited = await call("POST", `/v1/sessions/${sessions[1]}/mail-holders`, {
      subject: "x",
      body: "y",
    });
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBeTruthy();
    const audit = await owner.query(
      "SELECT count(*)::int AS n FROM audit_log WHERE action = 'session.mail_holders' AND entity_id = $1",
      [sessions[1]],
    );
    expect(audit.rows[0]!.n).toBe(3);
  });

  it("mails a staff refund to the buyer", async () => {
    const o = await paidOrder([{ ticketTypeId: passId, quantity: 1 }]);
    const r = await ok(call("POST", `/v1/orders/${o.id}/refunds`, { requestKey: key() }), 201);
    const sent: MailMessage[] = [];
    await ticketsRefundMailTask.run(
      { refundId: r.id },
      taskContext({ configured: true, send: async (m) => void sent.push(m) }),
    );
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain(`We refunded €50.00 of your order ${o.code}.`);
    expect(sent[0]!.html).toContain(`We refunded €50.00 of your order ${o.code}.`);
  });
});
