/**
 * What the orders' screens share: their words, and how an order's state shows. A state is always
 * a word, never a colour alone: the stored state with what its money says (paid, refunded, part
 * refunded), and beside it what needs someone (a dispute, a review) and whether it is a test.
 */
import { msg } from "@openodeon/i18n";
import type { Order, Ticket } from "@openodeon/sdk";
import { Badge } from "@openodeon/ui";
import { CircleAlert, Eye, FlaskConical } from "lucide-react";
import { useT } from "../i18n/i18n.tsx";

export const OR = {
  title: msg("admin.nav.tickets_orders", "Orders"),
  one: msg("admin.tickets.orders.one", "Order {code}"),
  // The states.
  held: msg("admin.tickets.orders.state.held", "Held"),
  pending: msg("admin.tickets.orders.state.pending", "Payment pending"),
  paid: msg("admin.tickets.orders.state.paid", "Paid"),
  expired: msg("admin.tickets.orders.state.expired", "Expired"),
  cancelled: msg("admin.tickets.orders.state.cancelled", "Cancelled"),
  refunded: msg("admin.tickets.orders.state.refunded", "Refunded"),
  partlyRefunded: msg("admin.tickets.orders.state.partly_refunded", "Partly refunded"),
  partlyPaid: msg("admin.tickets.orders.state.partly_paid", "Partly paid"),
  overpaid: msg("admin.tickets.orders.state.overpaid", "Overpaid"),
  disputed: msg("admin.tickets.orders.state.disputed", "Disputed"),
  needsReview: msg("admin.tickets.orders.state.needs_review", "Needs review"),
  test: msg("admin.tickets.orders.state.test", "Test"),
  // Tickets.
  valid: msg("admin.tickets.orders.ticket.valid", "Valid"),
  ticketCancelled: msg("admin.tickets.orders.ticket.cancelled", "Cancelled"),
  blocked: msg("admin.tickets.orders.ticket.blocked", "Blocked"),
  ticketRefunded: msg("admin.tickets.orders.ticket.refunded", "Refunded"),
  // Sources.
  sourceWeb: msg("admin.tickets.orders.source.web", "Website"),
  sourceApp: msg("admin.tickets.orders.source.app", "App"),
  sourceGo: msg("admin.tickets.orders.source.go", "openodeon Go"),
  sourceStaff: msg("admin.tickets.orders.source.staff", "Staff"),
  noName: msg("admin.tickets.orders.no_name", "No name"),
  erased: msg("admin.tickets.orders.erased", "Erased"),
};

/** An order's stored state with what its money says, as one word. */
export function OrderStateBadge({ order }: { order: Pick<Order, "state" | "paymentStatus"> }) {
  const t = useT();
  const { state, paymentStatus: money } = order;
  if (state === "paid" || state === "cancelled") {
    if (money === "refunded") return <Badge tone="neutral">{t(OR.refunded)}</Badge>;
    if (money === "partlyRefunded")
      return (
        <span className="flex flex-wrap gap-1">
          {state === "cancelled" ? <Badge tone="neutral">{t(OR.cancelled)}</Badge> : null}
          <Badge tone="warning">{t(OR.partlyRefunded)}</Badge>
        </span>
      );
  }
  switch (state) {
    case "paid":
      return money === "partlyPaid" ? (
        <Badge tone="warning">{t(OR.partlyPaid)}</Badge>
      ) : money === "overpaid" ? (
        <Badge tone="warning">{t(OR.overpaid)}</Badge>
      ) : (
        <Badge tone="success">{t(OR.paid)}</Badge>
      );
    case "pending":
      return <Badge tone="warning">{t(OR.pending)}</Badge>;
    case "held":
      return <Badge tone="info">{t(OR.held)}</Badge>;
    case "expired":
      return <Badge tone="neutral">{t(OR.expired)}</Badge>;
    default:
      return <Badge tone="neutral">{t(OR.cancelled)}</Badge>;
  }
}

/** What needs someone about an order, and whether it is a test: each a word with its icon. */
export function OrderFlags({ order }: { order: Pick<Order, "dispute" | "needsReview" | "test"> }) {
  const t = useT();
  return (
    <>
      {order.dispute ? (
        <Badge tone="danger">
          <CircleAlert aria-hidden="true" />
          {t(OR.disputed)}
        </Badge>
      ) : null}
      {order.needsReview ? (
        <Badge tone="warning">
          <Eye aria-hidden="true" />
          {t(OR.needsReview)}
        </Badge>
      ) : null}
      {order.test ? (
        <Badge tone="info">
          <FlaskConical aria-hidden="true" />
          {t(OR.test)}
        </Badge>
      ) : null}
    </>
  );
}

/** A ticket's state, with "Refunded" beside it once its money went back. */
export function TicketStateBadge({ ticket }: { ticket: Pick<Ticket, "state" | "refundId"> }) {
  const t = useT();
  return (
    <span className="flex flex-wrap gap-1">
      {ticket.state === "valid" ? (
        <Badge tone="success">{t(OR.valid)}</Badge>
      ) : ticket.state === "blocked" ? (
        <Badge tone="danger">{t(OR.blocked)}</Badge>
      ) : (
        <Badge tone="neutral">{t(OR.ticketCancelled)}</Badge>
      )}
      {ticket.refundId ? <Badge tone="neutral">{t(OR.ticketRefunded)}</Badge> : null}
    </span>
  );
}

/** Where an order was made, as a word. */
export function useSourceText(): (source: Order["source"]) => string {
  const t = useT();
  return (s) =>
    t(
      s === "web"
        ? OR.sourceWeb
        : s === "app"
          ? OR.sourceApp
          : s === "go"
            ? OR.sourceGo
            : OR.sourceStaff,
    );
}
