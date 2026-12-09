/** How long a hold lasts before payment starts. */
export const HOLD_MS = 10 * 60_000;
/** How long a hold lasts once payment started: the provider's checkout lapses a minute later. */
export const PAYMENT_HOLD_MS = 30 * 60_000;
/** How many times an order starts payment. */
export const PAYMENT_STARTS_MAX = 3;
/** The most tickets one sender (an address prefix) holds unpaid in an event at once. */
export const SENDER_HELD_MAX = 40;
/** Order creations per event and sender prefix, in `ORDER_SENDER_WINDOW_MS`. */
export const ORDER_SENDER_LIMIT = 60;
export const ORDER_SENDER_WINDOW_MS = 10 * 60_000;
/** "Find my orders": per event and address, and per sender prefix, in an hour. */
export const LOOKUP_EMAIL_LIMIT = 3;
export const LOOKUP_SENDER_LIMIT = 20;
export const LOOKUP_WINDOW_MS = 60 * 60_000;
/** Code checks per event and sender prefix, and per sender prefix, in `CODE_CHECK_WINDOW_MS`. */
export const CODE_CHECK_EVENT_LIMIT = 30;
export const CODE_CHECK_SENDER_LIMIT = 100;
export const CODE_CHECK_WINDOW_MS = 10 * 60_000;
/** Bookings and cancellations of bookings per pass, and per event and sender prefix. */
export const BOOKING_PASS_LIMIT = 30;
export const BOOKING_SENDER_LIMIT = 120;
export const BOOKING_WINDOW_MS = 10 * 60_000;
/** The lock a write of stock waits for at most before it gives up (`sales_busy`). */
export const LOCK_TIMEOUT = "2s";

/**
 * The proof of work of a hold (J8): the base bits, 2 more while an event's live holds reach
 * `POW_BUSY_HOLDS`, 4 more while also few of its recently ended holds were paid.
 */
export const POW_BUSY_HOLDS = 100;
export const POW_ENDED_MIN = 20;
export const POW_PAID_RATIO = 0.2;

/** The bits a hold's challenge asks for, from the event's holds. */
export function orderPowBits(
  base: number,
  stats: { liveHolds: number; ended: number; paid: number },
): number {
  if (stats.liveHolds < POW_BUSY_HOLDS) return base;
  if (stats.ended >= POW_ENDED_MIN && stats.paid / stats.ended < POW_PAID_RATIO) return base + 4;
  return base + 2;
}
