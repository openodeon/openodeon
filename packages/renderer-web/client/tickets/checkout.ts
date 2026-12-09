/**
 * The checkout page (`/tickets`). The page is the same for every visitor; this script draws what
 * is the buyer's, from the stored basket (`basket.ts`) and the ticketing endpoints at `data.api`.
 *
 * Two steps. Picking: the passes the page lists and the sessions in the basket, a quantity each
 * (a number input between − and + buttons: a step from 0 goes straight to the type's fewest per
 * order, `nextQuantity`), with the availability of the moment (read every 30 seconds) and a
 * total. Continue holds them:
 * a proof of work (`../pow.ts`), then `POST {api}/orders`, which takes stock for 10 minutes and
 * answers the held order. The details: what is held, the time left, the buyer's form, and paying,
 * which goes to the provider's page (or, for a free order, to the order page).
 *
 * - A held order is kept in the basket, so another tab, a reload or the provider's Back finds it:
 *   the page reads it again and goes on while it is held and can be paid.
 * - Going back to change the tickets keeps the hold until the next one, which replaces it on the
 *   server (`replaceOrderToken`). Asking again for the same lines does not hold again.
 * - A hold sent without an answer is sent again with the same basket id, so it takes stock once.
 * - `sales_busy` is tried again by itself after `Retry-After`. `stock_short` asks the buyer before
 *   holding what is left: a quantity is never cut short silently. Lines sold out in the meantime
 *   are said, and left out.
 * - The time left is said in the live region at 5, 2 and 1 minutes; when it runs out the hold is
 *   dropped and the buyer's choice stays, to hold again.
 * - `?test={key}` makes the orders of this basket test orders, under a banner. The site renders the
 *   test checkout's page for a key that is the edition's (`data.test`: open whether or not sales
 *   are), and the key then stays in the address.
 * - One code field (F2), and `?code=`: a code is checked (`POST {api}/codes/check`) and kept in
 *   the basket. While picking, the types it unlocks show (they come from the check, never from
 *   the page) and the prices it lowers show beside their list price. The hold carries it. On a
 *   held order, adding, changing or removing it holds the same lines again in place of the held
 *   order (`replaceOrderToken`), so it is one action for the buyer. Every reason a code does not
 *   apply is the same message.
 * - `?hold=1` (an app's native choice, CONTRACT.md "In the apps"): the address is the whole basket
 *   (`applyQuery`), and the page skips picking: it says it is reserving, holds on arrival, and
 *   lands on the held order. A hold refused (sold out, too few left, a code needed) lands on
 *   picking with the reason, the choice kept.
 * - `?source=app`: the page runs in a browser an event's app opened (J5). Its orders are made with
 *   `source: "app"`, so the provider returns to `/order/{token}?source=app`, and a free order goes
 *   there too; the parameter stays in the address. `?source=go` is the same for openodeon Go.
 *   The app's claim code (`#claim=`, `claim.ts`) leaves the address and goes with the hold and
 *   with paying (`claimCode`), so the app claims the paid order by itself. The fragment's
 *   `email` and `name` (an app's verified address) fill the buyer's form where it is empty.
 */
import { prefillBuyer } from "./checkout/form.ts";
import { resume } from "./checkout/resume.ts";
import { openCheckout } from "./checkout/state.ts";
import { startTimers } from "./checkout/timers.ts";
import { listen } from "./checkout/wiring.ts";

/** A started checkout. */
interface CheckoutHandle {
  /**
   * Stops the checkout: its two clocks and every listener it added (the document's, the window's
   * `storage`, the forms' and its alerts' buttons). Calling it again does nothing.
   */
  destroy(): void;
}

/** Starts the checkout of the page `doc`; a page without an open checkout starts nothing. */
export function startCheckout(doc: Document): CheckoutHandle {
  const stop = new AbortController();
  const handle = { destroy: () => stop.abort() };
  const c = openCheckout(doc, stop.signal);
  if (!c) return handle;
  prefillBuyer(c);
  listen(c);
  startTimers(c);
  void resume(c);
  return handle;
}
