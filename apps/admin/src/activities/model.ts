/**
 * What the activity screens read off the edition's sessions: an activity's sessions in time order,
 * its next one, and what a session names besides it. The API has no counts per activity, so the
 * edition's sessions are loaded once and grouped here by `activityIds`.
 */
import type { Resource } from "../content/resources.ts";

/** When a session is on, for ordering: its start, else its day, else after every dated one. */
export function sessionStart(s: Resource): number {
  if (typeof s.startsAt === "string") return Date.parse(s.startsAt);
  if (typeof s.day === "string") return Date.parse(`${s.day}T00:00:00Z`);
  return Number.POSITIVE_INFINITY;
}

/** Sessions in time order, those without a day last, then by creation. */
export function byStart(sessions: readonly Resource[]): Resource[] {
  return [...sessions].sort(
    (a, b) => sessionStart(a) - sessionStart(b) || a.createdAt.localeCompare(b.createdAt),
  );
}

/** The ids of the activities a session names, in its order. */
export const activityIdsOf = (s: Resource): string[] =>
  Array.isArray(s.activityIds) ? (s.activityIds as string[]) : [];

/** Each activity's sessions, in time order. */
export function sessionsByActivity(sessions: readonly Resource[]): Map<string, Resource[]> {
  const out = new Map<string, Resource[]>();
  for (const s of byStart(sessions)) {
    for (const id of new Set(activityIdsOf(s))) out.set(id, [...(out.get(id) ?? []), s]);
  }
  return out;
}

/**
 * The session to name as an activity's next: the first not over yet (a timed one that has not
 * ended, a day that is not past), else the first with no day at all; null when every one is over
 * or there is none.
 */
export function nextSession(sessions: readonly Resource[], now: number): Resource | null {
  const ordered = byStart(sessions);
  const upcoming = ordered.find((s) => {
    if (typeof s.startsAt === "string") {
      const end = typeof s.endsAt === "string" ? s.endsAt : s.startsAt;
      return Date.parse(end) >= now;
    }
    if (typeof s.day === "string") return Date.parse(`${s.day}T23:59:59Z`) >= now;
    return false;
  });
  return upcoming ?? ordered.find((s) => sessionStart(s) === Number.POSITIVE_INFINITY) ?? null;
}

/** The end of a session that starts at `startsAt` and lasts `minutes`, as a UTC instant. */
export function endFrom(startsAt: string, minutes: number): string {
  return new Date(Date.parse(startsAt) + minutes * 60_000).toISOString().replace(/\.000Z$/, "Z");
}
