/**
 * What the page does when it loads: the basket drawn, its code checked again, and its held order
 * read again, or (`hold=1`) the address's lines held on arrival.
 */
import { emptyBasket, holdLines, writeBasket } from "../basket.ts";
import { CallError, h } from "../ui.ts";
import { getOrder } from "./api.ts";
import { restoreCode } from "./code-check.ts";
import { drawDetails } from "./details.ts";
import { dropHold, hold } from "./hold.ts";
import { drawPick, drawSessions, readAvailability } from "./pick.ts";
import { forgetOrder, setHeld, type Checkout } from "./state.ts";
import { drawHeldBanner, show } from "./view.ts";

/**
 * The address was the whole basket (`hold=1`): reserving shows, the held order of the basket is
 * read (held still: replaced by the new hold; else forgotten), and the address's lines are held.
 * Refused, picking shows with the reason, the choice kept.
 */
async function arrive(c: Checkout) {
  show(c, "reserving");
  const order = c.basket.order;
  if (order) {
    try {
      const view = await getOrder(c, order.token);
      if (view.state === "held" && view.canPay)
        setHeld(c, view, order.token, order.lines, order.code);
      else forgetOrder(c);
    } catch (e) {
      if (e instanceof CallError && e.status === 404) forgetOrder(c);
    }
  }
  if (await hold(c, holdLines(c.basket))) return;
  show(c, "pick");
  drawSessions(c);
  drawPick(c);
}

export async function resume(c: Checkout) {
  const { data, s, say } = c;
  drawSessions(c);
  drawPick(c);
  void readAvailability(c);
  void restoreCode(c);
  if (c.arrives) {
    await arrive(c);
    return;
  }
  const order = c.basket.order;
  if (!order) {
    show(c, "pick");
    // A hold sent without an answer: sent again, with its basket id.
    if (c.basket.pending) void hold(c, c.basket.pending.lines);
    return;
  }
  try {
    const view = await getOrder(c, order.token);
    if (view.state === "held" && view.canPay) {
      setHeld(c, view, order.token, order.lines, order.code);
      show(c, "details");
      drawDetails(c);
      drawHeldBanner(c);
      return;
    }
    if (view.state === "paid" || view.state === "pending") {
      writeBasket(data.eventId, emptyBasket());
      c.basket = emptyBasket();
      show(c, "pick");
      drawSessions(c);
      drawPick(c);
      say.alert(
        s.alreadyPaid!,
        " ",
        h("a", { href: `${data.orderBase}/${order.token}${c.appQuery}` }, s.seeOrder!),
      );
      return;
    }
    dropHold(c, view.state === "held" || view.state === "expired" ? s.expired : undefined);
  } catch (e) {
    if (e instanceof CallError && e.status === 404) dropHold(c);
    else {
      show(c, "pick");
      if (e instanceof CallError && e.status === 0) say.alert(s.offline!);
    }
  }
}
