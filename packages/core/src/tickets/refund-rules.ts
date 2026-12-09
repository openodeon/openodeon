/**
 * The rules of refunds (`refunds.ts`, and the staff's refund of `staff.ts`), without a database:
 * what is left to refund, what a refund's change of state writes, the ledger rows of one that
 * went through, when a provider's refund returns all an order kept, and what a staff refund
 * returns and of which payment.
 */
import { ServiceError } from "../errors.ts";

/** An order's money: confirmed payments, refunds that went through, refunds under way. */
export interface OrderMoney {
  confirmed: number;
  refunded: number;
  /** Pending refunds, all sources. */
  pending: number;
  /** Automatic refunds, pending or succeeded: money that never paid for a ticket. */
  automatic: number;
}

/** What can still be refunded: confirmed payments less refunds that went through or are under way. */
export const refundable = (m: OrderMoney) => Math.max(0, m.confirmed - m.refunded - m.pending);

export type RefundState = "pending" | "succeeded" | "failed" | "canceled";
export type RefundSource = "provider" | "automatic" | "staff";

/**
 * What a refund of `source` moving from `from` to `to` writes:
 *
 * - `none`: no transition, or one that writes nothing (an automatic refund going through, a
 *   refund failing that was not pending).
 * - `book_staff`: a receipt number, the ledger rows of its tickets, the buyer's mail.
 * - `book_provider`: a receipt number, and the ledger as a dashboard refund is booked.
 * - `free_tickets`: the tickets it was for may be refunded again.
 */
export type RefundEffect = "none" | "book_staff" | "book_provider" | "free_tickets";

export function refundEffect(from: RefundState, to: RefundState, source: RefundSource) {
  if (from === to) return "none" satisfies RefundEffect;
  if (to === "succeeded") {
    if (source === "automatic") return "none" satisfies RefundEffect;
    return (source === "staff" ? "book_staff" : "book_provider") satisfies RefundEffect;
  }
  if ((to === "failed" || to === "canceled") && from === "pending") {
    return "free_tickets" satisfies RefundEffect;
  }
  return "none" satisfies RefundEffect;
}

/**
 * Whether the refunds that went through return all the order kept. Automatic refunds return money
 * that never paid for a ticket: neither they (`m.automatic`) nor what of them went through
 * (`automaticSucceeded`) count on either side.
 */
export function returnsAllKept(
  m: Pick<OrderMoney, "confirmed" | "refunded" | "automatic">,
  automaticSucceeded: number,
): boolean {
  const kept = m.confirmed - m.automatic;
  return kept > 0 && m.refunded - automaticSucceeded >= kept;
}

/** The order a refund is of, as its ledger rows read it. */
export interface RefundOrder {
  id: string;
  org_id: string;
  event_id: string;
  edition_id: string;
  currency: string;
  test: boolean;
}

/** A ticket a refund returns the money of. */
export interface RefundedTicket {
  id: string;
  ticket_type_id: string;
  session_id: string | null;
  price: number;
  tax: number;
  tax_rate: number;
  test: boolean;
}

export interface RefundLedgerRow {
  orgId: string;
  eventId: string;
  editionId: string;
  orderId: string;
  ticketId?: string;
  kind: "refunded";
  ticketTypeId?: string;
  sessionId?: string | null;
  amount: number;
  tax: number;
  taxRate?: number;
  discount: number;
  currency: string;
  test: boolean;
  refundId: string;
}

/**
 * The ledger rows of a refund that went through: a `refunded` row per ticket (its price and tax
 * negated: E5's per-ticket tax, reversed exactly), and, when the refund's amount differs from
 * those prices, one row without a ticket for the difference, without tax.
 */
export function refundLedgerRows(
  order: RefundOrder,
  refund: { id: string; amount: number },
  tickets: readonly RefundedTicket[],
): RefundLedgerRow[] {
  const of = {
    orgId: order.org_id,
    eventId: order.event_id,
    editionId: order.edition_id,
    orderId: order.id,
    kind: "refunded" as const,
    discount: 0,
    currency: order.currency,
    refundId: refund.id,
  };
  const rows: RefundLedgerRow[] = tickets.map((t) => ({
    ...of,
    ticketId: t.id,
    ticketTypeId: t.ticket_type_id,
    sessionId: t.session_id,
    amount: -t.price,
    tax: -t.tax,
    taxRate: t.tax_rate,
    test: t.test,
  }));
  const rest = refund.amount - tickets.reduce((n, t) => n + t.price, 0);
  if (rest !== 0) rows.push({ ...of, amount: -rest, tax: 0, test: order.test });
  return rows;
}

/** A ticket of an order as a staff refund chooses among them: no booking of a pass. */
export interface RefundableTicket {
  id: string;
  price: number;
  refund_id: string | null;
}

/**
 * What a staff refund of `order` returns: the tickets named (`ticketIds`, each of the order and
 * refunded by nothing yet) or every ticket no refund returned, and their prices, at most what is
 * left to refund.
 *
 * 409 `order_not_refundable` unless the order is paid or cancelled; 400 `invalid_body` for an id
 * that is no ticket of the order; 409 `ticket_refunded`; 409 `nothing_to_refund` when no ticket
 * or no money is left.
 */
export function staffRefund<T extends RefundableTicket>(
  order: { state: string },
  tickets: readonly T[],
  ticketIds: readonly string[] | undefined,
  money: OrderMoney,
): { tickets: T[]; amount: number } {
  if (order.state !== "paid" && order.state !== "cancelled") {
    throw new ServiceError("order_not_refundable", 409);
  }
  let chosen: T[];
  if (ticketIds) {
    const want = new Set(ticketIds.map((t) => t.toLowerCase()));
    chosen = tickets.filter((t) => want.has(t.id));
    if (chosen.length !== want.size) {
      throw new ServiceError("invalid_body", 400, { field: "ticketIds" });
    }
    const done = chosen.find((t) => t.refund_id);
    if (done) throw new ServiceError("ticket_refunded", 409, { ticketId: done.id });
  } else {
    chosen = tickets.filter((t) => !t.refund_id);
  }
  const amount = Math.min(
    chosen.reduce((n, t) => n + t.price, 0),
    refundable(money),
  );
  if (!chosen.length || amount <= 0) throw new ServiceError("nothing_to_refund", 409);
  return { tickets: chosen, amount };
}

/** A confirmed payment of an order with what of it no refund returns or is returning. */
export interface RefundPayment {
  id: string;
  provider: string;
  payment_intent_id: string | null;
  room: number;
}

/**
 * The payment a staff refund of `amount` returns money of, from `payments` in the order to prefer
 * them. A manual refund names the first, or none. One through the provider needs a payment of the
 * provider's with room for all of it and the order's payment account: 409
 * `provider_refund_unavailable` otherwise, with the room there is.
 */
export function refundPayment<P extends RefundPayment>(
  payments: readonly P[],
  o: { manual: boolean; amount: number; hasAccount: boolean },
): P | null {
  if (o.manual) return payments[0] ?? null;
  const payment = payments.find((p) => p.provider === "stripe" && p.payment_intent_id) ?? null;
  if (!payment || payment.room < o.amount || !o.hasAccount) {
    throw new ServiceError("provider_refund_unavailable", 409, { available: payment?.room ?? 0 });
  }
  return payment;
}
