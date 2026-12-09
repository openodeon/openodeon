/**
 * How an order and its tickets change state (C1, C3), one transaction's work each, for the buyer
 * endpoints, the webhooks, the sweeper and the staff operations of later slices to call.
 *
 *   held ──paid──▶ paid          held ──lapses──▶ expired ──late payment, stock left──▶ paid
 *   held ──delayed method──▶ pending ──confirmed──▶ paid     pending ──failed──▶ expired
 *   held | pending | paid ──staff cancel──▶ cancelled
 *
 * Every transition is guarded: an `UPDATE ... WHERE state IN (...)` that changes nothing changes
 * nothing else either, so a duplicate webhook, a retried job or two racing calls never release
 * stock twice, issue tickets twice or take two receipt numbers. Locks are taken in the one order
 * `stock.ts` states: the order's row, then its tickets, then pools of stock by id, then codes by
 * id. What a transaction gives back is gathered in a `Release` and given back once, pools then
 * codes, however many tickets or orders it ends. The uses of a code go back wherever stock does,
 * test orders aside.
 *
 * Tickets exist only once their order is paid (`markPaid`): one per admission, signed
 * (`signing.ts`), each with a `sold` row in the ledger. A pass of a paid order adds bookings to it
 * later (`passes.ts`), tickets of their sessions with no line. Cancelling a ticket revokes its
 * secret and writes a `cancelled` row negating its amounts; cancelling a booking gives its pass
 * its use back, and cancelling a pass cancels its bookings. Blocking one (a dispute) revokes its
 * secret until it is unblocked; an order's bookings are blocked with it. A test order takes no stock and is left out of anything report-like
 * (its ledger rows say `test`).
 */
import { randomUUID } from "node:crypto";
import { schema, type Tx } from "@openodeon/db";
import { sql } from "drizzle-orm";
import { ServiceError } from "../errors.ts";
import { trimInstant } from "../time.ts";
import { activeSigningKey, secretScope, signTicket, type TicketSigner } from "./signing.ts";
import { addNeeds, releaseStock, takeStock, type PoolNeeds } from "./stock.ts";
import { linesCodeUses, releaseCodeUses, takeCodeUses } from "./codes.ts";
import { newAccessSecret, newSeed } from "./tokens.ts";

/** Jobs an order's transitions enqueue, in their transaction. */
export interface OrderJobs {
  /** The confirmation mail of a paid order. */
  confirmation(tx: Tx, orgId: string, orderId: string): Promise<void>;
  /** An automatic refund: sent to the provider, then mailed to the buyer. */
  refund(tx: Tx, orgId: string, refundId: string): Promise<void>;
  /** "Find my orders": a mail listing the links of `orderIds` to their address. */
  lookup(tx: Tx, orgId: string, orderIds: string[]): Promise<void>;
  /** A staff refund that went through: the buyer's plain-text mail. */
  refundMail(tx: Tx, orgId: string, refundId: string): Promise<void>;
  /** A dispute opened or closed: a mail to the organization's members who handle orders. */
  disputeMail(
    tx: Tx,
    orgId: string,
    disputeRowId: string,
    change: "created" | "closed",
  ): Promise<void>;
}

export interface OrderRow {
  id: string;
  org_id: string;
  event_id: string;
  edition_id: string;
  code: string;
  state: "held" | "pending" | "paid" | "expired" | "cancelled";
  source: "web" | "app" | "go" | "staff";
  test: boolean;
  email: string | null;
  name: string | null;
  locale: string | null;
  answers: Record<string, unknown>;
  currency: string;
  total: number;
  held_until: string | null;
  payment_account_id: string | null;
  payment_starts: number;
  receipt_number: number | null;
  needs_review: boolean;
  anonymized_at: string | null;
  access_secret: string;
  token_version: number;
  created_at: string;
  paid_at: string | null;
}

const ORDER_COLUMNS = sql.raw(`id, org_id, event_id, edition_id, code, state, source, test, email,
  name, locale, answers, currency, total, ${isoSqlText("held_until")} AS held_until,
  payment_account_id, payment_starts, receipt_number::int AS receipt_number, needs_review,
  access_secret, token_version, ${isoSqlText("created_at")} AS created_at,
  ${isoSqlText("paid_at")} AS paid_at, ${isoSqlText("anonymized_at")} AS anonymized_at`);

function isoSqlText(column: string): string {
  return `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}

function readOrder(r: OrderRow): OrderRow {
  return {
    ...r,
    held_until: r.held_until ? trimInstant(r.held_until) : null,
    created_at: trimInstant(r.created_at),
    paid_at: r.paid_at ? trimInstant(r.paid_at) : null,
    anonymized_at: r.anonymized_at ? trimInstant(r.anonymized_at) : null,
  };
}

/** The order `id`, its row locked until the transaction ends; null when there is none. */
export async function lockOrder(tx: Tx, id: string): Promise<OrderRow | null> {
  const [r] = (
    await tx.execute(sql`SELECT ${ORDER_COLUMNS} FROM orders WHERE id = ${id} FOR UPDATE`)
  ).rows as unknown as OrderRow[];
  return r ? readOrder(r) : null;
}

/** The order `id`, unlocked; null when there is none. */
export async function findOrder(tx: Tx, id: string): Promise<OrderRow | null> {
  const [r] = (await tx.execute(sql`SELECT ${ORDER_COLUMNS} FROM orders WHERE id = ${id}`))
    .rows as unknown as OrderRow[];
  return r ? readOrder(r) : null;
}

export interface LineRow {
  id: string;
  position: number;
  ticket_type_id: string;
  session_id: string | null;
  quantity: number;
  list_price: number;
  discount: number;
  price: number;
  tax: number;
  tax_rate: number;
  code_id: string | null;
  allocation_ids: string[];
  holders: (string | null)[];
}

/** An order's lines, in order. */
export async function orderLines(tx: Tx, orderId: string): Promise<LineRow[]> {
  return (
    await tx.execute(sql`SELECT id, position, ticket_type_id, session_id, quantity, list_price,
        discount, price, tax, tax_rate, code_id, to_jsonb(allocation_ids) AS allocation_ids,
        holders
      FROM order_lines WHERE order_id = ${orderId} ORDER BY position`)
  ).rows as unknown as LineRow[];
}

/** What `lines` took of each pool. */
export function linesNeeds(lines: readonly LineRow[]): PoolNeeds {
  const needs: PoolNeeds = new Map();
  for (const l of lines) addNeeds(needs, l.allocation_ids, l.quantity);
  return needs;
}

/**
 * Stock and code uses to give back, gathered over a transaction's transitions and given back
 * together by `giveBack`: every pool by id, then every code by id (`stock.ts`). Giving back as each
 * ticket or order goes would lock pools out of id order, and a code before a later pool, against a
 * hold that takes them in order.
 */
export interface Release {
  pools: PoolNeeds;
  codes: Map<string, number>;
}

export const newRelease = (): Release => ({ pools: new Map(), codes: new Map() });

/** Gives `r` back: its pools in lock order, then its codes. */
export async function giveBack(tx: Tx, r: Release): Promise<void> {
  await releaseStock(tx, r.pools);
  await releaseCodeUses(tx, r.codes);
  r.pools.clear();
  r.codes.clear();
}

function addCodeUses(r: Release, uses: ReadonlyMap<string, number>): void {
  for (const [id, n] of uses) r.codes.set(id, (r.codes.get(id) ?? 0) + n);
}

/**
 * Expires a held or pending order and gives its stock and its codes' uses back, or adds them to
 * `opts.release` for the caller to give back with others. Answers whether it did: false when the
 * order had left those states already.
 */
export async function expireOrder(
  tx: Tx,
  orderId: string,
  opts: { replacedBy?: string; release?: Release } = {},
): Promise<boolean> {
  const r = await tx.execute(sql`UPDATE orders SET state = 'expired', held_until = NULL,
      sender_prefix = NULL, ended_at = now(), updated_at = now(),
      replaced_by = ${opts.replacedBy ?? null}
    WHERE id = ${orderId} AND state IN ('held', 'pending') RETURNING test`);
  if (!r.rowCount) return false;
  const lines = await orderLines(tx, orderId);
  const release = opts.release ?? newRelease();
  for (const [id, n] of linesNeeds(lines)) addNeeds(release.pools, [id], n);
  if (!(r.rows[0] as { test: boolean }).test) addCodeUses(release, linesCodeUses(lines));
  if (!opts.release) await giveBack(tx, release);
  return true;
}

/**
 * Takes the stock of an expired order again, for money that came after it lapsed (B5), and its
 * codes' uses, beyond their limit if need be: the buyer paid the price the code gave. Answers
 * whether every pool had room; when one has none nothing is taken. A test order takes none.
 */
export async function retakeStock(tx: Tx, order: OrderRow): Promise<boolean> {
  if (order.test) return true;
  await tx.execute(sql`SAVEPOINT retake`);
  const lines = await orderLines(tx, order.id);
  const taken = await takeStock(tx, linesNeeds(lines));
  if (taken.ok) {
    await tx.execute(sql`RELEASE SAVEPOINT retake`);
    const uses = linesCodeUses(lines);
    for (const id of [...uses.keys()].sort()) await takeCodeUses(tx, id, uses.get(id)!, true);
    return true;
  }
  await tx.execute(sql`ROLLBACK TO SAVEPOINT retake`);
  return false;
}

interface EditionRow {
  id: string;
  event_id: string;
  starts_on: string | null;
  ends_on: string | null;
  time_zone: string;
  day_starts_at: string | null;
}

/**
 * Issues the tickets of an order: one per admission of each line, signed under the edition's
 * active key, with its price and tax as held, its holder's name, its own access secret, and a
 * `sold` row in the ledger. Nothing when it has tickets already.
 */
export async function issueTickets(
  tx: Tx,
  signer: TicketSigner,
  order: OrderRow,
  now = Date.now(),
): Promise<number> {
  const [had] = (
    await tx.execute(sql`SELECT count(*)::int AS n FROM tickets WHERE order_id = ${order.id}`)
  ).rows as { n: number }[];
  if (had!.n > 0) return 0;
  const lines = await orderLines(tx, order.id);
  if (!lines.length) return 0;
  const [edition] = (
    await tx.execute(sql`SELECT id, event_id, starts_on::text AS starts_on,
        ends_on::text AS ends_on, time_zone, day_starts_at
      FROM editions WHERE id = ${order.edition_id}`)
  ).rows as unknown as EditionRow[];
  const typeIds = [...new Set(lines.map((l) => l.ticket_type_id))];
  const sessionIds = [...new Set(lines.flatMap((l) => (l.session_id ? [l.session_id] : [])))];
  const types = new Map(
    (
      (
        await tx.execute(sql`SELECT id, short_id, scope, days FROM ticket_types
          WHERE id = ANY(${`{${typeIds.join(",")}}`}::uuid[])`)
      ).rows as {
        id: string;
        short_id: number;
        scope: "edition" | "days" | "session";
        days: string[];
      }[]
    ).map((t) => [t.id, t]),
  );
  const sessions = new Map(
    sessionIds.length
      ? (
          (
            await tx.execute(sql`SELECT id, short_id::bigint AS short_id FROM sessions
              WHERE id = ANY(${`{${sessionIds.join(",")}}`}::uuid[])`)
          ).rows as { id: string; short_id: string }[]
        ).map((s) => [s.id, Number(s.short_id)])
      : [],
  );
  const key = await activeSigningKey(tx, signer.box, order.org_id, {
    id: edition!.id,
    eventId: edition!.event_id,
  });
  const signingEdition = {
    id: edition!.id,
    startsOn: edition!.starts_on,
    endsOn: edition!.ends_on,
    timeZone: edition!.time_zone,
    dayStartsAt: edition!.day_starts_at,
  };
  const tickets: (typeof schema.tickets.$inferInsert)[] = [];
  const ledger: (typeof schema.ticketLedger.$inferInsert)[] = [];
  let position = 0;
  for (const l of lines) {
    const type = types.get(l.ticket_type_id)!;
    const scope = secretScope(
      type,
      l.session_id ? (sessions.get(l.session_id) ?? null) : null,
      signingEdition,
      now,
    );
    for (let i = 0; i < l.quantity; i++) {
      const id = randomUUID();
      const seed = newSeed();
      tickets.push({
        id,
        orgId: order.org_id,
        eventId: order.event_id,
        editionId: order.edition_id,
        orderId: order.id,
        lineId: l.id,
        position: position++,
        ticketTypeId: l.ticket_type_id,
        sessionId: l.session_id,
        listPrice: l.list_price,
        discount: l.discount,
        price: l.price,
        tax: l.tax,
        taxRate: l.tax_rate,
        codeId: l.code_id,
        holderName: l.holders[i] ?? null,
        state: "valid",
        allocationIds: l.allocation_ids,
        test: order.test,
        kid: key.kid,
        seed,
        secret: signTicket(signer, key, order.edition_id, {
          seed,
          typeShortId: type.short_id,
          test: order.test,
          scope,
        }),
        accessSecret: newAccessSecret(),
      });
      ledger.push({
        orgId: order.org_id,
        eventId: order.event_id,
        editionId: order.edition_id,
        orderId: order.id,
        ticketId: id,
        kind: "sold",
        ticketTypeId: l.ticket_type_id,
        sessionId: l.session_id,
        amount: l.price,
        tax: l.tax,
        taxRate: l.tax_rate,
        codeId: l.code_id,
        discount: l.discount,
        currency: order.currency,
        test: order.test,
      });
    }
  }
  await tx.insert(schema.tickets).values(tickets);
  await tx.insert(schema.ticketLedger).values(ledger);
  return tickets.length;
}

/**
 * Takes the next receipt number of the order's payment account and gives it to the order, in one
 * statement: the counter's row is locked from here to the commit, so this is the last statement
 * of a paying transaction (E4).
 */
async function takeReceiptNumber(tx: Tx, order: OrderRow): Promise<void> {
  await tx.execute(sql`WITH n AS (
      INSERT INTO org_counters (org_id, payment_account_id, kind, value)
      VALUES (${order.org_id}, ${order.payment_account_id}, 'receipt', 1)
      ON CONFLICT (org_id, payment_account_id, kind)
        DO UPDATE SET value = org_counters.value + 1
      RETURNING value)
    UPDATE orders SET receipt_number = (SELECT value FROM n) WHERE id = ${order.id}`);
}

/**
 * Makes a held, pending or expired order paid: issues its tickets, enqueues its confirmation mail,
 * and, for a total above zero, takes its receipt number last. An expired order's stock must be
 * taken again first (`retakeStock`). Answers false when the order was in no such state.
 */
export async function markPaid(
  tx: Tx,
  signer: TicketSigner,
  jobs: OrderJobs,
  order: OrderRow,
  now = Date.now(),
): Promise<boolean> {
  if (!["held", "pending", "expired"].includes(order.state)) return false;
  await issueTickets(tx, signer, order, now);
  const r = await tx.execute(sql`UPDATE orders SET state = 'paid', paid_at = now(),
      held_until = NULL, sender_prefix = NULL, ended_at = now(), updated_at = now()
    WHERE id = ${order.id} AND state IN ('held', 'pending', 'expired')`);
  if (!r.rowCount) return false;
  await jobs.confirmation(tx, order.org_id, order.id);
  if (order.total > 0 && order.payment_account_id && order.receipt_number === null) {
    await takeReceiptNumber(tx, order);
  }
  return true;
}

interface TicketRow {
  id: string;
  order_id: string;
  edition_id: string;
  ticket_type_id: string;
  session_id: string | null;
  state: "valid" | "cancelled" | "blocked";
  price: number;
  tax: number;
  tax_rate: number;
  seed: string;
  test: boolean;
  code_id: string | null;
  discount: number;
  booked_with: string | null;
}

async function lockTickets(tx: Tx, where: ReturnType<typeof sql>): Promise<TicketRow[]> {
  return (
    await tx.execute(sql`SELECT id, order_id, edition_id, ticket_type_id, session_id, state,
        price, tax, tax_rate, seed, test, code_id, discount, booked_with
      FROM tickets WHERE ${where} ORDER BY position FOR UPDATE`)
  ).rows as unknown as TicketRow[];
}

/**
 * Marks a ticket's stock given back, once, and adds it and its code's use to `release` (given back
 * at once without one): answers false when they were given back already. A test ticket took
 * neither.
 */
export async function releaseTicketStock(
  tx: Tx,
  ticketId: string,
  release?: Release,
): Promise<boolean> {
  const r = await tx.execute(sql`UPDATE tickets SET stock_released = true, updated_at = now()
    WHERE id = ${ticketId} AND NOT stock_released
    RETURNING to_jsonb(allocation_ids) AS allocation_ids, code_id, test`);
  const [row] = r.rows as { allocation_ids: string[]; code_id: string | null; test: boolean }[];
  if (!row) return false;
  const into = release ?? newRelease();
  addNeeds(into.pools, row.allocation_ids, 1);
  if (row.code_id && !row.test) addCodeUses(into, new Map([[row.code_id, 1]]));
  if (!release) await giveBack(tx, into);
  return true;
}

async function cancelTicketRow(
  tx: Tx,
  order: OrderRow,
  t: TicketRow,
  opts: { releaseStock: boolean },
  release: Release,
): Promise<void> {
  const r = await tx.execute(sql`UPDATE tickets SET state = 'cancelled', cancelled_at = now(),
      updated_at = now()
    WHERE id = ${t.id} AND state IN ('valid', 'blocked')`);
  if (!r.rowCount) return;
  await tx.execute(sql`INSERT INTO ticket_revocations (org_id, edition_id, ticket_id, seed, reason)
    VALUES (${order.org_id}, ${t.edition_id}, ${t.id}, ${t.seed}, 'cancelled')`);
  await tx.insert(schema.ticketLedger).values({
    orgId: order.org_id,
    eventId: order.event_id,
    editionId: order.edition_id,
    orderId: order.id,
    ticketId: t.id,
    kind: "cancelled",
    ticketTypeId: t.ticket_type_id,
    sessionId: t.session_id,
    amount: -t.price,
    tax: -t.tax,
    taxRate: t.tax_rate,
    codeId: t.code_id,
    discount: -t.discount,
    currency: order.currency,
    test: t.test,
  });
  if (opts.releaseStock) await releaseTicketStock(tx, t.id, release);
  // A booking gives its use back to its pass; a pass takes its bookings with it (A9).
  if (t.booked_with) {
    await tx.execute(sql`UPDATE tickets SET uses = uses - 1, updated_at = now()
      WHERE id = ${t.booked_with} AND uses > 0`);
  } else {
    for (const b of await lockTickets(tx, sql`booked_with = ${t.id} AND state <> 'cancelled'`)) {
      await cancelTicketRow(tx, order, b, opts, release);
    }
  }
}

/**
 * Cancels one ticket of a paid order: its state, its secret revoked, a `cancelled` ledger row,
 * and, with `releaseStock` (the default), its stock given back. 404 `not_found` for no such
 * ticket of the organization; a ticket cancelled already is left as it is.
 */
export async function cancelTicket(
  tx: Tx,
  ticketId: string,
  opts: { releaseStock?: boolean } = {},
): Promise<void> {
  const [t] = (await tx.execute(sql`SELECT order_id FROM tickets WHERE id = ${ticketId}`)).rows as {
    order_id: string;
  }[];
  if (!t) throw new ServiceError("not_found", 404);
  const order = (await lockOrder(tx, t.order_id))!;
  const [row] = await lockTickets(tx, sql`id = ${ticketId}`);
  const release = newRelease();
  await cancelTicketRow(tx, order, row!, { releaseStock: opts.releaseStock ?? true }, release);
  await giveBack(tx, release);
}

/**
 * Cancels an order (staff): a held or pending one gives its stock and its codes' uses back; a paid
 * one cancels each of its tickets (`cancelTicket`), giving their stock and uses back unless
 * `releaseStock` is false.
 * Refunds are separate. 409 `order_not_cancellable` for an expired or cancelled order.
 */
export async function cancelOrder(
  tx: Tx,
  orderId: string,
  opts: { releaseStock?: boolean } = {},
): Promise<void> {
  const order = await lockOrder(tx, orderId);
  if (!order) throw new ServiceError("not_found", 404);
  if (order.state === "expired" || order.state === "cancelled") {
    throw new ServiceError("order_not_cancellable", 409);
  }
  await tx.execute(sql`UPDATE orders SET state = 'cancelled', held_until = NULL,
      sender_prefix = NULL, ended_at = now(), updated_at = now()
    WHERE id = ${orderId}`);
  const release = newRelease();
  if (order.state === "held" || order.state === "pending") {
    const lines = await orderLines(tx, orderId);
    for (const [id, n] of linesNeeds(lines)) addNeeds(release.pools, [id], n);
    if (!order.test) addCodeUses(release, linesCodeUses(lines));
  } else {
    for (const t of await lockTickets(tx, sql`order_id = ${orderId}`)) {
      await cancelTicketRow(tx, order, t, { releaseStock: opts.releaseStock ?? true }, release);
    }
  }
  await giveBack(tx, release);
}

/**
 * Blocks the valid tickets of an order (a dispute, D10): no scanner admits them, their secrets are
 * on the revoked list until `unblockTickets`.
 */
export async function blockTickets(tx: Tx, order: OrderRow): Promise<number> {
  let n = 0;
  for (const t of await lockTickets(tx, sql`order_id = ${order.id} AND state = 'valid'`)) {
    await tx.execute(sql`UPDATE tickets SET state = 'blocked', updated_at = now()
      WHERE id = ${t.id}`);
    await tx.execute(sql`INSERT INTO ticket_revocations (org_id, edition_id, ticket_id, seed,
        reason)
      VALUES (${order.org_id}, ${t.edition_id}, ${t.id}, ${t.seed}, 'blocked')`);
    n++;
  }
  return n;
}

/** Unblocks an order's blocked tickets: valid again, their revocations lifted. */
export async function unblockTickets(tx: Tx, orderId: string): Promise<number> {
  const order = await lockOrder(tx, orderId);
  if (!order) throw new ServiceError("not_found", 404);
  let n = 0;
  for (const t of await lockTickets(tx, sql`order_id = ${orderId} AND state = 'blocked'`)) {
    await tx.execute(
      sql`UPDATE tickets SET state = 'valid', updated_at = now() WHERE id = ${t.id}`,
    );
    await tx.execute(sql`UPDATE ticket_revocations SET lifted_at = now()
      WHERE ticket_id = ${t.id} AND reason = 'blocked' AND lifted_at IS NULL`);
    n++;
  }
  return n;
}

/**
 * Cancels the valid or blocked tickets of `ids` of an order (locked by the caller), each as
 * `cancelTicket` does; tickets cancelled already are left as they are. Answers how many it
 * cancelled.
 */
export async function cancelTicketsOf(
  tx: Tx,
  order: OrderRow,
  ids: readonly string[],
  opts: { releaseStock: boolean },
): Promise<number> {
  if (!ids.length) return 0;
  const tickets = await lockTickets(
    tx,
    sql`order_id = ${order.id} AND id = ANY(${`{${ids.join(",")}}`}::uuid[])
      AND state <> 'cancelled'`,
  );
  const release = newRelease();
  for (const t of tickets) await cancelTicketRow(tx, order, t, opts, release);
  await giveBack(tx, release);
  return tickets.length;
}

/** Cancels every valid or blocked ticket of an order, releasing its stock: a full refund. */
export async function cancelOrderTickets(tx: Tx, order: OrderRow): Promise<number> {
  const tickets = await lockTickets(tx, sql`order_id = ${order.id} AND state <> 'cancelled'`);
  const release = newRelease();
  for (const t of tickets) await cancelTicketRow(tx, order, t, { releaseStock: true }, release);
  await giveBack(tx, release);
  return tickets.length;
}
