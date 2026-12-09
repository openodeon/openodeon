/** The checkout's two clocks: the hold's time left, and the availability while picking. */
import { holdLeft } from "../basket.ts";
import { dropHold } from "./hold.ts";
import { readAvailability } from "./pick.ts";
import type { Checkout } from "./state.ts";
import { drawHeldBanner } from "./view.ts";

/** Starts both clocks; they stop when the checkout's signal aborts. */
export function startTimers(c: Checkout) {
  // Every second: the time the hold has left, and its end.
  const everySecond = setInterval(() => {
    const left = holdLeft(c.basket);
    if (c.held && left !== null && left <= 0) dropHold(c, c.s.expired);
    else drawHeldBanner(c);
  }, 1000);

  // Every 30 seconds while picking: the availability.
  const everyHalfMinute = setInterval(() => {
    if (!c.pick.hidden && c.doc.visibilityState === "visible") void readAvailability(c);
  }, 30_000);

  c.signal.addEventListener("abort", () => {
    clearInterval(everySecond);
    clearInterval(everyHalfMinute);
  });
}
