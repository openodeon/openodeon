/**
 * What a page shows depends on the clock in three ways: the
 * moment of the edition, the festival day, and, for a page with a `when` query, which sessions
 * have started or ended. For a render this gives the time key, which is part of the page cache's
 * key, and the next instant the page can change, which bounds how long a copy may be reused.
 */
import * as core from "@openodeon/core-node";
import { pageUsesWhen } from "@openodeon/renderer-web";
import {
  dayStart,
  festivalDay as schemaFestivalDay,
  nextDate,
  type LayoutSnapshot,
  type Moment,
  type SnapshotEvent,
} from "@openodeon/schema";

export interface TimeKey {
  /** Equal for two instants between which the page cannot have changed. */
  key: string;
  /** The next instant the page can change, in epoch milliseconds. Null: never by the clock. */
  next: number | null;
}

export interface EventClock extends TimeKey {
  moment: Moment;
}

/**
 * The festival day at `now` (`YYYY-MM-DD`) and the instant the next one starts, in epoch
 * milliseconds.
 */
export function festivalDay(
  event: Pick<SnapshotEvent, "timeZone" | "dayStartsAt">,
  now: number,
): { day: string; next: number } {
  const day = schemaFestivalDay(now, event.timeZone, event.dayStartsAt);
  return {
    day,
    next: dayStart(nextDate(day), event.timeZone, event.dayStartsAt),
  };
}

const earliest = (...instants: (number | null)[]): number | null => {
  const set = instants.filter((i) => i !== null);
  return set.length ? Math.min(...set) : null;
};

/**
 * The last clock of each snapshot's event, with when it was read. A clock holds until its `next`:
 * neither the moment nor the festival day changes before.
 */
const clocks = new WeakMap<SnapshotEvent, { at: number; clock: EventClock }>();

/**
 * The moment of the event at `now` with the time key every page has: the moment and the festival
 * day, changing at the next moment transition or day boundary.
 *
 * Every page asks, so the answer is kept until it changes: computing it (the core's moment, and
 * the time zone's offsets around the day) took a quarter of the time of a page served from the
 * cache.
 */
export function eventClock(event: SnapshotEvent, now: Date): EventClock {
  const at = now.getTime();
  const kept = clocks.get(event);
  if (kept && at >= kept.at && (kept.clock.next === null || at < kept.clock.next)) {
    return kept.clock;
  }
  const resolved = JSON.parse(core.moment(JSON.stringify(event), now.toISOString())) as {
    moment: Moment;
    nextTransition?: string;
  };
  const transition = resolved.nextTransition ? Date.parse(resolved.nextTransition) : null;
  const { day, next } = festivalDay(event, at);
  const clock: EventClock = {
    moment: resolved.moment,
    key: `${resolved.moment}.${day}`,
    next: earliest(transition, next),
  };
  clocks.set(event, { at, clock });
  return clock;
}

/**
 * The time key of a page with a `when` query: it adds the last session boundary passed, and
 * changes at the next start or end of any session. `boundaries` are sorted epoch milliseconds.
 */
export function withBoundaries(
  clock: TimeKey,
  boundaries: readonly number[],
  now: number,
): TimeKey {
  // The number of boundaries at or before `now`.
  let lo = 0;
  let hi = boundaries.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (boundaries[mid]! <= now) lo = mid + 1;
    else hi = mid;
  }
  return {
    key: `${clock.key}.${lo === 0 ? 0 : boundaries[lo - 1]}`,
    next: earliest(clock.next, boundaries[lo] ?? null),
  };
}

/** Starts and ends of sessions as sorted, distinct epoch milliseconds. */
export function sessionBoundaries(
  sessions: Iterable<{ startsAt?: unknown; endsAt?: unknown }>,
): number[] {
  const set = new Set<number>();
  for (const s of sessions) {
    for (const value of [s.startsAt, s.endsAt]) {
      const at = typeof value === "string" ? Date.parse(value) : Number.NaN;
      if (Number.isFinite(at)) set.add(at);
    }
  }
  return [...set].sort((a, b) => a - b);
}

const whenPages = new WeakMap<LayoutSnapshot, Map<string, boolean>>();

/**
 * Whether the page a site path names holds a query with `when`, from the snapshot alone and
 * found once per snapshot. `path` is what `renderSite` takes: no preview base, no locale prefix.
 * Detail pages, redirects and the 404 page hold none.
 */
export function pathUsesWhen(snapshot: LayoutSnapshot, path: string): boolean {
  let pages = whenPages.get(snapshot);
  if (!pages) {
    pages = new Map();
    for (const page of snapshot.pages ?? []) {
      const uses = pageUsesWhen(page);
      pages.set(page.slug, uses);
      if (page.id === snapshot.site?.homePageId) pages.set("", uses);
    }
    whenPages.set(snapshot, pages);
  }
  const segments = path.split("/").filter(Boolean);
  if (segments.length > 1) return false;
  let slug = segments[0] ?? "";
  try {
    slug = decodeURIComponent(slug);
  } catch {
    return false;
  }
  return pages.get(slug) ?? false;
}
