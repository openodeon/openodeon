/**
 * `countdown@1` in the app (`CountdownBlockView`, `CountdownTicketsBlocks.swift`): the time left
 * until the edition window starts (midnight of `event.startsOn` in the edition's time zone, when
 * the event has a window, which a venue never has) or until the organizer's instant (`at`).
 * Nothing once the target has passed, or without one.
 *
 * - `blocks`: a card in the theme's surface: the heading, a raised tile per unit (days, hours,
 *   minutes, seconds) with its number large in the primary colour and its unit under it, the text.
 * - `inline`: one row on a wash of the primary: a clock, then the heading, the time left in words
 *   (`7 days 12 hours 0 minutes 0 seconds`, days and hours only when there are some) and the text.
 *
 * The figures are those of `ctx.now`. The frame's runtime (`client/countdown.ts`) then keeps them
 * current second by second through the `data-odeon-countdown…` hooks, as the app's clock does.
 */
import { countdownBlock, msg, type MessageDescriptor } from "@openodeon/schema";
import type { AppContext } from "../contract.ts";
import { defineAppBlock } from "../contract.ts";
import { TEXT_STYLES, type TextStyle, type TextWeight } from "../tokens.ts";
import { alpha } from "../css.ts";
import { Svg, sp, text } from "../ui.tsx";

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

const UNITS = ["days", "hours", "minutes", "seconds"] as const;
type Unit = (typeof UNITS)[number];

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
  // The raised surface, or the background when the palette's raised surface is its surface.
  const { surface, surfaceRaised } = ctx.tokens.colors;
  const flat = surface.toLowerCase() === surfaceRaised.toLowerCase();
  return (
    <div class={`oa-countdown-tiles${flat ? " oa-countdown-tiles-flat" : ""}`}>
      <p class="oa-countdown-tiles-heading">{heading}</p>
      <div class="oa-countdown-units" role="timer">
        {UNITS.map((unit) => (
          <span class="oa-countdown-unit" data-odeon-countdown-unit={unit}>
            <b class="oa-countdown-value" data-odeon-countdown-value data-odeon-countdown-pad="2">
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
      </div>
      {body ? <p class="oa-countdown-tiles-text">{body}</p> : null}
    </div>
  );
}

/**
 * The time left in words (`short`): each unit as its counted phrase, days and hours only when
 * there are some. Every unit is written, the ones left out hidden, so the runtime can bring one
 * back: its number and its unit are the cells the runtime writes.
 */
function Short({ ctx, parts }: { ctx: AppContext; parts: Parts }) {
  return (
    <p class="oa-countdown-short" role="timer">
      {UNITS.map((unit: Unit, i) => {
        const count = parts[unit];
        const label = (
          <span
            data-odeon-countdown-label
            {...pluralForms(ctx, (n) => unitLabel(ctx, messages[unit], n))}
          >
            {unitLabel(ctx, messages[unit], count)}
          </span>
        );
        const value = <span data-odeon-countdown-value>{String(count)}</span>;
        // Most languages put the number first; one that does not keeps its order.
        const numberFirst = /^\s*\p{Nd}/u.test(ctx.t(messages[unit], { count }));
        return (
          <>
            <span
              data-odeon-countdown-unit={unit}
              data-odeon-countdown-zero={i < 2 ? "hide" : undefined}
              hidden={i < 2 && count === 0}
            >
              {numberFirst ? value : label} {numberFirst ? label : value}
            </span>{" "}
          </>
        );
      })}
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
    <div class="oa-countdown-inline">
      <span class="oa-countdown-clock">
        <Svg>
          <circle cx="12" cy="12" r="9.5" />
          <path d="M12 7v5l3.2 2" />
        </Svg>
      </span>
      <div class="oa-countdown-texts">
        <p class="oa-countdown-inline-heading">{heading}</p>
        <Short ctx={ctx} parts={parts} />
        {body ? <p class="oa-countdown-inline-text">{body}</p> : null}
      </div>
    </div>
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

const css = `
/* A text reads in its own direction, aligned as the screen is (as a SwiftUI Text). */
.oa-countdown :is(.oa-countdown-tiles-heading,.oa-countdown-tiles-text,.oa-countdown-inline-heading,.oa-countdown-inline-text){unicode-bidi:plaintext;text-align:match-parent}
.oa-countdown{padding-inline:var(--inset)}
.oa-countdown-tiles{display:flex;flex-direction:column;gap:12px;padding:round(${sp(16)},1px);border-radius:var(--radius);background:var(--surface)}
.oa-countdown-tiles-heading{${tight("headline")};color:var(--text);padding-inline-start:2px}
.oa-countdown-tiles-text{${tight("subheadline")};color:var(--muted);padding-inline-start:2px}
.oa-countdown-units{display:flex;gap:8px}
.oa-countdown-unit{display:flex;flex-direction:column;align-items:center;flex:1;min-inline-size:0;padding-block:14px;border-radius:var(--radius-small);background:var(--surface-raised)}
.oa-countdown-tiles-flat .oa-countdown-unit{background:var(--bg)}
.oa-countdown-value{font-family:var(--font-display);font-size:28px;line-height:36px;font-weight:700;letter-spacing:-.01em;font-variant-numeric:tabular-nums;white-space:nowrap;color:var(--primary-text)}
.oa-countdown-label{${tight("caption", "semibold")};white-space:nowrap;color:var(--muted)}
.oa-countdown-inline{display:flex;align-items:center;gap:10px;padding:12px 18px;border-radius:min(calc(var(--radius-small) + 6px),26px);background:${alpha("var(--primary-text)", 12)}}
.oa-dark .oa-countdown-inline{background:${alpha("var(--primary-text)", 26)}}
.oa-countdown-clock{display:grid;place-items:center;inline-size:20px;block-size:20px;flex:none;font-size:19px;stroke-width:2.2;color:var(--primary-text)}
.oa-countdown-texts{display:flex;flex-direction:column;flex:1;min-inline-size:0}
.oa-countdown-inline-heading{${tight("caption")};color:var(--muted)}
.oa-countdown-short{${tight("subheadline", "semibold")};font-variant-numeric:tabular-nums;color:var(--primary-text)}
.oa-countdown-inline-text{${tight("caption")};color:var(--muted)}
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
        {variant === "inline" ? (
          <Inline ctx={ctx} parts={parts} heading={heading} body={props.text} />
        ) : (
          <Tiles ctx={ctx} parts={parts} heading={heading} body={props.text} />
        )}
      </div>
    );
  },
});
