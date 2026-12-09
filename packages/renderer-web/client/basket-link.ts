/**
 * The link to the checkout (J4). The layout renders it `hidden`, the event's id on its bar
 * (`data-odeon-basket`), so every visitor gets the same page. The runtime reads the event's
 * stored basket (`tickets/basket.ts`): a held order shows the time its hold has left, second by
 * second, from `data-odeon-basket-held` (`{time}` replaced); a basket without one shows how many
 * tickets it holds, from the plural forms the link carries (`data-one`, `data-other`, `#` for the
 * number). Nothing in the basket, or a hold that lapsed with nothing picked: hidden. Another tab's
 * change shows at once (`storage`), as does a change of this tab's `sale` block (`odeon-basket`)
 * and a page the history brings back.
 *
 * While the basket has tickets and nothing held, Empty basket (`data-odeon-basket-empty`) takes
 * its lines and sessions out (its code stays); the bar then says so (`data-odeon-basket-note`) and
 * offers Undo for 10 seconds. A held order is not given up from here: the link leads to the
 * checkout, whose "Cancel order" does that.
 */
import { all, documentOf, once, type Root } from "./dom.ts";
import { BASKET, BASKET_ATTR, BASKET_HELD_ATTR, BASKET_LINK, LOCALE_ATTR } from "./hooks.ts";
import {
  clock,
  holdLeft,
  readBasket,
  ticketCount,
  writeBasket,
  type Basket,
} from "./tickets/basket.ts";

/** How long Undo stays after emptying. */
const UNDO_MS = 10_000;
/** The basket emptied from a bar, while it can come back. */
const emptied = new WeakMap<Document, { basket: Basket; until: number; eventId: string }>();

function plural(doc: Document, n: number, link: Element): string | null {
  let category = "other";
  try {
    const html = doc.documentElement;
    category = new Intl.PluralRules(html.getAttribute(LOCALE_ATTR) ?? html.lang).select(n);
  } catch {
    // "other" then.
  }
  const form = link.getAttribute(`data-${category}`) ?? link.getAttribute("data-other");
  return form ? form.replace("#", String(n)) : null;
}

/** Writes every basket link. Whether one shows a hold that is counting down. */
function draw(doc: Document): boolean {
  let counting = false;
  const undo = emptied.get(doc);
  const undoing = undo !== undefined && undo.until > Date.now();
  if (undo && !undoing) emptied.delete(doc);
  for (const bar of all<HTMLElement>(doc, BASKET)) {
    const link = bar.querySelector<HTMLElement>(BASKET_LINK);
    const eventId = bar.getAttribute(BASKET_ATTR);
    if (!link || !eventId) continue;
    const basket = readBasket(eventId);
    const left = holdLeft(basket);
    const count = ticketCount(basket);
    let text: string | null = null;
    if (left !== null && left > 0) {
      text = link.getAttribute(BASKET_HELD_ATTR)?.replace("{time}", clock(left)) ?? null;
      counting = true;
    } else if (count > 0) {
      text = plural(doc, count, link);
    }
    const back = undoing && undo.eventId === eventId && !text;
    const empty = bar.querySelector<HTMLElement>("[data-odeon-basket-empty]");
    const again = bar.querySelector<HTMLElement>("[data-odeon-basket-undo]");
    const note = bar.querySelector<HTMLElement>("[data-odeon-basket-note]");
    if (empty) empty.hidden = !text || counting;
    if (again) again.hidden = !back;
    if (note && !back && note.textContent) note.textContent = "";
    link.hidden = !text;
    if (text && link.textContent !== text) link.textContent = text;
    bar.hidden = !text && !back;
    if (back) counting = true;
  }
  return counting;
}

const timers = new WeakMap<Document, ReturnType<typeof setTimeout>>();

/** Draws now, and again every second while a hold counts down: one timer per document. */
function run(doc: Document): void {
  clearTimeout(timers.get(doc));
  if (draw(doc))
    timers.set(
      doc,
      setTimeout(() => run(doc), 1000),
    );
}

export function enhance(root: Root): void {
  const doc = documentOf(root);
  if (!doc.querySelector(BASKET)) return;
  run(doc);
  if (!once("basket-link", doc)) return;
  const win = doc.defaultView;
  win?.addEventListener("storage", (e) => {
    if (e.key?.startsWith("odeon.basket.")) run(doc);
  });
  win?.addEventListener("odeon-basket", () => run(doc));
  win?.addEventListener("pageshow", (e) => {
    if ((e as PageTransitionEvent).persisted) run(doc);
  });
  doc.addEventListener("click", (e) => {
    const button = (e.target as Element | null)?.closest?.<HTMLElement>(
      "[data-odeon-basket-empty], [data-odeon-basket-undo]",
    );
    const bar = button?.closest<HTMLElement>(BASKET);
    const eventId = bar?.getAttribute(BASKET_ATTR);
    if (!button || !bar || !eventId) return;
    const note = bar.querySelector<HTMLElement>("[data-odeon-basket-note]");
    if (button.hasAttribute("data-odeon-basket-empty")) {
      const basket = readBasket(eventId);
      emptied.set(doc, { basket, until: Date.now() + UNDO_MS, eventId });
      writeBasket(eventId, { ...basket, lines: [], sessions: [] });
      if (note) note.textContent = bar.getAttribute("data-emptied") ?? "";
      run(doc);
      bar.querySelector<HTMLElement>("[data-odeon-basket-undo]")?.focus();
    } else {
      const undo = emptied.get(doc);
      emptied.delete(doc);
      if (undo)
        writeBasket(eventId, {
          ...readBasket(eventId),
          lines: undo.basket.lines,
          sessions: undo.basket.sessions,
        });
      if (note) note.textContent = "";
      run(doc);
      bar.querySelector<HTMLElement>(BASKET_LINK)?.focus();
    }
    // The page's `sale` block follows.
    win?.dispatchEvent(
      new StorageEvent("storage", { key: `odeon.basket.${eventId.toLowerCase()}` }),
    );
  });
}
