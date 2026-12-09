/**
 * The code in use: checking one (`POST {api}/codes/check`), what it does said beside the field,
 * and the types it unlocks and the prices it lowers drawn while picking.
 */
import { keepLines, readBasket } from "../basket.ts";
import type { CodeCheck, UnlockedType } from "../code.ts";
import { CallError, dateTime, fieldError, fill, money } from "../ui.ts";
import { postCodeCheck } from "./api.ts";
import { drawPick, drawSessions, drawUnlocked } from "./pick.ts";
import { $, amount, needsCode, save, type Checkout } from "./state.ts";

export const codeWrapper = (c: Checkout) => {
  // A message at the field shows it: the disclosure opens.
  $<HTMLDetailsElement>(c, "[data-tp-code-details]")?.setAttribute("open", "");
  return c.codeInput?.closest<HTMLElement>(".form-field") ?? null;
};

/** What the code does, in a sentence or two. */
function effectText(c: Checkout, check: CodeCheck): string {
  const { data, s } = c;
  if (!check.effect) return "";
  const value = check.value ?? 0;
  const effect =
    check.effect === "percent"
      ? fill(s.codePercent!, { value: new Intl.NumberFormat(data.locale).format(value) })
      : check.effect === "subtract"
        ? fill(s.codeSubtract!, { amount: money(data.locale, value, data.currency) })
        : check.effect === "set"
          ? fill(s.codeSet!, { amount: amount(c, value) })
          : s.codeNone!;
  return [
    effect,
    check.maxPerOrder ? fill(s.codeMaxPerOrder!, { count: check.maxPerOrder }) : "",
    check.validUntil
      ? fill(s.codeValidUntil!, { date: dateTime(data.locale, data.timeZone, check.validUntil) })
      : "",
  ]
    .filter(Boolean)
    .join(" ");
}

function drawCode(c: Checkout) {
  const { check } = c;
  const applied = $(c, "[data-tp-code-applied]");
  const name = $(c, "[data-tp-code-name]");
  const effect = $(c, "[data-tp-code-effect]");
  if (!applied || !name || !effect) return;
  applied.hidden = !check?.code;
  // One code at a time: the field shows again once it is removed.
  const entry = $(c, "[data-tp-code-details]");
  if (entry) entry.hidden = Boolean(check?.code);
  name.textContent = check?.code ? fill(c.s.codeApplied!, { code: check.code }) : "";
  effect.textContent = check?.code ? effectText(c, check) : "";
}

/** Puts a check in use: its unlocked types join the page's, its prices show. */
export function useCheck(c: Checkout, next: CodeCheck | null) {
  c.check = next?.valid ? next : null;
  c.unlocked = new Map(
    (c.check?.unlocked ?? []).map((u: UnlockedType) => [
      u.id,
      {
        name: u.name,
        scope: u.scope,
        price: u.price,
        ...(u.maxPerOrder ? { max: u.maxPerOrder } : {}),
        ...(u.personalized ? { personalized: true } : {}),
        ...(u.days?.length ? { days: u.days } : {}),
      },
    ]),
  );
  drawCode(c);
  drawSessions(c);
  drawUnlocked(c);
  drawPick(c);
}

/** The code leaves the basket, with the lines it alone sold. */
export function dropCode(c: Checkout) {
  c.basket = keepLines(readBasket(c.data.eventId), (id) => !needsCode(c, id));
  delete c.basket.code;
  save(c);
  useCheck(c, null);
}

/** Checks a code: its answer, or null with the reason said at the field. */
export async function checkCode(c: Checkout, code: string): Promise<CodeCheck | null> {
  const { s } = c;
  const wrapper = codeWrapper(c);
  try {
    const answer = await postCodeCheck(c, code);
    if (answer.valid) {
      fieldError(wrapper, null);
      return answer;
    }
    fieldError(wrapper, s.codeInvalid!);
  } catch (e) {
    if (!(e instanceof CallError)) throw e;
    fieldError(
      wrapper,
      e.code === "rate_limited"
        ? fill(s.codeRate!, { minutes: Math.max(1, Math.ceil((e.retryAfter ?? 60) / 60)) })
        : e.status === 0
          ? s.offline!
          : e.code === "sales_closed" || e.code === "product_disabled"
            ? s.salesClosed!
            : s.failed!,
    );
  }
  return null;
}

/**
 * The basket's code, checked again (a page that loads, another tab that changed it). One that
 * no longer applies leaves, unless the held order took it: a single-use code it holds answers
 * as used, and the order keeps it.
 */
export async function restoreCode(c: Checkout) {
  const code = c.basket.code;
  if (!code) {
    if (c.check) useCheck(c, null);
    return;
  }
  const answer = await checkCode(c, code);
  if (answer) {
    useCheck(c, answer);
    if (answer.code && answer.code !== c.basket.code) {
      c.basket = { ...readBasket(c.data.eventId), code: answer.code };
      save(c);
    }
    return;
  }
  if (c.basket.order?.code?.toUpperCase() === code.toUpperCase()) {
    fieldError(codeWrapper(c), null);
    useCheck(c, { valid: true, code: code.toUpperCase(), prices: [], unlocked: [] });
    return;
  }
  if (c.codeInput) c.codeInput.value = code;
  dropCode(c);
}
