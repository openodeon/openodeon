/**
 * Session times in the edition's time zone (venue time), formatted with `Intl` for the page locale.
 */
import { festivalDay, monthOf, type SnapshotEvent } from "@openodeon/schema";

export interface TimeFormat {
  /** `YYYY-MM-DD` of an instant in the edition's time zone: the day a session belongs to. */
  dayKey(instant: string): string;
  /**
   * The festival day (`YYYY-MM-DD`) of an instant (`festivalDay` of the schema). With a
   * day that starts at 06:00, a set at 01:00 on Saturday belongs to Friday. Every grouping and
   * heading by day uses this, never `dayKey`.
   */
  festivalDay(instant: string | number): string;
  /** The day as a heading, e.g. "Friday 9 July", with its year when it is not `currentYear`'s. */
  dayLabel(instant: string): string;
  /**
   * A calendar date (`YYYY-MM-DD`, already a day in the edition's zone) as a heading, with its year
   * when it is not `currentYear`'s.
   */
  dateLabel(date: string): string;
  /**
   * Start and end as a localized range, e.g. "21:00–23:00". A session that ends on a later day
   * shows both times without dates ("23:00 – 01:00"): its day heading already names the start.
   */
  range(start: string, end: string): string;
  /** A time of day, e.g. "21:00". */
  time(instant: string): string;
  /** A full date, e.g. "1 March 2027": when an article was published. */
  date(instant: string): string;
  /**
   * A month (`YYYY-MM`) as a heading, e.g. "July", with its year when it is not `currentYear`'s
   * ("July 2028"), as `dateLabel` names a day's.
   */
  monthLabel(month: string): string;
}

/** A locale's canonical tag, or `en` when it is not a valid tag. */
export function safeLocale(locale: string): string {
  try {
    return Intl.getCanonicalLocales(locale)[0] ?? "en";
  } catch {
    return "en";
  }
}

/**
 * The festival day a session belongs to: that of its start, else its `day`. Undefined for a
 * session with neither, which belongs to no day. A start that does not parse counts as absent.
 */
export function sessionDay(
  format: TimeFormat,
  session: { startsAt?: string | undefined; day?: string | undefined },
): string | undefined {
  const start = session.startsAt ? Date.parse(session.startsAt) : Number.NaN;
  return Number.isNaN(start) ? session.day : format.festivalDay(start);
}

const HOUR = 3_600_000;

/**
 * The first instant the clock of the edition's time zone shows `date` (`YYYY-MM-DD`), to the
 * second: local midnight, or the instant after a clock change that skips it. Null for a date that
 * does not parse.
 */
export function dayStart(format: TimeFormat, date: string): number | null {
  const utc = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(utc)) return null;
  const at = (seconds: number) => format.dayKey(new Date(seconds * 1000).toISOString());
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

/**
 * The formats made so far, by locale and options. Making one costs far more than using it, and
 * every page of an event asks for the same eight.
 */
const formats = new Map<string, Intl.DateTimeFormat>();

function dateTimeFormat(tag: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const id = `${tag}\n${JSON.stringify(options)}`;
  let format = formats.get(id);
  if (!format) {
    // Locales and time zones are the install's events': few. The bound is for the unforeseen.
    if (formats.size >= 1000) formats.clear();
    format = new Intl.DateTimeFormat(tag, options);
    formats.set(id, format);
  }
  return format;
}

/**
 * `dayStartsAt` is the event's (`HH:MM`): when a festival day starts, midnight by default. With
 * `currentYear`, a day of another year is labelled with its year ("Friday 9 July 2027"); without
 * it, days never are (an edition's days need none).
 */
export function timeFormat(
  locale: string,
  timeZone: string,
  dayStartsAt = "00:00",
  currentYear?: number,
): TimeFormat {
  const tag = safeLocale(locale);
  const key = dateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const labels = (options: Intl.DateTimeFormatOptions) => {
    const plain = dateTimeFormat(tag, options);
    const withYear = dateTimeFormat(tag, { ...options, year: "numeric" });
    return (at: Date, year: number) =>
      (currentYear !== undefined && year !== currentYear ? withYear : plain).format(at);
  };
  const dayOptions = { weekday: "long", day: "numeric", month: "long" } as const;
  const day = labels({ ...dayOptions, timeZone });
  const date = labels({ ...dayOptions, timeZone: "UTC" });
  const month = labels({ month: "long", timeZone: "UTC" });
  const time = dateTimeFormat(tag, { timeZone, timeStyle: "short" });
  const full = dateTimeFormat(tag, { timeZone, dateStyle: "long" });
  return {
    time: (instant) => time.format(new Date(instant)),
    date: (instant) => full.format(new Date(instant)),
    dayKey(instant) {
      const parts = Object.fromEntries(
        key.formatToParts(new Date(instant)).map((p) => [p.type, p.value]),
      );
      return `${parts.year}-${parts.month}-${parts.day}`;
    },
    festivalDay: (instant) =>
      festivalDay(
        typeof instant === "number" ? instant : Date.parse(instant),
        timeZone,
        dayStartsAt,
      ),
    dayLabel(instant) {
      return day(new Date(instant), Number(this.dayKey(instant).slice(0, 4)));
    },
    dateLabel: (d) => date(new Date(`${d}T00:00:00Z`), Number(d.slice(0, 4))),
    monthLabel: (m) => month(new Date(`${m}-01T00:00:00Z`), Number(m.slice(0, 4))),
    range(start, end) {
      const [s, e] = [new Date(start), new Date(end)];
      return this.dayKey(start) === this.dayKey(end)
        ? time.formatRange(s, e)
        : `${time.format(s)} – ${time.format(e)}`;
    },
  };
}

/**
 * The time format of a snapshot's event at `now`. A venue's programme runs from year to year, so
 * its days name their year when it is not the year of the festival day of `now`; a dated event's
 * days never do.
 */
export function eventTimeFormat(
  locale: string,
  event: Pick<SnapshotEvent, "perpetual" | "timeZone" | "dayStartsAt">,
  now: Date | number,
): TimeFormat {
  const year = event.perpetual
    ? Number(festivalDay(+now, event.timeZone, event.dayStartsAt).slice(0, 4))
    : undefined;
  return timeFormat(locale, event.timeZone, event.dayStartsAt, year);
}

/**
 * The month a calendar opens on, from the days that have sessions (in order) and today: today's
 * month while a session of it is still to come, else the month of the next session, else the last.
 */
export function openingMonth(days: readonly string[], today: string): string {
  const next = days.find((d) => d >= today);
  return monthOf(next ?? days.at(-1)!);
}

/**
 * The day a calendar's month shows: the one asked for when it is in the month, else today when it
 * has sessions, else the first day with sessions from today on, else the month's first with any.
 */
export function selectedDay(
  month: string,
  monthDays: readonly string[],
  today: string,
  asked: string | null,
): string | undefined {
  if (asked !== null && /^\d{4}-\d{2}-\d{2}$/.test(asked) && monthOf(asked) === month) return asked;
  return monthDays.find((d) => d >= today) ?? monthDays[0];
}
