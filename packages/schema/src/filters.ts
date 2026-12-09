/**
 * Visitor filters of a list (`activities@1`, `lineup@1`, `schedule@1`): the rules of the website
 * and the admin's preview. The apps run the same rules in the Rust core (`crates/core/src/filters.rs`),
 * and `packages/schema/vectors/filters.json` holds both. CONTRACT.md, "Visitor filters", says how
 * each client draws them.
 *
 * - A filter is offered when it has two options or more.
 * - Within a filter the visitor picks any number of options, and an item is kept when it holds
 *   one of them (or). Across filters an item is kept when it is kept by each (and). No pick keeps
 *   every item.
 * - A pick is written `a,b` (the options' values, in the options' order, joined by commas): the
 *   website's query parameter, which the apps' state mirrors.
 * - A block with one filter of at most `FILTER_CHIPS_MAX` options draws it as chips in the list's
 *   flow (`chips`); any other block draws a bar of one control per filter, each opening its
 *   options (`bar`).
 * - Each option counts the items it would keep with the picks of the other filters (and the
 *   search) as they are.
 */

/** The most options a block's only filter has to be drawn as chips. */
export const FILTER_CHIPS_MAX = 6;

/** A filter's options get a search field of their own past this many. */
export const FILTER_OPTION_SEARCH_MIN = 10;

/** How a block draws its filters. */
export type FilterLayout = "chips" | "bar";

/**
 * How a block draws filters with these numbers of options, those with fewer than two left out:
 * `chips` for one filter of at most `FILTER_CHIPS_MAX` options, `bar` otherwise, null for none.
 */
export function filterLayout(optionCounts: readonly number[]): FilterLayout | null {
  const offered = optionCounts.filter((n) => n > 1);
  if (offered.length === 0) return null;
  return offered.length === 1 && offered[0]! <= FILTER_CHIPS_MAX ? "chips" : "bar";
}

/**
 * The values of a pick as written (`a,b`), keeping those `options` offers, in their order, each
 * once. Absent, empty or nothing offered: no pick.
 */
export function parseFilterPick(
  written: string | null | undefined,
  options: readonly string[],
): string[] {
  if (!written) return [];
  const asked = new Set(written.split(","));
  return options.filter((o) => asked.has(o));
}

/** A pick as written: its values in the options' order, joined by commas. Empty for no pick. */
export function writeFilterPick(values: Iterable<string>, options: readonly string[]): string {
  const set = new Set(values);
  return options.filter((o) => set.has(o)).join(",");
}

/** The picks of a block's filters, by filter key; a filter without a pick is absent or empty. */
export type FilterPickMap = Readonly<Record<string, readonly string[] | undefined>>;

/** What an item holds for each filter, by filter key; a filter it holds nothing of is absent. */
export type FilterItemValues = Readonly<Record<string, readonly string[] | undefined>>;

/** Whether the picks keep an item: for each filter picked, the item holds one of its values. */
export function filterKeeps(
  values: FilterItemValues,
  picks: FilterPickMap,
  skip?: string,
): boolean {
  for (const key in picks) {
    const pick = picks[key];
    if (key === skip || !pick || pick.length === 0) continue;
    const held = values[key];
    if (!held || !pick.some((v) => held.includes(v))) return false;
  }
  return true;
}

/**
 * For each filter of `options`, how many of `items` each option would keep: the items the other
 * filters' picks keep that hold the option. `items` are those the search keeps.
 */
export function filterCounts(
  options: Readonly<Record<string, readonly string[]>>,
  items: readonly FilterItemValues[],
  picks: FilterPickMap,
): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const key in options) {
    const counts: Record<string, number> = {};
    for (const o of options[key]!) counts[o] = 0;
    for (const item of items) {
      if (!filterKeeps(item, picks, key)) continue;
      for (const v of new Set(item[key] ?? [])) if (v in counts) counts[v]!++;
    }
    out[key] = counts;
  }
  return out;
}

/**
 * A tag kind's name where the block gives the filter none: its slug read as words,
 * `artist-category` as "Artist category".
 */
export function tagKindLabel(kind: string): string {
  const words = kind.replaceAll("-", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}
