/**
 * Codes through /v1 (F1 to F3), on a fake Stripe: the resource (private, normalized, unique), what
 * a code applies to (only its scope, an explicit scope that never widens, uses counted per ticket
 * with the last one taken once under concurrency and given back by a lapsed hold), carrying a
 * single-use code over a replacement, the maths per ticket before tax, unlocking hidden types
 * without serving them anywhere else, the buyer's check and its rate limit, `maxPerOrder`, test
 * orders, cancelled tickets, generating, the CSV and the usage report.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  cancelTicket,
  orderMail,
  readMailIdentity,
  reconcileCodes,
  resourceCatalog,
  solveFormChallenge,
  sweepHolds,
  TOKEN_SCOPES,
} from "@openodeon/core";
import { withOrg } from "@openodeon/db";
import { sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { confirmationMail } from "../../src/tickets-mail.ts";
import { fakeStripe } from "./fake-stripe.ts";
import { feedSettled, sliceServer, type SliceServer } from "./helpers.ts";

type Body = Record<string, any>;

const WHSEC = "whsec_live_codes_secret";
const stripe = fakeStripe();
let s: SliceServer;
let owner: pg.Pool;
let eventId: string;
let editionId: string;
let liveAccount: string;
let adultId: string;
let passId: string;
let reducedId: string;
let hiddenId: string;
let lockedId: string;
let doomedId: string;
const sessions: string[] = [];
let passPool: string;

const call = async (
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
  cookie: string = s.cookie,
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
const nextIp = () => `203.0.${(++ipSeq % 200) + 1}.${(ipSeq % 250) + 1}`;

type Line = { ticketTypeId: string; sessionId?: string; quantity: number };

async function hold(
  lines: Line[],
  o: { code?: string; replaceOrderToken?: string; test?: boolean; testKey?: string } = {},
) {
  for (;;) {
    const c = await ok(call("GET", `/v1/events/${eventId}/orders/challenge`, undefined, {}, ""));
    const r = await call(
      "POST",
      `/v1/events/${eventId}/orders`,
      {
        basketId: randomBytes(18).toString("base64url"),
        lines,
        pow: await solveFormChallenge(c.challenge, c.bits),
        source: "web",
        ...o,
      },
      { "x-forwarded-for": nextIp() },
      "",
    );
    if (r.status !== 429 || r.body.error?.code !== "sales_busy") return r;
    await new Promise((res) => setTimeout(res, 50));
  }
}

const check = (code: string, ip = "198.18.0.1", body: Body = {}) =>
  call(
    "POST",
    `/v1/events/${eventId}/codes/check`,
    { code, ...body },
    { "x-forwarded-for": ip },
    "",
  );

let codeSeq = 0;
async function code(body: Body): Promise<Body> {
  return ok(
    call("POST", "/v1/codes", {
      editionId,
      code: `CODE-${++codeSeq}-${randomBytes(3).toString("hex")}`,
      effect: "percent",
      appliesTo: "allTypes",
      ...(body.effect === "none" ? {} : { value: 50 }),
      ...body,
    }),
    201,
  );
}

const used = async (id: string) =>
  (await owner.query("SELECT used FROM codes WHERE id = $1", [id])).rows[0]!.used as number;
const lapse = (id: string) =>
  owner.query("UPDATE orders SET held_until = now() - interval '5 minutes' WHERE id = $1", [id]);

async function payFree(token: string) {
  return ok(
    call(
      "POST",
      `/v1/events/${eventId}/orders/${token}/pay`,
      { email: "buyer@example.test", name: "Ana", acceptTerms: true },
      {},
      "",
    ),
  );
}

async function webhook(type: string, object: Record<string, unknown>) {
  const d = stripe.deliver(WHSEC, type, object, {});
  const res = await s.request(`/v1/webhooks/stripe/${liveAccount}`, {
    method: "POST",
    headers: d.headers,
    body: d.body,
  });
  return res.status;
}

async function pay(token: string) {
  const started = await payFree(token);
  const sid = new URL(started.url).pathname.slice(1);
  stripe.pay(sid);
  expect(await webhook("checkout.session.completed", stripe.object(sid))).toBe(200);
}

beforeAll(async () => {
  s = await sliceServer("codes-org", undefined, {
    config: {
      authSecret: "codes-test-secret-codes-test-secret-0123456789",
      forms: { powBits: 4 },
      mail: { kind: "smtp", url: "smtp://localhost:2525", from: "tickets@example.test" },
      site: { url: "https://site.test" },
    },
    paymentProviders: { stripe },
    signInLimits: false,
  });
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  eventId = (
    await ok(
      call("POST", "/v1/events", {
        name: { en: "Codes Fest" },
        slug: "codes-fest",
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
  for (let i = 0; i < 2; i++) {
    sessions.push(
      (
        await ok(
          call("POST", "/v1/sessions", {
            editionId,
            label: { en: `Film ${i + 1}` },
            startsAt: `2099-07-0${8 + i}T20:00:00Z`,
            endsAt: `2099-07-0${8 + i}T22:00:00Z`,
            status: "published",
          }),
          201,
        )
      ).id,
    );
  }
  const account = (mode: "live" | "test") =>
    ok(
      call("POST", "/v1/payment-accounts", {
        name: `Stripe ${mode}`,
        mode,
        provider: "stripe",
        legalName: "Fest SL",
        streetAddress: "Calle 1, Madrid",
      }),
      201,
    );
  liveAccount = (await account("live")).id;
  const testAccount = (await account("test")).id;
  await ok(
    call("PUT", `/v1/payment-accounts/${liveAccount}/credentials`, {
      restrictedKey: "rk_live_abcd1234",
      webhookSecret: WHSEC,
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
  reducedId = await type({ name: { en: "Reduced" }, scope: "edition", price: 3000, taxRate: 10 });
  hiddenId = await type({
    name: { en: "Crew" },
    description: { en: "For the crew" },
    scope: "edition",
    price: 1000,
    hidden: true,
  });
  lockedId = await type({
    name: { en: "Press" },
    scope: "edition",
    price: 800,
    requiresCode: true,
  });
  doomedId = await type({ name: { en: "Doomed" }, scope: "edition", price: 2000 });
  const list = await ok(
    call("POST", "/v1/price-lists", {
      editionId,
      name: "Standard",
      prices: [{ ticketTypeId: adultId, price: 1200 }],
    }),
    201,
  );
  for (const sid of sessions) {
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
  passPool = (
    await ok(
      call("POST", "/v1/allocations", {
        editionId,
        size: 500,
        ticketTypeIds: [passId, reducedId, hiddenId],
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

describe("the resource", () => {
  it("stores a code trimmed and upper case, unique among the edition's live codes", async () => {
    const c = await ok(
      call("POST", "/v1/codes", {
        editionId,
        code: "  summer-24 ",
        effect: "subtract",
        value: 200,
        appliesTo: "ticketTypes",
        ticketTypeIds: [passId],
        tag: "summer",
      }),
      201,
    );
    expect(c).toMatchObject({ code: "SUMMER-24", used: 0, appliesTo: "ticketTypes" });
    expect(
      (
        await fails(
          call("POST", "/v1/codes", {
            editionId,
            code: "Summer-24",
            effect: "none",
            appliesTo: "allTypes",
          }),
          409,
        )
      ).code,
    ).toBe("code_exists");
    const found = await ok(call("GET", `/v1/codes?edition=${editionId}&code=summer-24`));
    expect(found.items.map((x: Body) => x.id)).toEqual([c.id]);
    // `q` finds it by any part of its text, whatever the case.
    for (const q of ["summ", "mer-2", "24"]) {
      const searched = await ok(call("GET", `/v1/codes?edition=${editionId}&q=${q}`));
      expect(
        searched.items.map((x: Body) => x.id),
        q,
      ).toContain(c.id);
    }
    expect(
      (await ok(call("GET", `/v1/codes?edition=${editionId}&q=winter`))).items.map(
        (x: Body) => x.id,
      ),
    ).not.toContain(c.id);
    // Deleted, its text is free again.
    expect((await call("DELETE", `/v1/codes/${c.id}`)).status).toBe(204);
    await code({ code: "SUMMER-24" });
  });

  it("refuses an implicit scope and terms that do not fit the effect", async () => {
    const bad = (body: Body) =>
      call("POST", "/v1/codes", {
        editionId,
        code: `BAD-${randomBytes(3).toString("hex")}`,
        ...body,
      });
    // No scope at all, an empty list of types, a list without its scope.
    expect((await bad({ effect: "none" })).status).toBe(400);
    expect(
      (await bad({ effect: "none", appliesTo: "ticketTypes", ticketTypeIds: [] })).status,
    ).toBe(400);
    expect(
      (await bad({ effect: "none", appliesTo: "allTypes", ticketTypeIds: [passId] })).status,
    ).toBe(400);
    expect((await bad({ effect: "percent", value: 120, appliesTo: "allTypes" })).status).toBe(400);
    expect((await bad({ effect: "subtract", value: 1.5, appliesTo: "allTypes" })).status).toBe(400);
    expect((await bad({ effect: "none", value: 5, appliesTo: "allTypes" })).status).toBe(400);
    expect((await bad({ effect: "set", appliesTo: "allTypes" })).status).toBe(400);
    const other = await ok(
      call("POST", `/v1/editions?event=${eventId}`, {
        name: { en: "2100" },
        timeZone: "UTC",
        startsOn: "2100-07-08",
        endsOn: "2100-07-09",
      }),
      201,
    );
    const foreign = await ok(
      call("POST", "/v1/allocations", { editionId: other.id, size: 5, ticketTypeIds: [] }),
      201,
    );
    expect(
      (await fails(bad({ effect: "none", appliesTo: "allocation", allocationId: foreign.id }), 422))
        .field,
    ).toBe("allocationId");
  });

  it("is private: in no MCP tool, and no token scope opens it", () => {
    const codes = resourceCatalog().resources.find((r) => r.name === "codes");
    expect(codes?.private).toBe(true);
    expect((TOKEN_SCOPES as readonly string[]).includes("codes:write")).toBe(false);
    const tools = readFileSync(new URL("../../mcp/tools.json", import.meta.url), "utf8");
    expect(tools).not.toMatch(/codes_|"codes"|codes:write/);
  });
});

describe("applying a code", () => {
  it("touches only the tickets in its scope, per ticket before tax", async () => {
    const c = await code({ appliesTo: "ticketTypes", ticketTypeIds: [passId], value: 50 });
    const held = await ok(
      hold(
        [
          { ticketTypeId: passId, quantity: 2 },
          { ticketTypeId: reducedId, quantity: 1 },
        ],
        { code: c.code.toLowerCase() },
      ),
      201,
    );
    expect(held.discountCode).toBe(c.code);
    expect(held.lines).toMatchObject([
      {
        ticketTypeId: passId,
        quantity: 2,
        listPrice: 5000,
        discount: 2500,
        price: 2500,
        tax: 434,
        discountCode: c.code,
      },
      { ticketTypeId: reducedId, quantity: 1, listPrice: 3000, discount: 0, price: 3000, tax: 273 },
    ]);
    expect(held.lines[1].discountCode).toBeUndefined();
    expect(held.total).toBe(8000);
    expect(await used(c.id)).toBe(2);
  });

  it("names its scope: a deleted type is matched no more, never everything", async () => {
    const c = await code({ appliesTo: "ticketTypes", ticketTypeIds: [doomedId], value: 50 });
    expect((await call("DELETE", `/v1/ticket-types/${doomedId}`)).status).toBe(204);
    const held = await ok(hold([{ ticketTypeId: reducedId, quantity: 1 }], { code: c.code }), 201);
    expect(held.lines).toMatchObject([{ discount: 0, price: 3000 }]);
    expect(held.discountCode).toBeUndefined();
    expect(await used(c.id)).toBe(0);
    expect((await ok(check(c.code, "198.18.1.1"))).prices).toEqual([]);
    // Every type, said so.
    const all = await code({ appliesTo: "allTypes", effect: "subtract", value: 100 });
    const both = await ok(
      hold(
        [
          { ticketTypeId: reducedId, quantity: 1 },
          { ticketTypeId: adultId, sessionId: sessions[0], quantity: 1 },
        ],
        { code: all.code },
      ),
      201,
    );
    expect(both.lines.map((l: Body) => l.price)).toEqual([2900, 1100]);
  });

  it("applies a session's code to that session's tickets, a pool's to its pool's", async () => {
    const bySession = await code({ appliesTo: "session", sessionId: sessions[1], value: 25 });
    const held = await ok(
      hold(
        [
          { ticketTypeId: adultId, sessionId: sessions[0], quantity: 1 },
          { ticketTypeId: adultId, sessionId: sessions[1], quantity: 1 },
        ],
        { code: bySession.code },
      ),
      201,
    );
    expect(held.lines.map((l: Body) => l.price)).toEqual([1200, 900]);
    const checked = await ok(check(bySession.code, "198.18.2.1"));
    expect(checked.prices).toEqual([
      {
        ticketTypeId: adultId,
        sessionId: sessions[1],
        listPrice: 1200,
        price: 900,
        discount: 300,
        state: "onSale",
      },
    ]);
    const byPool = await code({ appliesTo: "allocation", allocationId: passPool, value: 10 });
    const pooled = await ok(
      hold(
        [
          { ticketTypeId: reducedId, quantity: 1 },
          { ticketTypeId: adultId, sessionId: sessions[0], quantity: 1 },
        ],
        { code: byPool.code },
      ),
      201,
    );
    expect(pooled.lines.map((l: Body) => l.price)).toEqual([2700, 1200]);
  });

  it("caps the tickets of one order with maxPerOrder, splitting a line", async () => {
    const c = await code({ effect: "subtract", value: 1000, maxPerOrder: 2 });
    const held = await ok(hold([{ ticketTypeId: passId, quantity: 3 }], { code: c.code }), 201);
    expect(held.lines).toMatchObject([
      { ticketTypeId: passId, quantity: 2, price: 4000, discountCode: c.code },
      { ticketTypeId: passId, quantity: 1, price: 5000 },
    ]);
    expect(held.total).toBe(13000);
    expect(await used(c.id)).toBe(2);
    // A locked type must fit whole.
    const unlock = await code({
      effect: "none",
      appliesTo: "ticketTypes",
      ticketTypeIds: [hiddenId],
      maxPerOrder: 2,
    });
    expect(
      await fails(hold([{ ticketTypeId: hiddenId, quantity: 3 }], { code: unlock.code }), 409),
    ).toMatchObject({ code: "code_limit", index: 0, available: 2 });
  });

  it("refuses a discounted total above zero under the provider's smallest charge", async () => {
    const c = await code({
      effect: "set",
      value: 20,
      appliesTo: "ticketTypes",
      ticketTypeIds: [reducedId],
    });
    expect(
      (await fails(hold([{ ticketTypeId: reducedId, quantity: 1 }], { code: c.code }), 422)).code,
    ).toBe("total_below_minimum");
    expect(await used(c.id)).toBe(0);
    // Free is free: paid at once, no provider.
    const free = await code({ effect: "percent", value: 100, maxUses: 1 });
    const held = await ok(
      hold([{ ticketTypeId: reducedId, quantity: 1 }], { code: free.code }),
      201,
    );
    expect(held.total).toBe(0);
    expect((await payFree(held.token)).state).toBe("paid");
    expect(await used(free.id)).toBe(1);
  });

  it("answers code_invalid for an unknown, a lapsed or a used-up code", async () => {
    const lines = [{ ticketTypeId: passId, quantity: 1 }];
    expect((await fails(hold(lines, { code: "NOPE-NOPE" }), 422)).code).toBe("code_invalid");
    const past = await code({ validUntil: "2020-01-01T00:00:00Z" });
    expect((await fails(hold(lines, { code: past.code }), 422)).code).toBe("code_invalid");
    const once = await code({ maxUses: 1 });
    await ok(hold(lines, { code: once.code }), 201);
    expect((await fails(hold(lines, { code: once.code }), 422)).code).toBe("code_invalid");
  });
});

describe("uses", () => {
  it("lets one of two buyers take the last use, and a lapsed hold gives it back", async () => {
    const c = await code({
      appliesTo: "ticketTypes",
      ticketTypeIds: [hiddenId],
      effect: "none",
      maxUses: 1,
    });
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        hold([{ ticketTypeId: hiddenId, quantity: 1 }], { code: c.code }),
      ),
    );
    const won = results.filter((r) => r.status === 201);
    expect(won).toHaveLength(1);
    for (const r of results.filter((x) => x.status !== 201)) {
      expect(r.body.error?.code).toBe("code_invalid");
    }
    expect(await used(c.id)).toBe(1);
    await lapse(won[0]!.body.id);
    await sweepHolds(s.container.orders.payments);
    expect(await used(c.id)).toBe(0);
    // A public type: the last use goes to one buyer, never twice.
    const d = await code({ maxUses: 1 });
    const two = await Promise.all(
      Array.from({ length: 4 }, () =>
        hold([{ ticketTypeId: passId, quantity: 1 }], { code: d.code }),
      ),
    );
    expect(two.filter((r) => r.status === 201)).toHaveLength(1);
    expect(await used(d.id)).toBe(1);
  });

  it("carries a single-use code over a replacement, and gives the uses back on a release", async () => {
    const c = await code({ maxUses: 1 });
    const first = await ok(hold([{ ticketTypeId: passId, quantity: 1 }], { code: c.code }), 201);
    const second = await ok(
      hold(
        [
          { ticketTypeId: passId, quantity: 1 },
          { ticketTypeId: reducedId, quantity: 1 },
        ],
        { code: c.code, replaceOrderToken: first.token },
      ),
      201,
    );
    expect(second.lines[0]).toMatchObject({ price: 2500, discountCode: c.code });
    expect(await used(c.id)).toBe(1);
    // Taking the code away: the same replacement without one.
    const third = await ok(
      hold([{ ticketTypeId: passId, quantity: 1 }], { replaceOrderToken: second.token }),
      201,
    );
    expect(third.discountCode).toBeUndefined();
    expect(await used(c.id)).toBe(0);
    expect(
      (await call("DELETE", `/v1/events/${eventId}/orders/${third.token}`, undefined, {}, ""))
        .status,
    ).toBe(204);
  });

  it("counts a sold ticket's use until the ticket is cancelled, and the ledger keeps the discount", async () => {
    const c = await code({ value: 20, tag: "press" });
    const held = await ok(hold([{ ticketTypeId: passId, quantity: 2 }], { code: c.code }), 201);
    await pay(held.token);
    expect(await used(c.id)).toBe(2);
    const view = await ok(
      call("GET", `/v1/events/${eventId}/orders/${held.token}`, undefined, {}, ""),
    );
    expect(view.state).toBe("paid");
    const ticket = (
      await owner.query("SELECT id, code_id, discount FROM tickets WHERE order_id = $1", [held.id])
    ).rows;
    expect(ticket.map((t) => [t.code_id, t.discount])).toEqual([
      [c.id, 1000],
      [c.id, 1000],
    ]);
    await withOrg(s.db, s.orgId, (tx) => cancelTicket(tx, ticket[0]!.id));
    expect(await used(c.id)).toBe(1);
    const report = await ok(call("GET", `/v1/codes/report?edition=${editionId}`));
    expect(report.items.find((r: Body) => r.tag === "press")).toEqual({
      tag: "press",
      codes: 1,
      used: 1,
      held: 0,
      sold: 1,
      discount: 1000,
    });
  });

  it("takes no use for a test order", async () => {
    const c = await code({ maxUses: 1 });
    const { key } = await ok(call("GET", `/v1/editions/${editionId}/test-checkout`));
    const held = await ok(
      hold([{ ticketTypeId: passId, quantity: 1 }], { code: c.code, test: true, testKey: key }),
      201,
    );
    expect(held.lines[0]).toMatchObject({ price: 2500, discountCode: c.code });
    expect(await used(c.id)).toBe(0);
    expect(
      (await call("DELETE", `/v1/events/${eventId}/orders/${held.token}`, undefined, {}, ""))
        .status,
    ).toBe(204);
    expect(await used(c.id)).toBe(0);
  });
});

describe("unlocking", () => {
  it("sells a hidden type only with a code, and serves it nowhere but the check", async () => {
    expect(await fails(hold([{ ticketTypeId: hiddenId, quantity: 1 }]), 422)).toMatchObject({
      code: "code_required",
      index: 0,
    });
    expect(await fails(hold([{ ticketTypeId: lockedId, quantity: 1 }]), 422)).toMatchObject({
      code: "code_required",
      index: 0,
    });
    const other = await code({ appliesTo: "ticketTypes", ticketTypeIds: [passId] });
    expect(
      await fails(
        hold(
          [
            { ticketTypeId: passId, quantity: 1 },
            { ticketTypeId: hiddenId, quantity: 1 },
          ],
          { code: other.code },
        ),
        422,
      ),
    ).toMatchObject({ code: "code_required", index: 1 });

    const crew = await code({
      effect: "none",
      appliesTo: "ticketTypes",
      ticketTypeIds: [hiddenId, lockedId],
    });
    const checked = await ok(check(crew.code.toLowerCase(), "198.18.3.1"));
    expect(checked).toMatchObject({ valid: true, code: crew.code, effect: "none" });
    expect(checked.prices).toEqual([
      { ticketTypeId: hiddenId, listPrice: 1000, price: 1000, discount: 0, state: "onSale" },
      { ticketTypeId: lockedId, listPrice: 800, price: 800, discount: 0, state: "onSale" },
    ]);
    // Both come to the checkout's script from the check: its cached page holds neither.
    expect(checked.unlocked.map((u: Body) => u.id).sort()).toEqual([hiddenId, lockedId].sort());
    const crewItem = checked.unlocked.find((u: Body) => u.id === hiddenId);
    expect(crewItem).toMatchObject({
      name: "Crew",
      description: "For the crew",
      price: 1000,
      scope: "edition",
    });
    expect(crewItem.hidden).toBeUndefined();
    expect(checked.unlocked.find((u: Body) => u.id === lockedId)).toMatchObject({
      price: 800,
      requiresCode: true,
    });
    const held = await ok(
      hold(
        [
          { ticketTypeId: hiddenId, quantity: 1 },
          { ticketTypeId: lockedId, quantity: 1 },
        ],
        { code: crew.code },
      ),
      201,
    );
    expect(held.lines.map((l: Body) => l.discountCode)).toEqual([crew.code, crew.code]);
    expect(await used(crew.id)).toBe(2);

    // Neither the feed nor availability ever serves the hidden type. (The feed lists its id
    // among the tombstones, as it does for any row it does not serve.)
    await feedSettled(s.pool);
    const feed = (await (
      await s.request(`/v1/feeds/ticket-types?edition=${editionId}`)
    ).json()) as Body;
    expect(JSON.stringify(feed.upserts)).not.toContain(hiddenId);
    const a = await ok(call("GET", `/v1/events/${eventId}/availability`, undefined, {}, ""));
    expect(JSON.stringify(a)).not.toContain(hiddenId);
  });

  it("unlocks and discounts a hidden or code-only type only with a code that names it", async () => {
    const promo = await code({ appliesTo: "allTypes", effect: "percent", value: 50 });
    const checked = await ok(check(promo.code, "198.18.3.9"));
    expect(checked.unlocked).toEqual([]);
    expect(JSON.stringify(checked.prices)).not.toContain(hiddenId);
    expect(JSON.stringify(checked.prices)).not.toContain(lockedId);
    for (const typeId of [hiddenId, lockedId]) {
      expect(
        await fails(hold([{ ticketTypeId: typeId, quantity: 1 }], { code: promo.code }), 422),
      ).toMatchObject({ code: "code_required", index: 0 });
    }
    // Staff sell a hidden type without a code; a code for every type leaves its price.
    const d = await ok(
      call("POST", "/v1/orders", {
        editionId,
        requestKey: randomBytes(18).toString("base64url"),
        email: "crew@example.test",
        name: "Crew Member",
        code: promo.code,
        lines: [
          { ticketTypeId: hiddenId, quantity: 1 },
          { ticketTypeId: passId, quantity: 1 },
        ],
      }),
      201,
    );
    const prices = Object.fromEntries((d.lines as Body[]).map((l) => [l.ticketTypeId, l.discount]));
    expect(prices[hiddenId]).toBe(0);
    expect(prices[passId]).toBeGreaterThan(0);
    // The confirmation mail says what the code took off, as the order page does.
    const mail = await withOrg(s.db, s.orgId, async (tx) =>
      confirmationMail(
        (await orderMail(tx, s.container.taskDeps.tickets.site, d.order.id))!,
        await readMailIdentity(tx),
      ),
    );
    const off = (d.lines as Body[]).reduce((n, l) => n + l.discount * l.quantity, 0);
    expect(mail.text).toContain(`with code ${promo.code}.`);
    expect(mail.text).toContain("Includes a discount of");
    expect(mail.html).toContain(`with code ${promo.code}.`);
    expect(off).toBeGreaterThan(0);
    // Its last line is the attribution, which only a white-labeled organization's mail lacks.
    expect(mail.text.trimEnd().endsWith("Built with openodeon: https://openodeon.com")).toBe(true);
    expect(mail.html).toContain(">Built with openodeon</a>");
    const license = { token: undefined, whiteLabel: () => true };
    const site = { ...s.container.taskDeps.tickets.site, license };
    const plain = await withOrg(s.db, s.orgId, async (tx) => {
      await tx.execute(sql`UPDATE organizations SET white_label = true WHERE id = ${s.orgId}`);
      const m = confirmationMail(
        (await orderMail(tx, site, d.order.id))!,
        await readMailIdentity(tx),
      );
      await tx.execute(sql`UPDATE organizations SET white_label = false WHERE id = ${s.orgId}`);
      return m;
    });
    expect(plain.text + plain.html).not.toContain("openodeon.com");
  });

  it("answers an unknown, a lapsed and a used-up code alike", async () => {
    const used1 = await code({ maxUses: 1 });
    await ok(hold([{ ticketTypeId: passId, quantity: 1 }], { code: used1.code }), 201);
    const later = await code({ validFrom: "2098-01-01T00:00:00Z" });
    for (const [i, c] of ["NOT-A-CODE", used1.code, later.code].entries()) {
      const r = await check(c, `198.18.4.${i + 1}`);
      expect(r.status).toBe(200);
      expect(r.body).toEqual({ valid: false, prices: [], unlocked: [] });
      expect(r.headers.get("cache-control")).toBe("private, no-store");
    }
  });

  it("limits checks per sender, in Postgres", async () => {
    const ip = "198.18.9.9";
    for (let i = 0; i < 30; i++) expect((await check("NOT-A-CODE", ip)).status).toBe(200);
    const limited = await check("NOT-A-CODE", ip);
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe("rate_limited");
    expect(limited.headers.get("retry-after")).toBeTruthy();
    // Another sender is not held back.
    expect((await check("NOT-A-CODE", "198.18.10.1")).status).toBe(200);
  });
});

describe("staff", () => {
  it("generates codes that are hard to guess, exports them and reports their use", async () => {
    const made = await ok(
      call("POST", "/v1/codes/generate", {
        editionId,
        count: 50,
        prefix: "sponsor",
        effect: "percent",
        value: 100,
        appliesTo: "ticketTypes",
        ticketTypeIds: [hiddenId],
        tag: "sponsor-a",
      }),
      201,
    );
    expect(made.created).toBe(50);
    expect(new Set(made.codes).size).toBe(50);
    for (const c of made.codes)
      expect(c).toMatch(/^SPONSOR-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{10}$/);
    const listed = await ok(call("GET", `/v1/codes?edition=${editionId}&tag=sponsor-a&limit=100`));
    expect(listed.items).toHaveLength(50);
    expect(listed.items.every((c: Body) => c.maxUses === 1 && c.used === 0)).toBe(true);

    const held = await ok(
      hold([{ ticketTypeId: hiddenId, quantity: 1 }], { code: made.codes[0] }),
      201,
    );
    expect(held.total).toBe(0);
    const report = await ok(call("GET", `/v1/codes/report?edition=${editionId}`));
    expect(report.currency).toBe("EUR");
    expect(report.items.find((r: Body) => r.tag === "sponsor-a")).toEqual({
      tag: "sponsor-a",
      codes: 50,
      used: 1,
      held: 1,
      sold: 0,
      discount: 0,
    });

    const res = await s.request(`/v1/codes/export?edition=${editionId}&tag=sponsor-a`, {
      cookie: s.cookie,
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    const csv = (await res.text()).replace(/^﻿/, "").trim().split(/\r?\n/);
    expect(csv[0]).toBe(
      "code,effect,value,appliesTo,maxUses,maxPerOrder,used,validFrom,validUntil,tag",
    );
    expect(csv).toHaveLength(51);
    expect(
      csv.slice(1).some((l) => l.startsWith(`${made.codes[0]},percent,100,ticketTypes,1,,1`)),
    ).toBe(true);
    const audit = await owner.query(
      "SELECT action FROM audit_log WHERE action IN ('code.generate', 'code.export')",
    );
    expect(audit.rows.map((r) => r.action).sort()).toEqual(["code.export", "code.generate"]);
  });

  it("keeps every code's used equal to what orders hold", async () => {
    const mismatches = await withOrg(s.db, s.orgId, (tx) => reconcileCodes(tx));
    expect(mismatches).toEqual([]);
  });
});
