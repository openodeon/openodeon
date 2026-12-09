/**
 * `GET /v1/events/{id}/checkout`: the checkout page's catalog. The settings a buyer sees in their
 * locale, each session's public prices (the price list's, an override's), never a hidden type or
 * one that needs a code, and nothing while sales are closed, the product is off or the
 * organization is suspended.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { ticketCheckout } from "@openodeon/core";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeStripe } from "./fake-stripe.ts";
import { json, sliceServer, type SliceServer } from "./helpers.ts";

type Body = Record<string, any>;

let s: SliceServer;
let owner: pg.Pool;
let opToken: string;
let eventId: string;
let editionId: string;
let adultId: string;
let studentId: string;
let hiddenId: string;
let codeId: string;
let settingsId: string;
const sessions: string[] = [];

const call = async (method: string, path: string, body?: unknown) => {
  const res = await s.request(path, {
    method,
    cookie: s.cookie,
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
const read = (locale?: string) =>
  ticketCheckout(s.container.db, s.container.core, eventId, {
    editionId,
    ...(locale ? { locale } : {}),
  });

beforeAll(async () => {
  s = await sliceServer("checkout-org", undefined, {
    config: {
      mail: { kind: "smtp", url: "smtp://localhost:2525", from: "tickets@example.test" },
      site: { url: "http://localhost:3001" },
    },
    paymentProviders: { stripe: fakeStripe() },
    signInLimits: false,
  });
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  opToken = `odeon_op_${randomBytes(32).toString("base64url")}`;
  await owner.query("INSERT INTO operator_tokens (name, token_hash) VALUES ('console', $1)", [
    createHash("sha256").update(opToken).digest("hex"),
  ]);
  eventId = (
    await ok(
      call("POST", "/v1/events", {
        name: { en: "Fest" },
        slug: "checkout-fest",
        perpetual: false,
        locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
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
  for (const [i, startsAt] of [
    "2099-07-08T20:00:00Z",
    "2099-07-09T20:00:00Z",
    "2000-01-01T20:00:00Z",
  ].entries()) {
    sessions.push(
      (
        await ok(
          call("POST", "/v1/sessions", {
            editionId,
            label: { en: `Film ${i + 1}` },
            startsAt,
            status: "published",
          }),
          201,
        )
      ).id,
    );
  }
  const account = await ok(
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
    call("PUT", `/v1/payment-accounts/${account.id}/credentials`, {
      restrictedKey: "rk_live_abcd1234",
      webhookSecret: "whsec_checkout",
    }),
  );
  const type = async (body: Body) =>
    (
      await ok(
        call("POST", "/v1/ticket-types", {
          editionId,
          kind: "admission",
          status: "published",
          scope: "session",
          ...body,
        }),
        201,
      )
    ).id as string;
  adultId = await type({ name: { en: "Adult" }, price: 1200 });
  studentId = await type({ name: { en: "Student" }, price: 800 });
  hiddenId = await type({ name: { en: "Press" }, price: 0, hidden: true });
  codeId = await type({ name: { en: "Friends" }, price: 500, requiresCode: true });
  const list = await ok(
    call("POST", "/v1/price-lists", {
      editionId,
      name: "Standard",
      prices: [
        { ticketTypeId: adultId, price: 1200 },
        { ticketTypeId: studentId, price: 800 },
        { ticketTypeId: hiddenId, price: 0 },
        { ticketTypeId: codeId, price: 500 },
      ],
    }),
    201,
  );
  for (const [i, sessionId] of sessions.entries()) {
    await ok(
      call("POST", "/v1/session-tickets", {
        editionId,
        sessionId,
        priceListId: list.id,
        ...(i === 1
          ? {
              overrides: [
                { ticketTypeId: adultId, price: 1500 },
                { ticketTypeId: studentId, disabled: true },
              ],
            }
          : {}),
      }),
      201,
    );
  }
  settingsId = (
    await ok(
      call("POST", "/v1/ticket-settings", {
        editionId,
        currency: "EUR",
        liveAccountId: account.id,
        salesOpen: true,
        terms: { en: "No refunds.", fr: "Pas de remboursement." },
        orderButtonLabel: { en: "Buy now" },
        questions: [
          {
            key: "diet",
            type: "select",
            label: { en: "Diet", fr: "Régime" },
            required: true,
            options: [
              { value: "any", label: { en: "Any", fr: "Tout" } },
              { value: "veggie", label: { en: "Veggie" } },
            ],
          },
        ],
      }),
      201,
    )
  ).id;
});

afterAll(async () => {
  await owner?.end();
  await s?.close();
});

describe("the checkout catalog", () => {
  it("answers the settings in the locale asked for and each session's public prices", async () => {
    const res = await s.request(`/v1/events/${eventId}/checkout?edition=${editionId}&locale=fr`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    const body = await json<Body>(res);
    expect(body).toMatchObject({
      eventId,
      editionId,
      open: true,
      locale: "fr",
      currency: "EUR",
      terms: "Pas de remboursement.",
      orderButtonLabel: "Buy now",
    });
    expect(body.questions).toEqual([
      {
        key: "diet",
        type: "select",
        label: "Régime",
        required: true,
        options: [
          { value: "any", label: "Tout" },
          { value: "veggie", label: "Veggie" },
        ],
      },
    ]);
    // A session that has ended is not listed; an override prices and disables.
    expect(body.sessions).toEqual({
      [sessions[0]!]: [
        { ticketTypeId: adultId, price: 1200 },
        { ticketTypeId: studentId, price: 800 },
      ],
      [sessions[1]!]: [{ ticketTypeId: adultId, price: 1500 }],
    });
    expect(JSON.stringify(body)).not.toContain(hiddenId);
    expect(JSON.stringify(body)).not.toContain(codeId);
  });

  it("falls back to the default locale for one the event does not publish", async () => {
    const out = await read("de");
    expect(out.locale).toBe("en");
    expect(out.terms).toBe("No refunds.");
  });

  it("lists nothing while sales are closed or the tickets product is off", async () => {
    await ok(call("PATCH", `/v1/ticket-settings/${settingsId}`, { salesOpen: false }));
    expect(await read()).toEqual({
      eventId,
      editionId,
      open: false,
      locale: "en",
      questions: [],
      sessions: {},
    });
    await ok(call("PATCH", `/v1/ticket-settings/${settingsId}`, { salesOpen: true }));
    const set = (tickets: boolean | null) =>
      s.request(`/v1/instance/organizations/${s.orgId}/events/${eventId}/products`, {
        method: "PUT",
        headers: { authorization: `Bearer ${opToken}` },
        json: { tickets },
      });
    expect((await set(false)).status).toBe(200);
    expect((await read()).open).toBe(false);
    expect((await set(null)).status).toBe(200);
    expect((await read()).open).toBe(true);
  });

  it("answers 404 for an unknown event or edition and 503 for a suspended organization", async () => {
    const missing = await s.request(`/v1/events/${randomUUID()}/checkout`);
    expect(missing.status).toBe(404);
    const edition = await s.request(`/v1/events/${eventId}/checkout?edition=${randomUUID()}`);
    expect(((await json<Body>(edition)).error as Body).code).toBe("edition_not_found");
    await owner.query("UPDATE organizations SET suspended_at = now() WHERE id = $1", [s.orgId]);
    try {
      await expect(read()).rejects.toMatchObject({ code: "organization_suspended" });
    } finally {
      await owner.query("UPDATE organizations SET suspended_at = NULL WHERE id = $1", [s.orgId]);
    }
  });
});

describe("the test checkout and openodeon Go", () => {
  let testAccountId = "";
  const draftOf = async (token: string) => {
    const res = await s.request(`/v1/app/draft?token=${encodeURIComponent(token)}`);
    expect(res.status).toBe(200);
    return (await json<Body>(res)).event as Body;
  };
  const link = async (cookie = s.cookie) => {
    const res = await s.request(`/v1/app/preview-links?event=${eventId}`, {
      method: "POST",
      cookie,
      json: {},
    });
    expect(res.status).toBe(200);
    return ((await json<Body>(res)).token as string) ?? "";
  };

  beforeAll(async () => {
    testAccountId = (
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
  });

  it("answers the test catalog with the edition's key, while sales are closed too", async () => {
    await ok(call("PATCH", `/v1/ticket-settings/${settingsId}`, { testAccountId }));
    const { key } = await ok(call("GET", `/v1/editions/${editionId}/test-checkout`));
    await ok(call("PATCH", `/v1/ticket-settings/${settingsId}`, { salesOpen: false }));
    try {
      const closed = await json<Body>(
        await s.request(`/v1/events/${eventId}/checkout?edition=${editionId}`),
      );
      expect(closed.open).toBe(false);
      const res = await s.request(
        `/v1/events/${eventId}/checkout?edition=${editionId}&testKey=${key}`,
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      const test = await json<Body>(res);
      expect(test).toMatchObject({ test: true, open: true, currency: "EUR" });
      expect(Object.keys(test.sessions).sort()).toEqual([sessions[0], sessions[1]].sort());
      const bad = await s.request(
        `/v1/events/${eventId}/checkout?edition=${editionId}&testKey=${"A".repeat(22)}`,
      );
      expect(bad.status).toBe(403);
      expect(((await json<Body>(bad)).error as Body).code).toBe("test_key_invalid");
    } finally {
      await ok(call("PATCH", `/v1/ticket-settings/${settingsId}`, { salesOpen: true }));
    }
  });

  it("gives Go's draft the test checkout only for a link made with tickets:write", async () => {
    await ok(call("PATCH", `/v1/ticket-settings/${settingsId}`, { testAccountId }));
    const { key, url } = await ok(call("GET", `/v1/editions/${editionId}/test-checkout`));
    const staff = await link();
    expect(staff.split(".")).toHaveLength(4);
    const event = await draftOf(staff);
    expect(event.ticketsUrl).toBe(url);
    expect(event.ticketsUrl).toBe(`http://localhost:3001/tickets/${eventId}?test=${key}`);
    expect(event.ticketsTest).toBe(true);
    expect(event.ticketsCurrency).toBe("EUR");
    // The sessions with sales that have not ended, in order: the one of 2000 is over.
    expect(event.ticketsTestSessions).toEqual([sessions[0], sessions[1]]);

    // An editor's link opens the draft without the test checkout, nor the live one.
    const editor = await s.memberWithRole("editor@checkout.test", s.orgId, "editor");
    const plain = await link(editor);
    expect(plain.split(".")).toHaveLength(3);
    const without = await draftOf(plain);
    expect(without.ticketsUrl).toBeUndefined();
    expect(without.ticketsTest).toBeUndefined();

    // A published snapshot never carries a test key.
    const pointer = await s.request(`/v1/snapshots/current?event=${eventId}&surface=app`);
    expect(await pointer.text()).not.toContain(key);

    // A new key changes the draft.
    const rotated = await ok(call("POST", `/v1/editions/${editionId}/test-checkout/rotate`));
    expect((await draftOf(staff)).ticketsUrl).toBe(rotated.url);
    expect(rotated.key).not.toBe(key);
  });

  it("sends Go's draft nothing to sell without a test account", async () => {
    await ok(call("PATCH", `/v1/ticket-settings/${settingsId}`, { testAccountId: null }));
    const event = await draftOf(await link());
    expect(event.ticketsUrl).toBeUndefined();
    expect(event.ticketsTestSessions).toBeUndefined();
  });
});
