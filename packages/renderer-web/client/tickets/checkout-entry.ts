/**
 * The checkout page's script, built as `checkout.{hash}.js`. The page loads it alone, without the
 * site's runtime; the order and ticket pages load `tickets.{hash}.js` (`entry.ts`).
 */
import { startCheckout } from "./checkout.ts";

const start = () => {
  document.documentElement.classList.add("js");
  startCheckout(document);
};
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
else start();
