/**
 * Codes through /v1, on a fake Stripe: what a code applies to (only the tickets in its scope, per
 * ticket before tax), the last use taken by one of two buyers and given back by a lapsed hold, and
 * hidden types sold only with a code and served nowhere else.
 */
import { randomBytes } from "node:crypto";
import { solveFormChallenge, sweepHolds } from "@openodeon/core";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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
const sessions: string[] = [];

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
  await type({ name: { en: "Doomed" }, scope: "edition", price: 2000 });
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
  await ok(
    call("POST", "/v1/allocations", {
      editionId,
      size: 500,
      ticketTypeIds: [passId, reducedId, hiddenId],
    }),
    201,
  );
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
});
