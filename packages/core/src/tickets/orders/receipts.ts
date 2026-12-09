/** The receipt of a paid order and of its refunds (E4), as the order's page and mails show them. */
import type { Tx } from "@openodeon/db";
import {
  receiptTotals,
  type OrderSession,
  type Receipt,
  type RefundReceipt,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { isoSql, trimInstant } from "../../time.ts";
import type { OrderRow } from "../lifecycle.ts";
import { pickText, type TicketRow } from "./views.ts";

/** The receipt of a paid order (E4): its tickets as sold, tax per rate, the seller. */
export async function receiptOf(
  tx: Tx,
  order: OrderRow,
  tickets: readonly TicketRow[],
  names: Map<string, { name: Record<string, string> }>,
  sessions: Map<string, OrderSession>,
  locale: string,
  fallback: string,
): Promise<Receipt | undefined> {
  if (order.state !== "paid" && order.state !== "cancelled") return undefined;
  if (!order.paid_at) return undefined;
  const [seller] = order.payment_account_id
    ? ((
        await tx.execute(sql`SELECT legal_name, street_address, tax_id FROM payment_accounts
          WHERE id = ${order.payment_account_id}`)
      ).rows as { legal_name: string; street_address: string; tax_id: string | null }[])
    : [];
  // What was sold: a pass's bookings are not a sale.
  const sold = tickets.filter((t) => !t.booked_with);
  const totals = receiptTotals(
    sold.map((t) => ({ price: t.price, tax: t.tax, taxRate: t.tax_rate })),
  );
  return {
    ...(order.receipt_number !== null ? { number: order.receipt_number } : {}),
    issuedAt: order.paid_at,
    seller: {
      legalName: seller?.legal_name ?? "",
      streetAddress: seller?.street_address ?? "",
      ...(seller?.tax_id ? { taxId: seller.tax_id } : {}),
    },
    lines: receiptLines(sold, names, sessions, locale, fallback),
    taxes: totals.taxes,
    total: totals.total,
    tax: totals.tax,
    currency: order.currency,
  };
}

/** A receipt's lines: tickets of one type, session, price and tax rate together. */
function receiptLines(
  tickets: readonly Pick<TicketRow, "ticket_type_id" | "session_id" | "price" | "tax_rate">[],
  names: Map<string, { name: Record<string, string> }>,
  sessions: Map<string, OrderSession>,
  locale: string,
  fallback: string,
): Receipt["lines"] {
  const groups = new Map<string, Receipt["lines"][number]>();
  for (const t of tickets) {
    const key = `${t.ticket_type_id}:${t.session_id ?? ""}:${t.price}:${t.tax_rate}`;
    const g = groups.get(key);
    if (g) {
      g.quantity++;
      g.total += t.price;
    } else {
      const session = t.session_id ? sessions.get(t.session_id)?.title : undefined;
      groups.set(key, {
        description: pickText(names.get(t.ticket_type_id)?.name, locale, fallback),
        ...(session ? { session } : {}),
        quantity: 1,
        price: t.price,
        total: t.price,
        taxRate: t.tax_rate,
      });
    }
  }
  return [...groups.values()];
}

/**
 * The refunds of an order's money that went through (E4), oldest first: each with its own receipt
 * number, the number of the receipt it refunds, and the tickets the ledger books it on, their tax
 * reversed per rate. Automatic refunds (money that never paid for a ticket) are not among them.
 */
export async function refundReceiptsOf(
  tx: Tx,
  order: OrderRow,
  names: Map<string, { name: Record<string, string> }>,
  sessions: Map<string, OrderSession>,
  locale: string,
  fallback: string,
): Promise<RefundReceipt[]> {
  const refunds = (
    await tx.execute(sql`SELECT r.id, r.receipt_number::int AS receipt_number, r.amount,
        r.currency, ${isoSql(
          "coalesce((SELECT min(l.created_at) FROM ticket_ledger l WHERE l.refund_id = r.id), r.updated_at)",
        )} AS issued_at
      FROM order_refunds r
      WHERE r.order_id = ${order.id} AND r.state = 'succeeded' AND r.source <> 'automatic'
      ORDER BY issued_at, r.id`)
  ).rows as {
    id: string;
    receipt_number: number | null;
    amount: number;
    currency: string;
    issued_at: string;
  }[];
  if (!refunds.length) return [];
  const booked = (
    await tx.execute(sql`SELECT refund_id, ticket_type_id, session_id, -amount AS price,
        -tax AS tax, tax_rate
      FROM ticket_ledger
      WHERE order_id = ${order.id} AND kind = 'refunded' AND ticket_id IS NOT NULL
      ORDER BY created_at, id`)
  ).rows as {
    refund_id: string;
    ticket_type_id: string;
    session_id: string | null;
    price: number;
    tax: number;
    tax_rate: number;
  }[];
  return refunds.map((r) => {
    const tickets = booked.filter((b) => b.refund_id === r.id);
    const totals = receiptTotals(
      tickets.map((t) => ({ price: t.price, tax: t.tax, taxRate: t.tax_rate })),
    );
    return {
      id: r.id,
      ...(r.receipt_number !== null ? { number: r.receipt_number } : {}),
      ...(order.receipt_number !== null ? { refunds: order.receipt_number } : {}),
      issuedAt: trimInstant(r.issued_at),
      lines: receiptLines(tickets, names, sessions, locale, fallback),
      taxes: totals.taxes,
      amount: r.amount,
      tax: totals.tax,
      currency: r.currency,
    };
  });
}
