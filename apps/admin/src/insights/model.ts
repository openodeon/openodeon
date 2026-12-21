/**
 * What the insights screens compute without React: the range of days and its presets, the address
 * search, the hourly curve folded into hours of the day, and CSV files.
 */
import { toZonedInput } from "../forms/time.ts";
import type { DayRange, InsightsSection } from "./api.ts";

export const INSIGHTS_TABS = [
  "overview",
  "content",
  "partners",
  "promos",
  "push",
  "website",
] as const satisfies readonly InsightsSection[];
export type InsightsTab = (typeof INSIGHTS_TABS)[number];

/** The longest range one read covers, in days (the server's `INSIGHTS_RANGE_MAX_DAYS`). */
export const RANGE_MAX_DAYS = 366;
/** The range shown first: the last 30 days, today included. */
export const DEFAULT_RANGE_DAYS = 30;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const dayNumber = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000;

/** `YYYY-MM-DD` plus a number of days. */
export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** Today's calendar day in `timeZone`. */
export function todayIn(timeZone: string, now = new Date()): string {
  return toZonedInput(now.toISOString(), timeZone).slice(0, 10);
}

/** The number of days of a range, both ends included. */
export const rangeLength = (r: DayRange) => dayNumber(r.to) - dayNumber(r.from) + 1;

/** Whether the server reads this range: real days, in order, at most a year. */
export function validRange(r: DayRange): boolean {
  if (!DAY.test(r.from) || !DAY.test(r.to)) return false;
  if (Number.isNaN(dayNumber(r.from)) || Number.isNaN(dayNumber(r.to))) return false;
  const n = rangeLength(r);
  return n >= 1 && n <= RANGE_MAX_DAYS;
}

/** The last `days` days, today included. */
export function lastDays(timeZone: string, days: number, now = new Date()): DayRange {
  const to = todayIn(timeZone, now);
  return { from: addDays(to, -(days - 1)), to };
}

export interface InsightsSearch {
  tab: InsightsTab;
  from?: string;
  to?: string;
}

/** The tab and range of the address; a tab or day it does not know is left out. */
export function readInsightsSearch(s: Record<string, unknown>): InsightsSearch {
  const tab = INSIGHTS_TABS.find((x) => x === s.tab) ?? "overview";
  const day = (v: unknown) => (typeof v === "string" && DAY.test(v) ? v : undefined);
  return { tab, from: day(s.from), to: day(s.to) };
}

/** The range of the address, else the default one. */
export function rangeOf(search: { from?: string; to?: string }, timeZone: string): DayRange {
  if (search.from && search.to) return { from: search.from, to: search.to };
  return lastDays(timeZone, DEFAULT_RANGE_DAYS);
}

/** The preset whose range this is: a number of last days ending today, else none. */
export function lastDaysOf(r: DayRange, timeZone: string, now = new Date()): number | null {
  return r.to === todayIn(timeZone, now) && validRange(r) ? rangeLength(r) : null;
}

/** `YYYY-MM` of a day. */
export const monthOfDay = (day: string) => day.slice(0, 7);

/** `YYYY-MM` plus a number of months. */
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}

/**
 * The cells of a month's calendar, in rows of seven from the weekday `first` (1 Monday to
 * 7 Sunday): a day, or null before the month's first one.
 */
export function monthCells(month: string, first: number): (string | null)[] {
  const start = new Date(`${month}-01T00:00:00Z`);
  const lead = ((start.getUTCDay() || 7) - first + 7) % 7;
  const days = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
  return [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: days }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`),
  ];
}

/**
 * The marks of a chart's axis, from zero: steps of a round number, the last one at or above `max`.
 * `unit` is what a mark counts in (60 for seconds read as minutes): a step is a whole number of it.
 */
export function axisSteps(max: number, unit = 1): { step: number; count: number } {
  const top = Math.max(0, max) / unit;
  if (top === 0) return { step: unit, count: 1 };
  const raw = top / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  const round = Math.max(1, [1, 2, 5, 10].find((k) => k * power >= raw)! * power);
  return { step: round * unit, count: Math.max(1, Math.ceil(top / round)) };
}

/** Sessions of the hourly curve per hour of the day (0 to 23), summed over the range. */
export function sessionsByHourOfDay(
  hours: readonly { hour: string; sessions: number }[],
): number[] {
  const out = Array.from({ length: 24 }, () => 0);
  for (const h of hours) {
    const at = Number(h.hour.slice(11, 13));
    if (at >= 0 && at < 24) out[at]! += h.sessions;
  }
  return out;
}

/** A ratio's value in a CSV file: the number, or empty when it has none. */
export const csvRatio = (v: number | null) => (v === null ? "" : Number(v.toFixed(4)));

type CsvValue = string | number | null | undefined;

/**
 * One CSV cell. A text a spreadsheet would run as a formula (it starts with `=`, `+`, `-`, `@` or a
 * control character) is prefixed with `'`: referrers and page titles come from outside.
 */
function cell(v: CsvValue): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return String(v);
  const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

/** A CSV file (RFC 4180, CRLF line ends) of a header and its rows. */
export function toCsv(header: readonly string[], rows: readonly (readonly CsvValue[])[]): string {
  return [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

/** Saves a CSV file, with a byte order mark so spreadsheet programs read it as UTF-8. */
export function downloadCsv(name: string, csv: string) {
  const blob = new Blob(["﻿", csv], { type: "text/csv;charset=utf-8" });
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

/** The name of an export: the event, what it holds and its days. */
export const csvName = (eventSlug: string, what: string, r: DayRange) =>
  `${eventSlug}-${what}-${r.from}-${r.to}.csv`;

/** Browser families by their names, which are not translated (`STAT_BROWSERS`, but `other`). */
export const BROWSER_NAMES: Readonly<Record<string, string>> = {
  chrome: "Chrome",
  safari: "Safari",
  firefox: "Firefox",
  edge: "Edge",
  samsung: "Samsung Internet",
  opera: "Opera",
};

/** Operating system families by their names, which are not translated (`STAT_OSES`, but `other`). */
export const SYSTEM_NAMES: Readonly<Record<string, string>> = {
  ios: "iOS",
  android: "Android",
  windows: "Windows",
  macos: "macOS",
  linux: "Linux",
  chromeos: "ChromeOS",
};

/** The country of an ISO 3166-1 alpha-2 code in `locale`, or null when Intl has none. */
export function countryName(code: string, locale: string): string | null {
  try {
    return new Intl.DisplayNames([locale], { type: "region", fallback: "none" }).of(code) ?? null;
  } catch {
    return null;
  }
}

/** A language tag's name in `locale`, or the tag when Intl has none. */
export function localeName(tag: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: "language" }).of(tag) ?? tag;
  } catch {
    return tag;
  }
}

/** A URL path as a person reads it: percent-escapes decoded where they decode. */
export function readablePath(path: string): string {
  try {
    return decodeURI(path);
  } catch {
    return path;
  }
}
