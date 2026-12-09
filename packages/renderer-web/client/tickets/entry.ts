/**
 * The script of the order and ticket pages, built as `tickets.{hash}.js`. Those pages load it
 * alone, without the site's runtime; the checkout loads `checkout.{hash}.js` (`checkout-entry.ts`).
 */
import { startOrder } from "./order.ts";

const start = () => {
  document.documentElement.classList.add("js");
  startOrder(document);
};
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
else start();
