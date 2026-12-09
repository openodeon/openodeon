/**
 * One festival day's timetable: which lanes it has, in which order, where its hour ruler starts and
 * where it opens (CONTRACT.md, "Timetables"): the rule of the website and the admin's preview. The
 * apps run the same rule in the Rust core (`crates/core/src/timetable.rs`), and
 * `vectors/timetable.json` holds both. Sessions are those of the day that have a start, as
 * the filters leave them.
 *
 * - A place has a lane when a session of the day is at it; sessions at no place, or at a place
 *   that is not in `placeIds`, share one lane (`null`) after it. A place with no session that day
 *   has none.
 * - A lane's sessions still to end are those not over at `now` (an end at or before it; a session
 *   without an end is never over), all of them when the day shown is not the current festival
 *   day (`now` undefined). A lane with none left is ended.
 * - Lanes are ordered by the start of their first session still to end, earliest first, then in
 *   `placeIds`' order with the lane of no place last. Ended lanes go after the others, ordered by
 *   their first session the same way. So the lane that starts the day, or that has what is on or
 *   next, is at the top, beside where the timetable opens.
 * - Within a lane, sessions that overlap as drawn stack into rows: taken in the order given, each
 *   goes in the first row free at its start, a row being free from the drawn end of the session
 *   last put in it.
 * - The ruler starts on the hour of the time zone's clock at or before the day's first session and
 *   ends on the hour at or after the last session's drawn end.
 * - The timetable opens at `now` when the day shown is the current festival day and `now` is on
 *   the ruler, else at the ruler's start, which is the day's first session.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const minutes = new Map<string, Intl.DateTimeFormat>();

export interface TimetableSession {
  startsAt: string;
  endsAt?: string | null;
  placeId?: string | null;
}

/** Whether a session has ended at `now`: it has an end, at or before `now`. */
function over(s: TimetableSession, now: number): boolean {
  const end = Date.parse(s.endsAt ?? "");
  return !Number.isNaN(end) && end <= now;
}

/**
 * The lanes of one day in order: a place's id, or `null` for the sessions at no known place.
 * `now`: the current instant when the day shown is the current festival day, else undefined.
 */
export function timetableLanes(
  sessions: readonly TimetableSession[],
  placeIds: readonly string[],
  now: number | undefined,
): (string | null)[] {
  const rank = new Map(placeIds.map((id, i) => [id, i]));
  const byLane = new Map<string | null, TimetableSession[]>();
  for (const s of sessions) {
    const lane = s.placeId && rank.has(s.placeId) ? s.placeId : null;
    byLane.set(lane, [...(byLane.get(lane) ?? []), s]);
  }
  const keyed = [...byLane].map(([lane, held]) => {
    const live = now === undefined ? held : held.filter((s) => !over(s, now));
    const from = (live.length ? live : held).reduce(
      (min, s) => Math.min(min, Date.parse(s.startsAt)),
      Number.POSITIVE_INFINITY,
    );
    return {
      lane,
      ended: live.length === 0,
      from,
      rank: lane === null ? placeIds.length : rank.get(lane)!,
    };
  });
  keyed.sort((a, b) => Number(a.ended) - Number(b.ended) || a.from - b.from || a.rank - b.rank);
  return keyed.map((k) => k.lane);
}

/** The minute of the hour `timeZone`'s clock shows at `at`. */
function minuteOf(at: number, timeZone: string): number {
  let format = minutes.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", { timeZone, minute: "numeric" });
    minutes.set(timeZone, format);
  }
  return Number(format.formatToParts(at).find((p) => p.type === "minute")?.value ?? 0);
}

/** A session's length as drawn, in minutes: at least 20, and 45 without an end. */
export function timetableDrawnMinutes(s: TimetableSession): number {
  const start = Date.parse(s.startsAt);
  const end = Date.parse(s.endsAt ?? "");
  if (Number.isNaN(end)) return 45;
  return Math.max(20, Math.round((end - start) / MINUTE));
}

/**
 * The row each of one lane's sessions is drawn in, 0 the first, in the order given: the first row
 * free at its start.
 */
export function timetableRows(sessions: readonly TimetableSession[]): number[] {
  const ends: number[] = [];
  return sessions.map((s) => {
    const start = Date.parse(s.startsAt);
    let row = ends.findIndex((end) => end <= start);
    if (row === -1) row = ends.length;
    ends[row] = start + timetableDrawnMinutes(s) * MINUTE;
    return row;
  });
}

/**
 * The ruler: from the hour of `timeZone`'s clock at or before the day's first session to the
 * whole hour after it at or after the last drawn end, at least one hour. Undefined without a
 * session.
 */
export function timetableAxis(
  sessions: readonly TimetableSession[],
  timeZone: string,
): { start: number; end: number } | undefined {
  if (sessions.length === 0) return undefined;
  const first = Math.min(...sessions.map((s) => Date.parse(s.startsAt)));
  const whole = first - (((first % MINUTE) + MINUTE) % MINUTE);
  const start = whole - minuteOf(whole, timeZone) * MINUTE;
  const last = Math.max(
    ...sessions.map((s) => Date.parse(s.startsAt) + timetableDrawnMinutes(s) * MINUTE),
  );
  const hours = Math.max(1, Math.ceil((last - start) / HOUR));
  return { start, end: start + hours * HOUR };
}

/**
 * Where the timetable opens: `now` when the day shown is the current festival day (`now`
 * defined) and it is on the ruler, from `axisStart` to `axisEnd`; else the ruler's start.
 */
export function timetableOpensAt(
  axisStart: number,
  axisEnd: number,
  now: number | undefined,
): number {
  return now !== undefined && now >= axisStart && now <= axisEnd ? now : axisStart;
}
