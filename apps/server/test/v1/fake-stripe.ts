/**
 * A payment provider in memory, in Stripe's shapes, for the ticketing tests: Checkout Sessions a
 * test pays, leaves open or lets expire, refunds, charges, and webhook deliveries signed as Stripe
 * signs them (`signWebhook`), and webhook endpoints, each with its signing secret. It counts every
 * call, so a test can say a path made none.
 */
import {
  PaymentProviderError,
  signWebhook,
  verifySignature,
  type CreatePaymentInput,
  type PaymentConnection,
  type PaymentProviderClient,
  type ProviderPayment,
  type ProviderRefund,
  type StripeApp,
  type StripeAppTokens,
} from "@openodeon/core";

export interface FakeSession extends ProviderPayment {
  input: CreatePaymentInput;
  key: string;
}

export interface FakeEndpoint {
  id: string;
  url: string;
  events: string[];
  description: string;
  secret: string;
}

export interface FakeStripe extends PaymentProviderClient {
  sessions: Map<string, FakeSession>;
  /** The account's webhook endpoints, by id. */
  endpoints: Map<string, FakeEndpoint>;
  refunds: Map<string, ProviderRefund>;
  calls: { method: string; id?: string; key?: string }[];
  /** Makes the next calls of `method` throw, as an unreachable provider. */
  failing: Set<string>;
  /** Makes the next calls of `method` refused, with that HTTP status and code. */
  refusing: Map<string, { status: number; code: string; message?: string }>;
  /** Pays a session: complete and paid, with a PaymentIntent and a charge. */
  pay(id: string, o?: { amount?: number; delayed?: boolean }): FakeSession;
  /** A refund made in the dashboard. */
  dashboardRefund(chargeId: string, amount: number): ProviderRefund;
  /** The body and headers of an event delivery signed with `secret`. */
  deliver(
    secret: string,
    type: string,
    object: Record<string, unknown>,
    o?: { id?: string; at?: number; account?: string; livemode?: boolean },
  ): { body: string; headers: Headers };
  /** The Stripe object of a session, as a webhook's body carries it. */
  object(id: string): Record<string, unknown>;
}

let seq = 0;
const next = (prefix: string) =>
  `${prefix}_test_${++seq}_${Math.random().toString(36).slice(2, 8)}`;

export function fakeStripe(connection?: PaymentConnection): FakeStripe {
  const sessions = new Map<string, FakeSession>();
  const endpoints = new Map<string, FakeEndpoint>();
  const refunds = new Map<string, ProviderRefund>();
  const byKey = new Map<string, string>();
  const calls: FakeStripe["calls"] = [];
  const failing = new Set<string>();
  const refusing = new Map<string, { status: number; code: string; message?: string }>();
  const charges = new Map<
    string,
    { intent: string; amount: number; metadata: Record<string, string> }
  >();

  const record = (method: string, id?: string, key?: string) => {
    calls.push({ method, ...(id ? { id } : {}), ...(key ? { key } : {}) });
    if (failing.has(method)) throw new PaymentProviderError(0, undefined, "unreachable");
    const refused = refusing.get(method);
    if (refused) throw new PaymentProviderError(refused.status, refused.code, refused.message);
  };
  const view = (s: FakeSession): ProviderPayment => {
    const { input: _i, key: _k, ...p } = s;
    return { ...p, metadata: { ...p.metadata } };
  };

  const fake: FakeStripe = {
    capabilities: { partialRefunds: true, delayedMethods: true },
    sessions,
    endpoints,
    refunds,
    calls,
    failing,
    refusing,

    async verifyConnection(_credentials, expect) {
      record("verifyConnection");
      return (
        connection ?? {
          ok: true,
          problems: [],
          notes: [],
          livemode: expect.mode === "live",
          webhook: { url: expect.webhookUrl, found: true, missingEvents: [] },
          permissions: { missing: [], unchecked: [], webhookWrite: true },
        }
      );
    },

    async listWebhookEndpoints() {
      record("listWebhookEndpoints");
      return [...endpoints.values()].map((e) => ({ id: e.id, url: e.url }));
    },

    async createWebhookEndpoint(_key, input) {
      record("createWebhookEndpoint");
      const e: FakeEndpoint = {
        id: next("we"),
        url: input.url,
        events: [...input.events],
        description: input.description,
        secret: next("whsec"),
      };
      endpoints.set(e.id, e);
      return { id: e.id, secret: e.secret };
    },

    async deleteWebhookEndpoint(_key, id) {
      record("deleteWebhookEndpoint", id);
      endpoints.delete(id);
    },

    async createPayment(_credentials, input) {
      record("createPayment", undefined, input.idempotencyKey);
      const again = byKey.get(input.idempotencyKey);
      if (again) return view(sessions.get(again)!);
      const id = next("cs");
      const s: FakeSession = {
        id,
        status: "open",
        paymentStatus: "unpaid",
        url: `https://checkout.stripe.test/${id}`,
        amount: input.amount,
        currency: input.currency,
        metadata: { orderId: input.orderId, attemptId: input.attemptId },
        input,
        key: input.idempotencyKey,
      };
      sessions.set(id, s);
      byKey.set(input.idempotencyKey, id);
      return view(s);
    },

    async fetchPayment(_credentials, id) {
      record("fetchPayment", id);
      const s = sessions.get(id);
      if (!s) throw new PaymentProviderError(404, "resource_missing");
      return view(s);
    },

    async expirePayment(_credentials, id) {
      record("expirePayment", id);
      const s = sessions.get(id);
      if (!s) throw new PaymentProviderError(404, "resource_missing");
      if (s.status === "open") {
        s.status = "expired";
        delete s.url;
      }
      return view(s);
    },

    async refund(_credentials, input) {
      record("refund", input.paymentIntentId, input.idempotencyKey);
      const known = byKey.get(input.idempotencyKey);
      if (known) return refunds.get(known)!;
      const id = next("re");
      const charge = [...charges.entries()].find(([, c]) => c.intent === input.paymentIntentId);
      const r: ProviderRefund = {
        id,
        amount: input.amount,
        currency: "EUR",
        status: "succeeded",
        ...(charge ? { chargeId: charge[0] } : {}),
        paymentIntentId: input.paymentIntentId,
        metadata: input.metadata,
      };
      refunds.set(id, r);
      byKey.set(input.idempotencyKey, id);
      return r;
    },

    async listRefunds(_credentials, chargeId) {
      record("listRefunds", chargeId);
      return [...refunds.values()].filter((r) => r.chargeId === chargeId);
    },

    async fetchCharge(_credentials, chargeId) {
      record("fetchCharge", chargeId);
      const c = charges.get(chargeId);
      if (!c) throw new PaymentProviderError(404, "resource_missing");
      return {
        id: chargeId,
        paymentIntentId: c.intent,
        amount: c.amount,
        amountRefunded: [...refunds.values()]
          .filter((r) => r.chargeId === chargeId && r.status === "succeeded")
          .reduce((n, r) => n + r.amount, 0),
        currency: "EUR",
        metadata: c.metadata,
      };
    },

    handleWebhook(credentials, body, headers, now = Date.now()) {
      if (!verifySignature(credentials.webhookSecret, body, headers.get("stripe-signature"), now)) {
        return null;
      }
      const e = JSON.parse(body) as {
        id: string;
        type: string;
        account?: string;
        livemode?: boolean;
        data: { object: Record<string, unknown> };
      };
      return {
        id: e.id,
        type: e.type,
        object: e.data.object,
        ...(e.account ? { account: e.account } : {}),
        ...(typeof e.livemode === "boolean" ? { livemode: e.livemode } : {}),
      };
    },

    pay(id, o = {}) {
      const s = sessions.get(id)!;
      s.status = "complete";
      s.paymentStatus = o.delayed ? "unpaid" : "paid";
      s.amount = o.amount ?? s.amount;
      s.paymentIntentId = s.paymentIntentId ?? next("pi");
      s.intentStatus = o.delayed ? "processing" : "succeeded";
      if (!o.delayed) {
        s.chargeId = s.chargeId ?? next("ch");
        charges.set(s.chargeId, {
          intent: s.paymentIntentId,
          amount: s.amount ?? 0,
          metadata: s.metadata,
        });
      }
      delete s.url;
      return s;
    },

    dashboardRefund(chargeId, amount) {
      const c = charges.get(chargeId)!;
      const r: ProviderRefund = {
        id: next("re"),
        amount,
        currency: "EUR",
        status: "succeeded",
        chargeId,
        paymentIntentId: c.intent,
        metadata: {},
      };
      refunds.set(r.id, r);
      return r;
    },

    deliver(secret, type, object, o = {}) {
      const body = JSON.stringify({
        id: o.id ?? next("evt"),
        object: "event",
        type,
        ...(o.account ? { account: o.account, livemode: o.livemode ?? true } : {}),
        data: { object },
      });
      const t = Math.floor((o.at ?? Date.now()) / 1000);
      return {
        body,
        headers: new Headers({
          "content-type": "application/json",
          "stripe-signature": signWebhook(secret, body, t),
        }),
      };
    },

    object(id) {
      const s = sessions.get(id)!;
      return {
        id: s.id,
        object: "checkout.session",
        status: s.status,
        payment_status: s.paymentStatus,
        amount_total: s.amount,
        payment_intent: s.paymentIntentId ?? null,
        metadata: s.metadata,
      };
    },
  };
  return fake;
}

export interface FakeStripeApp extends StripeApp {
  /** The codes Stripe would send an organizer back with, and what each stands for. */
  codes: Map<string, { stripeAccountId: string; livemode: boolean }>;
  /** The refresh token that works now, by Stripe account. */
  current: Map<string, string>;
  refreshes: number;
}

/**
 * A Stripe App in memory: codes a test plants, exchanged once, and refresh tokens that work once,
 * as Stripe's. `secrets` are the signing secrets of its webhook endpoints, per mode offered.
 */
export function fakeStripeApp(secrets: { live?: string; test?: string }): FakeStripeApp {
  const codes: FakeStripeApp["codes"] = new Map();
  const current = new Map<string, string>();
  const owner = new Map<string, { stripeAccountId: string; livemode: boolean }>();
  const issue = (of: { stripeAccountId: string; livemode: boolean }): StripeAppTokens => {
    const refreshToken = next("rt");
    current.set(of.stripeAccountId, refreshToken);
    owner.set(refreshToken, of);
    return { accessToken: next("at"), refreshToken, ...of, expiresAt: Date.now() + 3_600_000 };
  };
  const app: FakeStripeApp = {
    codes,
    current,
    refreshes: 0,
    offers: (mode) => secrets[mode] !== undefined,
    installUrl: (mode, state, redirectUri) =>
      `https://marketplace.stripe.test/install/${mode}?${new URLSearchParams({ state, redirect_uri: redirectUri })}`,
    async exchange(mode, code) {
      const of = codes.get(code);
      codes.delete(code);
      if (!of) throw new PaymentProviderError(400, "invalid_grant", "no such code");
      return issue(of);
    },
    async refresh(_mode, refreshToken) {
      const of = owner.get(refreshToken);
      if (!of || current.get(of.stripeAccountId) !== refreshToken) {
        throw new PaymentProviderError(400, "invalid_grant", "refresh token used");
      }
      app.refreshes++;
      // As a call to Stripe takes: long enough for a second caller to arrive meanwhile.
      await new Promise((r) => setTimeout(r, 20));
      return issue(of);
    },
    webhookSecret: (mode) => secrets[mode],
  };
  return app;
}
