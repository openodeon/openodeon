/**
 * Orders for staff (C8, D7, D10, I1, C10, G2): the orders list and one order with everything that
 * hangs off it, and what staff change. Each call runs as the caller (`runRead`, `runWrite`) and
 * every change writes one audit entry on the order (`entityType: "order"`), so an order's trail is
 * read with it. No entry holds a buyer's address, name or answers.
 *
 * Permissions (K3, K4): `orders:read` lists and reads; `orders:write` edits the buyer's address,
 * sends the confirmation again, cancels a ticket or an order, unblocks tickets, clears the review
 * flag, erases an address's data, removes test orders and mails a session's buyers; `orders:issue`
 * makes orders and marks one paid; `orders:refund` refunds. No token holds any of them but
 * `orders:read`, and no MCP tool reaches them.
 *
 * - The buyer's address. "Find my orders" mails an order's links to the address the order holds,
 *   so a changed address moves that to the new one, and the old address no longer finds it. The
 *   links mailed before keep working until `revokeLinks` raises the order's and its tickets'
 *   `tokenVersion`; `resend` then mails the new links to the new address.
 * - Refunds (I1): the whole order, or chosen tickets, through the provider or recorded by hand
 *   (`manual`). A ticket's money is refunded once. Its amount is the tickets' prices, never more
 *   than what is left to refund. The tickets are cancelled first, in the refund's transaction (their
 *   secrets revoked, their stock freed unless `releaseStock` is false); then the provider is
 *   called, with nothing locked and the refund's id as its idempotency key (D6). The refund goes
 *   through (`settleRefund`: receipt number, ledger, the buyer's mail) on the provider's answer or
 *   its webhook, whichever comes first. A refusal fails the refund, frees its tickets to be
 *   refunded again and answers 502 `refund_refused`; no answer leaves it pending and a job asks
 *   again with the same key. A repeated `requestKey` answers the refund the first request made.
 */
import { randomUUID } from "node:crypto";
import type { Db, Tx } from "@openodeon/db";
import { withOrg } from "@openodeon/db";
import {
  applyCode,
  formEmailKey,
  isFormEmail,
  ORDER_LIST_STATES,
  orderCancelSchema,
  orderEmailUpdateSchema,
  orderEraseSchema,
  orderPaymentStatus,
  poolsOf,
  refundCreateSchema,
  sessionMailSchema,
  sessionSales,
  staffOrderCreateSchema,
  testOrdersRemoveSchema,
  uuid,
  type OrderDetail,
  type OrderListState,
  type OrderRecord,
  type OrderRefundRecord,
  type PriceListRow,
  type SalePool,
  type SaleType,
  type SessionTicketOverride,
} from "@openodeon/schema";
import { sql, type SQL } from "drizzle-orm";
import type { z } from "zod";
import type { CallerContext } from "../access/context.ts";
import { ServiceError } from "../errors.ts";
import type { SharedWindowLimiter } from "../rate-shared.ts";
import { isoSql, trimInstant } from "../time.ts";
import { auditIn, runRead, runWrite, type WriteScope } from "../write/path.ts";
import { codeTerms, lockCodes, takeCodeUses, usableCode, usesLeft } from "./codes.ts";
import {
  cancelOrder,
  cancelTicketsOf,
  findOrder,
  lockOrder,
  markPaid,
  retakeStock,
  unblockTickets,
  type OrderJobs,
  type OrderRow,
} from "./lifecycle.ts";
import { defaultLocale, lineViews, pickText, sessionViews, typesOf } from "./orders.ts";
import { passUses } from "./passes.ts";
import { accountClient, expireSuperseded, supersedeAttempts, type Superseded } from "./payments.ts";
import {
  PaymentProviderError,
  type PaymentCredentials,
  type PaymentProviderClient,
  type PaymentProviders,
} from "./provider.ts";
import { refundPayment, staffRefund } from "./refund-rules.ts";
import { orderMoney, settleRefund } from "./refunds.ts";
import { unlinkDeviceEmails } from "./device-email.ts";
import { anonymizeOrders } from "./anonymize.ts";
import type { SecretBox } from "../secrets.ts";
import type { TicketSigner } from "./signing.ts";
import { addNeeds, takeStock } from "./stock.ts";
import { newAccessSecret, newOrderCode } from "./tokens.ts";

/** One mail to the buyer of a session's tickets: their address and their orders of it. */
export interface HolderMail {
  sessionId: string;
  email: string;
  orderIds: string[];
  subject: string;
  body: string;
}

/** The jobs staff's changes enqueue, in their transaction. */
export interface StaffOrderJobs extends OrderJobs {
  holderMail(tx: Tx, orgId: string, mail: HolderMail): Promise<void>;
}

export interface StaffOrderDeps {
  db: Db;
  box: SecretBox;
  providers: PaymentProviders;
  signer: TicketSigner;
  jobs: StaffOrderJobs;
  sharedLimiter: SharedWindowLimiter;
  /** Whether the install sends mail: without, resending and mailing holders answer 409. */
  mailConfigured: boolean;
  log?: (event: string, data: Record<string, unknown>) => void;
  now?: () => number;
}

/** The most orders one list page holds, and the default. */
export const ORDERS_PAGE_MAX = 200;
export const ORDERS_PAGE_DEFAULT = 50;
/** Mails to one session's buyers, per session, in `SESSION_MAIL_WINDOW_MS`. */
export const SESSION_MAIL_LIMIT = 3;
export const SESSION_MAIL_WINDOW_MS = 24 * 60 * 60_000;
/** The most addresses one mail to a session's buyers goes to. */
export const SESSION_MAIL_RECIPIENTS_MAX = 10_000;

export interface OrderListQuery {
  event?: string | undefined;
  edition?: string | undefined;
  state?: string | undefined;
  session?: string | undefined;
  type?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
  test?: string | undefined;
  email?: string | undefined;
  q?: string | undefined;
  limit?: string | number | undefined;
  cursor?: string | undefined;
}

export interface StaffOrderService {
  list(
    ctx: CallerContext,
    query: OrderListQuery,
  ): Promise<{ items: OrderRecord[]; nextCursor: string | null }>;
  read(ctx: CallerContext, id: string): Promise<OrderDetail>;
  updateEmail(ctx: CallerContext, id: string, input: unknown): Promise<OrderDetail>;
  resend(ctx: CallerContext, id: string): Promise<void>;
  cancelTicket(
    ctx: CallerContext,
    id: string,
    ticketId: string,
    input: unknown,
  ): Promise<OrderDetail>;
  cancel(ctx: CallerContext, id: string, input: unknown): Promise<OrderDetail>;
  markPaid(ctx: CallerContext, id: string): Promise<OrderDetail>;
  unblock(ctx: CallerContext, id: string): Promise<OrderDetail>;
  reviewed(ctx: CallerContext, id: string): Promise<OrderDetail>;
  create(ctx: CallerContext, input: unknown): Promise<OrderDetail>;
  refund(ctx: CallerContext, id: string, input: unknown): Promise<OrderRefundRecord>;
  removeTest(ctx: CallerContext, input: unknown): Promise<{ removed: number }>;
  removeTestOrder(ctx: CallerContext, id: string): Promise<void>;
  erase(ctx: CallerContext, input: unknown): Promise<{ orders: number }>;
  mailHolders(
    ctx: CallerContext,
    sessionId: string,
    input: unknown,
  ): Promise<{ recipients: number }>;
  holderRecipients(ctx: CallerContext, sessionId: string): Promise<{ recipients: number }>;
}

// ---------------------------------------------------------------------------------------------
// Reading

const notFound = () => new ServiceError("not_found", 404);

function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const r = schema.safeParse(input ?? {});
  if (!r.success) {
    const field = r.error.issues[0]?.path.map(String).join(".");
    throw new ServiceError("invalid_body", 400, field ? { field } : {});
  }
  return r.data;
}

const isUuid = (v: unknown): v is string => typeof v === "string" && uuid.safeParse(v).success;
const pgUuids = (ids: readonly string[]) => `{${ids.join(",")}}`;
/** `{ [k]: v }` unless `v` is null or undefined. */
const opt = <K extends string, V>(k: K, v: V | null | undefined) =>
  (v === null || v === undefined ? {} : { [k]: v }) as Partial<Record<K, V>>;
const instant = (v: string | null | undefined) => (v ? trimInstant(v) : undefined);

interface RecordRow {
  id: string;
  event_id: string;
  edition_id: string;
  code: string;
  state: OrderRecord["state"];
  source: OrderRecord["source"];
  test: boolean;
  email: string | null;
  name: string | null;
  locale: string | null;
  answers: Record<string, unknown>;
  consent: boolean | null;
  currency: string;
  total: number;
  held_until: string | null;
  payment_account_id: string | null;
  receipt_number: number | null;
  token_version: number;
  needs_review: boolean;
  created_at: string;
  paid_at: string | null;
  anonymized_at: string | null;
  confirmed: number;
  refunded: number;
  pending: number;
  dispute: string | null;
  valid: number;
}

const RECORD_SELECT = sql`SELECT o.id, o.event_id, o.edition_id, o.code, o.state, o.source, o.test,
    o.email, o.name, o.locale, o.answers, o.consent, o.currency, o.total,
    ${isoSql("o.held_until")} AS held_until, o.payment_account_id,
    o.receipt_number::int AS receipt_number, o.token_version, o.needs_review,
    ${isoSql("o.created_at")} AS created_at, ${isoSql("o.paid_at")} AS paid_at,
    ${isoSql("o.anonymized_at")} AS anonymized_at,
    p.confirmed, r.refunded, r.pending, d.status AS dispute, t.valid
  FROM orders o
  LEFT JOIN LATERAL (SELECT coalesce(sum(amount), 0)::int AS confirmed FROM order_payments
    WHERE order_id = o.id AND state = 'confirmed') p ON true
  LEFT JOIN LATERAL (SELECT
      coalesce(sum(amount) FILTER (WHERE state = 'succeeded'), 0)::int AS refunded,
      coalesce(sum(amount) FILTER (WHERE state = 'pending'), 0)::int AS pending
    FROM order_refunds WHERE order_id = o.id) r ON true
  LEFT JOIN LATERAL (SELECT status FROM order_disputes WHERE order_id = o.id
    ORDER BY created_at DESC LIMIT 1) d ON true
  LEFT JOIN LATERAL (SELECT count(*) FILTER (WHERE state = 'valid')::int AS valid FROM tickets
    WHERE order_id = o.id) t ON true`;

function recordOf(r: RecordRow): OrderRecord {
  return {
    id: r.id,
    eventId: r.event_id,
    editionId: r.edition_id,
    code: r.code,
    state: r.state,
    paymentStatus: orderPaymentStatus(r.total, r.confirmed, r.refunded),
    source: r.source,
    test: r.test,
    ...opt("email", r.email),
    ...opt("name", r.name),
    ...opt("locale", r.locale),
    answers: r.answers,
    ...opt("consent", r.consent),
    currency: r.currency,
    total: r.total,
    paid: r.confirmed,
    refunded: r.refunded,
    refundable: Math.max(0, r.confirmed - r.refunded - r.pending),
    ...opt("heldUntil", instant(r.held_until)),
    ...opt("paymentAccountId", r.payment_account_id),
    ...opt("receiptNumber", r.receipt_number),
    tokenVersion: r.token_version,
    needsReview: r.needs_review,
    ...opt("dispute", r.dispute),
    tickets: r.valid,
    createdAt: trimInstant(r.created_at),
    ...opt("paidAt", instant(r.paid_at)),
    ...opt("anonymizedAt", instant(r.anonymized_at)),
  };
}

/** The `state` filter's condition: a stored state, or one derived from the money. */
function stateCondition(state: OrderListState): SQL {
  switch (state) {
    case "refunded":
      return sql`r.refunded > 0 AND p.confirmed - r.refunded <= 0`;
    case "partlyRefunded":
      return sql`r.refunded > 0 AND p.confirmed - r.refunded > 0`;
    case "disputed":
      return sql`d.status IS NOT NULL`;
    case "needsReview":
      return sql`o.needs_review`;
    default:
      return sql`o.state = ${state}`;
  }
}

const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

function encodeCursor(createdAt: string, id: string): string {
  return Buffer.from(`${createdAt}|${id}`).toString("base64url");
}

function decodeCursor(cursor: string): { at: string; id: string } {
  const [at, id] = Buffer.from(cursor, "base64url").toString().split("|");
  if (!at || !isUuid(id) || Number.isNaN(Date.parse(at))) {
    throw new ServiceError("invalid_query", 400, { field: "cursor" });
  }
  return { at, id };
}

/** The list's filters as SQL; a malformed one is 400 `invalid_query` naming it. */
function listFilters(q: OrderListQuery): SQL[] {
  const bad = (field: string) => new ServiceError("invalid_query", 400, { field });
  const out: SQL[] = [];
  const id = (field: "event" | "edition" | "session" | "type") => {
    const v = q[field];
    if (v === undefined) return undefined;
    if (!isUuid(v)) throw bad(field);
    return v.toLowerCase();
  };
  const event = id("event");
  if (event) out.push(sql`o.event_id = ${event}`);
  const edition = id("edition");
  if (edition) out.push(sql`o.edition_id = ${edition}`);
  const session = id("session");
  if (session) {
    out.push(sql`EXISTS (SELECT 1 FROM order_lines l WHERE l.order_id = o.id
      AND l.session_id = ${session})`);
  }
  const type = id("type");
  if (type) {
    out.push(sql`EXISTS (SELECT 1 FROM order_lines l WHERE l.order_id = o.id
      AND l.ticket_type_id = ${type})`);
  }
  if (q.state !== undefined) {
    const states = q.state.split(",");
    if (!states.every((s) => (ORDER_LIST_STATES as readonly string[]).includes(s))) {
      throw bad("state");
    }
    const conds = states.map((s) => stateCondition(s as OrderListState));
    out.push(sql`(${sql.join(conds, sql` OR `)})`);
  }
  for (const [field, op] of [
    ["from", sql`>=`],
    ["to", sql`<`],
  ] as const) {
    const v = q[field];
    if (v === undefined) continue;
    if (Number.isNaN(Date.parse(v))) throw bad(field);
    out.push(sql`o.created_at ${op} ${new Date(v).toISOString()}::timestamptz`);
  }
  if (q.test !== undefined) {
    if (q.test !== "true" && q.test !== "false") throw bad("test");
    out.push(q.test === "true" ? sql`o.test` : sql`NOT o.test`);
  }
  if (q.email !== undefined) {
    const key = formEmailKey(q.email);
    if (!key) throw bad("email");
    out.push(sql`lower(o.email) = ${key}`);
  }
  const text = q.q?.trim();
  if (text) {
    if (text.length > 100) throw bad("q");
    const like = `%${likeEscape(text)}%`;
    out.push(sql`(o.code = ${text.toUpperCase()} OR o.email ILIKE ${like}
      OR o.name ILIKE ${like}
      OR EXISTS (SELECT 1 FROM tickets ht WHERE ht.order_id = o.id
        AND ht.holder_name ILIKE ${like}))`);
  }
  return out;
}

async function recordRows(tx: Tx, where: SQL, tail: SQL = sql``): Promise<RecordRow[]> {
  return (await tx.execute(sql`${RECORD_SELECT} WHERE ${where} ${tail}`))
    .rows as unknown as RecordRow[];
}

/** One order with everything that hangs off it; 404 `not_found` for none. */
export async function orderDetail(tx: Tx, id: string): Promise<OrderDetail> {
  if (!isUuid(id)) throw notFound();
  const [row] = await recordRows(tx, sql`o.id = ${id}`);
  if (!row) throw notFound();
  const order = (await findOrder(tx, row.id))!;
  const fallback = await defaultLocale(tx, order.event_id);
  const lines = await lineViews(tx, order, fallback, fallback);
  const tickets = (
    await tx.execute(sql`SELECT id, order_id, line_id, edition_id, ticket_type_id, session_id,
        list_price, discount, price, tax, tax_rate, code_id, booked_with, uses, holder_name,
        holder_email, state, stock_released, refund_id, test, token_version,
        ${isoSql("created_at")} AS created_at, ${isoSql("cancelled_at")} AS cancelled_at
      FROM tickets WHERE order_id = ${row.id} ORDER BY position`)
  ).rows as Record<string, any>[];
  const names = await typesOf(tx, [
    ...new Set([...lines.map((l) => l.ticketTypeId), ...tickets.map((t) => t.ticket_type_id)]),
  ]);
  // The sessions of its lines, then those its passes booked.
  const sessionIds = [
    ...new Set([
      ...lines.flatMap((l) => (l.sessionId ? [l.sessionId] : [])),
      ...tickets.flatMap((t) => (t.session_id ? [t.session_id as string] : [])),
    ]),
  ];
  const sessions = await sessionViews(tx, sessionIds, fallback, fallback);
  const rows = async (q: SQL) => (await tx.execute(q)).rows as Record<string, any>[];
  const payments = await rows(sql`SELECT id, order_id, provider, amount, currency, state,
      checkout_session_id, payment_intent_id, charge_id, ${isoSql("created_at")} AS created_at,
      ${isoSql("confirmed_at")} AS confirmed_at
    FROM order_payments WHERE order_id = ${row.id} ORDER BY created_at, id`);
  const refunds = await refundRows(tx, sql`order_id = ${row.id}`);
  const attempts = await rows(sql`SELECT id, order_id, number, state, checkout_session_id,
      failure_code, failure_message, ${isoSql("created_at")} AS created_at
    FROM payment_attempts WHERE order_id = ${row.id} ORDER BY number`);
  const disputes = await rows(sql`SELECT id, order_id, dispute_id, charge_id, amount, currency,
      status, reason, ${isoSql("created_at")} AS created_at, ${isoSql("closed_at")} AS closed_at
    FROM order_disputes WHERE order_id = ${row.id} ORDER BY created_at, id`);
  const ledger = await rows(sql`SELECT id, order_id, ticket_id, kind, ticket_type_id, session_id,
      amount, tax, tax_rate, code_id, discount, refund_id, currency, test,
      ${isoSql("created_at")} AS created_at
    FROM ticket_ledger WHERE order_id = ${row.id} ORDER BY created_at, id`);
  const audit = await rows(sql`SELECT a.id, a.action, ${isoSql("a.created_at")} AS at, a.source,
      a.actor_user_id, u.name AS user_name, a.summary
    FROM audit_log a LEFT JOIN users u ON u.id = a.actor_user_id
    WHERE a.entity_type = 'order' AND a.entity_id = ${row.id}
    ORDER BY a.created_at, a.id`);
  return {
    order: recordOf(row),
    lines,
    tickets: tickets.map((t) => ({
      id: t.id,
      orderId: t.order_id,
      ...opt("lineId", t.line_id as string | null),
      editionId: t.edition_id,
      ticketTypeId: t.ticket_type_id,
      name: pickText(names.get(t.ticket_type_id)?.name, fallback, fallback),
      ...opt("sessionId", t.session_id as string | null),
      listPrice: t.list_price,
      discount: t.discount,
      price: t.price,
      tax: t.tax,
      taxRate: t.tax_rate,
      ...opt("codeId", t.code_id as string | null),
      ...opt("bookedWith", t.booked_with as string | null),
      ...(!t.booked_with && names.get(t.ticket_type_id)?.booking
        ? { pass: passUses(t.uses, names.get(t.ticket_type_id)!.booking!) }
        : {}),
      ...opt("holderName", t.holder_name as string | null),
      ...opt("holderEmail", t.holder_email as string | null),
      state: t.state,
      stockReleased: t.stock_released,
      ...opt("refundId", t.refund_id as string | null),
      test: t.test,
      tokenVersion: t.token_version,
      createdAt: trimInstant(t.created_at),
      ...opt("cancelledAt", instant(t.cancelled_at)),
    })),
    sessions: sessionIds.flatMap((sid) => {
      const v = sessions.get(sid);
      return v ? [v] : [];
    }),
    payments: payments.map((p) => ({
      id: p.id,
      orderId: p.order_id,
      provider: p.provider,
      amount: p.amount,
      currency: p.currency,
      state: p.state,
      ...opt("checkoutSessionId", p.checkout_session_id as string | null),
      ...opt("paymentIntentId", p.payment_intent_id as string | null),
      ...opt("chargeId", p.charge_id as string | null),
      createdAt: trimInstant(p.created_at),
      ...opt("confirmedAt", instant(p.confirmed_at)),
    })),
    refunds,
    attempts: attempts.map((a) => ({
      id: a.id,
      orderId: a.order_id,
      number: a.number,
      state: a.state,
      ...opt("checkoutSessionId", a.checkout_session_id as string | null),
      ...opt("failureCode", a.failure_code as string | null),
      ...opt("failureMessage", a.failure_message as string | null),
      createdAt: trimInstant(a.created_at),
    })),
    disputes: disputes.map((d) => ({
      id: d.id,
      orderId: d.order_id,
      disputeId: d.dispute_id,
      ...opt("chargeId", d.charge_id as string | null),
      amount: d.amount,
      currency: d.currency,
      status: d.status,
      ...opt("reason", d.reason as string | null),
      createdAt: trimInstant(d.created_at),
      ...opt("closedAt", instant(d.closed_at)),
    })),
    ledger: ledger.map((l) => ({
      id: l.id,
      orderId: l.order_id,
      ...opt("ticketId", l.ticket_id as string | null),
      kind: l.kind,
      ...opt("ticketTypeId", l.ticket_type_id as string | null),
      ...opt("sessionId", l.session_id as string | null),
      amount: l.amount,
      tax: l.tax,
      ...opt("taxRate", l.tax_rate as number | null),
      ...opt("codeId", l.code_id as string | null),
      discount: l.discount,
      ...opt("refundId", l.refund_id as string | null),
      currency: l.currency,
      test: l.test,
      createdAt: trimInstant(l.created_at),
    })),
    audit: audit.map((a) => ({
      id: a.id,
      action: a.action,
      at: trimInstant(a.at),
      source: a.source,
      ...opt("userId", a.actor_user_id as string | null),
      ...opt("userName", a.user_name as string | null),
      summary: a.summary,
    })),
  };
}

async function refundRows(tx: Tx, where: SQL): Promise<OrderRefundRecord[]> {
  const rows = (
    await tx.execute(sql`SELECT id, order_id, payment_id, amount, currency, state, source, manual,
        reason, to_jsonb(ticket_ids) AS ticket_ids, provider_refund_id,
        receipt_number::int AS receipt_number, ${isoSql("created_at")} AS created_at
      FROM order_refunds WHERE ${where} ORDER BY created_at, id`)
  ).rows as Record<string, any>[];
  return rows.map((r) => ({
    id: r.id,
    orderId: r.order_id,
    ...opt("paymentId", r.payment_id as string | null),
    amount: r.amount,
    currency: r.currency,
    state: r.state,
    source: r.source,
    manual: r.manual,
    ...opt("reason", r.reason as string | null),
    ticketIds: r.ticket_ids,
    ...opt("providerRefundId", r.provider_refund_id as string | null),
    ...opt("receiptNumber", r.receipt_number as number | null),
    createdAt: trimInstant(r.created_at),
  }));
}

// ---------------------------------------------------------------------------------------------
// The service

export function createStaffOrderService(deps: StaffOrderDeps): StaffOrderService {
  const { db } = deps;
  const now = () => (deps.now ?? Date.now)();

  /** The order `id` locked, or 404. */
  async function locked(tx: Tx, id: string): Promise<OrderRow> {
    if (!isUuid(id)) throw notFound();
    const order = await lockOrder(tx, id);
    if (!order) throw notFound();
    return order;
  }

  /** The order as it is now, its audit entries included: read after the write committed. */
  const detailOf = (ctx: CallerContext, id: string) =>
    withOrg(db, ctx.orgId, (tx) => orderDetail(tx, id));

  /**
   * An audited change of order `id`, answering the order as it is after. The checkouts `fn`
   * superseded are expired at the provider once the change committed, with nothing locked
   * (`expireSuperseded`).
   */
  async function change(
    ctx: CallerContext,
    perm: "orders:write" | "orders:issue",
    id: string,
    fn: (w: WriteScope, order: OrderRow) => Promise<Superseded[] | void>,
  ): Promise<OrderDetail> {
    const done = await runWrite(db, ctx, perm, async (w) => {
      const order = await locked(w.tx, id);
      const superseded = (await fn(w, order)) ?? [];
      return { orderId: order.id, superseded };
    });
    if (done.superseded.length) await expireSuperseded(deps, done.superseded);
    return detailOf(ctx, done.orderId);
  }

  const auditOrder = (w: WriteScope, order: OrderRow, action: string, summary = {}) =>
    w.audit({ action, entityType: "order", entityId: order.id, summary });

  /** Mark-paid's and a paid staff order's money: a payment staff record, for what is unpaid. */
  async function manualPayment(tx: Tx, order: OrderRow): Promise<number> {
    const m = await orderMoney(tx, order.id);
    const due = order.total - m.confirmed;
    if (due <= 0) return 0;
    await tx.execute(sql`INSERT INTO order_payments (org_id, order_id, provider, amount, currency,
        state, confirmed_at)
      VALUES (${order.org_id}, ${order.id}, 'manual', ${due}, ${order.currency}, 'confirmed',
        now())`);
    return due;
  }

  return {
    list(ctx, query) {
      return runRead(
        db,
        ctx,
        async (tx) => {
          const filters = listFilters(query);
          const raw = query.limit === undefined ? ORDERS_PAGE_DEFAULT : Number(query.limit);
          if (!Number.isInteger(raw) || raw < 1 || raw > ORDERS_PAGE_MAX) {
            throw new ServiceError("invalid_query", 400, { field: "limit" });
          }
          if (query.cursor) {
            const c = decodeCursor(query.cursor);
            filters.push(sql`(o.created_at, o.id) < (${c.at}::timestamptz, ${c.id}::uuid)`);
          }
          const rows = await recordRows(
            tx,
            filters.length ? sql.join(filters, sql` AND `) : sql`true`,
            sql`ORDER BY o.created_at DESC, o.id DESC LIMIT ${raw + 1}`,
          );
          const page = rows.slice(0, raw);
          const last = page.at(-1);
          return {
            items: page.map(recordOf),
            nextCursor: rows.length > raw && last ? encodeCursor(last.created_at, last.id) : null,
          };
        },
        "orders:read",
      );
    },

    read(ctx, id) {
      return runRead(db, ctx, (tx) => orderDetail(tx, id), "orders:read");
    },

    updateEmail(ctx, id, input) {
      const body = parse(orderEmailUpdateSchema, input);
      const email = body.email?.trim();
      if (email === undefined ? !body.revokeLinks && !body.resend : !isFormEmail(email)) {
        throw new ServiceError("invalid_body", 400, { field: "email" });
      }
      return change(ctx, "orders:write", id, async (w, order) => {
        if (order.anonymized_at) throw new ServiceError("order_anonymized", 409);
        if (body.resend && order.state !== "paid") throw new ServiceError("order_not_paid", 409);
        if (body.resend && email === undefined && !order.email) {
          throw new ServiceError("order_no_email", 409);
        }
        if (body.resend) requireMail();
        if (email !== undefined) {
          await w.tx.execute(sql`UPDATE orders SET email = ${email}, updated_at = now()
            WHERE id = ${order.id}`);
        }
        if (body.revokeLinks) {
          await w.tx.execute(sql`UPDATE orders SET token_version = token_version + 1
            WHERE id = ${order.id}`);
          await w.tx.execute(sql`UPDATE tickets SET token_version = token_version + 1,
              updated_at = now()
            WHERE order_id = ${order.id}`);
        }
        if (body.resend) await deps.jobs.confirmation(w.tx, order.org_id, order.id);
        // A new address is `order.update_email`; links revoked alone `order.revoke_links`; a mail
        // sent again alone `order.resend`, as the resend action records it.
        const action =
          email !== undefined
            ? "order.update_email"
            : body.revokeLinks
              ? "order.revoke_links"
              : "order.resend";
        auditOrder(
          w,
          order,
          action,
          action === "order.resend"
            ? undefined
            : { revokeLinks: body.revokeLinks === true, resend: body.resend === true },
        );
      });
    },

    async resend(ctx, id) {
      await change(ctx, "orders:write", id, async (w, order) => {
        if (order.state !== "paid") throw new ServiceError("order_not_paid", 409);
        if (!order.email) throw new ServiceError("order_no_email", 409);
        requireMail();
        await deps.jobs.confirmation(w.tx, order.org_id, order.id);
        auditOrder(w, order, "order.resend");
      });
    },

    cancelTicket(ctx, id, ticketId, input) {
      const body = parse(orderCancelSchema, input);
      return change(ctx, "orders:write", id, async (w, order) => {
        if (!isUuid(ticketId)) throw notFound();
        const [t] = (
          await w.tx.execute(sql`SELECT state FROM tickets
            WHERE id = ${ticketId} AND order_id = ${order.id}`)
        ).rows as { state: string }[];
        if (!t) throw notFound();
        if (t.state === "cancelled") throw new ServiceError("ticket_cancelled", 409);
        const releaseStock = body.releaseStock ?? true;
        await cancelTicketsOf(w.tx, order, [ticketId.toLowerCase()], { releaseStock });
        auditOrder(w, order, "ticket.cancel", { ticketId: ticketId.toLowerCase(), releaseStock });
      });
    },

    cancel(ctx, id, input) {
      const body = parse(orderCancelSchema, input);
      return change(ctx, "orders:write", id, async (w, order) => {
        if (order.state !== "pending" && order.state !== "paid") {
          throw new ServiceError("order_not_cancellable", 409);
        }
        const releaseStock = body.releaseStock ?? true;
        await cancelOrder(w.tx, order.id, { releaseStock });
        // A checkout still open can no longer pay this order: expired at the provider after this
        // commits, and paid there meanwhile, its money is refunded automatically.
        const superseded = await supersedeAttempts(w.tx, order);
        auditOrder(w, order, "order.cancel", { from: order.state, releaseStock });
        return superseded;
      });
    },

    markPaid(ctx, id) {
      return change(ctx, "orders:issue", id, async (w, order) => {
        if (order.state === "paid") throw new ServiceError("order_paid", 409);
        if (order.state === "cancelled") throw new ServiceError("order_cancelled", 409);
        if (order.state === "expired" && !(await retakeStock(w.tx, order))) {
          throw new ServiceError("sold_out", 409);
        }
        // A checkout still open can no longer pay this order: expired at the provider after this
        // commits, and paid there meanwhile, a second payment, refunded automatically.
        const superseded = await supersedeAttempts(w.tx, order);
        const amount = await manualPayment(w.tx, order);
        await markPaid(w.tx, deps.signer, deps.jobs, order, now());
        auditOrder(w, order, "order.mark_paid", { from: order.state, amount });
        return superseded;
      });
    },

    unblock(ctx, id) {
      return change(ctx, "orders:write", id, async (w, order) => {
        const [d] = (
          await w.tx.execute(sql`SELECT status, closed_at IS NOT NULL AS closed FROM order_disputes
            WHERE order_id = ${order.id} ORDER BY created_at DESC LIMIT 1`)
        ).rows as { status: string; closed: boolean }[];
        if (d && (!d.closed || d.status !== "won")) {
          throw new ServiceError("dispute_not_won", 409, { status: d.status });
        }
        const n = await unblockTickets(w.tx, order.id);
        auditOrder(w, order, "order.unblock", { tickets: n });
      });
    },

    reviewed(ctx, id) {
      return change(ctx, "orders:write", id, async (w, order) => {
        await w.tx.execute(sql`UPDATE orders SET needs_review = false, updated_at = now()
          WHERE id = ${order.id}`);
        auditOrder(w, order, "order.review");
      });
    },

    async create(ctx, input) {
      const body = parse(staffOrderCreateSchema, input);
      const email = body.email.trim();
      if (!isFormEmail(email)) throw new ServiceError("invalid_body", 400, { field: "email" });
      const id = await runWrite(db, ctx, "orders:issue", async (w) => {
        const made = await createStaffOrder(w.tx, deps, ctx, { ...body, email }, now());
        if (made.created) {
          const order = (await findOrder(w.tx, made.id))!;
          auditOrder(w, order, "order.create", {
            total: order.total,
            state: order.state,
            test: order.test,
          });
        }
        return made.id;
      });
      return detailOf(ctx, id);
    },

    async refund(ctx, id, input) {
      const body = parse(refundCreateSchema, input);
      if (!isUuid(id)) throw notFound();
      const orderId = id.toLowerCase();
      const started = await runWrite(db, ctx, "orders:refund", async (w) => {
        const tx = w.tx;
        const order = await locked(tx, orderId);
        const [again] = (
          await tx.execute(sql`SELECT id FROM order_refunds
            WHERE order_id = ${order.id} AND request_key = ${body.requestKey}`)
        ).rows as { id: string }[];
        if (again) return { refundId: again.id, call: null };
        const tickets =
          // A pass's bookings are no sale: they go with their pass, never refunded alone.
          (
            await tx.execute(sql`SELECT id, price, state, refund_id FROM tickets
            WHERE order_id = ${order.id} AND booked_with IS NULL ORDER BY position FOR UPDATE`)
          ).rows as { id: string; price: number; state: string; refund_id: string | null }[];
        const { tickets: chosen, amount } = staffRefund(
          order,
          tickets,
          body.ticketIds,
          await orderMoney(tx, order.id),
        );
        // The payment it returns money of: the provider's, with room for it.
        const payments = (
          await tx.execute(sql`SELECT p.id, p.provider, p.payment_intent_id,
              p.amount - coalesce((SELECT sum(r.amount) FROM order_refunds r
                WHERE r.payment_id = p.id AND r.state IN ('pending', 'succeeded')), 0)::int AS room
            FROM order_payments p
            WHERE p.order_id = ${order.id} AND p.state = 'confirmed'
            ORDER BY room DESC, p.created_at`)
        ).rows as {
          id: string;
          provider: string;
          payment_intent_id: string | null;
          room: number;
        }[];
        const manual = body.manual === true;
        const payment = refundPayment(payments, {
          manual,
          amount,
          hasAccount: order.payment_account_id !== null,
        });
        const releaseStock = body.releaseStock ?? true;
        const ids = chosen.map((t) => t.id);
        const [refund] = (
          await tx.execute(sql`INSERT INTO order_refunds (org_id, order_id, payment_id, amount,
              currency, state, source, reason, ticket_ids, manual, request_key)
            VALUES (${order.org_id}, ${order.id}, ${payment?.id ?? null}, ${amount},
              ${order.currency}, 'pending', 'staff', ${body.reason || null},
              ${pgUuids(ids)}::uuid[], ${manual}, ${body.requestKey})
            RETURNING id`)
        ).rows as { id: string }[];
        await tx.execute(sql`UPDATE tickets SET refund_id = ${refund!.id}, updated_at = now()
          WHERE id = ANY(${pgUuids(ids)}::uuid[])`);
        const cancelled = await cancelTicketsOf(tx, order, ids, { releaseStock });
        auditOrder(w, order, "order.refund", {
          refundId: refund!.id,
          amount,
          tickets: ids.length,
          cancelled,
          manual,
          releaseStock,
        });
        if (manual) {
          await settleRefund(tx, order, refund!.id, { state: "succeeded" }, deps.jobs);
          return { refundId: refund!.id, call: null };
        }
        const client = await accountClient(tx, deps, order.org_id, order.payment_account_id!);
        return {
          refundId: refund!.id,
          call: {
            client,
            orgId: order.org_id,
            paymentIntentId: payment!.payment_intent_id!,
            amount,
          },
        };
      });
      if (started.call) await sendRefund(ctx, orderId, started.refundId, started.call);
      return withOrg(db, ctx.orgId, async (tx) => {
        const [r] = await refundRows(tx, sql`id = ${started.refundId}`);
        return r!;
      });
    },

    async removeTest(ctx, input) {
      const body = parse(testOrdersRemoveSchema, input);
      return runWrite(db, ctx, "orders:write", async (w) => {
        const ids = (
          (
            await w.tx.execute(sql`SELECT id FROM orders
              WHERE edition_id = ${body.editionId} AND test`)
          ).rows as { id: string }[]
        ).map((r) => r.id);
        const removed = await removeTestOrders(w.tx, ids);
        w.audit({
          action: "order.remove_test",
          entityType: "edition",
          entityId: body.editionId,
          summary: { count: removed },
        });
        return { removed };
      });
    },

    async removeTestOrder(ctx, id) {
      await runWrite(db, ctx, "orders:write", async (w) => {
        const order = await locked(w.tx, id);
        if (!order.test) throw new ServiceError("not_test_order", 409);
        await removeTestOrders(w.tx, [order.id]);
        w.audit({
          action: "order.remove_test",
          entityType: "edition",
          entityId: order.edition_id,
          summary: { count: 1, orderId: order.id },
        });
      });
    },

    erase(ctx, input) {
      const body = parse(orderEraseSchema, input);
      const key = formEmailKey(body.email);
      if (!key || !isFormEmail(body.email.trim())) {
        throw new ServiceError("invalid_body", 400, { field: "email" });
      }
      return runWrite(db, ctx, "orders:write", async (w) => {
        const ids = (
          (
            await w.tx.execute(sql`SELECT id FROM orders WHERE lower(email) = ${key}
              AND anonymized_at IS NULL ORDER BY id FOR UPDATE`)
          ).rows as { id: string }[]
        ).map((r) => r.id);
        const n = await anonymizeOrders(w.tx, ids);
        // App installs that verified the address show its orders no more, and its codes go.
        await unlinkDeviceEmails(w.tx, key);
        for (const orderId of ids) {
          w.audit({ action: "order.erase", entityType: "order", entityId: orderId });
        }
        return { orders: n };
      });
    },

    mailHolders(ctx, sessionId, input) {
      const body = parse(sessionMailSchema, input);
      if (!isUuid(sessionId)) throw notFound();
      return runWrite(db, ctx, "orders:write", async (w) => {
        const s = await liveSession(w.tx, sessionId);
        requireMail();
        const recipients = await holderAddresses(w.tx, s.id);
        if (recipients.length > SESSION_MAIL_RECIPIENTS_MAX) {
          throw new ServiceError("too_many_recipients", 422, {
            max: SESSION_MAIL_RECIPIENTS_MAX,
          });
        }
        const d = await deps.sharedLimiter.hit(
          `tickets.session_mail ${s.id}`,
          SESSION_MAIL_LIMIT,
          SESSION_MAIL_WINDOW_MS,
        );
        if (!d.ok) throw new ServiceError("rate_limited", 429, { retryAfter: d.retryAfter });
        const subject = body.subject.replace(/\s+/g, " ");
        for (const r of recipients) {
          await deps.jobs.holderMail(w.tx, ctx.orgId, {
            sessionId: s.id,
            email: r.email,
            orderIds: r.order_ids,
            subject,
            body: body.body,
          });
        }
        w.audit({
          action: "session.mail_holders",
          entityType: "session",
          entityId: s.id,
          summary: { recipients: recipients.length, subject: subject.slice(0, 200) },
        });
        return { recipients: recipients.length };
      });
    },

    holderRecipients(ctx, sessionId) {
      if (!isUuid(sessionId)) throw notFound();
      return runRead(
        db,
        ctx,
        async (tx) => {
          const s = await liveSession(tx, sessionId);
          const [r] = (
            await tx.execute(sql`SELECT count(DISTINCT lower(o.email))::int AS n FROM orders o
              WHERE ${holdersOf(s.id)}`)
          ).rows as { n: number }[];
          return { recipients: r!.n };
        },
        "orders:read",
      );
    },
  };

  /** 409 `mail_not_configured` on an install that sends no mail. */
  function requireMail(): void {
    if (!deps.mailConfigured) throw new ServiceError("mail_not_configured", 409);
  }

  /** The live session `id`, or 404. */
  async function liveSession(tx: Tx, id: string): Promise<{ id: string }> {
    const [s] = (
      await tx.execute(sql`SELECT id FROM sessions WHERE id = ${id} AND deleted_at IS NULL`)
    ).rows as { id: string }[];
    if (!s) throw notFound();
    return s;
  }

  /**
   * The orders a mail to a session's buyers goes to (`o`): paid, not test ones, with an address,
   * holding a valid ticket for the session.
   */
  function holdersOf(sessionId: string) {
    return sql`o.state = 'paid' AND NOT o.test AND o.email IS NOT NULL
      AND EXISTS (SELECT 1 FROM tickets t WHERE t.order_id = o.id
        AND t.session_id = ${sessionId} AND t.state = 'valid')`;
  }

  /** Their addresses, once each whatever the case, with their orders. */
  async function holderAddresses(
    tx: Tx,
    sessionId: string,
  ): Promise<{ email: string; order_ids: string[] }[]> {
    return (
      await tx.execute(sql`SELECT min(o.email) AS email,
          array_agg(o.id ORDER BY o.created_at) AS order_ids
        FROM orders o WHERE ${holdersOf(sessionId)}
        GROUP BY lower(o.email) ORDER BY lower(o.email)`)
    ).rows as { email: string; order_ids: string[] }[];
  }

  /** The provider's call of a staff refund, with nothing locked, and what its answer means. */
  async function sendRefund(
    ctx: CallerContext,
    orderId: string,
    refundId: string,
    call: {
      client: { provider: PaymentProviderClient; credentials: PaymentCredentials };
      orgId: string;
      paymentIntentId: string;
      amount: number;
    },
  ): Promise<void> {
    let answer;
    try {
      answer = await call.client.provider.refund(call.client.credentials, {
        paymentIntentId: call.paymentIntentId,
        amount: call.amount,
        idempotencyKey: `refund:${refundId}`,
        metadata: { orderId, refundId },
      });
    } catch (err) {
      const refused = err instanceof PaymentProviderError && err.status >= 400 && err.status < 500;
      await withOrg(db, ctx.orgId, async (tx) => {
        const order = (await lockOrder(tx, orderId))!;
        if (refused) {
          await settleRefund(tx, order, refundId, { state: "failed" }, deps.jobs);
        } else {
          // No answer: the job asks again with the same key.
          await deps.jobs.refund(tx, ctx.orgId, refundId);
        }
        await auditIn(tx, ctx, {
          action: refused ? "order.refund_refused" : "order.refund_retrying",
          entityType: "order",
          entityId: orderId,
          summary: {
            refundId,
            ...(err instanceof PaymentProviderError && err.code ? { providerCode: err.code } : {}),
          },
        });
      });
      deps.log?.("tickets.staff_refund_failed", { refundId, refused, error: String(err) });
      if (refused) {
        throw new ServiceError("refund_refused", 502, {
          refundId,
          ...(err instanceof PaymentProviderError && err.code ? { providerCode: err.code } : {}),
        });
      }
      return;
    }
    await withOrg(db, ctx.orgId, async (tx) => {
      const order = (await lockOrder(tx, orderId))!;
      await settleRefund(
        tx,
        order,
        refundId,
        { state: answer.status, providerRefundId: answer.id },
        deps.jobs,
      );
    });
  }
}

/** Removes test orders `ids` of the transaction's organization for good, ledger rows included. */
async function removeTestOrders(tx: Tx, ids: readonly string[]): Promise<number> {
  if (!ids.length) return 0;
  const [r] = (await tx.execute(sql`SELECT odeon_remove_test_orders(${pgUuids(ids)}::uuid[]) AS n`))
    .rows as { n: number }[];
  return r!.n;
}

// ---------------------------------------------------------------------------------------------
// Orders staff make (D7)

/**
 * Makes an order for staff, `source: staff`, at any price, zero included, and answers its id: the
 * edition's types (hidden and code-only ones too, with no sale window), its stock taken as a
 * buyer's would be (`409 sold_out` with the pool when one has no room; a test order takes none),
 * a code's limits as for a buyer. A zero total, or money staff received (`paid`), makes it paid:
 * tickets issued and, unless `sendMail` is false, the confirmation mailed. Otherwise it is
 * `pending` until it is marked paid or cancelled. A repeated `requestKey` answers the order the
 * first request made.
 */
async function createStaffOrder(
  tx: Tx,
  deps: StaffOrderDeps,
  ctx: CallerContext,
  body: z.output<typeof staffOrderCreateSchema>,
  now: number,
): Promise<{ id: string; created: boolean }> {
  const [edition] = (
    await tx.execute(sql`SELECT id, event_id FROM editions
      WHERE id = ${body.editionId} AND deleted_at IS NULL`)
  ).rows as { id: string; event_id: string }[];
  if (!edition) throw new ServiceError("edition_not_found", 404);
  const [again] = (
    await tx.execute(sql`SELECT id FROM orders WHERE event_id = ${edition.event_id}
      AND basket_id = ${body.requestKey}`)
  ).rows as { id: string }[];
  if (again) return { id: again.id, created: false };
  const [product] = (
    await tx.execute(
      sql`SELECT (odeon_event_products(${edition.event_id}) ->> 'tickets')::boolean AS on`,
    )
  ).rows as { on: boolean }[];
  if (!product?.on) throw new ServiceError("product_disabled", 403, { product: "tickets" });
  const [settings] = (
    await tx.execute(sql`SELECT currency, live_account_id, test_account_id FROM ticket_settings
      WHERE edition_id = ${edition.id} AND deleted_at IS NULL`)
  ).rows as { currency: string; live_account_id: string | null; test_account_id: string | null }[];
  if (!settings) throw new ServiceError("ticket_settings_missing", 409);
  const test = body.test === true;
  const accountId = test ? settings.test_account_id : settings.live_account_id;
  if (test && !accountId) throw new ServiceError("test_mode_unavailable", 409);

  const typeIds = [...new Set(body.lines.map((l) => l.ticketTypeId.toLowerCase()))];
  const types = new Map(
    (
      (
        await tx.execute(sql`SELECT id, edition_id, scope, price, tax_rate, status,
            coalesce(hidden, false) OR coalesce(requires_code, false) AS restricted
          FROM ticket_types WHERE id = ANY(${pgUuids(typeIds)}::uuid[]) AND deleted_at IS NULL`)
      ).rows as {
        id: string;
        edition_id: string;
        scope: "edition" | "days" | "session";
        price: number;
        tax_rate: number | null;
        status: "draft" | "published";
        restricted: boolean;
      }[]
    ).map((t) => [t.id, t]),
  );
  const sessionIds = [
    ...new Set(body.lines.flatMap((l) => (l.sessionId ? [l.sessionId.toLowerCase()] : []))),
  ];
  const sales = new Map(
    (
      (
        await tx.execute(sql`SELECT s.id, ${isoSql("s.starts_at")} AS starts_at,
            ${isoSql("s.ends_at")} AS ends_at, s.cancelled_at IS NOT NULL AS cancelled,
            st.overrides, pl.prices
          FROM sessions s
          JOIN session_tickets st ON st.session_id = s.id AND st.deleted_at IS NULL
          LEFT JOIN price_lists pl ON pl.id = st.price_list_id AND pl.deleted_at IS NULL
          WHERE s.id = ANY(${pgUuids(sessionIds)}::uuid[]) AND s.deleted_at IS NULL
            AND s.edition_id = ${edition.id}`)
      ).rows as {
        id: string;
        starts_at: string | null;
        ends_at: string | null;
        cancelled: boolean;
        overrides: SessionTicketOverride[] | null;
        prices: PriceListRow[] | null;
      }[]
    ).map((r) => [r.id, r]),
  );
  const pools: SalePool[] = (
    (
      await tx.execute(sql`SELECT id, session_id, size, taken, all_types,
          to_jsonb(ticket_type_ids) AS ticket_type_ids
        FROM allocations WHERE edition_id = ${edition.id} AND deleted_at IS NULL
          AND (session_id IS NULL OR session_id = ANY(${pgUuids(sessionIds)}::uuid[]))`)
    ).rows as {
      id: string;
      session_id: string | null;
      size: number | null;
      taken: number;
      all_types: boolean | null;
      ticket_type_ids: string[];
    }[]
  ).map((r) => ({
    id: r.id,
    ...(r.session_id ? { sessionId: r.session_id } : {}),
    size: r.size,
    taken: r.taken,
    ...(r.all_types ? { allTypes: true } : {}),
    ...(r.ticket_type_ids.length ? { ticketTypeIds: r.ticket_type_ids } : {}),
  }));
  const saleTypes: SaleType[] = [...types.values()].map((t) => ({
    id: t.id,
    scope: t.scope,
    price: t.price,
    // Staff sell a draft type too: for the session's prices it counts as published.
    status: "published",
  }));
  const seen = new Set<string>();
  const lines = body.lines.map((l, index) => {
    const typeId = l.ticketTypeId.toLowerCase();
    const sessionId = l.sessionId?.toLowerCase();
    const t = types.get(typeId);
    if (!t || t.edition_id !== edition.id) {
      throw new ServiceError("ticket_type_unavailable", 422, { index });
    }
    if ((t.scope === "session") !== (sessionId !== undefined)) {
      throw new ServiceError("invalid_body", 400, { field: `lines.${index}.sessionId` });
    }
    const key = `${typeId}:${sessionId ?? ""}`;
    if (seen.has(key)) throw new ServiceError("invalid_body", 400, { field: `lines.${index}` });
    seen.add(key);
    let listPrice = t.price;
    if (sessionId) {
      const sale = sales.get(sessionId);
      if (!sale) throw new ServiceError("ticket_type_unavailable", 422, { index });
      if (sale.cancelled) throw new ServiceError("session_cancelled", 409, { index });
      const sold = sessionSales({
        session: {
          id: sale.id,
          ...(sale.starts_at ? { startsAt: trimInstant(sale.starts_at) } : {}),
          ...(sale.ends_at ? { endsAt: trimInstant(sale.ends_at) } : {}),
        },
        currency: settings.currency,
        prices: sale.prices ?? [],
        overrides: sale.overrides ?? [],
        types: saleTypes,
        pools,
      }).types.find((x) => x.ticketTypeId === typeId);
      if (!sold && l.price === undefined) {
        throw new ServiceError("ticket_type_unavailable", 422, { index });
      }
      listPrice = sold?.price ?? listPrice;
    }
    const scopePools = poolsOf(pools, typeId, sessionId).map((p) => p.id);
    return {
      index,
      ticketTypeId: typeId,
      sessionId: sessionId ?? null,
      quantity: l.quantity,
      listPrice: l.price ?? listPrice,
      taxRate: t.tax_rate ?? 0,
      pools: test ? [] : scopePools,
      scopePools,
      restricted: t.restricted,
      holders: (l.holders ?? []).map((n) => n.replace(/\s+/g, " ").trim() || null),
    };
  });

  // Stock, then the code under its lock (B2: pools, then codes).
  const needs = new Map<string, number>();
  for (const l of lines) addNeeds(needs, l.pools, l.quantity);
  const taken = await takeStock(tx, needs);
  if (!taken.ok) throw new ServiceError("sold_out", 409, { allocationId: taken.pool });
  let code = null;
  let left: number | null = null;
  if (body.code !== undefined) {
    code = await usableCode(tx, edition.id, body.code, now);
    if (!code) throw new ServiceError("code_invalid", 422, { field: "code" });
    if (test) left = usesLeft(code);
    else {
      const c = (await lockCodes(tx, [code.id])).get(code.id);
      left = c ? usesLeft(c) : 0;
    }
    if (left === 0) throw new ServiceError("code_invalid", 422, { field: "code" });
  }
  const applied = applyCode(
    lines.map((l) => ({
      ticketTypeId: l.ticketTypeId,
      ...(l.sessionId ? { sessionId: l.sessionId } : {}),
      pools: l.scopePools,
      listPrice: l.listPrice,
      taxRate: l.taxRate,
      quantity: l.quantity,
      // Staff sell a hidden or code-only type without a code; only one naming it lowers its price.
      restricted: l.restricted,
    })),
    code ? codeTerms(code) : null,
    left,
  );
  if (!applied.ok) {
    throw new ServiceError("code_limit", 409, {
      index: applied.index,
      ...(applied.reason === "code_limit" ? { available: applied.available } : {}),
    });
  }
  if (code && !test && applied.uses > 0 && !(await takeCodeUses(tx, code.id, applied.uses))) {
    throw new ServiceError("code_limit", 409, { index: 0, available: 0 });
  }
  const total = applied.lines.reduce((n, l) => n + l.price * l.quantity, 0);
  const orderId = randomUUID();
  let orderCode = "";
  for (let i = 0; i < 5 && !orderCode; i++) {
    const candidate = newOrderCode();
    const r = await tx.execute(sql`INSERT INTO orders (id, org_id, event_id, edition_id, code,
        basket_id, state, source, test, email, name, locale, currency, total,
        payment_account_id, access_secret)
      VALUES (${orderId}, ${ctx.orgId}, ${edition.event_id}, ${edition.id}, ${candidate},
        ${body.requestKey}, 'held', 'staff', ${test}, ${body.email}, ${body.name},
        ${body.locale ?? null}, ${settings.currency}, ${total}, ${accountId},
        ${newAccessSecret()})
      ON CONFLICT (org_id, code) DO NOTHING`);
    if (r.rowCount) orderCode = candidate;
  }
  if (!orderCode) throw new ServiceError("sales_busy", 429, { retryAfter: 1 });
  const used = new Map<number, number>();
  let position = 0;
  for (const a of applied.lines) {
    const l = lines[a.index]!;
    const from = used.get(a.index) ?? 0;
    used.set(a.index, from + a.quantity);
    await tx.execute(sql`INSERT INTO order_lines (org_id, order_id, position, ticket_type_id,
        session_id, quantity, list_price, discount, price, tax, tax_rate, code_id, allocation_ids,
        holders)
      VALUES (${ctx.orgId}, ${orderId}, ${position++}, ${l.ticketTypeId}, ${l.sessionId},
        ${a.quantity}, ${a.listPrice}, ${a.discount}, ${a.price}, ${a.tax}, ${a.taxRate},
        ${a.coded ? code!.id : null}, ${pgUuids(l.pools)}::uuid[],
        ${JSON.stringify(
          Array.from({ length: a.quantity }, (_, i) => l.holders[from + i] ?? null),
        )}::jsonb)`);
  }
  const order = (await findOrder(tx, orderId))!;
  if (total === 0 || body.paid !== false) {
    if (total > 0) {
      await tx.execute(sql`INSERT INTO order_payments (org_id, order_id, provider, amount,
          currency, state, confirmed_at)
        VALUES (${ctx.orgId}, ${orderId}, 'manual', ${total}, ${settings.currency}, 'confirmed',
          now())`);
    }
    const jobs: OrderJobs =
      body.sendMail === false ? { ...deps.jobs, confirmation: async () => {} } : deps.jobs;
    await markPaid(tx, deps.signer, jobs, order, now);
  } else {
    await tx.execute(sql`UPDATE orders SET state = 'pending', updated_at = now()
      WHERE id = ${orderId}`);
  }
  return { id: orderId, created: true };
}
