/**
 * Stripe, reached over its REST API with `fetch` and an account's API key: its restricted key, or
 * the access token of the install's Stripe App, which Stripe takes in a key's place. No SDK: the
 * server needs a few endpoints, form-encoded requests and JSON answers, and a fetch handed in is
 * what tests replace.
 *
 * Checking a connection (`verifyConnection`):
 *
 * - the key's mode, from `livemode` of what it reads, against the account's;
 * - the webhook that sends to the account's address: a webhook endpoint
 *   (`GET /v1/webhook_endpoints`), else an event destination (`GET /v2/core/event_destinations`),
 *   its state and its events. An event destination sending thin events is refused: they carry no
 *   object. The key needs `Webhook Endpoints: Read` for this. An endpoint the server created that
 *   now sends elsewhere means the install's address changed;
 * - the key's permissions. Stripe lists no restricted key's permissions, so each is tried: a read
 *   lists one object, a write acts on an object that does not exist. A permission the key lacks is
 *   refused with 403; one it holds answers anything else (a write's 404, as nothing is there).
 *   `Webhook Endpoints: Write` is what the automatic webhook needs; held with a webhook made by
 *   hand, it is noted as not needed.
 *
 * An account connected through the Stripe App (`expect.app`) has no webhook of its own: its check
 * is the token's mode and the same probes, which tell what the app was granted.
 *
 * Every call names its API version (`STRIPE_API_VERSION`, in `Stripe-Version`), so an account's
 * default version changes nothing here. The automatic webhook: `POST /v1/webhook_endpoints` with
 * the address, the events and that same `api_version`. Stripe answers the signing secret only
 * then. A webhook made by hand sends at the account's default version, which is fine: an event's
 * body is only a trigger, and what it names is read again at the version above.
 *
 * Which permissions Checkout Sessions, PaymentIntents, Charges, Refunds and Disputes need at the
 * least is to be verified against Stripe; `KEY_PERMISSIONS` (`@openodeon/schema`) lists those the
 * selling path is designed to use.
 *
 * Selling: a hosted Checkout Session (`mode=payment`) per payment attempt, offering cards (and the
 * wallets Stripe shows with them: Apple Pay, Google Pay, Link), which confirm at once. The order
 * and the attempt are in the session's metadata and the PaymentIntent's, which Stripe copies to
 * the charge, and every call that creates or changes something carries the caller's idempotency
 * key. A webhook's signature is `Stripe-Signature`'s `v1`: HMAC-SHA-256 of `{t}.{body}` under
 * the endpoint's signing secret, with `t` within five minutes.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { KEY_PERMISSIONS, KEY_PERMISSION_WEBHOOK_WRITE } from "@openodeon/schema";
import {
  PaymentProviderError,
  type ProviderCharge,
  type ProviderPayment,
  type ProviderRefund,
  REQUIRED_WEBHOOK_EVENTS,
  type ConnectionExpectation,
  type ConnectionNote,
  type ConnectionProblem,
  type PaymentConnection,
  type PaymentProviderClient,
} from "./provider.ts";

export interface StripeOptions {
  /** The API's origin. */
  apiBase?: string;
  fetch?: typeof fetch;
  /** How long one call may take. */
  timeoutMs?: number;
}

const API_BASE = "https://api.stripe.com";

/** How each permission is tried: a read lists, a write acts on an object that does not exist. */
const PROBES: Record<string, { method: "GET" | "POST"; path: string }> = {
  checkout_sessions_read: { method: "GET", path: "/v1/checkout/sessions?limit=1" },
  checkout_sessions_write: {
    method: "POST",
    path: "/v1/checkout/sessions/cs_odeon_permission_probe/expire",
  },
  payment_intents_read: { method: "GET", path: "/v1/payment_intents?limit=1" },
  charges_read: { method: "GET", path: "/v1/charges?limit=1" },
  refunds_read: { method: "GET", path: "/v1/refunds?limit=1" },
  refunds_write: { method: "POST", path: "/v1/refunds/re_odeon_permission_probe" },
  disputes_read: { method: "GET", path: "/v1/disputes?limit=1" },
  webhook_endpoints_write: {
    method: "POST",
    path: "/v1/webhook_endpoints/we_odeon_permission_probe",
  },
};

interface Answer {
  status: number;
  body: Record<string, unknown> | null;
}

interface WebhookEndpoint {
  id: string;
  url: string;
  status?: string;
  enabled_events?: string[];
  livemode?: boolean;
}

interface EventDestination {
  id: string;
  type?: string;
  status?: string;
  event_payload?: string;
  enabled_events?: string[];
  livemode?: boolean;
  webhook_endpoint?: { url?: string };
}

/** An address without its trailing slash, for comparing. */
const plain = (url: string) => url.replace(/\/+$/, "");

/** The Stripe API version every call here is written against. */
export const STRIPE_API_VERSION = "2026-11-18.endive";

export function createStripeProvider(o: StripeOptions = {}): PaymentProviderClient {
  const base = (o.apiBase ?? API_BASE).replace(/\/+$/, "");
  const doFetch = o.fetch ?? fetch;
  const timeoutMs = o.timeoutMs ?? 10_000;

  async function call(
    key: string,
    method: "GET" | "POST" | "DELETE",
    path: string,
    payload = "",
    idempotencyKey?: string,
  ): Promise<Answer> {
    try {
      const res = await doFetch(`${base}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${key}`,
          "stripe-version": STRIPE_API_VERSION,
          ...(method === "POST" ? { "content-type": "application/x-www-form-urlencoded" } : {}),
          ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
        },
        ...(method === "POST" ? { body: payload } : {}),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      return { status: res.status, body };
    } catch {
      // Unreachable, or too slow: tells nothing.
      return { status: 0, body: null };
    }
  }

  const listOf = <T>(a: Answer): T[] =>
    a.status === 200 && Array.isArray(a.body?.data) ? (a.body!.data as T[]) : [];

  /** The answer's body, or `PaymentProviderError` for anything but a 2xx. */
  async function must(
    key: string,
    method: "GET" | "POST",
    path: string,
    body = "",
    idempotencyKey?: string,
  ): Promise<Record<string, unknown>> {
    const a = await call(key, method, path, body, idempotencyKey);
    if (a.status >= 200 && a.status < 300 && a.body) return a.body;
    const err = a.body?.error as { code?: string; message?: string } | undefined;
    throw new PaymentProviderError(a.status, err?.code, err?.message);
  }

  const sessionPath = (id: string) =>
    `/v1/checkout/sessions/${encodeURIComponent(id)}?expand[]=payment_intent.latest_charge`;

  /**
   * The check of an account connected through the Stripe App: the token's mode and what the app
   * was granted, by the probes of the key's permissions. The account has no webhook of its own.
   */
  async function appConnection(
    token: string,
    expect: ConnectionExpectation,
    problems: Set<ConnectionProblem>,
    missing: string[],
    unchecked: string[],
    report: (livemode: boolean | null) => PaymentConnection,
  ): Promise<PaymentConnection> {
    let livemode: boolean | null = null;
    for (const [permission, probe] of Object.entries(PROBES)) {
      if (!(KEY_PERMISSIONS as readonly string[]).includes(permission)) continue;
      const a = await call(token, probe.method, probe.path);
      if (a.status === 401) {
        problems.add("key_invalid");
        return report(livemode);
      }
      if (livemode === null && a.status === 200 && typeof a.body?.livemode === "boolean") {
        livemode = a.body.livemode;
      }
      if (a.status === 403) missing.push(permission);
      else if (a.status === 0 || a.status >= 500) unchecked.push(permission);
    }
    if (missing.length) problems.add("permission_missing");
    if (livemode !== null && livemode !== (expect.mode === "live")) problems.add("mode_mismatch");
    return report(livemode);
  }

  return {
    capabilities: { partialRefunds: true, delayedMethods: true },

    async createPayment(credentials, input) {
      const params: [string, string][] = [
        ["mode", "payment"],
        ["allowed_payment_method_types[0]", "card"],
        ["success_url", input.successUrl],
        ["cancel_url", input.cancelUrl],
        ["expires_at", String(input.expiresAt)],
        ["client_reference_id", input.orderId],
        ["metadata[orderId]", input.orderId],
        ["metadata[attemptId]", input.attemptId],
        ["payment_intent_data[metadata][orderId]", input.orderId],
        ["payment_intent_data[metadata][attemptId]", input.attemptId],
      ];
      if (input.email) params.push(["customer_email", input.email]);
      if (input.locale && STRIPE_LOCALES.has(input.locale)) params.push(["locale", input.locale]);
      input.lines.forEach((l, i) => {
        const p = `line_items[${i}]`;
        params.push(
          [`${p}[quantity]`, String(l.quantity)],
          [`${p}[price_data][currency]`, input.currency.toLowerCase()],
          [`${p}[price_data][unit_amount]`, String(l.unitAmount)],
          [`${p}[price_data][product_data][name]`, l.name.slice(0, 250) || "-"],
        );
      });
      const body = await must(
        credentials.apiKey,
        "POST",
        "/v1/checkout/sessions",
        new URLSearchParams(params).toString(),
        input.idempotencyKey,
      );
      return sessionOf(body);
    },

    async fetchPayment(credentials, id) {
      return sessionOf(await must(credentials.apiKey, "GET", sessionPath(id)));
    },

    async expirePayment(credentials, id, idempotencyKey) {
      const a = await call(
        credentials.apiKey,
        "POST",
        `/v1/checkout/sessions/${encodeURIComponent(id)}/expire`,
        "",
        idempotencyKey,
      );
      if (a.status >= 200 && a.status < 300 && a.body) return sessionOf(a.body);
      // Not open any more (paid, or expired already): it is answered as it is.
      if (a.status === 400) {
        return sessionOf(await must(credentials.apiKey, "GET", sessionPath(id)));
      }
      const err = a.body?.error as { code?: string; message?: string } | undefined;
      throw new PaymentProviderError(a.status, err?.code, err?.message);
    },

    async refund(credentials, input) {
      const params = new URLSearchParams([
        ["payment_intent", input.paymentIntentId],
        ["amount", String(input.amount)],
        ...Object.entries(input.metadata).map(
          ([k, v]) => [`metadata[${k}]`, v] as [string, string],
        ),
      ]);
      return refundOf(
        await must(
          credentials.apiKey,
          "POST",
          "/v1/refunds",
          params.toString(),
          input.idempotencyKey,
        ),
      );
    },

    async listRefunds(credentials, chargeId) {
      const body = await must(
        credentials.apiKey,
        "GET",
        `/v1/refunds?charge=${encodeURIComponent(chargeId)}&limit=100`,
      );
      return (Array.isArray(body.data) ? (body.data as Record<string, unknown>[]) : []).map(
        refundOf,
      );
    },

    async fetchCharge(credentials, chargeId) {
      return chargeOf(
        await must(credentials.apiKey, "GET", `/v1/charges/${encodeURIComponent(chargeId)}`),
      );
    },

    handleWebhook(credentials, body, headers, now = Date.now()) {
      if (!verifySignature(credentials.webhookSecret, body, headers.get("stripe-signature"), now)) {
        return null;
      }
      let event: {
        id?: unknown;
        type?: unknown;
        account?: unknown;
        livemode?: unknown;
        data?: { object?: unknown };
      };
      try {
        event = JSON.parse(body) as typeof event;
      } catch {
        return null;
      }
      if (typeof event.id !== "string" || typeof event.type !== "string") return null;
      const object = event.data?.object;
      if (!object || typeof object !== "object") return null;
      return {
        id: event.id,
        type: event.type,
        object: object as Record<string, unknown>,
        ...(typeof event.account === "string" && event.account ? { account: event.account } : {}),
        ...(typeof event.livemode === "boolean" ? { livemode: event.livemode } : {}),
      };
    },

    async verifyConnection(credentials, expect) {
      const key = credentials.apiKey;
      const problems = new Set<ConnectionProblem>();
      const notes = new Set<ConnectionNote>();
      const missing: string[] = [];
      const unchecked: string[] = [];
      let webhookWrite: boolean | null = null;
      const webhook: PaymentConnection["webhook"] = {
        url: expect.webhookUrl,
        found: false,
        missingEvents: [],
      };
      const report = (livemode: boolean | null): PaymentConnection => ({
        ok: problems.size === 0,
        problems: [...problems],
        notes: [...notes],
        livemode,
        webhook,
        permissions: { missing, unchecked, webhookWrite },
      });
      if (expect.app) return appConnection(key, expect, problems, missing, unchecked, report);
      if (expect.webhook === null) problems.add("webhook_not_set_up");

      const endpoints = await call(key, "GET", "/v1/webhook_endpoints?limit=100");
      if (endpoints.status === 401) {
        problems.add("key_invalid");
        return report(null);
      }
      if (endpoints.status === 403) missing.push("webhook_endpoints_read");
      else if (endpoints.status !== 200) unchecked.push("webhook_endpoints_read");
      let livemode: boolean | null = null;

      const listed = listOf<WebhookEndpoint>(endpoints);
      const own = listed.find((e) => plain(e.url) === plain(expect.webhookUrl));
      let events: string[] | undefined;
      if (own) {
        webhook.found = true;
        webhook.kind = "webhook_endpoint";
        webhook.id = own.id;
        webhook.enabled = own.status !== "disabled";
        events = own.enabled_events ?? [];
        if (typeof own.livemode === "boolean") livemode = own.livemode;
      } else {
        const destinations = await call(key, "GET", "/v2/core/event_destinations?limit=100");
        const dest = listOf<EventDestination>(destinations).find(
          (d) => plain(d.webhook_endpoint?.url ?? "") === plain(expect.webhookUrl),
        );
        if (dest) {
          webhook.found = true;
          webhook.kind = "event_destination";
          webhook.id = dest.id;
          webhook.enabled = dest.status !== "disabled";
          events = dest.enabled_events ?? [];
          if (dest.event_payload === "thin") problems.add("webhook_thin_payload");
          if (typeof dest.livemode === "boolean") livemode = dest.livemode;
        }
      }
      // The endpoint the server made, sending to an address that is no longer the account's.
      const moved =
        !webhook.found && expect.endpointId
          ? listed.find((e) => e.id === expect.endpointId)
          : undefined;
      if (moved) problems.add("webhook_url_changed");
      else if (!webhook.found && endpoints.status === 200 && expect.webhook !== null) {
        problems.add("webhook_missing");
      }
      if (webhook.found && webhook.enabled === false) problems.add("webhook_disabled");
      if (events && !events.includes("*")) {
        webhook.missingEvents = REQUIRED_WEBHOOK_EVENTS.filter((e) => !events.includes(e));
        if (webhook.missingEvents.length) problems.add("webhook_events_missing");
      }

      for (const [permission, probe] of Object.entries(PROBES)) {
        const a = await call(key, probe.method, probe.path);
        if (a.status === 401) {
          problems.add("key_invalid");
          continue;
        }
        const held = a.status === 403 ? false : a.status === 0 || a.status >= 500 ? null : true;
        if (livemode === null && a.status === 200 && typeof a.body?.livemode === "boolean") {
          livemode = a.body.livemode;
        }
        if (permission === KEY_PERMISSION_WEBHOOK_WRITE) webhookWrite = held;
        if (held === null) unchecked.push(permission);
        else if ((KEY_PERMISSIONS as readonly string[]).includes(permission) && !held) {
          missing.push(permission);
        }
      }
      if (missing.length) problems.add("permission_missing");
      if (expect.webhook === "manual" && webhookWrite === true) notes.add("webhook_write_unneeded");
      if (livemode !== null && livemode !== (expect.mode === "live")) {
        problems.add("mode_mismatch");
      }
      return report(livemode);
    },

    async listWebhookEndpoints(credentials) {
      const body = await must(credentials.apiKey, "GET", "/v1/webhook_endpoints?limit=100");
      return (Array.isArray(body.data) ? (body.data as WebhookEndpoint[]) : []).map((e) => ({
        id: String(e.id),
        url: String(e.url),
      }));
    },

    async createWebhookEndpoint(credentials, input) {
      const params = new URLSearchParams([
        ["url", input.url],
        ["description", input.description.slice(0, 5000)],
        ["api_version", STRIPE_API_VERSION],
        ...input.events.map((e, i) => [`enabled_events[${i}]`, e] as [string, string]),
      ]);
      const body = await must(
        credentials.apiKey,
        "POST",
        "/v1/webhook_endpoints",
        params.toString(),
      );
      const secret = str(body.secret);
      if (!secret) throw new PaymentProviderError(502, undefined, "no signing secret answered");
      return { id: String(body.id), secret };
    },

    async deleteWebhookEndpoint(credentials, id) {
      const a = await call(
        credentials.apiKey,
        "DELETE",
        `/v1/webhook_endpoints/${encodeURIComponent(id)}`,
      );
      if ((a.status >= 200 && a.status < 300) || a.status === 404) return;
      const err = a.body?.error as { code?: string; message?: string } | undefined;
      throw new PaymentProviderError(a.status, err?.code, err?.message);
    },
  };
}

/** The locales Stripe's Checkout page takes by name; any other lets it choose. */
const STRIPE_LOCALES = new Set([
  "bg",
  "cs",
  "da",
  "de",
  "el",
  "en",
  "es",
  "et",
  "fi",
  "fil",
  "fr",
  "hr",
  "hu",
  "id",
  "it",
  "ja",
  "ko",
  "lt",
  "lv",
  "ms",
  "mt",
  "nb",
  "nl",
  "pl",
  "pt",
  "ro",
  "ru",
  "sk",
  "sl",
  "sv",
  "th",
  "tr",
  "vi",
  "zh",
]);

/** How long after its timestamp a webhook's signature is taken. */
export const WEBHOOK_TOLERANCE_S = 300;

/**
 * Whether `header` (`Stripe-Signature`: `t=...,v1=...[,v1=...]`) signs `body` under `secret`,
 * with `t` within `WEBHOOK_TOLERANCE_S` of `now`. Compared in constant time.
 */
export function verifySignature(
  secret: string,
  body: string,
  header: string | null | undefined,
  now: number,
): boolean {
  if (!header || header.length > 2000) return false;
  let t: string | undefined;
  const sigs: string[] = [];
  for (const part of header.split(",")) {
    const [k, v] = part.split("=", 2) as [string, string | undefined];
    if (k.trim() === "t" && v) t = v.trim();
    else if (k.trim() === "v1" && v) sigs.push(v.trim());
  }
  if (!t || !/^\d{1,12}$/.test(t) || !sigs.length) return false;
  if (Math.abs(now / 1000 - Number(t)) > WEBHOOK_TOLERANCE_S) return false;
  const expected = createHmac("sha256", secret).update(`${t}.${body}`).digest();
  return sigs.some((s) => {
    if (!/^[0-9a-f]{64}$/.test(s)) return false;
    return timingSafeEqual(Buffer.from(s, "hex"), expected);
  });
}

/** The `Stripe-Signature` header of `body` at `t` (seconds) under `secret`: for tests. */
export function signWebhook(secret: string, body: string, t: number): string {
  const v1 = createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");
  return `t=${t},v1=${v1}`;
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);
const idOf = (v: unknown): string | undefined =>
  str(v) ?? (v && typeof v === "object" ? str((v as { id?: unknown }).id) : undefined);
const metadataOf = (v: unknown): Record<string, string> => {
  const out: Record<string, string> = {};
  if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) if (typeof x === "string") out[k] = x;
  }
  return out;
};

/** A Checkout Session, its PaymentIntent and charge expanded or not. */
function sessionOf(o: Record<string, unknown>): ProviderPayment {
  const intent = o.payment_intent;
  const expanded =
    intent && typeof intent === "object" ? (intent as Record<string, unknown>) : null;
  const status = o.status === "complete" || o.status === "expired" ? o.status : "open";
  const paymentStatus =
    o.payment_status === "paid" || o.payment_status === "no_payment_required"
      ? o.payment_status
      : "unpaid";
  const chargeId = expanded ? idOf(expanded.latest_charge) : undefined;
  const paymentIntentId = idOf(intent);
  const intentStatus = expanded ? str(expanded.status) : undefined;
  const url = str(o.url);
  return {
    id: String(o.id),
    status,
    paymentStatus,
    ...(url ? { url } : {}),
    amount: typeof o.amount_total === "number" ? o.amount_total : null,
    currency: str(o.currency)?.toUpperCase() ?? null,
    ...(paymentIntentId ? { paymentIntentId } : {}),
    ...(intentStatus ? { intentStatus } : {}),
    ...(chargeId ? { chargeId } : {}),
    metadata: metadataOf(o.metadata),
  };
}

function refundOf(o: Record<string, unknown>): ProviderRefund {
  const status =
    o.status === "succeeded" || o.status === "failed" || o.status === "canceled"
      ? o.status
      : "pending";
  const chargeId = idOf(o.charge);
  const paymentIntentId = idOf(o.payment_intent);
  return {
    id: String(o.id),
    amount: typeof o.amount === "number" ? o.amount : 0,
    currency: (str(o.currency) ?? "").toUpperCase(),
    status,
    ...(chargeId ? { chargeId } : {}),
    ...(paymentIntentId ? { paymentIntentId } : {}),
    metadata: metadataOf(o.metadata),
  };
}

function chargeOf(o: Record<string, unknown>): ProviderCharge {
  const paymentIntentId = idOf(o.payment_intent);
  return {
    id: String(o.id),
    ...(paymentIntentId ? { paymentIntentId } : {}),
    amount: typeof o.amount === "number" ? o.amount : 0,
    amountRefunded: typeof o.amount_refunded === "number" ? o.amount_refunded : 0,
    currency: (str(o.currency) ?? "").toUpperCase(),
    metadata: metadataOf(o.metadata),
  };
}
