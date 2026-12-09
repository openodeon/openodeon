/** The checkout's listeners: every one is added with the checkout's signal, which removes it. */
import { readBasket, removeSession, setQuantity } from "../basket.ts";
import { fieldError, isBusy } from "../ui.ts";
import { applyCode, removeCode } from "./code-change.ts";
import { codeWrapper, restoreCode } from "./code-check.ts";
import { applyConditions } from "./form.ts";
import { dropHold, hold } from "./hold.ts";
import { pay } from "./pay.ts";
import { drawPick, drawSessions, drawUnlocked, step } from "./pick.ts";
import { emptyAll, release } from "./release.ts";
import { $, save, type Checkout } from "./state.ts";
import { askRelease, focusHeading, show } from "./view.ts";

/** Whether this page is still the one drawn (a document drawn again leaves these listeners). */
const live = (c: Checkout) => c.pick.isConnected;

function onInput(c: Checkout, e: Event) {
  if (!live(c)) return;
  const target = e.target as Element;
  const input = target.closest<HTMLInputElement>("[data-tp-qty]");
  if (input) {
    const n = Number(input.value);
    if (input.value !== "" && Number.isFinite(n)) {
      c.basket = setQuantity(
        readBasket(c.data.eventId),
        input.dataset.tpQty!,
        input.dataset.tpSession || undefined,
        n,
      );
      save(c);
      drawPick(c);
    }
    return;
  }
  const holder = target.closest<HTMLInputElement>("[data-tp-holder]");
  if (holder) {
    const names = c.holderNames.get(holder.dataset.tpKey!) ?? [];
    names[Number(holder.dataset.tpN)] = holder.value;
    c.holderNames.set(holder.dataset.tpKey!, names);
  }
  if (target === c.codeInput) fieldError(codeWrapper(c), null);
  if (target.closest("[data-tp-form]")) {
    fieldError(target.closest(".form-field"), null);
    applyConditions(c);
  }
}

function onClick(c: Checkout, e: Event) {
  if (!live(c)) return;
  const target = e.target as Element;
  const stepper = target.closest<HTMLButtonElement>("[data-tp-by]");
  if (stepper) {
    step(c, stepper);
    return;
  }
  const remove = target.closest<HTMLElement>("[data-tp-remove]");
  if (remove) {
    c.basket = removeSession(readBasket(c.data.eventId), remove.dataset.tpRemove!);
    save(c);
    drawSessions(c);
    drawPick(c);
    focusHeading(c, "tp-pick-title");
    return;
  }
  if (target.closest("[data-tp-hold]")) {
    void hold(c);
    return;
  }
  if (target.closest("[data-tp-empty-basket]")) {
    void emptyAll(c);
    return;
  }
  if (target.closest("[data-tp-release]")) {
    askRelease(c, true);
    return;
  }
  if (target.closest("[data-tp-release-keep]")) {
    askRelease(c, false);
    $(c, "[data-tp-release]")?.focus();
    return;
  }
  if (target.closest("[data-tp-release-confirm]")) {
    void release(c);
    return;
  }
  if (target.closest("[data-tp-change]")) {
    show(c, "pick");
    drawSessions(c);
    drawPick(c);
    focusHeading(c, "tp-pick-title");
  }
}

/** Another tab changed the basket: draw it again, unless this one is busy. */
function onStorage(c: Checkout, e: StorageEvent) {
  if (
    !live(c) ||
    e.key !== `odeon.basket.${c.data.eventId.toLowerCase()}` ||
    isBusy(c.holdButton) ||
    isBusy(c.payButton)
  )
    return;
  c.basket = readBasket(c.data.eventId);
  if (!c.basket.order && c.held) {
    dropHold(c);
    return;
  }
  if ((c.basket.code ?? "").toUpperCase() !== (c.check?.code ?? "").toUpperCase()) {
    void restoreCode(c);
  }
  if (c.pick.hidden === false) {
    drawSessions(c);
    drawUnlocked(c);
    drawPick(c);
  }
}

export function listen(c: Checkout) {
  const { doc, signal } = c;
  doc.addEventListener("input", (e) => onInput(c, e), { signal });
  doc.addEventListener(
    "change",
    (e) => {
      if (live(c) && (e.target as Element).closest("[data-tp-form]")) applyConditions(c);
    },
    { signal },
  );
  doc.addEventListener("click", (e) => onClick(c, e), { signal });
  c.form.addEventListener("submit", (e) => void pay(c, e), { signal });
  $(c, "[data-tp-code-form]")?.addEventListener("submit", (e) => void applyCode(c, e), { signal });
  $(c, "[data-tp-code-remove]")?.addEventListener("click", () => void removeCode(c), { signal });
  if (c.codeBox) c.codeBox.hidden = false;
  doc.defaultView?.addEventListener("storage", (e) => onStorage(c, e), { signal });
}
