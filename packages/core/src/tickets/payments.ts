/**
 * Money from the provider (D3 to D6, B4, B5): settling a payment, the webhook of a payment
 * account, the sweeper of lapsed holds, automatic refunds, and the reconciliation of stock.
 *
 * Settling (`settlePayment`) is the one fulfilment function. The webhook, the return page and the
 * sweeper call it with a payment they fetched from the provider (a webhook's body is only a
 * trigger), and it may run several times at once: it locks the order's row, then checks.
 *
 * - Paid: the payment is recorded as confirmed (once: a second run changes nothing), and a held or
 *   pending order becomes paid (`markPaid`). Money for an order that expired takes its stock
 *   again when there is room and pays it; otherwise, and for an order paid already by another
 *   payment or cancelled, it is refunded automatically (a job) and the buyer mailed.
 * - Complete but unpaid (a method that confirms later): the order becomes pending, keeping its
 *   stock, until the payment succeeds or fails.
 * - Expired, or failed later: the attempt closes; the order expires and frees its stock only when
 *   it was the order's current attempt. A superseded attempt (`superseding`) never touches the
 *   order.
 *
 * Superseding (B4, D6): a new payment start, staff marking the order paid and staff cancelling it
 * replace the order's open checkouts. In the transaction that locks the order their attempts become
 * `superseding` (`supersedeAttempts`); with nothing locked, each checkout is then expired at the
 * provider and the attempt closed as the provider answers (`expireSuperseded`): `expired`, or, for
 * a checkout paid meanwhile, settled, which refunds the money automatically when the order was
 * paid another way or cancelled. A provider that does not answer leaves the attempt `superseding`:
 * the checkout lapses at the provider by itself, and its webhook closes the attempt or, paid,
 * settles it the same way.
 *
 * The webhook (`handleStripeWebhook`, and `handleStripeAppWebhook` for the accounts connected
 * through the install's Stripe App) verifies the signature against the account's sealed secret,
 * then matches the event to an order by the stored Checkout Session, PaymentIntent or charge id,
 * else by the order id of the object's metadata, which must be an order of this account. When
 * neither matches it answers 200 having called the provider zero times. Handled event ids are kept
 * (`payment_events`), so a repeat is answered at once. It works while the organization is
 * suspended: money the provider took is never missing from the records.
 */
import { withOrg, type Db, type Tx } from "@openodeon/db";
import { refreshEditionSales } from "./derive.ts";
import { uuid } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { ServiceError } from "../errors.ts";
import type { SecretBox } from "../secrets.ts";
import type { Admission } from "./admission.ts";
import {
  blockTickets,
  expireOrder,
  giveBack,
  lockOrder,
  markPaid,
  newRelease,
  retakeStock,
  type OrderJobs,
  type OrderRow,
} from "./lifecycle.ts";
import {
  appTokenStale,
  freshAppToken,
  openPaymentCredentials,
  removeStripeAppConnection,
} from "./payment-accounts.ts";
import {
  PaymentProviderError,
  type PaymentCredentials,
  type PaymentProviderClient,
  type PaymentProviders,
  type ProviderEvent,
  type ProviderPayment,
  type ProviderRefund,
} from "./provider.ts";
import { settleRefund } from "./refunds.ts";
import {
  closedExpiresOrder,
  confirmedEffect,
  currentAttempt,
  paymentReport,
} from "./settle-rules.ts";
import type { TicketSigner } from "./signing.ts";

export interface PaymentDeps {
  db: Db;
  box: SecretBox;
  providers: PaymentProviders;
  signer: TicketSigner;
  jobs: OrderJobs;
  /** Bounds the transactions of settling, as order creations are (B8). */
  admission?: Admission;
  log?: (event: string, data: Record<string, unknown>) => void;
  now?: () => number;
}

/**
 * A payment account's provider and opened credentials. For an account connected through the
 * Stripe App, the provider answered replaces an access token about to lapse before each call
 * (`freshAppToken`), which is why its calls are made with nothing locked and outside any
 * transaction, as they all are.
 */
export async function accountClient(
  tx: Tx,
  deps: Pick<PaymentDeps, "db" | "box" | "providers" | "now">,
  orgId: string,
  accountId: string,
): Promise<{ provider: PaymentProviderClient; credentials: PaymentCredentials }> {
  const [account] = (
    await tx.execute(sql`SELECT provider FROM payment_accounts WHERE id = ${accountId}`)
  ).rows as { provider: "stripe" }[];
  if (!account) throw new ServiceError("payment_account_not_found", 409);
  const opened = await openPaymentCredentials(tx, deps.box, deps.providers, orgId, accountId);
  if (!opened) throw new ServiceError("payment_account_not_connected", 409);
  const provider = deps.providers[account.provider];
  if (opened.tokenExpiresAt === undefined) return { provider, credentials: opened.credentials };
  return {
    provider: withFreshToken(provider, opened.tokenExpiresAt, deps.now ?? Date.now, () =>
      freshAppToken(deps.db, deps.box, deps.providers, orgId, accountId, deps.now),
    ),
    credentials: opened.credentials,
  };
}

/**
 * `provider`, whose calls for a payment go out with the token `fresh` answers once the one in the
 * credentials, lapsing at `expiresAt`, is about to lapse. A webhook's signature needs no token.
 */
function withFreshToken(
  provider: PaymentProviderClient,
  expiresAt: number,
  now: () => number,
  fresh: () => Promise<string>,
): PaymentProviderClient {
  let replaced: string | undefined;
  const current = async (c: PaymentCredentials): Promise<PaymentCredentials> => {
    if (replaced === undefined && !appTokenStale(expiresAt, now())) return c;
    replaced ??= await fresh();
    return { ...c, apiKey: replaced };
  };
  return {
    ...provider,
    createPayment: async (c, input) => provider.createPayment(await current(c), input),
    fetchPayment: async (c, id) => provider.fetchPayment(await current(c), id),
    expirePayment: async (c, id, key) => provider.expirePayment(await current(c), id, key),
    refund: async (c, input) => provider.refund(await current(c), input),
    listRefunds: async (c, chargeId) => provider.listRefunds(await current(c), chargeId),
    fetchCharge: async (c, chargeId) => provider.fetchCharge(await current(c), chargeId),
  };
}

export type SettleOutcome =
  | "unknown"
  | "open"
  | "unchanged"
  | "paid"
  | "pending"
  | "expired"
  | "closed"
  | "refunding";

interface AttemptRow {
  id: string;
  order_id: string;
  number: number;
  state: string;
  checkout_session_id: string | null;
}

/** The order a provider's payment is of, as this account's: by its session, else its metadata. */
async function attemptOf(
  tx: Tx,
  accountId: string,
  p: Pick<ProviderPayment, "id" | "metadata">,
): Promise<{ orderId: string; attempt: AttemptRow | null } | null> {
  const [byId] = (
    await tx.execute(sql`SELECT a.id, a.order_id, a.number, a.state, a.checkout_session_id
      FROM payment_attempts a JOIN orders o ON o.id = a.order_id
      WHERE a.checkout_session_id = ${p.id} AND o.payment_account_id = ${accountId}`)
  ).rows as unknown as AttemptRow[];
  if (byId) return { orderId: byId.order_id, attempt: byId };
  const orderId = p.metadata.orderId;
  if (!orderId || !uuid.safeParse(orderId).success) return null;
  const [order] = (
    await tx.execute(sql`SELECT id FROM orders
      WHERE id = ${orderId} AND payment_account_id = ${accountId}`)
  ).rows as { id: string }[];
  if (!order) return null;
  const attemptId = p.metadata.attemptId;
  const [attempt] =
    attemptId && uuid.safeParse(attemptId).success
      ? ((
          await tx.execute(sql`SELECT id, order_id, number, state, checkout_session_id
            FROM payment_attempts WHERE id = ${attemptId} AND order_id = ${orderId}`)
        ).rows as unknown as AttemptRow[])
      : [];
  return { orderId, attempt: attempt ?? null };
}

/** Records a refund to make automatically and enqueues it. */
async function refundAutomatically(
  tx: Tx,
  jobs: OrderJobs,
  order: OrderRow,
  paymentId: string,
  amount: number,
  reason: "late_payment" | "duplicate" | "cancelled",
): Promise<void> {
  const [r] = (
    await tx.execute(sql`INSERT INTO order_refunds (org_id, order_id, payment_id, amount,
        currency, state, source, reason)
      VALUES (${order.org_id}, ${order.id}, ${paymentId}, ${amount}, ${order.currency},
        'pending', 'automatic', ${reason})
      RETURNING id`)
  ).rows as { id: string }[];
  await jobs.refund(tx, order.org_id, r!.id);
}

async function settleIn(
  tx: Tx,
  deps: Pick<PaymentDeps, "signer" | "jobs" | "now">,
  accountId: string,
  p: ProviderPayment,
  failed: boolean,
): Promise<SettleOutcome> {
  const found = await attemptOf(tx, accountId, p);
  if (!found) return "unknown";
  const order = await lockOrder(tx, found.orderId);
  if (!order) return "unknown";
  let attempt = found.attempt;
  if (attempt) {
    // Read again under the order's lock, which every change of its attempts holds.
    attempt =
      (
        (
          await tx.execute(sql`SELECT id, order_id, number, state, checkout_session_id
            FROM payment_attempts WHERE id = ${attempt.id}`)
        ).rows as unknown as AttemptRow[]
      )[0] ?? null;
    if (attempt && !attempt.checkout_session_id) {
      await tx.execute(sql`UPDATE payment_attempts SET checkout_session_id = ${p.id},
          updated_at = now()
        WHERE id = ${attempt.id}`);
    }
  }
  const [latest] = (
    await tx.execute(sql`SELECT max(number)::int AS n FROM payment_attempts
      WHERE order_id = ${order.id}`)
  ).rows as { n: number | null }[];
  const current = currentAttempt(attempt, latest?.n);
  const closeAttempt = (state: "completed" | "expired" | "failed") =>
    attempt
      ? tx.execute(sql`UPDATE payment_attempts SET state = ${state}, updated_at = now()
          WHERE id = ${attempt.id} AND state IN ('creating', 'open', 'superseding')`)
      : Promise.resolve();

  const report = paymentReport(p, failed);
  if (report.kind === "closed") {
    await closeAttempt(report.attempt);
    await tx.execute(sql`UPDATE order_payments SET state = 'failed', updated_at = now()
      WHERE provider = 'stripe' AND checkout_session_id = ${p.id} AND state = 'pending'`);
    const lapses = closedExpiresOrder(order.state, p, failed, current);
    if (lapses && (await expireOrder(tx, order.id))) return "expired";
    return "closed";
  }
  if (report.kind === "open") return "open";

  const ids = {
    intent: p.paymentIntentId ?? null,
    charge: p.chargeId ?? null,
  };
  if (report.kind === "awaiting") {
    await tx.execute(sql`INSERT INTO order_payments (org_id, order_id, attempt_id, provider,
        amount, currency, state, checkout_session_id, payment_intent_id, charge_id)
      VALUES (${order.org_id}, ${order.id}, ${attempt?.id ?? null}, 'stripe',
        ${p.amount ?? order.total}, ${order.currency}, 'pending', ${p.id}, ${ids.intent},
        ${ids.charge})
      ON CONFLICT (provider, checkout_session_id) WHERE checkout_session_id IS NOT NULL
      DO NOTHING`);
    await closeAttempt("completed");
    if (order.state !== "held") return "unchanged";
    await tx.execute(sql`UPDATE orders SET state = 'pending', held_until = NULL,
        sender_prefix = NULL, updated_at = now()
      WHERE id = ${order.id} AND state = 'held'`);
    return "pending";
  }

  const [payment] = (
    await tx.execute(sql`INSERT INTO order_payments AS op (org_id, order_id, attempt_id,
        provider, amount, currency, state, checkout_session_id, payment_intent_id, charge_id,
        confirmed_at)
      VALUES (${order.org_id}, ${order.id}, ${attempt?.id ?? null}, 'stripe',
        ${p.amount ?? order.total}, ${order.currency}, 'confirmed', ${p.id}, ${ids.intent},
        ${ids.charge}, now())
      ON CONFLICT (provider, checkout_session_id) WHERE checkout_session_id IS NOT NULL
      DO UPDATE SET state = 'confirmed', amount = excluded.amount,
        payment_intent_id = coalesce(excluded.payment_intent_id, op.payment_intent_id),
        charge_id = coalesce(excluded.charge_id, op.charge_id), confirmed_at = now(),
        updated_at = now()
      WHERE op.state <> 'confirmed'
      RETURNING op.id, op.amount`)
  ).rows as { id: string; amount: number }[];
  await closeAttempt("completed");
  // Confirmed before: this run changes nothing.
  if (!payment) return "unchanged";
  const now = (deps.now ?? Date.now)();
  const effect = confirmedEffect(order.state);
  if (effect.kind === "pay" || (effect.kind === "retake" && (await retakeStock(tx, order)))) {
    await markPaid(tx, deps.signer, deps.jobs, order, now);
    return "paid";
  }
  const reason = effect.kind === "retake" ? effect.otherwise : effect.reason;
  await refundAutomatically(tx, deps.jobs, order, payment.id, payment.amount, reason);
  return "refunding";
}

/** Runs `fn` in `orgId`'s transaction, within the process's bound on ticketing writes. */
function write<T>(
  deps: Pick<PaymentDeps, "db" | "admission">,
  orgId: string,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  const run = () => withOrg(deps.db, orgId, fn);
  return deps.admission ? deps.admission.run(orgId, false, run) : run();
}

/**
 * Settles a payment the provider reported (`p`, fetched from it or, for an expiry, a signed
 * event's): see the file's comment. `failed` says a payment that confirms later failed.
 */
export function settlePayment(
  deps: PaymentDeps,
  orgId: string,
  accountId: string,
  p: ProviderPayment,
  opts: { failed?: boolean } = {},
): Promise<SettleOutcome> {
  return write(deps, orgId, (tx) => settleIn(tx, deps, accountId, p, opts.failed ?? false));
}

/** Fetches a Checkout Session from the provider, then settles it. */
export async function fulfilSession(
  deps: PaymentDeps,
  orgId: string,
  accountId: string,
  sessionId: string,
  opts: { failed?: boolean } = {},
): Promise<SettleOutcome> {
  const { provider, credentials } = await withOrg(deps.db, orgId, (tx) =>
    accountClient(tx, deps, orgId, accountId),
  );
  const p = await provider.fetchPayment(credentials, sessionId);
  return settlePayment(deps, orgId, accountId, p, opts);
}

// ---------------------------------------------------------------------------------------------
// Superseded checkouts

/** A checkout superseded in a transaction, to expire at the provider once it committed. */
export interface Superseded {
  orgId: string;
  accountId: string;
  attemptId: string;
  sessionId: string;
}

/**
 * Marks the order's attempts still creating or open `superseding`, in the transaction that holds
 * the order's lock, and answers the checkouts among them to expire at the provider after it
 * commits (`expireSuperseded`). An attempt still creating has no checkout yet: the payment start
 * that is creating it finds it superseded and expires the checkout it made.
 */
export async function supersedeAttempts(tx: Tx, order: OrderRow): Promise<Superseded[]> {
  const rows = (
    await tx.execute(sql`UPDATE payment_attempts SET state = 'superseding', updated_at = now()
      WHERE order_id = ${order.id} AND state IN ('creating', 'open')
      RETURNING id, checkout_session_id`)
  ).rows as { id: string; checkout_session_id: string | null }[];
  if (!order.payment_account_id) return [];
  const accountId = order.payment_account_id;
  return rows.flatMap((r) =>
    r.checkout_session_id
      ? [{ orgId: order.org_id, accountId, attemptId: r.id, sessionId: r.checkout_session_id }]
      : [],
  );
}

/**
 * Expires superseded checkouts at the provider, with nothing locked (the idempotency key
 * `expire:{attemptId}`), and settles each as the provider answers it: an expired one closes its
 * attempt; one paid meanwhile is settled, so money for an order paid another way or cancelled is
 * refunded automatically. A provider that does not answer is logged and leaves the attempt
 * `superseding` until the checkout's own webhook. Answers what each settled to.
 */
export async function expireSuperseded(
  deps: PaymentDeps,
  list: readonly Superseded[],
): Promise<SettleOutcome[]> {
  const out: SettleOutcome[] = [];
  for (const x of list) {
    try {
      const { provider, credentials } = await withOrg(deps.db, x.orgId, (tx) =>
        accountClient(tx, deps, x.orgId, x.accountId),
      );
      const p = await provider.expirePayment(credentials, x.sessionId, `expire:${x.attemptId}`);
      out.push(await settlePayment(deps, x.orgId, x.accountId, p));
    } catch (err) {
      deps.log?.("tickets.expire_failed", { attemptId: x.attemptId, error: String(err) });
      out.push("unknown");
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Refunds and disputes the provider reports

/**
 * Records the refunds of a charge as the provider lists them: new ones (made in its dashboard) are
 * added, known ones (ours, by their id or the refund id of their metadata) moved to the state the
 * provider gives (`settleRefund`, which books what went through and, for a dashboard refund,
 * cancels the tickets once everything is refunded or flags the order for staff).
 */
export async function recordRefunds(
  tx: Tx,
  order: OrderRow,
  refunds: readonly ProviderRefund[],
  jobs?: Pick<OrderJobs, "refundMail">,
): Promise<void> {
  for (const r of refunds) {
    const ours =
      r.metadata.refundId && uuid.safeParse(r.metadata.refundId).success
        ? r.metadata.refundId
        : null;
    const [known] = (
      await tx.execute(sql`SELECT id FROM order_refunds
        WHERE order_id = ${order.id}
          AND (provider_refund_id = ${r.id} OR (${ours}::uuid IS NOT NULL AND id = ${ours}::uuid))
        LIMIT 1`)
    ).rows as { id: string }[];
    let id = known?.id;
    if (!id) {
      const [payment] = (
        await tx.execute(sql`SELECT id FROM order_payments WHERE order_id = ${order.id}
          AND ((${r.chargeId ?? null}::text IS NOT NULL AND charge_id = ${r.chargeId ?? null})
            OR (${r.paymentIntentId ?? null}::text IS NOT NULL
              AND payment_intent_id = ${r.paymentIntentId ?? null}))
          LIMIT 1`)
      ).rows as { id: string }[];
      const [row] = (
        await tx.execute(sql`INSERT INTO order_refunds (org_id, order_id, payment_id, amount,
            currency, state, source, provider_refund_id)
          VALUES (${order.org_id}, ${order.id}, ${payment?.id ?? null}, ${r.amount},
            ${r.currency || order.currency}, 'pending', 'provider', ${r.id})
          RETURNING id`)
      ).rows as { id: string }[];
      id = row!.id;
    }
    await settleRefund(
      tx,
      order,
      id,
      { state: r.status, providerRefundId: r.id, amount: r.amount },
      jobs,
    );
  }
}

/**
 * Records a dispute: opened, it flags the order, blocks its tickets (their secrets revoked until
 * staff unblock them) and mails the members who handle orders; updated, it records the status;
 * closed, it records the outcome and mails them again. Staff unblock the tickets of a dispute won
 * (`unblockTickets`, through the staff's orders).
 */
export async function recordDispute(
  tx: Tx,
  order: OrderRow,
  d: {
    id: string;
    chargeId: string | null;
    amount: number;
    currency: string;
    status: string;
    reason: string | null;
    /** `created`: blocks the tickets; `closed`: records the outcome; `updated`: records. */
    change: "created" | "updated" | "closed";
  },
  jobs?: Pick<OrderJobs, "disputeMail">,
): Promise<void> {
  const [before] = (
    await tx.execute(sql`SELECT closed_at IS NOT NULL AS closed FROM order_disputes
      WHERE dispute_id = ${d.id}`)
  ).rows as { closed: boolean }[];
  const [row] = (
    await tx.execute(sql`INSERT INTO order_disputes AS od (org_id, order_id, dispute_id, charge_id,
        amount, currency, status, reason, closed_at)
      VALUES (${order.org_id}, ${order.id}, ${d.id}, ${d.chargeId}, ${d.amount},
        ${d.currency || order.currency}, ${d.status}, ${d.reason},
        ${d.change === "closed" ? sql`now()` : sql`NULL`})
      ON CONFLICT (dispute_id) DO UPDATE SET status = excluded.status,
        amount = excluded.amount, reason = excluded.reason,
        closed_at = coalesce(od.closed_at, excluded.closed_at), updated_at = now()
      RETURNING id`)
  ).rows as { id: string }[];
  await tx.execute(sql`UPDATE orders SET needs_review = true, updated_at = now()
    WHERE id = ${order.id}`);
  if (d.change === "created") {
    await blockTickets(tx, order);
    if (!before) await jobs?.disputeMail(tx, order.org_id, row!.id, "created");
  }
  if (d.change === "closed" && !before?.closed) {
    await jobs?.disputeMail(tx, order.org_id, row!.id, "closed");
  }
}

// ---------------------------------------------------------------------------------------------
// The webhook

export interface WebhookAnswer {
  status: 200 | 400 | 404;
  code?: string;
}

const s = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const metaOf = (v: unknown): Record<string, string> => {
  const out: Record<string, string> = {};
  if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) if (typeof x === "string") out[k] = x;
  }
  return out;
};

/** The order of a charge or PaymentIntent of this account: by stored ids, else by metadata. */
async function orderOfCharge(
  tx: Tx,
  accountId: string,
  ids: { charge: string | null; intent: string | null; metadata: Record<string, string> },
): Promise<string | null> {
  const [byId] = (
    await tx.execute(sql`SELECT p.order_id FROM order_payments p
      JOIN orders o ON o.id = p.order_id AND o.payment_account_id = ${accountId}
      WHERE (${ids.charge}::text IS NOT NULL AND p.charge_id = ${ids.charge})
        OR (${ids.intent}::text IS NOT NULL AND p.payment_intent_id = ${ids.intent})
      LIMIT 1`)
  ).rows as { order_id: string }[];
  if (byId) return byId.order_id;
  const orderId = ids.metadata.orderId;
  if (!orderId || !uuid.safeParse(orderId).success) return null;
  const [o] = (
    await tx.execute(sql`SELECT id FROM orders
      WHERE id = ${orderId} AND payment_account_id = ${accountId}`)
  ).rows as { id: string }[];
  return o?.id ?? null;
}

/**
 * `POST /v1/webhooks/stripe/{accountId}`: 404 for no such account, 400 `invalid_signature` for a
 * delivery the account's signing secret did not sign (or an account without credentials), else
 * 200 once handled. A provider that does not answer throws: the provider delivers again.
 */
export async function handleStripeWebhook(
  deps: PaymentDeps,
  accountId: string,
  body: string,
  headers: { get(name: string): string | null | undefined },
): Promise<WebhookAnswer> {
  if (!uuid.safeParse(accountId).success) return { status: 404, code: "not_found" };
  const [owner] = (
    await deps.db.execute(sql`SELECT org_id FROM odeon_webhook_payment_account(${accountId})`)
  ).rows as { org_id: string }[];
  if (!owner) return { status: 404, code: "not_found" };
  const orgId = owner.org_id;
  const client = await withOrg(deps.db, orgId, (tx) =>
    accountClient(tx, deps, orgId, accountId).catch((err: unknown) => {
      if (err instanceof ServiceError) return null;
      throw err;
    }),
  );
  if (!client) return { status: 400, code: "invalid_signature" };
  const event = client.provider.handleWebhook(
    client.credentials,
    body,
    headers,
    (deps.now ?? Date.now)(),
  );
  if (!event) return { status: 400, code: "invalid_signature" };
  await handleEvent(deps, orgId, accountId, client, event);
  return { status: 200 };
}

/** The events that say the Stripe App is no longer installed on an account. */
const APP_REMOVED = new Set(["account.application.deauthorized", "apps.install.deleted"]);

/**
 * `POST /v1/webhooks/stripe-app`: the events of every Stripe account the install's Stripe App is
 * installed on, signed with the signing secret of the app's endpoint of either mode. 404 when the
 * install has no app, 400 `invalid_signature`, else 200 once handled.
 *
 * An event names its Stripe account and its mode, and goes to each payment account of that mode
 * connected to it: several may be, and each takes only what names an order of its own. An
 * account's own event is handled once however many endpoints deliver it. An uninstall removes
 * the credentials of those accounts, which are then no longer connected. An event of an account
 * no payment account here is connected to (another install's, or the operator's own) is
 * answered 200.
 */
export async function handleStripeAppWebhook(
  deps: PaymentDeps,
  body: string,
  headers: { get(name: string): string | null | undefined },
): Promise<WebhookAnswer> {
  const app = deps.providers.stripeApp;
  if (!app) return { status: 404, code: "not_found" };
  const stripe = deps.providers.stripe;
  const at = (deps.now ?? Date.now)();
  let event: ProviderEvent | null = null;
  for (const mode of ["live", "test"] as const) {
    const webhookSecret = app.webhookSecret(mode);
    if (!webhookSecret) continue;
    event = stripe.handleWebhook({ apiKey: "", webhookSecret }, body, headers, at);
    if (event) break;
  }
  if (!event) return { status: 400, code: "invalid_signature" };
  if (!event.account) return { status: 200 };
  // The event's own mode, not the endpoint's: a live endpoint also gets test installs' events.
  const mode = event.livemode === false ? "test" : "live";
  const accounts = (
    await deps.db.execute(
      sql`SELECT org_id, account_id FROM odeon_webhook_stripe_app_accounts(${event.account}, ${mode})`,
    )
  ).rows as { org_id: string; account_id: string }[];
  for (const a of accounts) {
    if (APP_REMOVED.has(event.type)) {
      if (await removeStripeAppConnection(deps.db, a.org_id, a.account_id, event.account)) {
        deps.log?.("tickets.stripe_app.removed", {
          orgId: a.org_id,
          accountId: a.account_id,
          stripeAccountId: event.account,
        });
      }
      continue;
    }
    const client = await withOrg(deps.db, a.org_id, (tx) =>
      accountClient(tx, deps, a.org_id, a.account_id).catch((err: unknown) => {
        if (err instanceof ServiceError) return null;
        throw err;
      }),
    );
    if (client) await handleEvent(deps, a.org_id, a.account_id, client, event);
  }
  return { status: 200 };
}

/** Handles a signed event for one payment account, once: a repeat changes nothing. */
async function handleEvent(
  deps: PaymentDeps,
  orgId: string,
  accountId: string,
  client: { provider: PaymentProviderClient; credentials: PaymentCredentials },
  event: ProviderEvent,
): Promise<void> {
  const { provider, credentials } = client;
  const [seen] = (
    await withOrg(deps.db, orgId, (tx) =>
      tx.execute(sql`SELECT 1 FROM payment_events
        WHERE payment_account_id = ${accountId} AND event_id = ${event.id}`),
    )
  ).rows;
  if (seen) return;

  const o = event.object;
  const known = (p: { id: string; metadata: Record<string, string> }) =>
    withOrg(deps.db, orgId, (tx) => attemptOf(tx, accountId, p));
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
    case "checkout.session.async_payment_failed": {
      const id = s(o.id);
      if (!id || !(await known({ id, metadata: metaOf(o.metadata) }))) break;
      await fulfilSession(deps, orgId, accountId, id, {
        failed: event.type === "checkout.session.async_payment_failed",
      });
      break;
    }
    case "checkout.session.expired": {
      // A session that expired never pays: the signed event is enough, with no call.
      const id = s(o.id);
      if (!id || o.status !== "expired") break;
      const p: ProviderPayment = {
        id,
        status: "expired",
        paymentStatus: "unpaid",
        amount: null,
        currency: null,
        metadata: metaOf(o.metadata),
      };
      if (!(await known(p))) break;
      await settlePayment(deps, orgId, accountId, p);
      break;
    }
    case "charge.refunded":
    case "refund.updated": {
      const chargeId = event.type === "charge.refunded" ? s(o.id) : s(o.charge);
      const intent = s(o.payment_intent);
      const orderId = await withOrg(deps.db, orgId, (tx) =>
        orderOfCharge(tx, accountId, { charge: chargeId, intent, metadata: metaOf(o.metadata) }),
      );
      if (!orderId || !chargeId) break;
      const refunds = await provider.listRefunds(credentials, chargeId);
      await write(deps, orgId, async (tx) => {
        const order = await lockOrder(tx, orderId);
        if (order) await recordRefunds(tx, order, refunds, deps.jobs);
      });
      break;
    }
    case "charge.dispute.created":
    case "charge.dispute.updated":
    case "charge.dispute.closed": {
      const disputeId = s(o.id);
      const chargeId = s(o.charge);
      if (!disputeId || !chargeId) break;
      let orderId = await withOrg(deps.db, orgId, (tx) =>
        orderOfCharge(tx, accountId, {
          charge: chargeId,
          intent: s(o.payment_intent),
          metadata: {},
        }),
      );
      if (!orderId) {
        // A dispute names only its charge: one fetch reads the order from the charge's metadata.
        const charge = await provider.fetchCharge(credentials, chargeId).catch((err: unknown) => {
          if (err instanceof PaymentProviderError && err.status === 404) return null;
          throw err;
        });
        if (!charge) break;
        orderId = await withOrg(deps.db, orgId, (tx) =>
          orderOfCharge(tx, accountId, {
            charge: null,
            intent: charge.paymentIntentId ?? null,
            metadata: charge.metadata,
          }),
        );
      }
      if (!orderId) break;
      const found = orderId;
      await write(deps, orgId, async (tx) => {
        const order = await lockOrder(tx, found);
        if (!order) return;
        await recordDispute(
          tx,
          order,
          {
            id: disputeId,
            chargeId,
            amount: typeof o.amount === "number" ? o.amount : 0,
            currency: (s(o.currency) ?? "").toUpperCase(),
            status: s(o.status) ?? "unknown",
            reason: s(o.reason),
            change:
              event.type === "charge.dispute.created"
                ? "created"
                : event.type === "charge.dispute.closed"
                  ? "closed"
                  : "updated",
          },
          deps.jobs,
        );
      });
      break;
    }
    default:
      break;
  }
  await withOrg(deps.db, orgId, (tx) =>
    tx.execute(sql`INSERT INTO payment_events (org_id, payment_account_id, event_id, type)
      VALUES (${orgId}, ${accountId}, ${event.id}, ${event.type}) ON CONFLICT DO NOTHING`),
  );
}

// ---------------------------------------------------------------------------------------------
// The sweeper (B4)

/** How many lapsed holds one run of the sweeper looks at. */
export const SWEEP_LIMIT = 50;

export interface SweepResult {
  expired: number;
  settled: number;
  skipped: number;
}

/** PaymentIntent states in which money may still come: the sweeper waits. */
const STILL_PAYING = new Set(["processing", "requires_action"]);

/**
 * Expires the orders still held more than a minute after their hold lapsed, at most `limit`:
 *
 * - without a payment started, in one statement per organization, with no network call;
 * - a payment that started less than a minute ago is skipped;
 * - with an open checkout, the provider is asked: a paid one is settled (paid), one still paying
 *   (`processing`, `requires_action`) is skipped, an open one is expired at the provider first,
 *   then the order with it.
 *
 * An order it leaves held (skipped, or its provider did not answer) is marked `swept_at` and comes
 * back after every lapsed hold not looked at yet, so holds that cannot be ended, such as those of
 * a payment account whose credentials are gone, never keep the sweeper from the others.
 *
 * It replaces missed webhooks: no order schedules a job of its own.
 */
export async function sweepHolds(deps: PaymentDeps, limit = SWEEP_LIMIT): Promise<SweepResult> {
  const out: SweepResult = { expired: 0, settled: 0, skipped: 0 };
  const due = (await deps.db.execute(sql`SELECT org_id, order_id FROM odeon_stale_holds(${limit})`))
    .rows as { org_id: string; order_id: string }[];
  const byOrg = new Map<string, string[]>();
  for (const r of due) byOrg.set(r.org_id, [...(byOrg.get(r.org_id) ?? []), r.order_id]);
  for (const [orgId, ids] of byOrg) {
    // The orders this run leaves held.
    const left: string[] = [];
    const open = await withOrg(deps.db, orgId, async (tx) => {
      const rows = (
        await tx.execute(sql`SELECT o.id, o.payment_account_id, a.id AS attempt_id,
            a.state AS attempt_state, a.checkout_session_id,
            a.created_at > now() - interval '60 seconds' AS young
          FROM orders o
          LEFT JOIN LATERAL (SELECT id, state, checkout_session_id, created_at
            FROM payment_attempts WHERE order_id = o.id AND state IN ('creating', 'open')
            ORDER BY number DESC LIMIT 1) a ON true
          WHERE o.id = ANY(${`{${ids.join(",")}}`}::uuid[]) AND o.state = 'held'
            AND o.held_until < now() - interval '60 seconds'
          ORDER BY o.id
          FOR UPDATE OF o SKIP LOCKED`)
      ).rows as {
        id: string;
        payment_account_id: string | null;
        attempt_id: string | null;
        attempt_state: string | null;
        checkout_session_id: string | null;
        young: boolean | null;
      }[];
      const later: { orderId: string; accountId: string; attemptId: string; sessionId: string }[] =
        [];
      // The orders' stock and codes' uses go back together, in lock order, once all expired.
      const release = newRelease();
      for (const r of rows) {
        if (r.attempt_state === "creating" && r.young) {
          out.skipped++;
          left.push(r.id);
        } else if (r.attempt_state === "open" && r.checkout_session_id && r.payment_account_id) {
          later.push({
            orderId: r.id,
            accountId: r.payment_account_id,
            attemptId: r.attempt_id!,
            sessionId: r.checkout_session_id,
          });
        } else {
          if (r.attempt_id) {
            await tx.execute(sql`UPDATE payment_attempts SET state = 'failed', updated_at = now()
              WHERE id = ${r.attempt_id} AND state = 'creating'`);
          }
          if (await expireOrder(tx, r.id, { release })) out.expired++;
        }
      }
      await giveBack(tx, release);
      return later;
    });
    for (const o of open) {
      try {
        const { provider, credentials } = await withOrg(deps.db, orgId, (tx) =>
          accountClient(tx, deps, orgId, o.accountId),
        );
        let p = await provider.fetchPayment(credentials, o.sessionId);
        if (p.status === "open") {
          if (p.intentStatus && STILL_PAYING.has(p.intentStatus)) {
            out.skipped++;
            left.push(o.orderId);
            continue;
          }
          p = await provider.expirePayment(credentials, o.sessionId, `expire:${o.attemptId}`);
        }
        const outcome = await settlePayment(deps, orgId, o.accountId, p);
        if (outcome === "expired") out.expired++;
        else out.settled++;
      } catch (err) {
        out.skipped++;
        left.push(o.orderId);
        deps.log?.("tickets.sweep_failed", { orderId: o.orderId, error: String(err) });
      }
    }
    if (left.length > 0) {
      await withOrg(deps.db, orgId, (tx) =>
        tx.execute(sql`UPDATE orders SET swept_at = now()
          WHERE id = ANY(${`{${left.join(",")}}`}::uuid[]) AND state = 'held'`),
      );
    }
  }
  return out;
}

/**
 * Derives again what the sessions of the editions whose orders changed since `since` show (their
 * availability, with its margin), so the sessions feed follows sales without a write of its own
 * per sale. A change of availability alone touches no session (`derive.ts`): no live fan-out.
 */
export async function refreshRecentSales(db: Db, since: Date): Promise<number> {
  const rows = (
    await db.execute(
      sql`SELECT org_id, edition_id FROM odeon_recent_sales(${since.toISOString()}::timestamptz)`,
    )
  ).rows as { org_id: string; edition_id: string }[];
  const byOrg = new Map<string, string[]>();
  for (const r of rows) byOrg.set(r.org_id, [...(byOrg.get(r.org_id) ?? []), r.edition_id]);
  for (const [orgId, editions] of byOrg) {
    await withOrg(db, orgId, (tx) => refreshEditionSales(tx, editions));
  }
  return rows.length;
}

// ---------------------------------------------------------------------------------------------
// Automatic refunds

/** What a buyer's refund mail says. */
export interface AutomaticRefund {
  refundId: string;
  orderId: string;
  eventId: string;
  email: string | null;
  locale: string | null;
  code: string;
  amount: number;
  currency: string;
  reason: string | null;
  state: string;
}

/**
 * Sends a pending refund to the provider, idempotently (the refund's id is the key), and records
 * what it answered (`settleRefund`): an automatic refund, or a staff refund whose first call did
 * not get an answer. Null when the refund is not pending any more. A refusal (a 4xx) fails the
 * refund; a provider that does not answer throws, so the job tries again. `after` runs for an
 * automatic refund the provider took (a staff refund mails through `settleRefund`).
 */
export async function runAutomaticRefund(
  deps: PaymentDeps,
  orgId: string,
  refundId: string,
  /** Runs in the transaction that records the provider's answer (to enqueue the buyer's mail). */
  after?: (tx: Tx, refund: AutomaticRefund) => Promise<void>,
): Promise<AutomaticRefund | null> {
  const found = await withOrg(deps.db, orgId, async (tx) => {
    const [r] = (
      await tx.execute(sql`SELECT r.id, r.amount, r.currency, r.reason, r.state, r.source,
          r.provider_refund_id, p.payment_intent_id, o.id AS order_id, o.event_id, o.email,
          o.locale, o.code, o.payment_account_id
        FROM order_refunds r JOIN orders o ON o.id = r.order_id
        LEFT JOIN order_payments p ON p.id = r.payment_id
        WHERE r.id = ${refundId}`)
    ).rows as {
      id: string;
      amount: number;
      currency: string;
      reason: string | null;
      state: string;
      source: string;
      provider_refund_id: string | null;
      payment_intent_id: string | null;
      order_id: string;
      event_id: string;
      email: string | null;
      locale: string | null;
      code: string;
      payment_account_id: string | null;
    }[];
    if (!r || r.state !== "pending" || !r.payment_intent_id || !r.payment_account_id) return null;
    return { r, client: await accountClient(tx, deps, orgId, r.payment_account_id) };
  });
  if (!found) return null;
  const { r, client } = found;
  let refund: ProviderRefund;
  try {
    refund = await client.provider.refund(client.credentials, {
      paymentIntentId: r.payment_intent_id!,
      amount: r.amount,
      idempotencyKey: `refund:${r.id}`,
      metadata: { orderId: r.order_id, refundId: r.id },
    });
  } catch (err) {
    if (!(err instanceof PaymentProviderError) || err.status < 400 || err.status >= 500) throw err;
    await withOrg(deps.db, orgId, async (tx) => {
      const order = await lockOrder(tx, r.order_id);
      if (order) await settleRefund(tx, order, r.id, { state: "failed" }, deps.jobs);
    });
    deps.log?.("tickets.refund_refused", { refundId: r.id, code: err.code ?? null });
    return { ...outOf(r), state: "failed" };
  }
  const out: AutomaticRefund = { ...outOf(r), state: refund.status };
  await withOrg(deps.db, orgId, async (tx) => {
    const order = await lockOrder(tx, r.order_id);
    if (!order) return;
    const was = await settleRefund(
      tx,
      order,
      r.id,
      { state: refund.status, providerRefundId: refund.id },
      deps.jobs,
    );
    if (was === "pending" && r.source === "automatic" && after) await after(tx, out);
  });
  return out;
}

const outOf = (r: {
  id: string;
  order_id: string;
  event_id: string;
  email: string | null;
  locale: string | null;
  code: string;
  amount: number;
  currency: string;
  reason: string | null;
}): Omit<AutomaticRefund, "state"> => ({
  refundId: r.id,
  orderId: r.order_id,
  eventId: r.event_id,
  email: r.email,
  locale: r.locale,
  code: r.code,
  amount: r.amount,
  currency: r.currency,
  reason: r.reason,
});

// ---------------------------------------------------------------------------------------------
// Reconciliation (B1)

export interface StockMismatch {
  allocationId: string;
  taken: number;
  expected: number;
}

/**
 * The pools of the transaction's organization whose `taken` differs from what its orders hold:
 * the lines of held and pending orders, and the tickets whose stock was not given back (test
 * orders take none).
 */
export async function reconcileStock(tx: Tx): Promise<StockMismatch[]> {
  const rows = (
    await tx.execute(sql`SELECT a.id, a.taken,
        (coalesce(h.n, 0) + coalesce(t.n, 0))::int AS expected
      FROM allocations a
      LEFT JOIN (SELECT p.id, sum(l.quantity) AS n
        FROM orders o JOIN order_lines l ON l.order_id = o.id
        CROSS JOIN LATERAL unnest(l.allocation_ids) AS p(id)
        WHERE o.state IN ('held', 'pending') AND NOT o.test GROUP BY p.id) h ON h.id = a.id
      LEFT JOIN (SELECT p.id, count(*) AS n
        FROM tickets t CROSS JOIN LATERAL unnest(t.allocation_ids) AS p(id)
        WHERE NOT t.stock_released AND NOT t.test GROUP BY p.id) t ON t.id = a.id
      WHERE a.taken <> coalesce(h.n, 0) + coalesce(t.n, 0)
      ORDER BY a.id`)
  ).rows as { id: string; taken: number; expected: number }[];
  return rows.map((r) => ({ allocationId: r.id, taken: r.taken, expected: r.expected }));
}
