/** What the parts of an order's page share without React: its dialogs and what its state allows. */
import type { OrderDetail, Ticket } from "@openodeon/sdk";

/** The dialog open over the order's page. */
export type Dialog =
  | { kind: "email" }
  | { kind: "resend" }
  | { kind: "markPaid" }
  | { kind: "cancel" }
  | { kind: "cancelTicket"; ticket: Ticket }
  | { kind: "refund"; ticket?: Ticket }
  | { kind: "remove" }
  | { kind: "checkIn"; ticket: Ticket };

/** A question of the edition's ticket settings, as the buyer's answers are read with it. */
export type Question = {
  key: string;
  label?: Record<string, string>;
  options?: { value: string; label: Record<string, string> }[];
};

/** A ticket a refund can still take. */
export const refundable = (x: Ticket) => !x.refundId && x.price > 0;

/** Whether the order's state allows a refund. */
export const canRefundState = (o: OrderDetail["order"]) =>
  (o.state === "paid" || o.state === "cancelled") && o.refundable > 0;

/** The discount code the order was made with. */
export const discountCodeOf = (d: OrderDetail) => d.lines.find((l) => l.discountCode)?.discountCode;
