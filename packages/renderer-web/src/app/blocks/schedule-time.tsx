/**
 * A schedule's times and days as the iPhone app writes them (`EventTime`,
 * `apps/ios/Sources/DataLayer/EventTime.swift`), in the edition's time zone and the screen's locale,
 * whether a session is on or over at an instant, and the label of its state.
 */
import type { SessionItem } from "@openodeon/schema";
import { sessionDay } from "../../time.ts";
import type { AppContext } from "../contract.ts";
import { appMessages } from "../messages.ts";

const MINUTE = 60_000;

/** An instant of a session, or NaN when it has none or it does not parse. */
export const instant = (value: string | undefined): number =>
  value ? Date.parse(value) : Number.NaN;

/** A session's length in minutes; 0 without a start and a later end (`EventTime.minutes`). */
export function sessionMinutes(s: SessionItem): number {
  const [a, b] = [instant(s.startsAt), instant(s.endsAt)];
  return b > a ? Math.floor((b - a) / MINUTE) : 0;
}

/** In progress at `now` (`EventTime.isOn`). A cancelled or postponed session never is. */
export function isOn(s: SessionItem, now: number): boolean {
  if (s.cancelledAt || s.postponedAt) return false;
  const [a, b] = [instant(s.startsAt), instant(s.endsAt)];
  return a <= now && now < b;
}

/** Ended by `now` (`EventTime.isOver`). A session without an end is never over. */
export function isOver(s: SessionItem, now: number): boolean {
  return instant(s.endsAt) <= now;
}

export interface ScheduleTimes {
  /** The festival day of a session: from its start, else its `day`. */
  dayOf(s: SessionItem): string | undefined;
  /** The current festival day. */
  today: string;
  /** `9:00 PM`, `21:00`. */
  time(at: number): string;
  /** `9:00 – 10:30 PM`; the start alone without a later end. */
  range(start: number, end: number): string;
  /** A festival day as a heading: `Friday, July 9`. */
  dayLabel(day: string): string;
  /** `Fri`: a day of the day picker. */
  weekday(day: string): string;
  /** `Jul 11`: under the weekday in the day picker. */
  monthDay(day: string): string;
  /** `4 PM`, `16 Uhr`: an hour of a timetable's ruler. */
  hour(at: number): string;
  /** `45 min`, `1 hr 15 min`; undefined without a length. */
  length(minutes: number): string | undefined;
  /** The time zone's name: `Central European Time`. */
  zoneName: string;
}

function safeLocale(locale: string): string {
  try {
    return Intl.getCanonicalLocales(locale)[0] ?? "en";
  } catch {
    return "en";
  }
}

export function scheduleTimes(ctx: AppContext): ScheduleTimes {
  const tag = safeLocale(ctx.locale);
  const { timeZone } = ctx;
  const time = new Intl.DateTimeFormat(tag, { timeZone, hour: "numeric", minute: "2-digit" });
  const hour = new Intl.DateTimeFormat(tag, { timeZone, hour: "numeric" });
  const weekday = new Intl.DateTimeFormat(tag, { timeZone: "UTC", weekday: "short" });
  const monthDay = new Intl.DateTimeFormat(tag, {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
  });
  const zone = new Intl.DateTimeFormat(tag, { timeZone, timeZoneName: "longGeneric" });
  const unit = (name: "hour" | "minute") =>
    new Intl.NumberFormat(tag, { style: "unit", unit: name, unitDisplay: "short" });
  const [hours, minutes] = [unit("hour"), unit("minute")];
  const noon = (day: string) => new Date(`${day}T12:00:00Z`);
  const valid = (day: string) => !Number.isNaN(noon(day).getTime());
  return {
    dayOf: (s) => sessionDay(ctx.format, s),
    today: ctx.format.festivalDay(ctx.now.getTime()),
    time: (at) => time.format(at),
    range(start, end) {
      if (!(end > start)) return time.format(start);
      // Over midnight the two times stand without their dates.
      const day = (at: number) => ctx.format.dayKey(new Date(at).toISOString());
      return day(start) === day(end)
        ? time.formatRange(start, end)
        : `${time.format(start)} – ${time.format(end)}`;
    },
    dayLabel: (day) => (valid(day) ? ctx.format.dateLabel(day) : day),
    weekday(day) {
      if (!valid(day)) return day;
      const [first = "", ...rest] = weekday.format(noon(day));
      return first.toLocaleUpperCase(tag) + rest.join("");
    },
    monthDay: (day) => (valid(day) ? monthDay.format(noon(day)) : day),
    hour: (at) => hour.format(at),
    length(total) {
      if (!(total > 0)) return undefined;
      const [h, m] = [Math.floor(total / 60), total % 60];
      return [h > 0 ? hours.format(h) : "", m > 0 ? minutes.format(m) : ""]
        .filter(Boolean)
        .join(" ");
    },
    zoneName: zone.formatToParts(ctx.now).find((p) => p.type === "timeZoneName")?.value ?? timeZone,
  };
}

/**
 * The label of a session's state (`EventTime.status`): cancelled, else postponed, else sold out,
 * else few tickets left; undefined for none.
 */
export function statusLabel(
  ctx: Pick<AppContext, "t">,
  s: SessionItem,
): { text: string; selling: boolean } | undefined {
  if (s.cancelledAt) return { text: ctx.t(appMessages.sessionCancelled), selling: false };
  if (s.postponedAt) return { text: ctx.t(appMessages.sessionPostponed), selling: false };
  if (s.availability === "soldOut")
    return { text: ctx.t(appMessages.sessionSoldOut), selling: true };
  if (s.availability === "fewLeft")
    return { text: ctx.t(appMessages.sessionFewLeft), selling: true };
  return undefined;
}
