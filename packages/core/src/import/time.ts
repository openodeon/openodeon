/**
 * Dates and times in import files. Sessions store UTC instants (`startsAt`, `endsAt`) or a calendar
 * `day`; files hold local wall-clock times in the edition's time zone, instants with an
 * offset, dates in several orders, and times like `21:00`, `21h00` or `9:00 pm`.
 */

export type DateOrder = "ymd" | "dmy" | "mdy";

export interface LocalDate {
  y: number;
  m: number;
  d: number;
}

export interface LocalTime {
  h: number;
  mi: number;
  s: number;
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

export const formatDate = (d: LocalDate) => `${pad(d.y, 4)}-${pad(d.m)}-${pad(d.d)}`;

function validDate(y: number, m: number, d: number): LocalDate | null {
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1000 || y > 9999) return null;
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCMonth() === m - 1 ? { y, m, d } : null;
}

/** `2027-07-09` always; `09/07/2027`, `9.7.2027`, `07/09/2027` in the order given. */
export function parseDate(s: string, order: DateOrder): LocalDate | null {
  const t = s.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t) ?? /^(\d{4})(\d{2})(\d{2})$/.exec(t);
  if (m) return validDate(+m[1]!, +m[2]!, +m[3]!);
  m = /^(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})$/.exec(t);
  if (!m) return null;
  const [a, b, c] = [+m[1]!, +m[2]!, +m[3]!];
  if (m[1]!.length === 4) return validDate(a, b, c);
  const year = m[3]!.length === 2 ? 2000 + c : c;
  if (m[3]!.length !== 4 && m[3]!.length !== 2) return null;
  return order === "mdy" ? validDate(year, a, b) : validDate(year, b, a);
}

/** `21:00`, `21:00:30`, `21h00`, `21h`, `9:00 pm`, `9pm`. */
export function parseTime(s: string): LocalTime | null {
  const t = s.trim().toLowerCase();
  const m = /^(\d{1,2})(?:[:h.](\d{2})(?::(\d{2}))?)?\s*(am|pm|a\.m\.|p\.m\.)?$/.exec(t);
  if (!m || (m[2] === undefined && m[4] === undefined && !t.includes("h"))) return null;
  let h = +m[1]!;
  const mi = m[2] ? +m[2] : 0;
  const sec = m[3] ? +m[3] : 0;
  if (m[4]) {
    if (h < 1 || h > 12) return null;
    const pm = m[4].startsWith("p");
    h = (h % 12) + (pm ? 12 : 0);
  }
  if (h > 23 || mi > 59 || sec > 59) return null;
  return { h, mi, s: sec };
}

/** Milliseconds `timeZone` is ahead of UTC at instant `ms`. */
function offsetAt(ms: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(ms));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const local = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour"),
    get("minute"),
    get("second"),
  );
  return local - Math.floor(ms / 1000) * 1000;
}

/**
 * The UTC instant of a wall-clock time in `timeZone`. A time skipped by a daylight saving change
 * moves forward by the change; a repeated one takes its first occurrence.
 */
export function zonedToUtc(date: LocalDate, time: LocalTime, timeZone: string): number {
  const wall = Date.UTC(date.y, date.m - 1, date.d, time.h, time.mi, time.s);
  // The offsets a day before and a day after: a change between them is the only one nearby.
  const before = wall - offsetAt(wall - 86_400_000, timeZone);
  const after = wall - offsetAt(wall + 86_400_000, timeZone);
  const valid = [before, after].filter((c) => c + offsetAt(c, timeZone) === wall);
  if (valid.length) return Math.min(...valid);
  return before;
}

/** UTC instant as the schema writes it: `2027-07-09T19:00:00Z`, milliseconds only when set. */
export function formatInstant(ms: number): string {
  return new Date(ms).toISOString().replace(".000Z", "Z");
}

export function addDays(d: LocalDate, n: number): LocalDate {
  const t = new Date(Date.UTC(d.y, d.m - 1, d.d + n));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

export function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * A date-time cell: an instant with `Z` or an offset, a local date and time (`2027-07-09 21:00`,
 * `09/07/2027 21:00`, `2027-07-09T21:00:00`), or a date alone. Returns what it found; the caller
 * decides what a date alone means.
 */
export type DateTimeValue =
  | { kind: "instant"; ms: number }
  | { kind: "local"; date: LocalDate; time: LocalTime }
  | { kind: "date"; date: LocalDate };

export function parseDateTime(s: string, order: DateOrder): DateTimeValue | null {
  const t = s.trim();
  const iso =
    /^(\d{4})-?(\d{2})-?(\d{2})[T ](\d{2}):?(\d{2})(?::?(\d{2})(\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i.exec(
      t,
    );
  if (iso) {
    const date = validDate(+iso[1]!, +iso[2]!, +iso[3]!);
    const time = { h: +iso[4]!, mi: +iso[5]!, s: iso[6] ? +iso[6] : 0 };
    if (!date || time.h > 23 || time.mi > 59 || time.s > 59) return null;
    if (!iso[8]) return { kind: "local", date, time };
    const ms = Date.UTC(date.y, date.m - 1, date.d, time.h, time.mi, time.s);
    const frac = iso[7] ? Math.round(Number(iso[7]) * 1000) : 0;
    if (iso[8].toUpperCase() === "Z") return { kind: "instant", ms: ms + frac };
    const sign = iso[8][0] === "-" ? -1 : 1;
    const [oh, om] = [+iso[8].slice(1, 3), +iso[8].slice(-2)];
    return { kind: "instant", ms: ms + frac - sign * (oh * 60 + om) * 60_000 };
  }
  const split = /^(\S+)[ T]+(.+)$/.exec(t);
  if (split) {
    const date = parseDate(split[1]!, order);
    const time = parseTime(split[2]!);
    if (date && time) return { kind: "local", date, time };
  }
  const date = parseDate(t, order);
  return date ? { kind: "date", date } : null;
}
