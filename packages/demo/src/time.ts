/** Calendar days and local times in an edition's time zone. */

export type When = "upcoming" | "live" | "past";

const DAY = 86_400_000;

/** `YYYY-MM-DD` plus a number of days. */
export function addDays(ymd: string, days: number): string {
  return new Date(Date.parse(`${ymd}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}

/** Today's calendar day in `timeZone`. */
export function today(timeZone: string, now = new Date()): string {
  // en-CA formats a date as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** Minutes `timeZone` is ahead of UTC at `instant`. */
function offsetMinutes(timeZone: string, instant: number): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(instant));
  const n = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  const local = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"));
  return Math.round((local - Math.floor(instant / 1000) * 1000) / 60_000);
}

/**
 * The instant of local time `HH:MM` on `ymd` in `timeZone`. Hours from 24 run into the next
 * calendar day (`25:30` is 01:30 the day after).
 */
export function localInstant(ymd: string, time: string, timeZone: string): Date {
  const [h, m] = time.split(":").map(Number) as [number, number];
  const wall = Date.parse(`${ymd}T00:00:00Z`) + (h * 60 + m) * 60_000;
  // The offset at the guess, then again at the result: right on both sides of a clock change.
  let utc = wall - offsetMinutes(timeZone, wall) * 60_000;
  utc = wall - offsetMinutes(timeZone, utc) * 60_000;
  return new Date(utc);
}

/**
 * The first day of an edition of `days` days: two weeks ahead, placed so that today is its second
 * day (its only day, for a one-day edition), or finished a week ago.
 */
export function firstDay(when: When, days: number, timeZone: string, now = new Date()): string {
  const t = today(timeZone, now);
  switch (when) {
    case "upcoming":
      return addDays(t, 14);
    case "live":
      return addDays(t, days > 1 ? -1 : 0);
    case "past":
      return addDays(t, -(days + 6));
  }
}
