// Selling's parts that need no database: access tokens, admission control, fitting lines to what
// is left, the proof of work's bits, a ticket's scope, and Stripe's requests and signatures, its
// connection check and the automatic webhook's calls.
import { describe, expect, it } from "vitest";
import {
  accessToken,
  createAdmission,
  createStripeApp,
  createStripeProvider,
  PaymentProviderError,
  stripeAppRedirectUri,
  STRIPE_API_VERSION,
  newAccessSecret,
  orderPowBits,
  redactTokens,
  secretScope,
  signWebhook,
  tokenMatches,
  VALID_UNTIL_OPEN,
  verifySignature,
} from "../src/index.ts";
import { parseAccessToken } from "@openodeon/schema";
import { fitLines } from "../src/tickets/stock.ts";

const id = "2f0a4c1e-8b7d-4e5f-9a3b-1c2d3e4f5a6b";

describe("access tokens", () => {
  const row = { id, accessSecret: newAccessSecret(), tokenVersion: 1 };

  it("are the row's id, its kind and a MAC under its own secret", () => {
    const order = accessToken("order", row);
    const view = accessToken("view", row);
    const manage = accessToken("manage", row);
    expect(order).toMatch(new RegExp(`^${id}\\.[A-Za-z0-9_-]{22}$`));
    expect(view).toMatch(new RegExp(`^${id}\\.v\\.[A-Za-z0-9_-]{22}$`));
    expect(manage).toMatch(new RegExp(`^${id}\\.m\\.[A-Za-z0-9_-]{22}$`));
    for (const t of [order, view, manage])
      expect(tokenMatches(parseAccessToken(t)!, row)).toBe(true);
    // A view token's MAC does not manage.
    const v = parseAccessToken(view)!;
    expect(tokenMatches({ kind: "manage", mac: v.mac }, row)).toBe(false);
  });

  it("are revoked by the row's version, and open nothing under another secret", () => {
    const t = parseAccessToken(accessToken("order", row))!;
    expect(tokenMatches(t, { ...row, tokenVersion: 2 })).toBe(false);
    expect(tokenMatches(t, { ...row, accessSecret: newAccessSecret() })).toBe(false);
    expect(parseAccessToken("nope")).toBeNull();
    expect(parseAccessToken(`${id}.x.${"A".repeat(22)}`)).toBeNull();
  });

  it("never reach a log line", () => {
    const t = accessToken("manage", row);
    expect(redactTokens(`GET /v1/events/e/tickets/${t} failed`)).toBe(
      `GET /v1/events/e/tickets/${id}.m.[redacted] failed`,
    );
  });
});

describe("admission control", () => {
  it("sizes its semaphores from the pool and the number of server tasks", () => {
    expect(createAdmission({ poolSize: 10 }).limits).toEqual({ perEvent: 4, total: 6 });
    expect(createAdmission({ poolSize: 10, serverTasks: 3 }).limits).toEqual({
      perEvent: 1,
      total: 6,
    });
    expect(createAdmission({ poolSize: 2 }).limits).toEqual({ perEvent: 1, total: 1 });
  });

  it("refuses with sales_busy and Retry-After past the per-event cap, never holding a slot after", async () => {
    const a = createAdmission({ poolSize: 5, waitMs: 20 });
    expect(a.limits.perEvent).toBe(2);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const running = [a.run("e", true, () => gate), a.run("e", true, () => gate)];
    await expect(a.run("e", true, async () => 1)).rejects.toMatchObject({
      code: "sales_busy",
      status: 429,
      details: { retryAfter: 2 },
    });
    // Another event, and a write that is no creation, are not held back by e's cap.
    await expect(a.run("f", true, async () => 2)).resolves.toBe(2);
    release();
    await Promise.all(running);
    await expect(a.run("e", true, async () => 3)).resolves.toBe(3);
  });

  it("lets a waiter in when a slot frees within the wait", async () => {
    const a = createAdmission({ poolSize: 2, waitMs: 500 });
    let release!: () => void;
    const first = a.run("e", true, () => new Promise<void>((r) => (release = r)));
    const second = a.run("e", true, async () => "in");
    setTimeout(() => release(), 20);
    await first;
    await expect(second).resolves.toBe("in");
  });
});

describe("fitting lines to what is left", () => {
  it("gives each line what it fits, in order, the earlier lines taking first", () => {
    const left = new Map<string, number | null>([
      ["room", 3],
      ["sub", 1],
      ["open", null],
    ]);
    expect(
      fitLines(
        [
          { pools: ["room"], quantity: 2 },
          { pools: ["room", "sub"], quantity: 2 },
          { pools: ["open"], quantity: 50 },
          { pools: [], quantity: 4 },
          { pools: ["gone"], quantity: 1 },
        ],
        left,
      ),
    ).toEqual([2, 1, 50, 4, 0]);
  });
});

describe("the proof of work of a hold", () => {
  it("asks more while many holds are live, and more again while few end paid", () => {
    expect(orderPowBits(16, { liveHolds: 10, ended: 100, paid: 0 })).toBe(16);
    expect(orderPowBits(16, { liveHolds: 100, ended: 10, paid: 0 })).toBe(18);
    expect(orderPowBits(16, { liveHolds: 100, ended: 40, paid: 20 })).toBe(18);
    expect(orderPowBits(16, { liveHolds: 150, ended: 40, paid: 4 })).toBe(20);
  });
});

describe("a ticket's scope", () => {
  const edition = {
    id,
    startsOn: "2027-07-08",
    endsOn: "2027-07-11",
    timeZone: "Europe/Madrid",
    dayStartsAt: "06:00",
  };
  it("names the session of a session ticket", () => {
    expect(secretScope({ scope: "session", days: [] }, 42, edition, 0)).toEqual({
      kind: "session",
      sessionShortId: 42,
    });
  });
  it("gives a days ticket its offset from the first day and a mask of its days", () => {
    expect(
      secretScope({ scope: "days", days: ["2027-07-11", "2027-07-09"] }, null, edition, 0),
    ).toEqual({ kind: "days", editionDayOffset: 1, dayMask: 0b101 });
  });
  it("makes an edition ticket valid from the first festival day's start to the day after the last's", () => {
    expect(secretScope({ scope: "edition", days: [] }, null, edition, 0)).toEqual({
      kind: "edition",
      validFrom: Date.parse("2027-07-08T04:00:00Z") / 1000,
      validUntil: Date.parse("2027-07-12T04:00:00Z") / 1000,
    });
  });
  it("makes one of an edition without dates valid from its issue, with no end", () => {
    const now = Date.parse("2027-01-01T12:00:00.500Z");
    expect(
      secretScope(
        { scope: "edition", days: [] },
        null,
        { ...edition, startsOn: null, endsOn: null },
        now,
      ),
    ).toEqual({ kind: "edition", validFrom: now / 1000 - 0.5, validUntil: VALID_UNTIL_OPEN });
    expect(() =>
      secretScope(
        { scope: "days", days: ["2027-07-09"] },
        null,
        { ...edition, startsOn: null },
        now,
      ),
    ).toThrow("edition_dates_required");
  });
});

describe("Stripe", () => {
  it("verifies a webhook's signature, its time and the secret", () => {
    const body = '{"id":"evt_1"}';
    const t = 1_800_000_000;
    const header = signWebhook("whsec_a", body, t);
    expect(verifySignature("whsec_a", body, header, t * 1000)).toBe(true);
    expect(verifySignature("whsec_b", body, header, t * 1000)).toBe(false);
    expect(verifySignature("whsec_a", `${body} `, header, t * 1000)).toBe(false);
    expect(verifySignature("whsec_a", body, header, (t + 301) * 1000)).toBe(false);
    expect(verifySignature("whsec_a", body, `t=${t},v1=zz`, t * 1000)).toBe(false);
    expect(verifySignature("whsec_a", body, null, t * 1000)).toBe(false);
  });

  it("creates a Checkout Session of cards with the order in its metadata and the attempt's idempotency key", async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const stripe = createStripeProvider({
      fetch: (async (url: string, init: RequestInit) => {
        seen.push({ url, init });
        return new Response(
          JSON.stringify({
            id: "cs_1",
            status: "open",
            payment_status: "unpaid",
            url: "https://checkout.stripe.com/c/cs_1",
            amount_total: 2400,
            currency: "eur",
            metadata: { orderId: "o", attemptId: "a" },
          }),
          { status: 200 },
        );
      }) as typeof fetch,
    });
    const p = await stripe.createPayment(
      { apiKey: "rk_live_x", webhookSecret: "whsec_x" },
      {
        orderId: "o",
        attemptId: "a",
        amount: 2400,
        currency: "EUR",
        lines: [{ name: "Adult", quantity: 2, unitAmount: 1200 }],
        email: "a@b.test",
        locale: "fr",
        expiresAt: 1_800_000_000,
        successUrl: "https://x.test/order/t",
        cancelUrl: "https://x.test/tickets",
        idempotencyKey: "checkout:o:a",
      },
    );
    expect(p).toMatchObject({
      id: "cs_1",
      status: "open",
      url: "https://checkout.stripe.com/c/cs_1",
      currency: "EUR",
    });
    const { url, init } = seen[0]!;
    expect(url).toBe("https://api.stripe.com/v1/checkout/sessions");
    expect((init.headers as Record<string, string>)["idempotency-key"]).toBe("checkout:o:a");
    const form = new URLSearchParams(init.body as string);
    expect(form.get("mode")).toBe("payment");
    expect(form.get("allowed_payment_method_types[0]")).toBe("card");
    expect(form.get("metadata[orderId]")).toBe("o");
    expect(form.get("payment_intent_data[metadata][attemptId]")).toBe("a");
    expect(form.get("line_items[0][price_data][unit_amount]")).toBe("1200");
    expect(form.get("line_items[0][price_data][currency]")).toBe("eur");
    expect(form.get("expires_at")).toBe("1800000000");
    expect(form.get("locale")).toBe("fr");
  });

  it("answers an expiry of a session that is no longer open with the session as it is", async () => {
    const stripe = createStripeProvider({
      fetch: (async (url: string) =>
        url.endsWith("/expire")
          ? new Response(JSON.stringify({ error: { code: "checkout_session_not_open" } }), {
              status: 400,
            })
          : new Response(
              JSON.stringify({
                id: "cs_1",
                status: "complete",
                payment_status: "paid",
                amount_total: 2400,
                payment_intent: { id: "pi_1", status: "succeeded", latest_charge: { id: "ch_1" } },
                metadata: {},
              }),
              { status: 200 },
            )) as typeof fetch,
    });
    expect(
      await stripe.expirePayment({ apiKey: "rk_live_x", webhookSecret: "" }, "cs_1", "k"),
    ).toMatchObject({
      status: "complete",
      paymentStatus: "paid",
      paymentIntentId: "pi_1",
      chargeId: "ch_1",
      intentStatus: "succeeded",
    });
  });
});

describe("Stripe's connection check and webhook endpoints", () => {
  const ADDRESS = "https://odeon.test/v1/webhooks/stripe/a1";
  const EVENTS = [
    "checkout.session.completed",
    "checkout.session.async_payment_succeeded",
    "checkout.session.async_payment_failed",
    "checkout.session.expired",
    "charge.refunded",
    "refund.updated",
    "charge.dispute.created",
    "charge.dispute.closed",
  ];
  /** A Stripe account with `endpoints`, whose key may write webhook endpoints or not. */
  const account = (o: { endpoints: { id: string; url: string }[]; webhookWrite: boolean }) => {
    const seen: { method: string; url: string; body: string }[] = [];
    const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    const provider = createStripeProvider({
      fetch: (async (url: string, init: RequestInit) => {
        const method = init.method ?? "GET";
        seen.push({ method, url, body: String(init.body ?? "") });
        const path = new URL(url).pathname;
        if (path === "/v1/webhook_endpoints" && method === "GET") {
          return reply(200, {
            data: o.endpoints.map((e) => ({ ...e, status: "enabled", enabled_events: EVENTS })),
          });
        }
        if (path === "/v2/core/event_destinations") return reply(200, { data: [] });
        if (path.startsWith("/v1/webhook_endpoints")) {
          if (!o.webhookWrite) return reply(403, { error: { code: "permission_denied" } });
          if (method === "DELETE" || path.endsWith("probe")) {
            return reply(404, { error: { code: "resource_missing" } });
          }
          return reply(200, { id: "we_new", url: ADDRESS, secret: "whsec_new" });
        }
        return method === "GET"
          ? reply(200, { data: [], livemode: true })
          : reply(404, { error: { code: "resource_missing" } });
      }) as typeof fetch,
    });
    return { provider, seen };
  };
  const key = { apiKey: "rk_live_x" };
  const expect0 = { mode: "live" as const, webhookUrl: ADDRESS };

  it("checks a Stripe App's access by its mode and what it was granted, and no webhook", async () => {
    const { provider, seen } = account({ endpoints: [], webhookWrite: false });
    const r = await provider.verifyConnection(
      { apiKey: "token" },
      { ...expect0, webhook: null, app: true },
    );
    expect(r).toMatchObject({ ok: true, problems: [], livemode: true });
    expect(seen.some((c) => c.url.includes("webhook_endpoints"))).toBe(false);
    const test = await provider.verifyConnection(
      { apiKey: "token" },
      { ...expect0, mode: "test", webhook: null, app: true },
    );
    expect(test.problems).toEqual(["mode_mismatch"]);
  });

  it("says the webhook is not set up while there is a key alone", async () => {
    const { provider } = account({ endpoints: [], webhookWrite: true });
    const r = await provider.verifyConnection(key, { ...expect0, webhook: null });
    expect(r.problems).toEqual(["webhook_not_set_up"]);
    expect(r.permissions.webhookWrite).toBe(true);
  });

  it("takes Webhook Endpoints: Write for an automatic webhook, and notes it for a manual one", async () => {
    const { provider } = account({ endpoints: [{ id: "we_1", url: ADDRESS }], webhookWrite: true });
    const auto = await provider.verifyConnection(key, {
      ...expect0,
      webhook: "automatic",
      endpointId: "we_1",
    });
    expect(auto).toMatchObject({ ok: true, problems: [], notes: [] });
    const manual = await provider.verifyConnection(key, { ...expect0, webhook: "manual" });
    expect(manual).toMatchObject({ ok: true, problems: [], notes: ["webhook_write_unneeded"] });
    const without = account({ endpoints: [{ id: "we_1", url: ADDRESS }], webhookWrite: false });
    const r = await without.provider.verifyConnection(key, { ...expect0, webhook: "manual" });
    expect(r).toMatchObject({ ok: true, notes: [], permissions: { webhookWrite: false } });
  });

  it("notices the server's endpoint sends to an address that is no longer the account's", async () => {
    const { provider } = account({
      endpoints: [{ id: "we_1", url: "https://old.test/v1/webhooks/stripe/a1" }],
      webhookWrite: true,
    });
    const r = await provider.verifyConnection(key, {
      ...expect0,
      webhook: "automatic",
      endpointId: "we_1",
    });
    expect(r.problems).toEqual(["webhook_url_changed"]);
  });

  it("creates an endpoint of the events at the account's default version, and deletes one", async () => {
    const { provider, seen } = account({ endpoints: [], webhookWrite: true });
    const made = await provider.createWebhookEndpoint(key, {
      url: ADDRESS,
      events: EVENTS,
      description: "openodeon: payment account Main (a1)",
    });
    expect(made).toEqual({ id: "we_new", secret: "whsec_new" });
    const form = new URLSearchParams(seen.at(-1)!.body);
    expect(form.get("url")).toBe(ADDRESS);
    expect(form.getAll("enabled_events[0]")).toEqual([EVENTS[0]]);
    expect([...form.keys()].filter((k) => k.startsWith("enabled_events"))).toHaveLength(8);
    expect(form.get("api_version")).toBe(STRIPE_API_VERSION);
    // One already gone is no error.
    await provider.deleteWebhookEndpoint(key, "we_gone");
    expect(seen.at(-1)).toMatchObject({ method: "DELETE" });
  });

  it("refuses with the provider's status when the key may not write endpoints", async () => {
    const { provider } = account({ endpoints: [], webhookWrite: false });
    await expect(
      provider.createWebhookEndpoint(key, { url: ADDRESS, events: EVENTS, description: "x" }),
    ).rejects.toMatchObject({ status: 403 });
  });
});

describe("the Stripe App's tokens", () => {
  const config = {
    live: {
      installUrl: "https://marketplace.stripe.com/oauth/v2/authorize?client_id=ca_1",
      secretKey: "rk_live_platform",
      webhookSecret: "whsec_live",
    },
  };
  const app = (answer: { status: number; body: unknown }) => {
    const seen: { url: string; init: RequestInit }[] = [];
    const made = createStripeApp(config, {
      now: () => 1_000_000,
      fetch: (async (url: string, init: RequestInit) => {
        seen.push({ url, init });
        return new Response(JSON.stringify(answer.body), { status: answer.status });
      }) as typeof fetch,
    });
    return { app: made, seen };
  };
  const tokens = {
    access_token: "at_1",
    refresh_token: "rt_1",
    stripe_user_id: "acct_1",
    livemode: true,
    scope: "stripe_apps",
    token_type: "bearer",
  };

  it("offers the modes it is set for, and sends the organizer with the state and the way back", () => {
    const { app: a } = app({ status: 200, body: tokens });
    expect([a.offers("live"), a.offers("test")]).toEqual([true, false]);
    expect(a.webhookSecret("live")).toBe("whsec_live");
    const url = new URL(
      a.installUrl("live", "st.ate", "https://odeon.test/v1/stripe-app/callback"),
    );
    expect(url.origin + url.pathname).toBe("https://marketplace.stripe.com/oauth/v2/authorize");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: "ca_1",
      redirect_uri: "https://odeon.test/v1/stripe-app/callback",
      state: "st.ate",
    });
    expect(stripeAppRedirectUri("https://odeon.test/")).toBe(
      "https://odeon.test/v1/stripe-app/callback",
    );
  });

  it("exchanges a code and refreshes with the operator's key, the token lasting an hour", async () => {
    const { app: a, seen } = app({ status: 200, body: tokens });
    expect(await a.exchange("live", "ac_1")).toEqual({
      accessToken: "at_1",
      refreshToken: "rt_1",
      stripeAccountId: "acct_1",
      livemode: true,
      expiresAt: 1_000_000 + 3_600_000,
    });
    await a.refresh("live", "rt_1");
    expect(seen.map((c) => c.url)).toEqual([
      "https://api.stripe.com/v1/oauth/token",
      "https://api.stripe.com/v1/oauth/token",
    ]);
    expect(seen.map((c) => String(c.init.body))).toEqual([
      "grant_type=authorization_code&code=ac_1",
      "grant_type=refresh_token&refresh_token=rt_1",
    ]);
    expect((seen[0]!.init.headers as Record<string, string>).authorization).toBe(
      "Bearer rk_live_platform",
    );
  });

  it("throws Stripe's refusal, an answer without tokens, and a mode it is not set for", async () => {
    const refused = app({
      status: 400,
      body: { error: "invalid_grant", error_description: "This code has expired." },
    });
    await expect(refused.app.exchange("live", "x")).rejects.toMatchObject({
      status: 400,
      code: "invalid_grant",
      message: "This code has expired.",
    });
    const empty = app({ status: 200, body: { access_token: "at_1" } });
    await expect(empty.app.exchange("live", "x")).rejects.toBeInstanceOf(PaymentProviderError);
    await expect(empty.app.exchange("test", "x")).rejects.toMatchObject({ status: 0 });
    expect(empty.seen).toHaveLength(1);
  });
});
