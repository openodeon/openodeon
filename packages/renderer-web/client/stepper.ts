/**
 * The quantity steppers of the `tickets` block's `sale` style: each quantity is a number input
 * (`input[data-odeon-stepper]`, named by its type, so the block's `<form method="get">` works
 * without a script) between a − and a + button the renderer draws and CSS shows only with
 * JavaScript (`button[data-odeon-step]`, `aria-controls` naming the input). A button steps the
 * quantity by one (`nextQuantity`), keeps the input the form control, and says the new quantity
 * in the block's status (`[data-odeon-stepper-status]`): the input's label and the number. The
 * buttons are disabled where they would do nothing. The labels are the markup's.
 *
 * The block's form names its event (`form[data-odeon-sale]`): its quantities and the stored basket
 * of the checkout (`tickets/basket.ts`) are the same both ways. The form shows the basket's
 * passes and day tickets when the page loads or comes back from the history, and every change
 * writes the basket, so the link to the checkout counts it at once and the checkout opens with
 * it. A chosen type's row is marked (`data-chosen`), and while something is chosen the form
 * shows its total (`[data-odeon-sale-sum]`, `data-total` with `{amount}`) and Clear, which sets
 * every quantity of the form back to 0, in the basket too.
 */
import { all, closest, documentOf, once, type Root } from "./dom.ts";
import {
  LOCALE_ATTR,
  SALE,
  SALE_ATTR,
  STEP_ATTR,
  STEP_BUTTON,
  STEPPER,
  STEPPER_STATUS,
} from "./hooks.ts";
import { readBasket, quantityOf, setQuantity, writeBasket } from "./tickets/basket.ts";
import { money } from "./tickets/ui.ts";

/**
 * The quantity one step `by` (+1 or −1) leads to from `q`: up from 0 straight to `min` (a type
 * sold `min` at a time), down from `min` straight to 0, never above `max`.
 */
export function nextQuantity(q: number, by: number, min: number, max: number): number {
  const low = Math.max(1, min);
  if (by > 0) return q < low ? Math.min(low, max) : Math.min(q + 1, max);
  return q <= low ? 0 : q - 1;
}

const numberOf = (input: HTMLInputElement, name: string, fallback: number) => {
  const n = Number(input.getAttribute(name));
  return input.hasAttribute(name) && Number.isFinite(n) ? n : fallback;
};

const limits = (input: HTMLInputElement) => ({
  min: numberOf(input, "data-odeon-min", 1),
  max: numberOf(input, "max", 10),
});

const valueOf = (input: HTMLInputElement) => {
  const n = Math.trunc(Number(input.value));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** The − and + of `input` disabled where they would do nothing. */
function sync(doc: Document, input: HTMLInputElement) {
  const q = valueOf(input);
  const { max } = limits(input);
  for (const button of all<HTMLButtonElement>(doc, STEP_BUTTON)) {
    if (button.getAttribute("aria-controls") !== input.id) continue;
    const by = Number(button.getAttribute(STEP_ATTR));
    button.disabled = input.disabled || (by > 0 ? q >= max : q <= 0);
  }
}

/** The sale form's inputs from the stored basket, and what they show. */
function fromBasket(doc: Document, form: HTMLFormElement) {
  const basket = readBasket(form.getAttribute(SALE_ATTR) ?? "");
  for (const input of all<HTMLInputElement>(form, STEPPER)) {
    if (input.disabled || !input.name) continue;
    input.value = String(quantityOf(basket, input.name.toLowerCase()));
    sync(doc, input);
  }
  summary(doc, form);
}

/** Writes the form's quantities into the stored basket. */
function toBasket(form: HTMLFormElement) {
  const eventId = form.getAttribute(SALE_ATTR);
  if (!eventId) return;
  let basket = readBasket(eventId);
  for (const input of all<HTMLInputElement>(form, STEPPER)) {
    if (input.disabled || !input.name) continue;
    basket = setQuantity(basket, input.name.toLowerCase(), undefined, valueOf(input));
  }
  writeBasket(eventId, basket);
  // The link to the checkout of this tab: other tabs hear the `storage` event.
  doc(form).defaultView?.dispatchEvent(new Event("odeon-basket"));
}

const doc = (el: Element) => el.ownerDocument;

/** The marked rows, the total and Clear of a sale form. */
function summary(d: Document, form: HTMLFormElement) {
  let total = 0;
  let count = 0;
  for (const input of all<HTMLInputElement>(form, STEPPER)) {
    const q = valueOf(input);
    count += q;
    total += q * (Number(input.getAttribute("data-odeon-price")) || 0);
    input.closest("li")?.toggleAttribute("data-chosen", q > 0);
  }
  const sum = form.querySelector<HTMLElement>("[data-odeon-sale-sum]");
  const text = sum?.querySelector("[data-odeon-sale-total]");
  if (!sum || !text) return;
  sum.hidden = count === 0;
  const html = d.documentElement;
  const amount =
    total === 0
      ? (sum.getAttribute("data-free") ?? "")
      : money(
          html.getAttribute(LOCALE_ATTR) ?? html.lang,
          total,
          form.getAttribute("data-odeon-currency") ?? "EUR",
        );
  text.textContent = (sum.getAttribute("data-total") ?? "{amount}").replace("{amount}", amount);
}

export function enhance(root: Root): void {
  const doc = documentOf(root);
  for (const input of all<HTMLInputElement>(root, STEPPER)) sync(doc, input);
  for (const form of all<HTMLFormElement>(root, SALE)) fromBasket(doc, form);
  if (!once("stepper", doc)) return;
  // Back from the checkout by the history, or another tab: the basket may have changed.
  const again = () => {
    for (const form of all<HTMLFormElement>(doc, SALE)) fromBasket(doc, form);
  };
  doc.defaultView?.addEventListener("pageshow", (e) => {
    if ((e as PageTransitionEvent).persisted) again();
  });
  doc.defaultView?.addEventListener("storage", (e) => {
    if (e.key?.startsWith("odeon.basket.")) again();
  });
  doc.addEventListener("click", (e) => {
    const clear = closest<HTMLButtonElement>(e.target, "[data-odeon-sale-clear]");
    const form = clear?.closest<HTMLFormElement>(SALE);
    if (!clear || !form) return;
    for (const input of all<HTMLInputElement>(form, STEPPER)) {
      input.value = "0";
      sync(doc, input);
    }
    toBasket(form);
    summary(doc, form);
    const status = form.querySelector(STEPPER_STATUS);
    if (status)
      status.textContent =
        form.querySelector("[data-odeon-sale-sum]")?.getAttribute("data-cleared") ?? "";
    form.querySelector<HTMLElement>(STEPPER)?.focus();
  });
  doc.addEventListener("click", (e) => {
    const button = closest<HTMLButtonElement>(e.target, STEP_BUTTON);
    if (!button) return;
    const input = doc.getElementById(button.getAttribute("aria-controls") ?? "");
    if (!(input instanceof HTMLInputElement) || input.disabled) return;
    const { min, max } = limits(input);
    const next = nextQuantity(valueOf(input), Number(button.getAttribute(STEP_ATTR)), min, max);
    input.value = String(next);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    const status = input.closest("form")?.querySelector(STEPPER_STATUS);
    if (status) {
      const label = doc.querySelector(`label[for="${input.id}"]`)?.textContent?.trim() ?? "";
      status.textContent = `${label} ${next}`;
    }
  });
  doc.addEventListener("input", (e) => {
    const input = closest<HTMLInputElement>(e.target, STEPPER);
    if (!input) return;
    sync(doc, input);
    const form = input.closest<HTMLFormElement>(SALE);
    if (form) {
      toBasket(form);
      summary(doc, form);
    }
  });
}
