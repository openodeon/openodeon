/** What both steps of the checkout draw: the step shown, a price, and the time the hold has left. */
import { clock, holdLeft } from "../basket.ts";
import { codePriceOf } from "../code.ts";
import { fill, h } from "../ui.ts";
import { $, amount, priceOf, type Checkout } from "./state.ts";

const ANNOUNCE_AT = [5, 2, 1];

export function show(c: Checkout, step: "pick" | "details" | "reserving") {
  c.pick.hidden = step !== "pick";
  c.details.hidden = step !== "details";
  if (c.reserving) c.reserving.hidden = step !== "reserving";
  // Reserving stands alone: the code field comes back with the held order or picking.
  if (c.codeBox) c.codeBox.hidden = step === "reserving";
  // Where the buyer is: reserving is on the way to the details.
  const at = step === "pick" ? "pick" : "details";
  const steps = $(c, "[data-tp-steps]");
  if (steps) steps.hidden = false;
  for (const li of c.doc.querySelectorAll<HTMLElement>("[data-tp-progress]")) {
    if (li.dataset.tpProgress === at) li.setAttribute("aria-current", "step");
    else li.removeAttribute("aria-current");
  }
  if (step !== "details") askRelease(c, false);
}

export function focusHeading(c: Checkout, id: string) {
  const el = c.doc.getElementById(id);
  if (!el) return;
  el.setAttribute("tabindex", "-1");
  el.focus();
}

/** Shows, or hides, the question before giving the held order up. */
export function askRelease(c: Checkout, open: boolean) {
  const ask = $(c, "[data-tp-release-ask]");
  const button = $(c, "[data-tp-release]");
  if (!ask || !button) return;
  ask.hidden = !open;
  button.setAttribute("aria-expanded", String(open));
  if (open) $(c, "[data-tp-release-keep]")?.focus();
}

/** A type's price as the buyer reads it: with a code that lowers it, the list price struck. */
export function priceNodes(c: Checkout, typeId: string, sessionId?: string): (Node | string)[] {
  const { s, check } = c;
  const coded = codePriceOf(check, typeId, sessionId);
  if (coded && check?.code && coded.price < coded.listPrice) {
    return [
      h(
        "del",
        { class: "tp-was" },
        h("span", { class: "visually-hidden" }, `${s.priceWas!} `),
        amount(c, coded.listPrice),
      ),
      " ",
      amount(c, coded.price),
      " ",
      h("span", { class: "tp-code-tag" }, fill(s.priceWithCode!, { code: check.code })),
    ];
  }
  const price = priceOf(c, typeId, sessionId);
  return price === undefined ? [] : [amount(c, price)];
}

export function drawHeldBanner(c: Checkout) {
  const banner = $(c, "[data-tp-held]");
  const text = $(c, "[data-tp-held-text]");
  const left = holdLeft(c.basket);
  if (!banner || !text) return;
  const echo = $(c, "[data-tp-held-echo]");
  if (left === null || left <= 0 || !c.held) {
    banner.hidden = true;
    if (echo) echo.hidden = true;
    return;
  }
  banner.hidden = false;
  text.textContent = fill(c.s.heldFor!, { time: clock(left) });
  if (echo) {
    echo.hidden = false;
    echo.textContent = text.textContent;
  }
  const minutes = Math.ceil(left / 60_000);
  if (
    ANNOUNCE_AT.includes(minutes) &&
    left > (minutes - 1) * 60_000 + 50_000 &&
    c.announced !== minutes
  ) {
    c.announced = minutes;
    c.say.say(fill(c.s.heldAnnounce!, { minutes }));
  }
}
