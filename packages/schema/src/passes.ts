/**
 * Passes that book sessions (A9): when two sessions overlap, for the overlap rule a pass's
 * bookings keep (`BookingRules.allowOverlap`), shared by the server, the website and the apps.
 *
 * A session runs over the half-open interval `[startsAt, endsAt)`, so a session ending at 20:00 and
 * one starting at 20:00 do not overlap. Without `endsAt`, it runs for its activities' lengths
 * (`Activity.durationMinutes`, summed: a double bill runs both films); with neither, it is an
 * instant, which overlaps a session starting at the same moment or running across it. A session
 * without `startsAt` overlaps nothing.
 */

/** A session's times, as the overlap rule reads them. */
export interface BookingSpan {
  startsAt?: string | null;
  endsAt?: string | null;
  /** The sum of its activities' lengths, in minutes; 0 or absent when none has one. */
  durationMinutes?: number | null;
}

/** The interval a session runs over, in milliseconds since the epoch; null without a start. */
export function bookingInterval(s: BookingSpan): { start: number; end: number } | null {
  if (!s.startsAt) return null;
  const start = Date.parse(s.startsAt);
  if (Number.isNaN(start)) return null;
  if (s.endsAt) {
    const end = Date.parse(s.endsAt);
    if (!Number.isNaN(end) && end >= start) return { start, end };
  }
  return { start, end: start + Math.max(0, s.durationMinutes ?? 0) * 60_000 };
}

/** Whether two sessions overlap: their intervals meet, or they start at the same moment. */
export function sessionsOverlap(a: BookingSpan, b: BookingSpan): boolean {
  const x = bookingInterval(a);
  const y = bookingInterval(b);
  if (!x || !y) return false;
  if (x.start === y.start) return true;
  // An instant at `t` lies in `[s, e)` when `s <= t < e`.
  if (x.start === x.end) return y.start <= x.start && x.start < y.end;
  if (y.start === y.end) return x.start <= y.start && y.start < x.end;
  return x.start < y.end && y.start < x.end;
}
