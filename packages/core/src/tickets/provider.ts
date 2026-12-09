/**
 * Payment providers: what the server asks of the service a payment account pays through. One
 * provider is built, Stripe (`stripe.ts`), reached over its REST API with the account's API key:
 * its restricted key, or the access token of the install's Stripe App (`stripe-app.ts`). Tests
 * hand the services a fake in its place.
 *
 * What a provider does (D1): create a payment (for Stripe a hosted Checkout Session), read one,
 * expire one, refund, read what a webhook names (a charge, its refunds), verify a webhook's
 * signature (`handleWebhook`), check an account's connection, and list, create and delete the
 * account's webhook endpoints (the automatic webhook). Every call that creates or
 * changes something carries an idempotency key the caller derives from the order and the payment
 * attempt. A call the provider refuses or that does not reach it throws `PaymentProviderError`.
 */
import type { WebhookSetup } from "@openodeon/schema";
import { z } from "zod";
import type { StripeApp } from "./stripe-app.ts";

/** A connected account's credentials: what selling and its webhook need. */
export interface PaymentCredentials {
  /**
   * What authorizes calls for the account: its restricted key (`rk_live_...`, `rk_test_...`), or
   * the Stripe App's access token for it, which lasts an hour.
   */
  apiKey: string;
  /**
   * The signing secret (`whsec_...`) of what delivers the account's events: its own webhook
   * endpoint, or the install's Stripe App endpoint of the account's mode.
   */
  webhookSecret: string;
}

/** The key alone, for what needs no webhook secret: checks and the webhook's setup. */
export type PaymentKey = Pick<PaymentCredentials, "apiKey">;

/**
 * The events a payment account's webhook endpoint must send: payments completed, paid later,
 * failed later and expired, refunds, and disputes opened and closed.
 */
export const REQUIRED_WEBHOOK_EVENTS = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed",
  "checkout.session.expired",
  "charge.refunded",
  "refund.updated",
  "charge.dispute.created",
  "charge.dispute.closed",
] as const;

/**
 * What a connection check found wrong, by code:
 *
 * - `key_invalid`: the provider refused the key, or the Stripe App's access to the account (the
 *   app was uninstalled there).
 * - `mode_mismatch`: the key is live and the account test, or the other way round.
 * - `webhook_not_set_up`: the account has a key and no webhook signing secret yet.
 * - `webhook_missing`: no webhook endpoint or event destination sends to the account's address.
 * - `webhook_url_changed`: the endpoint the server created sends to another address than the
 *   account's (the install's public address changed): set the webhook up again.
 * - `webhook_disabled`: the one that does is disabled.
 * - `webhook_events_missing`: it does not send every event of `REQUIRED_WEBHOOK_EVENTS`.
 * - `webhook_thin_payload`: it is an event destination that sends thin events, which carry no
 *   object.
 * - `permission_missing`: the key may not do something it must (`permissions.missing`).
 */
export const CONNECTION_PROBLEMS = [
  "key_invalid",
  "mode_mismatch",
  "webhook_not_set_up",
  "webhook_missing",
  "webhook_url_changed",
  "webhook_disabled",
  "webhook_events_missing",
  "webhook_thin_payload",
  "permission_missing",
] as const;
export type ConnectionProblem = (typeof CONNECTION_PROBLEMS)[number];

/**
 * What a connection check notes without it being a problem:
 *
 * - `webhook_write_unneeded`: the webhook was made by hand and the key may still write webhook
 *   endpoints, which it no longer needs.
 * - `webhook_not_public`: no endpoint sends to the account's address, which Stripe cannot reach
 *   (`webhookAddressProblem`: a host on this machine or a private network, or `http` on a live
 *   account), and the webhook's secret was pasted by hand: the Stripe CLI forwards the events
 *   there (`stripe listen`), which Stripe does not list as an endpoint. Not `webhook_missing`.
 */
export const CONNECTION_NOTES = ["webhook_write_unneeded", "webhook_not_public"] as const;
export type ConnectionNote = (typeof CONNECTION_NOTES)[number];

export const paymentConnectionSchema = z
  .object({
    ok: z.boolean().describe("True when the check found no problem."),
    problems: z.array(z.enum(CONNECTION_PROBLEMS)),
    notes: z.array(z.enum(CONNECTION_NOTES)).describe("What it noted that is no problem."),
    livemode: z
      .boolean()
      .nullable()
      .describe("Whether the provider says the key is live; null when it could not tell."),
    webhook: z.object({
      url: z.string().describe("The address the account's webhook must send to."),
      found: z.boolean(),
      kind: z
        .enum(["webhook_endpoint", "event_destination"])
        .optional()
        .describe("What sends to the address, when something does."),
      id: z.string().optional(),
      enabled: z.boolean().optional(),
      missingEvents: z.array(z.string()).describe("Events it must send and does not."),
    }),
    permissions: z.object({
      missing: z.array(z.string()).describe("What the key must be allowed and is not."),
      unchecked: z.array(z.string()).describe("What the provider's answers did not tell."),
      webhookWrite: z
        .boolean()
        .nullable()
        .describe(
          "Whether the key may write webhook endpoints, which setting the webhook up automatically needs; null when the answers did not tell.",
        ),
    }),
  })
  .meta({ id: "PaymentConnection" });
export type PaymentConnection = z.infer<typeof paymentConnectionSchema>;

/** A call to the provider failed: it refused it (`status` its HTTP status) or did not answer (0). */
export class PaymentProviderError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  constructor(status: number, code?: string, message?: string) {
    super(message ?? `payment provider answered ${status}${code ? ` ${code}` : ""}`);
    this.name = "PaymentProviderError";
    this.status = status;
    this.code = code;
  }
}

/** What a buyer pays, as the provider's checkout lists it. Amounts include tax. */
export interface PaymentLine {
  name: string;
  quantity: number;
  /** Per unit, in minor units. */
  unitAmount: number;
}

export interface CreatePaymentInput {
  orderId: string;
  attemptId: string;
  /** The order's total, in minor units: the lines' sum. */
  amount: number;
  currency: string;
  lines: PaymentLine[];
  email?: string;
  /** A locale the provider's page may show, else its own choice. */
  locale?: string;
  /** Unix seconds: when the checkout lapses unless paid. */
  expiresAt: number;
  successUrl: string;
  cancelUrl: string;
  idempotencyKey: string;
}

/**
 * A payment as the provider reports it: for Stripe a Checkout Session, with its PaymentIntent and
 * charge once there are.
 */
export interface ProviderPayment {
  id: string;
  /** `open` until paid or lapsed; `complete` once the buyer finished, paid or not yet. */
  status: "open" | "complete" | "expired";
  /** `paid` once the money is confirmed; `unpaid` while a method that confirms later runs. */
  paymentStatus: "paid" | "unpaid" | "no_payment_required";
  /** The checkout page, while open. */
  url?: string;
  amount: number | null;
  currency: string | null;
  paymentIntentId?: string;
  /** The PaymentIntent's state: `processing` and `requires_action` mean money may still come. */
  intentStatus?: string;
  chargeId?: string;
  metadata: Record<string, string>;
}

/** A refund as the provider reports it. */
export interface ProviderRefund {
  id: string;
  amount: number;
  currency: string;
  status: "pending" | "succeeded" | "failed" | "canceled";
  chargeId?: string;
  paymentIntentId?: string;
  metadata: Record<string, string>;
}

/** A charge, which a dispute names. */
export interface ProviderCharge {
  id: string;
  paymentIntentId?: string;
  amount: number;
  amountRefunded: number;
  currency: string;
  metadata: Record<string, string>;
}

/** A webhook's event, once its signature checked out. Its object is a trigger, not the truth. */
export interface ProviderEvent {
  id: string;
  type: string;
  object: Record<string, unknown>;
  /** The account the event is of, when the endpoint listens to connected accounts. */
  account?: string;
  livemode?: boolean;
}

export interface PaymentProviderClient {
  /** Whether it refunds part of a payment, and whether it has methods that confirm later. */
  readonly capabilities: { partialRefunds: boolean; delayedMethods: boolean };
  /** Creates a payment the buyer completes on the provider's page (`url`). */
  createPayment(
    credentials: PaymentCredentials,
    input: CreatePaymentInput,
  ): Promise<ProviderPayment>;
  /** Reads a payment, with its PaymentIntent and charge. */
  fetchPayment(credentials: PaymentCredentials, id: string): Promise<ProviderPayment>;
  /**
   * Expires an open payment so it can no longer be paid, and answers it as it is after: `expired`,
   * or `complete` when the buyer finished it first.
   */
  expirePayment(
    credentials: PaymentCredentials,
    id: string,
    idempotencyKey: string,
  ): Promise<ProviderPayment>;
  /** Refunds `amount` of a payment (its PaymentIntent). */
  refund(
    credentials: PaymentCredentials,
    input: {
      paymentIntentId: string;
      amount: number;
      idempotencyKey: string;
      metadata: Record<string, string>;
    },
  ): Promise<ProviderRefund>;
  /** The refunds of a charge. */
  listRefunds(credentials: PaymentCredentials, chargeId: string): Promise<ProviderRefund[]>;
  /** Reads a charge. */
  fetchCharge(credentials: PaymentCredentials, chargeId: string): Promise<ProviderCharge>;
  /**
   * The event a webhook delivery carries, when its signature is the account's (its signing secret,
   * within five minutes of its timestamp); null otherwise.
   */
  handleWebhook(
    credentials: PaymentCredentials,
    body: string,
    headers: { get(name: string): string | null | undefined },
    now?: number,
  ): ProviderEvent | null;
  /**
   * Checks an account's key against what the account needs: the key's mode, the webhook that
   * sends to `webhookUrl` and its events, and the key's permissions. `webhook` is how the
   * account's webhook was made (null: not yet), `endpointId` the endpoint the server made. With
   * `app` the key is the Stripe App's access token: the account has no webhook of its own, so
   * only the mode and the permissions are checked. Never
   * throws for what it finds: a refused key is a problem of the result. It does not wait for a
   * signed delivery, so it does not prove the webhook secret.
   */
  verifyConnection(key: PaymentKey, expect: ConnectionExpectation): Promise<PaymentConnection>;
  /** The webhook endpoints of the key's account, in its mode. */
  listWebhookEndpoints(key: PaymentKey): Promise<{ id: string; url: string }[]>;
  /**
   * Creates a webhook endpoint sending `events` to `url`, at the account's default API version,
   * and answers its id and its signing secret, which the provider gives only now.
   */
  createWebhookEndpoint(
    key: PaymentKey,
    input: { url: string; events: readonly string[]; description: string },
  ): Promise<{ id: string; secret: string }>;
  /** Deletes a webhook endpoint; one already gone is no error. */
  deleteWebhookEndpoint(key: PaymentKey, id: string): Promise<void>;
}

/** What a connection check holds the account's key to. */
export interface ConnectionExpectation {
  mode: "live" | "test";
  webhookUrl: string;
  webhook: WebhookSetup | null;
  endpointId?: string;
  /** Connected through the install's Stripe App, whose endpoint delivers the events. */
  app?: boolean;
}

/** The providers of the install, by name, and its Stripe App when it has one. */
export interface PaymentProviders {
  stripe: PaymentProviderClient;
  stripeApp?: StripeApp;
}
