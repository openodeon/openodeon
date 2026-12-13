/**
 * Paying a held order (`pay`) and settling it when the buyer comes back (`confirm`).
 *
 * `pay` runs two short transactions with nothing locked across the provider's calls:
 * `startPayment` under admission control, the order's row locked, then `openCheckout`, whose
 * transactions write the attempt and the order's count of starts without locking the order
 * first.
 */
import { withOrg, type Db, type Tx } from "@openodeon/db";
import {
  isFormEmail,
  orderPaySchema,
  type FormField,
  type OrderPayResult,
  type OrderView,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import type { z } from "zod";
import { ServiceError } from "../../errors.ts";
import { validateSubmission } from "../../forms/validate.ts";
import type { Admission } from "../admission.ts";
import { markPaid, orderLines, type OrderRow } from "../lifecycle.ts";
import {
  accountClient,
  expireSuperseded,
  fulfilSession,
  settlePayment,
  supersedeAttempts,
  type PaymentDeps,
  type Superseded,
} from "../payments.ts";
import { PaymentProviderError, type CreatePaymentInput } from "../provider.ts";
import { testKey } from "../test-key.ts";
import { accessToken, claimCodeHash } from "../tokens.ts";
import { attachToCheckoutDevice } from "./attach.ts";
import { orderByToken, parse, tokenOwner, type TokenOwner } from "./access.ts";
import { PAYMENT_HOLD_MS, PAYMENT_STARTS_MAX } from "./limits.ts";
import { orderPages } from "./links.ts";
import { read } from "./order-page.ts";
import { defaultLocale, lineViews, typesOf } from "./views.ts";

/** The provider's checkout lapses this long after the hold it extends. */
const CHECKOUT_MARGIN_MS = 60_000;
/** A start younger than this is still running: another is refused, the sweeper waits. */
const CREATING_GRACE_MS = 60_000;

/** What paying needs of the service. */
export interface PayDeps {
  db: Db;
  /** The auth secret: a test order's way back carries the edition's test key. */
  secret: string;
  /** How the install addresses the website: where the provider sends the buyer back. */
  site: { baseDomain: string | null; siteUrl: string | null };
  now: () => number;
  admission: Admission;
  /** The payment dependencies: the providers, the signer, the jobs, the log. */
  payments: PaymentDeps;
}

export async function pay(
  deps: PayDeps,
  eventId: string,
  token: string,
  input: unknown,
): Promise<OrderPayResult> {
  const who = await tokenOwner(deps.db, eventId, token, ["order"]);
  const body = parse(orderPaySchema, input);
  const t = deps.now();
  const started = await deps.admission.run(eventId, false, () =>
    withOrg(deps.db, who.orgId, (tx) => startPayment(tx, deps, who, body, t)),
  );
  if ("done" in started) return { state: started.done };
  // Nothing is locked from here: the provider's calls.
  return openCheckout(deps, who.orgId, started.started);
}

/** What a payment start leaves for the provider's calls, made after its transaction. */
interface PaymentStart {
  orderId: string;
  test: boolean;
  attemptId: string;
  accountId: string;
  client: Awaited<ReturnType<typeof accountClient>>;
  superseded: Superseded[];
  input: CreatePaymentInput;
}

/**
 * The first transaction of `pay`, the order's row locked throughout: the order checked held and
 * unlapsed, the buyer's details saved, then either a free order paid at once (`markPaid`), or
 * its open attempts superseded, an attempt recorded `creating` and the hold extended.
 */
async function startPayment(
  tx: Tx,
  deps: PayDeps,
  who: TokenOwner,
  body: z.output<typeof orderPaySchema>,
  t: number,
): Promise<{ done: "paid" | "pending" } | { started: PaymentStart }> {
  const order = await orderByToken(tx, who.id, who.mac, true);
  if (order.state === "paid" || order.state === "pending") return { done: order.state };
  if (order.state !== "held") throw new ServiceError("order_not_held", 409);
  if (!order.held_until || Date.parse(order.held_until) <= t) {
    throw new ServiceError("hold_expired", 409);
  }
  // A session cancelled since the hold stops its sale at once (A).
  const [cancelled] = (
    await tx.execute(sql`SELECT 1 FROM order_lines l JOIN sessions s ON s.id = l.session_id
      WHERE l.order_id = ${order.id} AND s.cancelled_at IS NOT NULL LIMIT 1`)
  ).rows;
  if (cancelled) throw new ServiceError("session_cancelled", 409);
  const d = await details(tx, order, body);
  await tx.execute(sql`UPDATE orders SET email = ${body.email.trim()},
      name = ${body.name.replace(/\s+/g, " ").trim()},
      locale = coalesce(${body.locale ?? null}, locale),
      answers = ${JSON.stringify(d.answers)}::jsonb, consent = ${body.consent ?? null},
      terms_accepted_at = now(), updated_at = now()
    WHERE id = ${order.id}`);
  // The app paying it now is the one that claims it: its code takes the hold's place.
  if (body.claimCode && (order.source === "app" || order.source === "go")) {
    await tx.execute(sql`UPDATE orders SET claim_hash = ${claimCodeHash(body.claimCode)}
      WHERE id = ${order.id}`);
    await attachToCheckoutDevice(tx, order.id);
  }
  for (const [lineId, names] of d.holders) {
    await tx.execute(sql`UPDATE order_lines SET holders = ${JSON.stringify(names)}::jsonb
      WHERE id = ${lineId}`);
  }
  if (order.total === 0) {
    await markPaid(
      tx,
      deps.payments.signer,
      deps.payments.jobs,
      { ...order, email: body.email.trim() },
      t,
    );
    return { done: "paid" as const };
  }
  if (order.payment_starts >= PAYMENT_STARTS_MAX) {
    throw new ServiceError("payment_attempts_exhausted", 409);
  }
  const open = (
    await tx.execute(sql`SELECT id, state, checkout_session_id,
        created_at > now() - make_interval(secs => ${CREATING_GRACE_MS / 1000}) AS young
      FROM payment_attempts WHERE order_id = ${order.id} AND state IN ('creating', 'open')`)
  ).rows as {
    id: string;
    state: string;
    checkout_session_id: string | null;
    young: boolean;
  }[];
  if (open.some((a) => a.state === "creating" && a.young)) {
    throw new ServiceError("payment_starting", 409);
  }
  const superseded = await supersedeAttempts(tx, order);
  // A failed start counts no more but keeps its number: the next one takes the one after.
  const [attempt] = (
    await tx.execute(sql`INSERT INTO payment_attempts (org_id, order_id, number, state)
      VALUES (${who.orgId}, ${order.id},
        (SELECT coalesce(max(number), 0) + 1 FROM payment_attempts
          WHERE order_id = ${order.id}), 'creating')
      RETURNING id`)
  ).rows as { id: string }[];
  const heldUntil = t + PAYMENT_HOLD_MS;
  await tx.execute(sql`UPDATE orders SET payment_starts = ${order.payment_starts + 1},
      held_until = ${new Date(heldUntil).toISOString()}::timestamptz, updated_at = now()
    WHERE id = ${order.id}`);
  return {
    started: await checkoutStart(tx, deps, order, body, {
      orgId: who.orgId,
      attemptId: attempt!.id,
      superseded,
      heldUntil,
    }),
  };
}

/** Checks the buyer's details of `pay` against the order's questions and lines. */
async function details(
  tx: Tx,
  order: OrderRow,
  body: z.output<typeof orderPaySchema>,
): Promise<{ answers: Record<string, unknown>; holders: Map<string, (string | null)[]> }> {
  if (!isFormEmail(body.email.trim())) {
    throw new ServiceError("invalid_details", 422, { fields: [{ key: "email", code: "email" }] });
  }
  const [settings] = (
    await tx.execute(sql`SELECT questions FROM ticket_settings
      WHERE edition_id = ${order.edition_id} AND deleted_at IS NULL`)
  ).rows as { questions: FormField[] | null }[];
  const checked = validateSubmission(
    settings?.questions ?? [],
    (body.answers ?? {}) as Record<string, unknown>,
  );
  if (!checked.ok) throw new ServiceError("invalid_details", 422, { fields: checked.errors });
  const lines = await orderLines(tx, order.id);
  const types = await typesOf(tx, [...new Set(lines.map((l) => l.ticket_type_id))]);
  const given = new Map((body.holders ?? []).map((h) => [h.lineId, h.names]));
  const holders = new Map<string, (string | null)[]>();
  const errors: { key: string; code: string }[] = [];
  for (const l of lines) {
    const names = (given.get(l.id) ?? []).map((n) => n.replace(/\s+/g, " ").trim());
    const personalized = types.get(l.ticket_type_id)?.personalized ?? false;
    if (personalized && (names.length < l.quantity || names.slice(0, l.quantity).some((n) => !n))) {
      errors.push({ key: l.id, code: "required" });
    }
    holders.set(
      l.id,
      Array.from({ length: l.quantity }, (_, i) => names[i] || null),
    );
  }
  if (errors.length) throw new ServiceError("invalid_details", 422, { fields: errors });
  return { answers: checked.data, holders };
}

/**
 * What the provider's checkout of `attempt` is made with, read in the start's transaction: the
 * account's client, the order's lines, and the pages the provider sends the buyer back to.
 */
async function checkoutStart(
  tx: Tx,
  deps: Pick<PayDeps, "secret" | "site" | "payments">,
  order: OrderRow,
  body: z.output<typeof orderPaySchema>,
  attempt: { orgId: string; attemptId: string; superseded: Superseded[]; heldUntil: number },
): Promise<PaymentStart> {
  const client = await accountClient(tx, deps.payments, attempt.orgId, order.payment_account_id!);
  const pages = await orderPages(tx, deps.site, order.event_id, body.locale ?? order.locale);
  if (!pages) throw new ServiceError("order_pages_unavailable", 409);
  const fallback = await defaultLocale(tx, order.event_id);
  const lines = await lineViews(tx, order, body.locale ?? order.locale ?? fallback, fallback);
  const orderToken = accessToken("order", {
    id: order.id,
    accessSecret: order.access_secret,
    tokenVersion: order.token_version,
  });
  // Back to the page the order came from: an app's or Go's, and the test checkout's
  // address for a test order, which the checkout needs while sales are closed.
  const source = order.source === "app" || order.source === "go" ? order.source : null;
  const back = new URLSearchParams();
  if (order.test) {
    const [k] = (
      await tx.execute(sql`SELECT test_key_version FROM ticket_settings
        WHERE edition_id = ${order.edition_id} AND deleted_at IS NULL`)
    ).rows as { test_key_version: number }[];
    if (k) back.set("test", testKey(deps.secret, order.edition_id, k.test_key_version));
  }
  if (source) back.set("source", source);
  const app = source ? `?source=${source}` : "";
  const cancelQuery = back.size ? `?${back}` : "";
  return {
    orderId: order.id,
    test: order.test,
    attemptId: attempt.attemptId,
    accountId: order.payment_account_id!,
    client,
    superseded: attempt.superseded,
    input: {
      orderId: order.id,
      attemptId: attempt.attemptId,
      amount: order.total,
      currency: order.currency,
      lines: lines.map((l) => ({
        name: l.name,
        quantity: l.quantity,
        unitAmount: l.price,
      })),
      email: body.email.trim(),
      ...((body.locale ?? order.locale)
        ? { locale: (body.locale ?? order.locale)!.split("-")[0]! }
        : {}),
      expiresAt: Math.floor((attempt.heldUntil + CHECKOUT_MARGIN_MS) / 1000),
      successUrl: `${pages.order(orderToken)}${app}`,
      cancelUrl: `${pages.checkout}${cancelQuery}`,
      idempotencyKey: `checkout:${order.id}:${attempt.attemptId}`,
    },
  };
}

/**
 * The provider's calls of a payment start, with nothing locked: the checkouts the start
 * superseded are expired, a new one is created, and a second transaction records it `open`.
 */
async function openCheckout(
  deps: Pick<PayDeps, "db" | "payments">,
  orgId: string,
  s: PaymentStart,
): Promise<OrderPayResult> {
  try {
    for (const x of s.superseded) {
      const before = await s.client.provider.expirePayment(
        s.client.credentials,
        x.sessionId,
        `expire:${x.attemptId}`,
      );
      // Expired: its attempt closes. Paid meanwhile: that payment settles the order, and no new
      // checkout is made.
      const outcome = await settlePayment(deps.payments, orgId, s.accountId, before);
      if (before.status === "complete") {
        await failStart(deps.db, orgId, s);
        if (outcome === "paid" || outcome === "pending") return { state: outcome };
        throw new ServiceError("order_not_held", 409);
      }
    }
    const created = await s.client.provider.createPayment(s.client.credentials, s.input);
    const opened = await withOrg(deps.db, orgId, (tx) =>
      tx.execute(sql`UPDATE payment_attempts SET state = 'open',
          checkout_session_id = ${created.id}, updated_at = now()
        WHERE id = ${s.attemptId} AND state = 'creating'`),
    );
    if (!opened.rowCount) {
      // Staff marked the order paid or cancelled it meanwhile: the checkout just made never pays.
      await expireSuperseded(deps.payments, [
        {
          orgId,
          accountId: s.accountId,
          attemptId: s.attemptId,
          sessionId: created.id,
        },
      ]);
      throw new ServiceError("order_not_held", 409);
    }
    return { state: "held", ...(created.url ? { url: created.url } : {}) };
  } catch (err) {
    if (err instanceof ServiceError) throw err;
    const provider = err instanceof PaymentProviderError ? err : null;
    // What the provider answered; nothing when it did not answer.
    await failStart(
      deps.db,
      orgId,
      s,
      provider?.status ? { code: provider.code, message: provider.message } : undefined,
    );
    deps.payments.log?.("tickets.payment_start_failed", { orderId: s.orderId, error: String(err) });
    // Only staff hold a test key: a test order says why the provider refused.
    throw new ServiceError(
      "payment_provider_unavailable",
      502,
      s.test && provider?.status
        ? {
            ...(provider.code ? { providerCode: provider.code } : {}),
            providerMessage: provider.message,
          }
        : {},
    );
  }
}

/** Closes a start the provider made no checkout for: its attempt failed, the start not counted. */
async function failStart(
  db: Db,
  orgId: string,
  s: PaymentStart,
  why?: { code?: string | undefined; message: string },
): Promise<void> {
  await withOrg(db, orgId, async (tx) => {
    // The order's row before its attempt's, as every write of an order's attempts takes them.
    await tx.execute(sql`UPDATE orders SET payment_starts = greatest(payment_starts - 1, 0)
        WHERE id = ${s.orderId} AND state = 'held'`);
    // Superseded meanwhile by staff, it has no checkout either.
    await tx.execute(sql`UPDATE payment_attempts SET state = 'failed',
          failure_code = ${why?.code ?? null}, failure_message = ${why?.message.slice(0, 500) ?? null},
          updated_at = now()
        WHERE id = ${s.attemptId} AND state IN ('creating', 'superseding')
          AND checkout_session_id IS NULL`);
  });
}

/**
 * The order's page once its latest checkout is settled as the provider reports it now: the
 * order read in one transaction, the provider asked with nothing locked, then `read`.
 */
export async function confirm(
  deps: Pick<PayDeps, "db" | "site" | "payments">,
  eventId: string,
  token: string,
  locale?: string,
): Promise<OrderView> {
  const who = await tokenOwner(deps.db, eventId, token, ["order"]);
  const target = await withOrg(deps.db, who.orgId, async (tx) => {
    const order = await orderByToken(tx, who.id, who.mac, false);
    if (order.state !== "held" && order.state !== "pending") return null;
    // The order's own latest checkout: never a session id the request names.
    const [a] = (
      await tx.execute(sql`SELECT checkout_session_id FROM payment_attempts
        WHERE order_id = ${order.id} AND checkout_session_id IS NOT NULL
          AND state IN ('open', 'completed')
        ORDER BY number DESC LIMIT 1`)
    ).rows as { checkout_session_id: string }[];
    return a && order.payment_account_id
      ? { sessionId: a.checkout_session_id, accountId: order.payment_account_id }
      : null;
  });
  if (target) {
    try {
      await fulfilSession(deps.payments, who.orgId, target.accountId, target.sessionId);
    } catch (err) {
      if (err instanceof ServiceError) throw err;
      // The provider did not answer: the page shows the order as it is and asks again.
      deps.payments.log?.("tickets.confirm_failed", { orderId: who.id, error: String(err) });
    }
  }
  return read(deps, eventId, token, locale);
}
