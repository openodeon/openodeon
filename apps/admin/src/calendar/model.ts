/**
 * The sessions calendar without its screen: which festival day and which minutes of it a session
 * takes, which sessions at one place overlap, and what moving one changes.
 *
 * A day runs from the edition's `dayStartsAt` to the next day's, on the wall clock of its time zone,
 * so a 02:00 show sits on the night it belongs to (`festivalDay`). The week view's time axis is that
 * wall clock: 24 hours from `dayStartsAt`, whatever the clocks do that night. A session without an
 * end takes `DEFAULT_MINUTES`, on the calendar and when looking for overlaps. A move keeps a
 * session's duration and shifts its doors by the same amount.
 */
import { addDays, festivalDay, monthOf } from "@openodeon/schema";
import type { Resource } from "../content/resources.ts";
import { fromZonedInput, toZonedInput } from "../forms/time.ts";

/** Where the edition's days are: its time zone and when a day starts (`HH:MM`). */
export interface DayRules {
  timeZone: string;
  dayStartsAt: string;
}

/** How long a session without an end takes on the calendar, in minutes. */
export const DEFAULT_MINUTES = 60;
/** The step a session moves by and a new one starts on in the week view, in minutes. */
export const SNAP_MINUTES = 15;
const DAY_MINUTES = 24 * 60;
const MINUTE = 60_000;

/** A session on the calendar: its festival day and, when it has a time, its instants. */
export interface Placed {
  item: Resource;
  day: string;
  /** Epoch milliseconds; absent for a session with a day and no time. */
  start?: number;
  /** Its end, or `DEFAULT_MINUTES` after its start when it has none. */
  end?: number;
  doors?: number;
  hasEnd: boolean;
}

const instant = (v: unknown): number | undefined => {
  if (typeof v !== "string") return undefined;
  const t = Date.parse(v);
  return Number.isNaN(t) ? undefined : t;
};

/** Where a session goes on the calendar; null for one with neither a time nor a day. */
export function place(item: Resource, rules: DayRules): Placed | null {
  const start = instant(item.startsAt);
  if (start !== undefined) {
    const end = instant(item.endsAt);
    return {
      item,
      day: festivalDay(start, rules.timeZone, rules.dayStartsAt),
      start,
      end: end !== undefined && end > start ? end : start + DEFAULT_MINUTES * MINUTE,
      doors: instant(item.doorsAt),
      hasEnd: end !== undefined,
    };
  }
  return typeof item.day === "string" ? { item, day: item.day, hasEnd: false } : null;
}

/** The sessions by festival day: those with a day only first, then by start. */
export function byDay(items: readonly Resource[], rules: DayRules): Map<string, Placed[]> {
  const out = new Map<string, Placed[]>();
  for (const item of items) {
    const p = place(item, rules);
    if (!p) continue;
    const list = out.get(p.day) ?? [];
    list.push(p);
    out.set(p.day, list);
  }
  for (const list of out.values()) {
    list.sort((a, b) => (a.start ?? -Infinity) - (b.start ?? -Infinity));
  }
  return out;
}

/** The wall clock of `day` at `dayStartsAt`, plus `minutes`, as `YYYY-MM-DDTHH:MM`. */
function wallAt(day: string, minutes: number, rules: DayRules): string {
  const base = Date.parse(`${day}T${rules.dayStartsAt}:00Z`);
  return new Date(base + minutes * MINUTE).toISOString().slice(0, 16);
}

/**
 * Minutes from the start of festival day `day` to `at` on the wall clock: 0 at `dayStartsAt`,
 * 1200 for 02:00 when days start at 06:00.
 */
export function wallMinutes(at: number, day: string, rules: DayRules): number {
  const wall = Date.parse(`${toZonedInput(new Date(at).toISOString(), rules.timeZone)}:00Z`);
  return Math.round((wall - Date.parse(`${day}T${rules.dayStartsAt}:00Z`)) / MINUTE);
}

/**
 * The instant `minutes` after the start of festival day `day`, on the wall clock (an hour the
 * clocks skip moves forward; one they repeat is its first pass).
 */
export function instantAt(day: string, minutes: number, rules: DayRules): string {
  return fromZonedInput(wallAt(day, minutes, rules), rules.timeZone)!;
}

/** Minutes rounded to the snap step, inside the day. */
export function snap(minutes: number): number {
  const m = Math.round(minutes / SNAP_MINUTES) * SNAP_MINUTES;
  return Math.min(Math.max(m, 0), DAY_MINUTES - SNAP_MINUTES);
}

/** What a move writes: the session's new times, or its new day. */
export type MovePatch = Partial<Record<"startsAt" | "endsAt" | "doorsAt" | "day", string | null>>;

const iso = (t: number) => new Date(t).toISOString().replace(".000Z", "Z");

/** A start moved to `startsAt`: its end and doors follow by the same amount. */
function shiftTo(p: Placed, startsAt: string): MovePatch | null {
  const delta = Date.parse(startsAt) - p.start!;
  if (delta === 0) return null;
  const patch: MovePatch = { startsAt };
  if (p.hasEnd) patch.endsAt = iso(p.end! + delta);
  if (p.doors !== undefined) patch.doorsAt = iso(p.doors + delta);
  return patch;
}

/**
 * Moving a session to festival day `day`, at the time of day it has (the month view): null when
 * nothing changes.
 */
export function moveToDay(item: Resource, day: string, rules: DayRules): MovePatch | null {
  const p = place(item, rules);
  if (!p || p.day === day) return null;
  if (p.start === undefined) return { day };
  return shiftTo(p, instantAt(day, wallMinutes(p.start, p.day, rules), rules));
}

/** Moving a session to `minutes` into festival day `day` (the week view). */
export function moveToTime(
  item: Resource,
  day: string,
  minutes: number,
  rules: DayRules,
): MovePatch | null {
  const p = place(item, rules);
  if (!p) return null;
  const startsAt = instantAt(day, minutes, rules);
  if (p.start === undefined) return { startsAt, day: null };
  return shiftTo(p, startsAt);
}

/** The patch that puts back what `patch` changed of `item`. */
export function undoPatch(item: Resource, patch: MovePatch): MovePatch {
  const out: MovePatch = {};
  for (const k of Object.keys(patch) as (keyof MovePatch)[]) {
    out[k] = typeof item[k] === "string" ? (item[k] as string) : null;
  }
  return out;
}

/** A session with `patch` applied, as the calendar shows it before the server answers. */
export function applyPatch(item: Resource, patch: MovePatch): Resource {
  const next: Resource = { ...item };
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete next[k];
    else next[k] = v;
  }
  return next;
}

/** Whether a session takes part in overlaps: cancelled and postponed ones do not. */
const conflicts = (item: Resource) =>
  typeof item.cancelledAt !== "string" && typeof item.postponedAt !== "string";

export interface Clash {
  placeId: string;
  a: Placed;
  b: Placed;
}

/**
 * Pairs of sessions at the same place whose times overlap, earliest first, and for each session
 * the ids it overlaps. Sessions without a time, without a place, cancelled or postponed have none.
 */
export function findClashes(
  items: readonly Resource[],
  rules: DayRules,
): { clashes: Clash[]; with: Map<string, string[]> } {
  const byPlace = new Map<string, Placed[]>();
  for (const item of items) {
    if (typeof item.placeId !== "string" || !conflicts(item)) continue;
    const p = place(item, rules);
    if (p?.start === undefined) continue;
    byPlace.set(item.placeId, [...(byPlace.get(item.placeId) ?? []), p]);
  }
  const clashes: Clash[] = [];
  for (const [placeId, list] of byPlace) {
    list.sort((x, y) => x.start! - y.start! || x.item.id.localeCompare(y.item.id));
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length && list[j]!.start! < list[i]!.end!; j++) {
        clashes.push({ placeId, a: list[i]!, b: list[j]! });
      }
    }
  }
  clashes.sort((x, y) => x.a.start! - y.a.start!);
  const with_ = new Map<string, string[]>();
  for (const { a, b } of clashes) {
    with_.set(a.item.id, [...(with_.get(a.item.id) ?? []), b.item.id]);
    with_.set(b.item.id, [...(with_.get(b.item.id) ?? []), a.item.id]);
  }
  return { clashes, with: with_ };
}

/**
 * The sessions of `others` at the same place as `session` whose times overlap its own, for the
 * form's warning: none when it has no time or place, or is cancelled or postponed.
 */
export function overlapping(
  session: Resource,
  others: readonly Resource[],
  rules: DayRules,
): Resource[] {
  const found = findClashes([session, ...others.filter((o) => o.id !== session.id)], rules);
  const ids = new Set(found.with.get(session.id) ?? []);
  return others.filter((o) => ids.has(o.id));
}

/**
 * One day's timed sessions by the hour of the festival day they start in (0 for the hour from
 * `dayStartsAt`), for the rows of the week view, each hour in start order.
 */
export function byHour(
  placed: readonly Placed[],
  day: string,
  rules: DayRules,
): Map<number, Placed[]> {
  const out = new Map<number, Placed[]>();
  for (const p of placed) {
    if (p.start === undefined) continue;
    const hour = Math.min(23, Math.max(0, Math.floor(wallMinutes(p.start, day, rules) / 60)));
    out.set(hour, [...(out.get(hour) ?? []), p]);
  }
  for (const list of out.values()) list.sort((a, b) => a.start! - b.start!);
  return out;
}

/** The first and last date of a month (`YYYY-MM`), as the list's `from` and `to`. */
export function monthRange(month: string): { from: string; to: string } {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    from: `${month}-01`,
    to: `${month}-${String(last).padStart(2, "0")}`,
  };
}

/** The seven dates of the week that starts on `first`. */
export const weekDays = (first: string): string[] =>
  Array.from({ length: 7 }, (_, i) => addDays(first, i));

/** The months a set of dates touches, in order: what the calendar loads for them. */
export const monthsOf = (days: readonly string[]): string[] => [...new Set(days.map(monthOf))];
