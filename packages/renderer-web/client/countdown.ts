/**
 * Countdown. The block renders its target (`data-odeon-countdown`, an ISO instant) and a clock
 * that is `hidden` with empty cells, so a cached page is never wrong. The runtime writes the days,
 * hours and minutes left, picks each unit's label among the plural forms the label carries
 * (`data-one`, `data-other`, ...) with `Intl.PluralRules` in the page's locale, shows the clock
 * and keeps it current, minute by minute. Once the target has passed it hides the block, as the
 * server renders none from then on. Without JavaScript the block's heading, text and date stand.
 */
import { all, documentOf, once, type Root } from "./dom.ts";
import {
  COUNTDOWN,
  COUNTDOWN_ATTR,
  COUNTDOWN_CLOCK,
  COUNTDOWN_LABEL,
  COUNTDOWN_UNIT_ATTR,
  COUNTDOWN_VALUE,
  LOCALE_ATTR,
} from "./hooks.ts";

export interface CountdownParts {
  days: number;
  hours: number;
  minutes: number;
  over: boolean;
}

const MINUTE = 60_000;

/**
 * Days, hours and minutes until `target`, a started minute counting as one: without a seconds
 * cell, the last minute reads "1 minute" and not three zeros. All zero once it has passed.
 */
export function countdownParts(targetMs: number, nowMs: number): CountdownParts {
  const left = Math.max(0, targetMs - nowMs);
  const minutes = Math.ceil(left / MINUTE);
  return {
    days: Math.floor(minutes / 1440),
    hours: Math.floor((minutes % 1440) / 60),
    minutes: minutes % 60,
    over: left === 0,
  };
}

function plural(doc: Document): Intl.PluralRules | null {
  const html = doc.documentElement;
  try {
    return new Intl.PluralRules(html.getAttribute(LOCALE_ATTR) ?? html.lang);
  } catch {
    return null;
  }
}

const write = (el: Element | null, text: string | undefined) => {
  if (el && text !== undefined && el.textContent !== text) el.textContent = text;
};

/** Writes every countdown. The milliseconds until one of them changes, a minute at most. */
function tick(doc: Document, now: number): number {
  let next = MINUTE;
  let rules: Intl.PluralRules | null | undefined;
  for (const el of all(doc, COUNTDOWN)) {
    const target = Date.parse(el.getAttribute(COUNTDOWN_ATTR) ?? "");
    if (Number.isNaN(target)) continue;
    const parts = countdownParts(target, now);
    el.hidden = parts.over;
    if (parts.over) continue;
    next = Math.min(next, (target - now) % MINUTE || MINUTE);
    for (const cell of all(el, `[${COUNTDOWN_UNIT_ATTR}]`)) {
      const unit = cell.getAttribute(COUNTDOWN_UNIT_ATTR);
      if (unit !== "days" && unit !== "hours" && unit !== "minutes") continue;
      const n = parts[unit];
      write(cell.querySelector(COUNTDOWN_VALUE), String(n));
      const label = cell.querySelector<HTMLElement>(COUNTDOWN_LABEL);
      if (!label) continue;
      rules ??= plural(doc);
      write(label, label.dataset[rules?.select(n) ?? "other"] ?? label.dataset.other);
    }
    const clock = el.querySelector<HTMLElement>(COUNTDOWN_CLOCK);
    if (clock) clock.hidden = false;
  }
  return next;
}

export function enhance(root: Root, now: () => number = Date.now): void {
  const doc = documentOf(root);
  if (!doc.querySelector(COUNTDOWN)) return;
  const next = tick(doc, now());
  // One clock per document. It finds the countdowns afresh each time, when a minute of the
  // nearest target is used up, which is also when a target passes.
  if (!once("countdown", doc)) return;
  const wait = (ms: number) => {
    setTimeout(() => wait(tick(doc, now())), ms);
  };
  wait(next);
}
