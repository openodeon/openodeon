/** Giving up what is chosen or held: emptying the basket, and "Cancel order". */
import { readBasket } from "../basket.ts";
import { busy, h, isBusy } from "../ui.ts";
import { giveUp } from "./api.ts";
import { drawPick, drawSessions } from "./pick.ts";
import { $, save, type Checkout } from "./state.ts";
import { drawHeldBanner, focusHeading, show } from "./view.ts";

/**
 * Empties the basket: its lines and sessions (the code and a test key stay), and the held
 * order with them, which is given up on the server. Until the next change, Undo puts the lines
 * and sessions back.
 */
export async function emptyAll(c: Checkout) {
  const { s, say } = c;
  const before = readBasket(c.data.eventId);
  const order = before.order;
  c.basket = { ...before, lines: [], sessions: [] };
  delete c.basket.order;
  delete c.basket.pending;
  save(c);
  c.held = null;
  if (order) void giveUp(c, order.token);
  drawSessions(c);
  drawPick(c);
  drawHeldBanner(c);
  const undo = h("button", { type: "button", class: "tp-ghost" }, s.undo!);
  undo.addEventListener(
    "click",
    () => {
      c.basket = {
        ...readBasket(c.data.eventId),
        lines: before.lines,
        sessions: before.sessions,
      };
      save(c);
      say.clear();
      drawSessions(c);
      drawPick(c);
      focusHeading(c, "tp-pick-title");
    },
    { signal: c.signal },
  );
  say.alert(s.basketEmptied!, h("p", { class: "tp-actions" }, undo));
}

/**
 * "Cancel order": the held order is given up (its tickets go back on sale) and the basket is
 * emptied; the page says so, and, opened from an app, that closing it goes back to the app.
 */
export async function release(c: Checkout) {
  const { s, say } = c;
  const confirm = $<HTMLButtonElement>(c, "[data-tp-release-confirm]");
  const order = c.basket.order;
  if (!order || isBusy(confirm) || isBusy(c.payButton)) return;
  busy(confirm, true, s.releasing);
  const answer = await giveUp(c, order.token);
  busy(confirm, false);
  if (answer === "failed") {
    say.alert(s.failed!);
    return;
  }
  c.held = null;
  c.basket = { ...readBasket(c.data.eventId), lines: [], sessions: [] };
  delete c.basket.order;
  delete c.basket.pending;
  save(c);
  show(c, "pick");
  drawSessions(c);
  drawPick(c);
  drawHeldBanner(c);
  say.alert(
    [answer === "started" ? s.releaseStarted! : s.released!, c.fromApp ? s.releasedApp! : ""]
      .filter(Boolean)
      .join(" "),
  );
}
