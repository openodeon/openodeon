/**
 * Calendar dates (`YYYY-MM-DD`) as a calendar lays them out: months, weeks from a locale's first
 * weekday, and the days around a date. Plain dates, no time zone: a session's festival day
 * (`festivalDay`) is what is placed on them. The renderer's calendars and the admin's read these.
 */

/** The month (`YYYY-MM`) of a calendar date. */
export const monthOf = (day: string): string => day.slice(0, 7);

/**
 * The ISO weekday (1 Monday … 7 Sunday) a week starts on in a locale, as `Intl` knows it: Sunday in
 * `en` (the United States), Monday in `de`. Monday where `Intl` does not say.
 */
export function firstWeekday(locale: string): number {
  try {
    const l = new Intl.Locale(locale) as Intl.Locale & {
      getWeekInfo?: () => { firstDay: number };
      weekInfo?: { firstDay: number };
    };
    const first = (l.getWeekInfo?.() ?? l.weekInfo)?.firstDay;
    if (first !== undefined && first >= 1 && first <= 7) return first;
  } catch {
    // A locale `Intl` does not know.
  }
  return 1;
}

/**
 * The weeks of a month (`YYYY-MM`) as a calendar draws them, each seven calendar dates
 * (`YYYY-MM-DD`) from the weekday `first` (ISO, 1 Monday … 7 Sunday), `null` before the month's
 * first day and after its last.
 */
export function monthGrid(month: string, first: number): (string | null)[][] {
  const [year, m] = month.split("-").map(Number) as [number, number];
  const length = new Date(Date.UTC(year, m, 0)).getUTCDate();
  const weekday = new Date(Date.UTC(year, m - 1, 1)).getUTCDay() || 7;
  const lead = (weekday - first + 7) % 7;
  const cells: (string | null)[] = Array.from({ length: lead }, () => null);
  for (let d = 1; d <= length; d++) cells.push(`${month}-${String(d).padStart(2, "0")}`);
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, w) => cells.slice(w * 7, w * 7 + 7));
}

/** The date `n` days after `day` (`YYYY-MM-DD`; `n` may be negative). */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** The ISO weekday (1 Monday … 7 Sunday) of a date. */
export const isoWeekday = (day: string): number => new Date(`${day}T00:00:00Z`).getUTCDay() || 7;

/** The first date of the week `day` is in, for weeks starting on the ISO weekday `first`. */
export function weekStart(day: string, first: number): string {
  return addDays(day, -((isoWeekday(day) - first + 7) % 7));
}

/** The month (`YYYY-MM`) `n` months after `month` (`n` may be negative). */
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}
