/**
 * The rules of settling a payment (`settlePayment` of `payments.ts`), without a database: what
 * the provider's report of a payment means, whether its attempt is the order's current one, and
 * what confirmed money does to an order in each state.
 */
import type { OrderRow } from "./lifecycle.ts";
import type { ProviderPayment } from "./provider.ts";

/**
 * What the provider reports of a payment:
 *
 * - `closed`: it lapsed (`expired`) or, confirming later, failed (`failed`), with no money.
 * - `open`: the buyer has not finished.
 * - `awaiting`: complete but unpaid, a method that confirms later.
 * - `paid`: the money is confirmed, or none was due.
 */
export type PaymentReport =
  | { kind: "closed"; attempt: "expired" | "failed" }
  | { kind: "open" }
  | { kind: "awaiting" }
  | { kind: "paid" };

/** Reads `p`; `failed` says a payment that confirms later failed. Paid money wins over both. */
export function paymentReport(
  p: Pick<ProviderPayment, "status" | "paymentStatus">,
  failed: boolean,
): PaymentReport {
  const paid = p.status === "complete" && p.paymentStatus !== "unpaid";
  if (paid) return { kind: "paid" };
  if (p.status === "expired" || failed) {
    return { kind: "closed", attempt: failed ? "failed" : "expired" };
  }
  return p.status === "open" ? { kind: "open" } : { kind: "awaiting" };
}

/**
 * Whether `attempt` is the order's current one: its latest, neither superseded nor failed. A
 * payment matched to no attempt is never current.
 */
export function currentAttempt(
  attempt: { number: number; state: string } | null,
  latestNumber: number | null | undefined,
): boolean {
  return (
    attempt !== null &&
    attempt.number === latestNumber &&
    attempt.state !== "superseding" &&
    attempt.state !== "failed"
  );
}

/**
 * Whether a closed payment expires its order: only the current attempt's, a held order when the
 * checkout lapsed, a pending one when the payment failed.
 */
export function closedExpiresOrder(
  order: OrderRow["state"],
  p: Pick<ProviderPayment, "status">,
  failed: boolean,
  current: boolean,
): boolean {
  return (
    current && ((order === "held" && p.status === "expired") || (order === "pending" && failed))
  );
}

/**
 * What money confirmed for the first time does to an order in `state`: a held or pending one is
 * paid; an expired one takes its stock again and is paid, or the money goes back (`late_payment`)
 * when there is no room; an order paid already or cancelled sends it back.
 */
export type ConfirmedEffect =
  | { kind: "pay" }
  | { kind: "retake"; otherwise: "late_payment" }
  | { kind: "refund"; reason: "duplicate" | "cancelled" };

export function confirmedEffect(state: OrderRow["state"]): ConfirmedEffect {
  switch (state) {
    case "held":
    case "pending":
      return { kind: "pay" };
    case "expired":
      return { kind: "retake", otherwise: "late_payment" };
    case "paid":
      return { kind: "refund", reason: "duplicate" };
    case "cancelled":
      return { kind: "refund", reason: "cancelled" };
  }
}
