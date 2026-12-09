/**
 * The buyer's side of a sale (B3, C2, C5, C6, C9, D7, E4, J8): the public endpoints the checkout,
 * order and ticket pages call. No session: an order is reached through its event and its access
 * token (`tokens.ts`), and every call checks the order or ticket belongs to the event it is
 * addressed through, so one event's hostname never shows another's order. A suspended
 * organization answers 503 `organization_suspended`.
 *
 * Holding (`create`): checked in this order, the event (404, 503), a repeated basket id (the order
 * the first request made, nothing taken again), the sender's rate limit (429 `rate_limited`), the
 * proof of work (422 `challenge_invalid`), then in one transaction bounded by admission control
 * (429 `sales_busy`) and a short `lock_timeout`: the catalog (what is sold, at what price, in
 * which window), the cap on what one sender holds unpaid, and stock. A line with nothing left is
 * left out and named in `missing`; a line with fewer left than asked is never cut short: the
 * order is refused with 409 `stock_short` and what is left of each line, and the buyer chooses.
 * With nothing left at all: 409 `sold_out`. `replaceOrderToken` releases the buyer's own held
 * order in the same transaction, its pools locked with the new order's in the one lock order.
 *
 * Paying (`pay`): two short transactions with nothing locked across the provider's call. The
 * first locks the order, checks it is held, unlapsed and under 3 starts, saves the buyer's
 * details, extends the hold 30 minutes and records an attempt `creating`; between them any open
 * checkout of the order is expired at the provider (so going back cannot pay twice) and a new one
 * created, lapsing 30 minutes and a minute later; the second records it `open`. A free order is
 * paid at once, without a provider.
 *
 * The service is composed here from its operation groups, each in a file of `orders/` that
 * shows its own transactions and locks: `hold.ts` (`challenge`, `create`, `release`), `pay.ts`
 * (`pay`, `confirm`), `order-page.ts` (`read`, `update`, `calendar`), `ticket-page.ts`
 * (`readTicket`, `updateTicket`), `pass-bookings.ts` (`passSessions`, `book`, `cancelBooking`,
 * `passBooking`) and `lookup.ts` (`lookup`, `checkCode`).
 */
import { FORM_CHALLENGE_BITS } from "../forms/challenge.ts";
import { createWindowLimiter } from "../rate.ts";
import { createAdmission } from "./admission.ts";
import { challenge, challengeBits, create, release, type HoldDeps } from "./orders/hold.ts";
import { checkOrderCode, lookup, type LookupDeps } from "./orders/lookup.ts";
import { calendar, read, update, type OrderPageDeps } from "./orders/order-page.ts";
import {
  book,
  cancelPassBooking,
  passBooking,
  passSessionsOf,
  type PassBookingDeps,
} from "./orders/pass-bookings.ts";
import { confirm, pay, type PayDeps } from "./orders/pay.ts";
import { readTicket, updateTicket } from "./orders/ticket-page.ts";
import type { OrderService, OrderServiceOptions } from "./orders/types.ts";
import type { PaymentDeps } from "./payments.ts";

export {
  BOOKING_PASS_LIMIT,
  CODE_CHECK_EVENT_LIMIT,
  HOLD_MS,
  orderPowBits,
  PAYMENT_HOLD_MS,
  PAYMENT_STARTS_MAX,
  SENDER_HELD_MAX,
} from "./orders/limits.ts";
export { orderPages } from "./orders/links.ts";
export { orderMail, type OrderMail } from "./orders/mail.ts";
export type { OrderSender, OrderService, OrderServiceOptions } from "./orders/types.ts";
export {
  defaultLocale,
  lineViews,
  orderView,
  pickText,
  sessionViews,
  TICKET_COLUMNS,
  ticketView,
  typesOf,
  type TicketRow,
} from "./orders/views.ts";

export function createOrderService(o: OrderServiceOptions): OrderService {
  const now = () => (o.now ?? Date.now)();
  const limiter = o.limiter ?? createWindowLimiter(now);
  const admission = o.admission ?? createAdmission({ poolSize: 10 });
  const payments: PaymentDeps = { ...o, admission };
  const baseBits = o.powBits ?? FORM_CHALLENGE_BITS;
  const { db, secret, site } = o;

  const holding: HoldDeps = {
    db,
    secret,
    baseBits,
    now,
    limiter,
    admission,
    bitsFor: challengeBits({ db, baseBits, now }),
  };
  const paying: PayDeps = { db, secret, site, now, admission, payments };
  const pages: OrderPageDeps = { db, site };
  const bookings: PassBookingDeps = { db, site, signer: o.signer, now, limiter, admission };
  const lookups: LookupDeps = { db, sharedLimiter: o.sharedLimiter, jobs: o.jobs, now };

  return {
    payments,

    challenge: (eventId) => challenge(holding, eventId),
    create: (eventId, input, sender) => create(holding, eventId, input, sender),
    release: (eventId, token) => release(holding, eventId, token),

    pay: (eventId, token, input) => pay(paying, eventId, token, input),
    confirm: (eventId, token, locale) => confirm(paying, eventId, token, locale),

    read: (eventId, token, locale) => read(pages, eventId, token, locale),
    update: (eventId, token, input) => update(pages, eventId, token, input),
    calendar: (eventId, token, sessionId) => calendar(pages, eventId, token, sessionId),

    readTicket: (eventId, token, locale) => readTicket(pages, eventId, token, locale),
    updateTicket: (eventId, token, input) => updateTicket(pages, eventId, token, input),

    passSessions: (eventId, token, locale) => passSessionsOf(bookings, eventId, token, locale),
    book: (eventId, token, input, sender, locale) =>
      book(bookings, eventId, token, input, sender, locale),
    cancelBooking: (eventId, token, bookingId, sender, locale) =>
      cancelPassBooking(bookings, eventId, token, bookingId, sender, locale),
    passBooking: (ev, passId, sender, fn) => passBooking(bookings, ev, passId, sender, fn),

    lookup: (eventId, input, sender) => lookup(lookups, eventId, input, sender),
    checkCode: (eventId, input, sender) => checkOrderCode(lookups, eventId, input, sender),
  };
}
