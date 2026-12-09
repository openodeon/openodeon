/**
 * `countdown@1`: the time left until the edition starts (the first instant of `event.startsOn` in
 * the edition's time zone) or until an instant of the organizer's choice (`at`).
 *
 * The server renders the target and the static text only: the heading, the text and the date,
 * which is what a visitor without JavaScript reads. Nothing in the markup depends on the minute,
 * so a cached page is never wrong. The clock is `hidden` with empty cells; the client runtime
 * fills them, shows it and keeps it moving, from `data-odeon-countdown` (the target, an ISO
 * instant) on the block's root. Each unit's label carries its plural forms (`data-one`,
 * `data-other`, ...: the categories of `Intl.PluralRules` in the page's locale). The README's DOM
 * contract has the row.
 *
 * The block renders nothing once the target has passed, and without a target (an edition without
 * dates, as a venue's is, or a `custom` countdown without `at`). `blocks` stacks large digits over
 * the text, `inline` sets everything on one row.
 */
import { countdownBlock, msg, type MessageDescriptor } from "@openodeon/schema";
import type { RenderContext } from "../types.ts";
import { defineBlockRenderer } from "./contract.ts";
import { countdownCss } from "./countdown.css.ts";
import { BlockHeading, cx, Time } from "./helpers.tsx";

const UNITS = [
  ["days", msg("site.block.countdown.days", "{count, plural, one {day} other {days}}")],
  ["hours", msg("site.block.countdown.hours", "{count, plural, one {hour} other {hours}}")],
  ["minutes", msg("site.block.countdown.minutes", "{count, plural, one {minute} other {minutes}}")],
] as const;

const HOUR = 3_600_000;

/**
 * The first instant the clock of the edition's time zone shows `date` (`YYYY-MM-DD`), to the
 * second: local midnight, or the instant after a clock change that skips it.
 */
function dayStart(ctx: RenderContext, date: string): number | null {
  const utc = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(utc)) return null;
  const at = (seconds: number) => ctx.format.dayKey(new Date(seconds * 1000).toISOString());
  // Zones run from UTC-12 to UTC+14, so local midnight is inside these bounds.
  let before = (utc - 15 * HOUR) / 1000;
  let from = (utc + 13 * HOUR) / 1000;
  while (from - before > 1) {
    const middle = Math.floor((before + from) / 2);
    if (at(middle) >= date) from = middle;
    else before = middle;
  }
  return from * 1000;
}

/** A unit's label in each plural form of the locale, as `data-*` attributes for the runtime. */
function pluralForms(ctx: RenderContext, label: MessageDescriptor): Record<string, string> {
  let rules: Intl.PluralRules;
  try {
    rules = new Intl.PluralRules(ctx.locale);
  } catch {
    rules = new Intl.PluralRules("en");
  }
  const forms: Record<string, string> = {};
  const wanted = rules.resolvedOptions().pluralCategories.length;
  // Days, hours and minutes are whole numbers: a form only fractions or millions take is not one.
  for (let n = 0; n <= 200 && Object.keys(forms).length < wanted; n++) {
    forms[`data-${rules.select(n)}`] ??= ctx.t(label, { count: n });
  }
  return forms;
}

export default defineBlockRenderer({
  definition: countdownBlock,
  css: countdownCss,
  render: ({ ctx, props, variant }) => {
    const custom = props.to === "custom";
    const target = custom
      ? props.at
        ? Date.parse(props.at)
        : null
      : ctx.event.startsOn
        ? dayStart(ctx, ctx.event.startsOn)
        : null;
    if (target === null || Number.isNaN(target) || target <= ctx.now.getTime()) return null;
    const instant = new Date(target).toISOString().replace(".000Z", "Z");
    return (
      <section class={cx("band countdown", `countdown-${variant}`)} data-odeon-countdown={instant}>
        <div class="wrap countdown-row">
          <BlockHeading text={props.heading} class="countdown-heading" />
          <div class="countdown-clock" role="timer" data-odeon-countdown-clock hidden>
            {UNITS.map(([unit, label]) => (
              <span class="countdown-unit" data-odeon-countdown-unit={unit}>
                <b data-odeon-countdown-value />{" "}
                <small data-odeon-countdown-label {...pluralForms(ctx, label)} />
              </span>
            ))}
          </div>
          {props.text ? <p class="countdown-text">{props.text}</p> : null}
          <p class="countdown-date">
            <Time ctx={ctx} instant={instant} format="date" />
            {custom ? (
              <>
                {" · "}
                <Time ctx={ctx} instant={instant} format="time" />
              </>
            ) : null}
          </p>
        </div>
      </section>
    );
  },
});
