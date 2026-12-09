/**
 * Refunds (I1, D5): how a refund's state changes, and what a refund that went through writes.
 *
 * A refund row is `pending` until the provider says it `succeeded`, `failed` or was `canceled`; a
 * refund staff record by hand (`manual`) succeeds at once. Every change goes through
 * `settleRefund`, which locks the row and acts only on a real transition, so the provider's answer,
 * its webhook and a retried job, in any order and at once, write each effect once:
 *
 * - to `succeeded`: a receipt number from the payment account's sequence when the order has a
 *   receipt (E4), the ledger's `refunded` rows (`refundLedger`), and for a staff refund the
 *   buyer's mail. A refund made in the provider's dashboard names no ticket: when it, with the
 *   refunds before it, returns everything the order kept, the order's tickets are cancelled (their
 *   stock freed) and the refund books each ticket whose money no refund returned yet; otherwise it
 *   is booked without a ticket and the order is flagged for staff (`needs_review`).
 * - to `failed` or `canceled` from `pending`: the tickets it was for are free to be refunded
 *   again. They stay cancelled.
 *
 * Automatic refunds (money that never paid for a ticket: a payment that came too late, a second
 * one) are not in the ledger and take no receipt number.
 */
import type { Tx } from "@openodeon/db";
import { schema } from "@openodeon/db";
import { sql } from "drizzle-orm";
import { cancelOrderTickets, type OrderJobs, type OrderRow } from "./lifecycle.ts";
import {
  refundEffect,
  refundLedgerRows,
  returnsAllKept,
  type OrderMoney,
  type RefundSource,
  type RefundState,
} from "./refund-rules.ts";

export { refundable, type OrderMoney } from "./refund-rules.ts";

export async function orderMoney(tx: Tx, orderId: string): Promise<OrderMoney> {
  const [m] = (
    await tx.execute(sql`SELECT
        (SELECT coalesce(sum(amount), 0)::int FROM order_payments
          WHERE order_id = ${orderId} AND state = 'confirmed') AS confirmed,
        (SELECT coalesce(sum(amount), 0)::int FROM order_refunds
          WHERE order_id = ${orderId} AND state = 'succeeded') AS refunded,
        (SELECT coalesce(sum(amount), 0)::int FROM order_refunds
          WHERE order_id = ${orderId} AND state = 'pending') AS pending,
        (SELECT coalesce(sum(amount), 0)::int FROM order_refunds
          WHERE order_id = ${orderId} AND source = 'automatic'
            AND state IN ('pending', 'succeeded')) AS automatic`)
  ).rows as unknown as OrderMoney[];
  return m!;
}

/** Takes the next receipt number of the order's account for a refund (E4). */
async function numberRefund(tx: Tx, order: OrderRow, refundId: string): Promise<void> {
  if (!order.payment_account_id || order.receipt_number === null) return;
  await tx.execute(sql`WITH n AS (
      INSERT INTO org_counters (org_id, payment_account_id, kind, value)
      VALUES (${order.org_id}, ${order.payment_account_id}, 'receipt', 1)
      ON CONFLICT (org_id, payment_account_id, kind)
        DO UPDATE SET value = org_counters.value + 1
      RETURNING value)
    UPDATE order_refunds SET receipt_number = (SELECT value FROM n)
    WHERE id = ${refundId} AND receipt_number IS NULL`);
}

/**
 * Books a refund that went through in the ledger: a `refunded` row per ticket of `ticketIds`
 * (its price and tax negated: E5's per-ticket tax, reversed exactly), and, when the refund's
 * amount differs from those prices, one row without a ticket for the difference, without tax.
 * Marks the tickets as refunded by it.
 */
export async function refundLedger(
  tx: Tx,
  order: OrderRow,
  refund: { id: string; amount: number },
  ticketIds: readonly string[],
): Promise<void> {
  const tickets = ticketIds.length
    ? ((
        await tx.execute(sql`SELECT id, ticket_type_id, session_id, price, tax, tax_rate, test
          FROM tickets WHERE order_id = ${order.id}
            AND id = ANY(${`{${ticketIds.join(",")}}`}::uuid[])
          ORDER BY position`)
      ).rows as {
        id: string;
        ticket_type_id: string;
        session_id: string | null;
        price: number;
        tax: number;
        tax_rate: number;
        test: boolean;
      }[])
    : [];
  const rows = refundLedgerRows(order, refund, tickets);
  if (rows.length) await tx.insert(schema.ticketLedger).values(rows);
  if (tickets.length) {
    await tx.execute(sql`UPDATE tickets SET refund_id = ${refund.id}, updated_at = now()
      WHERE id = ANY(${`{${tickets.map((t) => t.id).join(",")}}`}::uuid[])`);
  }
}

interface RefundRow {
  id: string;
  state: RefundState;
  source: RefundSource;
  amount: number;
  ticket_ids: string[];
}

/**
 * Moves a refund of `order` (locked by the caller) to `state`, with what the provider said of it,
 * and writes what the transition means (see the file's comment). Answers the state it was in.
 */
export async function settleRefund(
  tx: Tx,
  order: OrderRow,
  refundId: string,
  to: {
    state: RefundRow["state"];
    providerRefundId?: string | undefined;
    amount?: number | undefined;
  },
  jobs?: Pick<OrderJobs, "refundMail">,
): Promise<RefundRow["state"] | null> {
  const [r] = (
    await tx.execute(sql`SELECT id, state, source, amount, to_jsonb(ticket_ids) AS ticket_ids
      FROM order_refunds WHERE id = ${refundId} AND order_id = ${order.id} FOR UPDATE`)
  ).rows as unknown as RefundRow[];
  if (!r) return null;
  const amount = to.amount ?? r.amount;
  await tx.execute(sql`UPDATE order_refunds SET state = ${to.state}, amount = ${amount},
      provider_refund_id = coalesce(${to.providerRefundId ?? null}, provider_refund_id),
      updated_at = now()
    WHERE id = ${r.id}`);
  const effect = refundEffect(r.state, to.state, r.source);
  if (effect === "book_staff" || effect === "book_provider") {
    await numberRefund(tx, order, r.id);
    if (effect === "book_staff") {
      await refundLedger(tx, order, { id: r.id, amount }, r.ticket_ids);
      await jobs?.refundMail(tx, order.org_id, r.id);
    } else {
      await bookProviderRefund(tx, order, { id: r.id, amount });
    }
  } else if (effect === "free_tickets") {
    await tx.execute(sql`UPDATE tickets SET refund_id = NULL, updated_at = now()
      WHERE refund_id = ${r.id}`);
  }
  return r.state;
}

/**
 * A refund made in the provider's dashboard went through. When the order's refunds now return all
 * it kept, its tickets are cancelled (stock freed) and the refund books each ticket no refund
 * returned yet; otherwise it is booked without a ticket and the order flagged for staff.
 */
async function bookProviderRefund(
  tx: Tx,
  order: OrderRow,
  refund: { id: string; amount: number },
): Promise<void> {
  const m = await orderMoney(tx, order.id);
  const automatic = m.automatic > 0 ? await automaticSucceeded(tx, order.id) : 0;
  if (returnsAllKept(m, automatic)) {
    if (order.state === "paid") await cancelOrderTickets(tx, order);
    const open = (
      (
        await tx.execute(sql`SELECT id FROM tickets
          WHERE order_id = ${order.id} AND refund_id IS NULL AND booked_with IS NULL
          ORDER BY position FOR UPDATE`)
      ).rows as { id: string }[]
    ).map((t) => t.id);
    await refundLedger(tx, order, refund, open);
    return;
  }
  await refundLedger(tx, order, refund, []);
  await tx.execute(sql`UPDATE orders SET needs_review = true, updated_at = now()
    WHERE id = ${order.id}`);
}

async function automaticSucceeded(tx: Tx, orderId: string): Promise<number> {
  const [r] = (
    await tx.execute(sql`SELECT coalesce(sum(amount), 0)::int AS n FROM order_refunds
      WHERE order_id = ${orderId} AND source = 'automatic' AND state = 'succeeded'`)
  ).rows as { n: number }[];
  return r!.n;
}
