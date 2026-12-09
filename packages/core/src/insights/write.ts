/**
 * Adding to the counters: the one write both the stats call of an app install and the
 * website's hits go through, inside the caller's `withOrg` transaction.
 *
 * Each count is added to `stat_hours`, by UTC hour, metric, kind and ref id. Counts of the same
 * key are summed first (one statement cannot change a row twice), and rows are written in key
 * order, so two calls adding to the same rows at once never deadlock. Nothing else is written: no
 * install id, no time of the call.
 */
import type { Tx } from "@openodeon/db";
import {
  STAT_NONE,
  STATS_HOUR_AHEAD_HOURS,
  STATS_HOUR_PAST_DAYS,
  type StatKind,
  type StatMetric,
  type StatsBody,
  type StatSurface,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";

/** One count to add. `kind` and `refId` are `STAT_NONE` (`""`) for a metric of the whole event. */
export interface StatAdd {
  metric: StatMetric;
  kind: StatKind | typeof STAT_NONE;
  refId: string;
  count: number;
  /** Added to `daily_uniques`: installs (or visitors) counted for the first time that local day. */
  dailyUniques?: number;
  /** Added to `new_uniques`: installs counted for the first time ever. */
  newUniques?: number;
}

/** The counts of one UTC hour, `YYYY-MM-DDTHH`. */
export interface StatHourAdd {
  hour: string;
  counts: readonly StatAdd[];
}

export interface StatTarget {
  orgId: string;
  eventId: string;
  surface: StatSurface;
}

/** Adds `hours` to the event's counters. Call inside `withOrg` for `orgId`. */
export async function addStatCounts(
  tx: Tx,
  target: StatTarget,
  hours: readonly StatHourAdd[],
): Promise<void> {
  const rows = new Map<
    string,
    {
      hour: string;
      metric: string;
      kind: string;
      ref_id: string;
      count: number;
      daily: number;
      fresh: number;
    }
  >();
  for (const h of hours) {
    for (const c of h.counts) {
      const key = [h.hour, c.metric, c.kind, c.refId].join("\n");
      const row = rows.get(key) ?? {
        hour: `${h.hour}:00:00Z`,
        metric: c.metric,
        kind: c.kind,
        ref_id: c.refId,
        count: 0,
        daily: 0,
        fresh: 0,
      };
      row.count += c.count;
      row.daily += c.dailyUniques ?? 0;
      row.fresh += c.newUniques ?? 0;
      rows.set(key, row);
    }
  }
  if (rows.size === 0) return;
  const { orgId, eventId, surface } = target;
  await tx.execute(sql`
    INSERT INTO stat_hours (org_id, event_id, surface, hour, metric, kind, ref_id, count,
      daily_uniques, new_uniques)
    SELECT ${orgId}, ${eventId}, ${surface}, r.hour, r.metric, r.kind, r.ref_id, r.count, r.daily,
      r.fresh
    FROM jsonb_to_recordset(${JSON.stringify([...rows.values()])}::jsonb)
      AS r(hour timestamptz, metric text, kind text, ref_id text, count bigint, daily bigint,
        fresh bigint)
    ORDER BY r.hour, r.metric COLLATE "C", r.kind COLLATE "C", r.ref_id COLLATE "C"
    ON CONFLICT (event_id, surface, hour, metric, kind, ref_id) DO UPDATE SET
      count = stat_hours.count + excluded.count,
      daily_uniques = stat_hours.daily_uniques + excluded.daily_uniques,
      new_uniques = stat_hours.new_uniques + excluded.new_uniques`);
}

/** The hours of a stats body as `addStatCounts` takes them. */
export function statsBodyHours(body: StatsBody): StatHourAdd[] {
  return body.hours.map((h) => ({
    hour: h.hour,
    counts: h.counts.map((c) => ({
      metric: c.m,
      kind: c.k ?? STAT_NONE,
      refId: c.id ?? STAT_NONE,
      count: c.n,
      dailyUniques: c.d ?? 0,
      newUniques: c.f ?? 0,
    })),
  }));
}

/** The UTC hour of `at`, `YYYY-MM-DDTHH`. */
export function statHourAt(at: Date = new Date()): string {
  return at.toISOString().slice(0, 13);
}

/**
 * The local day of `at` in `timeZone`, `YYYY-MM-DD`: the day a daily unique counts in (the apps'
 * `d`, the website's visitors), in the current edition's time zone. Not the UTC day: a festival
 * in UTC-7 would start a new day at 17:00 and count an evening visitor twice in one local day.
 */
export function statDayAt(timeZone: string, at: Date = new Date()): string {
  let format = dayFormats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    dayFormats.set(timeZone, format);
  }
  const p = Object.fromEntries(format.formatToParts(at).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

/** One formatter per time zone, kept: every website hit asks for its day. */
const dayFormats = new Map<string, Intl.DateTimeFormat>();

const HOUR_MS = 3_600_000;
const hourMs = (h: string) => Date.parse(`${h}:00:00Z`);
const hourOf = (ms: number) => new Date(ms).toISOString().slice(0, 13);

/**
 * The UTC hours a stats body may name at `now`: from `STATS_HOUR_PAST_DAYS` days before the
 * current UTC hour to `STATS_HOUR_AHEAD_HOURS` after it, both included. Hours compare as strings.
 */
export function statHourWindow(now: Date = new Date()): { earliest: string; latest: string } {
  const current = hourMs(statHourAt(now));
  return {
    earliest: hourOf(current - STATS_HOUR_PAST_DAYS * 24 * HOUR_MS),
    latest: hourOf(current + STATS_HOUR_AHEAD_HOURS * HOUR_MS),
  };
}
