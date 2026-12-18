/**
 * Festival days. Day `D` of an edition starts at the first instant the clock of its time
 * zone shows `D` at `dayStartsAt` or later, and an instant belongs to the day that started last.
 * A boundary inside a skipped hour falls when the clocks jump; one inside a repeated hour falls on
 * its first pass, and the day does not end again on the second.
 *
 * The Rust core's `festival_day` and `day_start` (`crates/core/src/time.rs`) are the same rule for
 * the apps; `vectors/days.json` holds both to it. This one is for the web renderer, which cannot
 * import the core's bindings. Zone data is the JavaScript engine's `Intl`.
 */

const SECOND = 1000;
const DAY = 86_400_000;
const clocks = new Map<string, Intl.DateTimeFormat>();

/** Epoch milliseconds of a date and time read as UTC; years below 100 are not shifted to 19xx. */
function utc(year: number, month: number, day: number, hour = 0, minute = 0, second = 0): number {
  const d = new Date(0);
  d.setUTCFullYear(year, month - 1, day);
  d.setUTCHours(hour, minute, second, 0);
  return d.getTime();
}

/**
 * The wall clocks read so far, by time zone and instant. A page asks for the same ones again
 * and again: the day of each session, and the offsets around each day.
 */
const walls = new Map<string, Map<number, number>>();

/** The wall clock of `timeZone` at `at`, to the second, read as if it were UTC. */
function wall(at: number, timeZone: string): number {
  let known = walls.get(timeZone);
  if (!known) walls.set(timeZone, (known = new Map()));
  let read = known.get(at);
  if (read === undefined) {
    if (known.size >= 20_000) known.clear();
    read = readWall(at, timeZone);
    known.set(at, read);
  }
  return read;
}

function readWall(at: number, timeZone: string): number {
  let format = clocks.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    clocks.set(timeZone, format);
  }
  const p: Record<string, number> = {};
  for (const part of format.formatToParts(at)) p[part.type] = Number(part.value);
  return utc(p.year!, p.month!, p.day!, p.hour, p.minute, p.second);
}

/** How far the clock of `timeZone` is ahead of UTC at `at`. */
function offset(at: number, timeZone: string): number {
  const whole = Math.floor(at / SECOND) * SECOND;
  return wall(whole, timeZone) - whole;
}

/** The offsets of `timeZone` a day either side of the wall-clock time `w`, distinct. */
function offsetsAround(w: number, timeZone: string): number[] {
  return [...new Set([w - DAY, w, w + DAY].map((t) => offset(t, timeZone)))];
}

/** The instants at which the clock shows `w`, ascending: none in a skipped hour, two in a repeated one. */
function passes(w: number, timeZone: string): number[] {
  return offsetsAround(w, timeZone)
    .map((o) => w - o)
    .filter((t) => offset(t, timeZone) === w - t)
    .sort((a, b) => a - b);
}

function localTime(dayStartsAt: string): number {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(dayStartsAt);
  if (!m) throw new RangeError(`dayStartsAt must be a local time HH:MM: ${dayStartsAt}`);
  return (Number(m[1]) * 60 + Number(m[2])) * 60_000;
}

const isoDate = (midnight: number): string => new Date(midnight).toISOString().slice(0, 10);

/**
 * The festival day (`YYYY-MM-DD`) of the instant `at` (epoch milliseconds) for an edition in
 * `timeZone` whose days start at `dayStartsAt` (`HH:MM`).
 */
export function festivalDay(at: number, timeZone: string, dayStartsAt: string): string {
  const start = localTime(dayStartsAt);
  const local = wall(at, timeZone);
  const midnight = local - (((local % DAY) + DAY) % DAY);
  if (local - midnight >= start) return isoDate(midnight);
  // In the repeated hour after the clocks go back, the first pass of the boundary may be behind.
  const boundary = passes(midnight + start, timeZone);
  if (boundary.length > 1 && boundary[0]! <= at) return isoDate(midnight);
  return isoDate(midnight - DAY);
}

/**
 * The instant (epoch milliseconds) festival day `day` (`YYYY-MM-DD`) starts, for an edition in
 * `timeZone` whose days start at `dayStartsAt` (`HH:MM`).
 */
export function dayStart(day: string, timeZone: string, dayStartsAt: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) throw new RangeError(`day must be a date YYYY-MM-DD: ${day}`);
  const w = utc(Number(m[1]), Number(m[2]), Number(m[3])) + localTime(dayStartsAt);
  const found = passes(w, timeZone);
  if (found.length) return found[0]!;
  // The clocks jump over `w`: the day starts at the jump, the first second showing `w` or later.
  const offsets = offsetsAround(w, timeZone);
  let lo = (w - Math.max(...offsets)) / SECOND;
  let hi = (w - Math.min(...offsets)) / SECOND;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (wall(mid * SECOND, timeZone) >= w) hi = mid;
    else lo = mid;
  }
  return hi * SECOND;
}

/** The date after `day` (`YYYY-MM-DD`). */
export function nextDate(day: string): string {
  return isoDate(Date.parse(`${day}T00:00:00Z`) + DAY);
}
