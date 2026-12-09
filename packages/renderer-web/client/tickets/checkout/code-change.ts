/**
 * Adding, changing or removing the code. On a held order it holds the same lines again in place
 * of the held order, so it is one action for the buyer.
 */
import { codeText, readBasket } from "../basket.ts";
import type { CodeCheck } from "../code.ts";
import { busy, fieldError, fill, isBusy } from "../ui.ts";
import { giveUp } from "./api.ts";
import { checkCode, codeWrapper, dropCode, useCheck } from "./code-check.ts";
import { dropHold, hold } from "./hold.ts";
import { $, needsCode, save, type Checkout } from "./state.ts";

/** Whether a held order is on screen, which a code change holds again. */
const changesHold = (c: Checkout) => Boolean(c.held && c.basket.order && !c.details.hidden);

/**
 * Holds the held order's lines again with `code` (none: without one) in its place. Without a
 * code, the lines it alone sold leave; with none left, the hold is given up.
 */
async function rehold(
  c: Checkout,
  code: string | undefined,
  before: CodeCheck | null,
): Promise<boolean> {
  const { s } = c;
  const order = c.basket.order!;
  const lines = code ? order.lines : order.lines.filter((l) => !needsCode(c, l.ticketTypeId));
  c.basket = { ...readBasket(c.data.eventId) };
  if (code) c.basket.code = code;
  else delete c.basket.code;
  save(c);
  if (!lines.length) {
    // Not given up: it lapses by itself.
    await giveUp(c, order.token);
    dropCode(c);
    dropHold(c, s.codeOrderRemoved);
    return true;
  }
  busy(c.codeButton, true, s.codeUpdating);
  const done = await hold(
    c,
    lines,
    code ? fill(s.codeOrderUpdated!, { code }) : s.codeOrderRemoved,
  );
  busy(c.codeButton, false);
  if (done) {
    if (!code) dropCode(c);
    return true;
  }
  // Refused: the held order stays as it was, with its code.
  c.basket = { ...readBasket(c.data.eventId) };
  if (c.basket.order?.code) c.basket.code = c.basket.order.code;
  else delete c.basket.code;
  save(c);
  useCheck(c, before);
  return false;
}

export async function applyCode(c: Checkout, ev: Event) {
  const { s, say, codeInput, codeButton } = c;
  ev.preventDefault();
  if (isBusy(codeButton) || isBusy(c.holdButton) || isBusy(c.payButton) || !codeInput) return;
  say.clear();
  const code = codeText(codeInput.value);
  if (!code) {
    fieldError(codeWrapper(c), s.codeInvalid!);
    codeInput.focus();
    return;
  }
  busy(codeButton, true, s.codeChecking);
  const answer = await checkCode(c, code).finally(() => busy(codeButton, false));
  if (!answer) {
    codeInput.focus();
    return;
  }
  const text = answer.code ?? code;
  const before = c.check;
  useCheck(c, answer);
  codeInput.value = "";
  if (changesHold(c)) {
    await rehold(c, text, before);
    return;
  }
  c.basket = { ...readBasket(c.data.eventId), code: text };
  save(c);
  say.say(fill(s.codeApplied!, { code: text }));
}

export async function removeCode(c: Checkout) {
  if (isBusy(c.codeButton) || isBusy(c.holdButton) || isBusy(c.payButton)) return;
  c.say.clear();
  if (changesHold(c) && c.basket.order?.code) {
    await rehold(c, undefined, c.check);
  } else {
    dropCode(c);
    c.say.say(c.s.codeRemoved!);
  }
  $(c, "[data-tp-code-details]")?.setAttribute("open", "");
  c.codeInput?.focus();
}
