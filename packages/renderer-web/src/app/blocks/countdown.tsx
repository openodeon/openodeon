/**
 * `countdown@1` in the app (`CountdownBlockView`, `CountdownTicketsBlocks.swift`): the time left
 * until the edition window starts (midnight of `event.startsOn` in the edition's time zone, when
 * the event has a window, which a venue never has) or until the organizer's instant (`at`).
 * Nothing once the target has passed, or without one.
 *
 * - `blocks`: the heading, a tile per unit with large digits, and the text, on a gradient of the
 *   primary and accent colours.
 * - `inline`: a clock on a disc, then the heading, the time left and the text, on one card.
 *
 * The figures are those of `ctx.now`, as the app draws them: days, hours, minutes and seconds.
 * The frame's runtime (`client/countdown.ts`) then keeps the days, hours and minutes current
 * through the `data-odeon-countdown…` hooks, a started minute counting as one. It drives no
 * seconds, so what shows them (`oa-countdown-still`) leaves once the runtime has run, and what
 * only the runtime keeps right (`oa-countdown-moving`) shows from then on. The runtime says it has
 * run by unhiding the first `[data-odeon-countdown-clock]`, an empty marker here.
 */
import { countdownBlock, msg, type MessageDescriptor } from "@openodeon/schema";
import type { AppContext } from "../contract.ts";
import { defineAppBlock } from "../contract.ts";
import { TEXT_STYLES, type TextStyle, type TextWeight } from "../tokens.ts";
import { Card, Svg, sp, text } from "../ui.tsx";

const messages = {
  startsIn: msg("app.default.startsIn", "Starts in"),
  days: msg("app.countdown.days", "{count, plural, one {# day} other {# days}}"),
  hours: msg("app.countdown.hours", "{count, plural, one {# hour} other {# hours}}"),
  minutes: msg("app.countdown.minutes", "{count, plural, one {# minute} other {# minutes}}"),
  seconds: msg("app.countdown.seconds", "{count, plural, one {# second} other {# seconds}}"),
};

const HOUR = 3_600_000;

interface Parts {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
}

/** The whole seconds left as parts (`Parts.between`). Null once the target has passed. */
function partsBetween(now: number, target: number): Parts | null {
  const s = Math.floor((target - now) / 1000);
  if (!(s > 0)) return null;
  return {
    days: Math.floor(s / 86_400),
    hours: Math.floor((s % 86_400) / 3600),
    minutes: Math.floor((s % 3600) / 60),
    seconds: s % 60,
  };
}

/**
 * The first instant of the edition window, as the core computes it (`MomentEvent::window`): the
 * first instant the clock of the edition's time zone shows `startsOn`. Null when the event has no
 * window: a venue, without both dates, or with an end before the start.
 */
function windowStart(ctx: AppContext): number | null {
  const { perpetual, startsOn, endsOn } = ctx.event;
  if (perpetual || !startsOn || !endsOn || endsOn < startsOn) return null;
  const utc = Date.parse(`${startsOn}T00:00:00Z`);
  if (Number.isNaN(utc)) return null;
  const at = (seconds: number) => ctx.format.dayKey(new Date(seconds * 1000).toISOString());
  // Zones run from UTC-12 to UTC+14, so local midnight is inside these bounds.
  let before = (utc - 15 * HOUR) / 1000;
  let from = (utc + 13 * HOUR) / 1000;
  while (from - before > 1) {
    const middle = Math.floor((before + from) / 2);
    if (at(middle) >= startsOn) from = middle;
    else before = middle;
  }
  return from * 1000;
}

function numberFormat(ctx: AppContext, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  try {
    return new Intl.NumberFormat(ctx.locale, options);
  } catch {
    return new Intl.NumberFormat("en", options);
  }
}

/** The plural categories whole numbers take in the locale, each with a number that takes it. */
function pluralSamples(ctx: AppContext): [category: string, n: number][] {
  let rules: Intl.PluralRules;
  try {
    rules = new Intl.PluralRules(ctx.locale);
  } catch {
    rules = new Intl.PluralRules("en");
  }
  const samples = new Map<string, number>();
  const wanted = rules.resolvedOptions().pluralCategories.length;
  for (let n = 0; n <= 200 && samples.size < wanted; n++) {
    const category = rules.select(n);
    if (!samples.has(category)) samples.set(category, n);
  }
  return [...samples];
}

/** A label in each plural form of the locale, as the `data-*` attributes the runtime picks from. */
function pluralForms(ctx: AppContext, label: (n: number) => string): Record<string, string> {
  return Object.fromEntries(
    pluralSamples(ctx).map(([category, n]) => [`data-${category}`, label(n)]),
  );
}

/**
 * The unit of a phrase that carries its number (`5 days` to `days`), in the locale's plural form
 * (`unitLabel`).
 */
function unitLabel(ctx: AppContext, message: MessageDescriptor, count: number): string {
  const phrase = ctx.t(message, { count });
  for (const number of [numberFormat(ctx, {}).format(count), String(count)]) {
    const i = phrase.indexOf(number);
    if (i >= 0) return (phrase.slice(0, i) + phrase.slice(i + number.length)).trim();
  }
  return phrase;
}

/** The marker the runtime unhides once it has written the figures. */
function Running() {
  return <span class="oa-countdown-running" data-odeon-countdown-clock hidden />;
}

function Tiles({
  ctx,
  parts,
  heading,
  body,
}: {
  ctx: AppContext;
  parts: Parts;
  heading: string;
  body: string | undefined;
}) {
  const digits = numberFormat(ctx, { minimumIntegerDigits: 2, useGrouping: false });
  const driven = ["days", "hours", "minutes"] as const;
  return (
    <div class="oa-countdown-tiles">
      <p class="oa-countdown-tiles-heading">{heading}</p>
      <div class="oa-countdown-units" role="timer">
        {driven.map((unit) => (
          <span class="oa-countdown-unit" data-odeon-countdown-unit={unit}>
            <b class="oa-countdown-value" data-odeon-countdown-value>
              {digits.format(parts[unit])}
            </b>
            <small
              class="oa-countdown-label"
              data-odeon-countdown-label
              {...pluralForms(ctx, (n) => unitLabel(ctx, messages[unit], n))}
            >
              {unitLabel(ctx, messages[unit], parts[unit])}
            </small>
          </span>
        ))}
        <span class="oa-countdown-unit oa-countdown-still">
          <b class="oa-countdown-value">{digits.format(parts.seconds)}</b>
          <small class="oa-countdown-label">
            {unitLabel(ctx, messages.seconds, parts.seconds)}
          </small>
        </span>
      </div>
      {body ? <p class="oa-countdown-tiles-text">{body}</p> : null}
    </div>
  );
}

const SHORT_UNITS = { days: "day", hours: "hour", minutes: "minute" } as const;
type ShortUnit = keyof typeof SHORT_UNITS;

/** What separates the units of a duration in the locale: `, ` in `6 days, 5 hr`. */
function unitSeparator(ctx: AppContext): string {
  try {
    const parts = new Intl.ListFormat(ctx.locale, { type: "unit", style: "short" }).formatToParts([
      "a",
      "b",
      "c",
    ]);
    return parts.find((p) => p.type === "literal")?.value ?? ", ";
  } catch {
    return ", ";
  }
}

/**
 * The time left on one line (`short`): `107 days, 5 hr, 18 min` in the locale, units at zero left
 * out, or `05:18:07` within the last day. Beside it, hidden until the runtime runs, the same
 * units as cells the runtime writes: each a number and its abbreviated unit.
 */
function Short({ ctx, parts }: { ctx: AppContext; parts: Parts }) {
  const format = (unit: ShortUnit) =>
    numberFormat(ctx, { style: "unit", unit: SHORT_UNITS[unit], unitDisplay: "short" });
  const separator = unitSeparator(ctx);
  const two = (n: number) => String(n).padStart(2, "0");
  const units: ShortUnit[] = parts.days > 0 ? ["days", "hours", "minutes"] : ["hours", "minutes"];
  const still =
    parts.days > 0
      ? units
          .filter((unit) => parts[unit] > 0)
          .map((unit) => format(unit).format(parts[unit]))
          .join(separator)
      : `${two(parts.hours)}:${two(parts.minutes)}:${two(parts.seconds)}`;
  const unitOf = (unit: ShortUnit, n: number) =>
    format(unit)
      .formatToParts(n)
      .find((p) => p.type === "unit")?.value ?? "";
  return (
    <p class="oa-countdown-short" role="timer">
      <span class="oa-countdown-still">{still}</span>
      <span class="oa-countdown-moving">
        {units.map((unit, i) => {
          const shown = format(unit).formatToParts(parts[unit]);
          const first = shown.findIndex((p) => p.type !== "unit" && p.type !== "literal");
          return (
            <>
              {i > 0 ? separator : null}
              <span data-odeon-countdown-unit={unit}>
                {shown.map((p, at) =>
                  p.type === "unit" ? (
                    <span data-odeon-countdown-label {...pluralForms(ctx, (n) => unitOf(unit, n))}>
                      {p.value}
                    </span>
                  ) : p.type === "literal" ? (
                    p.value
                  ) : at === first ? (
                    <span data-odeon-countdown-value>{String(parts[unit])}</span>
                  ) : null,
                )}
              </span>
            </>
          );
        })}
      </span>
    </p>
  );
}

function Inline({
  ctx,
  parts,
  heading,
  body,
}: {
  ctx: AppContext;
  parts: Parts;
  heading: string;
  body: string | undefined;
}) {
  return (
    <Card class="oa-countdown-inline">
      <span class="oa-countdown-disc">
        <Svg>
          <circle cx="12" cy="12" r="11" fill="currentColor" stroke="none" />
          <path d="M12 6.5V12l3.5 2" stroke="var(--primary)" />
        </Svg>
      </span>
      <div class="oa-countdown-texts">
        <p class="oa-countdown-inline-heading">{heading}</p>
        <Short ctx={ctx} parts={parts} />
        {body ? <p class="oa-countdown-inline-text">{body}</p> : null}
      </div>
    </Card>
  );
}

/**
 * A text style in a box as tall as the app's: SwiftUI gives a line of text the font's own height
 * (1.1934 of its size) and keeps the style's leading between lines only, so the box is trimmed by
 * the difference, half above and half below.
 */
function trim(style: TextStyle): number {
  const [size, line] = TEXT_STYLES[style];
  return Math.round(((size * 1.1934 - line) / 2) * 100) / 100;
}
function tight(style: TextStyle, weight?: TextWeight): string {
  return `${text(style, weight)};margin-block:${trim(style)}px`;
}

const live = ".oa-countdown:has(.oa-countdown-running:not([hidden]))";
const css = `
/* A text reads in its own direction, aligned as the screen is (as a SwiftUI Text). */
.oa-countdown :is(.oa-countdown-tiles-heading,.oa-countdown-tiles-text,.oa-countdown-inline-heading,.oa-countdown-inline-text){unicode-bidi:plaintext;text-align:match-parent}
.oa-countdown{padding-inline:var(--inset)}
.oa-countdown-running,.oa-countdown-moving{display:none}
${live} .oa-countdown-still{display:none}
${live} .oa-countdown-moving{display:inline}
.oa-countdown-tiles{display:flex;flex-direction:column;gap:${sp(14)};padding:calc(${sp(14)} + 4px);border-radius:var(--radius);color:var(--on-primary);background:linear-gradient(to bottom right,var(--primary),var(--accent))}
.oa-countdown-tiles-heading{${tight("headline")};opacity:.92}
.oa-countdown-tiles-text{${tight("subheadline")};opacity:.9}
.oa-countdown-units{display:flex;gap:8px}
.oa-countdown-unit{display:flex;flex-direction:column;align-items:center;gap:2px;flex:1;min-inline-size:0;padding-block:10px;border-radius:max(4px,var(--radius-small));background:rgb(255 255 255/.16)}
.oa-countdown-value{font-family:ui-rounded,'SF Pro Rounded',var(--font);font-size:32px;line-height:38px;font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap}
.oa-countdown-label{${text("caption2", "bold")};text-transform:uppercase;white-space:nowrap;opacity:.85}
.oa-countdown-inline{display:flex;align-items:center;gap:12px;padding:12px}
.oa-countdown-disc{display:grid;place-items:center;inline-size:40px;block-size:40px;flex:none;border-radius:50%;font-size:18px;color:var(--on-primary);background:var(--primary)}
.oa-countdown-texts{display:flex;flex-direction:column;gap:2px;flex:1;min-inline-size:0}
.oa-countdown-inline-heading{${tight("subheadline")};color:var(--muted)}
.oa-countdown-short{${tight("headline")};font-variant-numeric:tabular-nums;color:var(--text)}
.oa-countdown-inline-text{${tight("footnote")};color:var(--muted)}
`;

export default defineAppBlock({
  definition: countdownBlock,
  css,
  render: ({ ctx, props, variant }) => {
    const target =
      props.to === "custom" ? (props.at ? Date.parse(props.at) : null) : windowStart(ctx);
    if (target === null || Number.isNaN(target)) return null;
    const parts = partsBetween(ctx.now.getTime(), target);
    if (!parts) return null;
    const instant = new Date(target).toISOString().replace(".000Z", "Z");
    const heading = props.heading ?? ctx.t(messages.startsIn);
    return (
      <div class="oa-countdown" data-odeon-countdown={instant}>
        <Running />
        {variant === "inline" ? (
          <Inline ctx={ctx} parts={parts} heading={heading} body={props.text} />
        ) : (
          <Tiles ctx={ctx} parts={parts} heading={heading} body={props.text} />
        )}
      </div>
    );
  },
});
