/**
 * Visitor filters of a list (`activities@1`, `lineup@1`, `schedule@1`), as CONTRACT.md, "Visitor
 * filters", says and `@openodeon/schema`'s `filters.ts` rules: what each block offers, the picks of
 * the request, the items they keep, the counts, and the markup the client runtime enhances
 * (`client/filter.ts`).
 *
 * A pick is a query parameter written `a,b` (`?type=`, `?tag.<kind>=`, `?tag=`, `?day=`,
 * `?place=`). The server renders every item and hides those the picks leave out, so a page
 * without the script and a shared link show the same list, and every option, "Clear" and "Clear
 * all" is a link to the page with the pick changed. An option is `nofollow`: a crawler would walk
 * every combination of them.
 */
import {
  FILTER_OPTION_SEARCH_MIN,
  filterCounts,
  filterKeeps,
  filterLayout,
  parseFilterPick,
  writeFilterPick,
  type FilterItemValues,
  type FilterLayout,
  type MessageDescriptor,
} from "@openodeon/schema";
import type { Child } from "hono/jsx";
import { messages } from "./messages.ts";
import type { RenderContext } from "./types.ts";
import { href } from "./url.ts";

/** What a visitor picked in the address, which a link to the same page keeps. */
const PICKS = new Set(["day", "month", "page", "place", "season", "tag", "type"]);

/**
 * The address of the page being rendered with `params` set on its query: a day tab, a filter's
 * option, a month of the calendar. A pick of several values keeps its commas (`a,b`).
 */
export function selfHref(ctx: RenderContext, params: Record<string, string | undefined>): string {
  const keep: Record<string, string | undefined> = {};
  for (const [k, v] of ctx.query) if (PICKS.has(k) || k.startsWith("tag.")) keep[k] = v;
  return href(ctx, ctx.path, { ...keep, ...params }).replaceAll("%2C", ",");
}

/** One choice of a visitor filter: a tag's id, a festival day or month, a type's or a place's id. */
export interface FilterOption {
  value: string;
  label: string;
}

/**
 * The query parameter of a visitor filter: `tag`, `day`, `type`, `place`, or `tag.<kind>` for one
 * of the tag filters of an activities block, one per tag kind.
 */
export type FilterParam = "tag" | "day" | "type" | "place" | `tag.${string}`;

/** A filter a block asks for: its parameter, its name, its options and what an item holds of it. */
export interface FilterSpec<T> {
  param: FilterParam;
  name: string;
  options: readonly FilterOption[];
  values: (item: T) => readonly string[] | undefined;
}

/** A filter a block offers, with the request's pick and what each option would keep. */
export interface OfferedFilter {
  param: FilterParam;
  name: string;
  options: readonly FilterOption[];
  picked: string[];
  /** Per option, the items it would keep with the other filters' picks (`filterCounts`). */
  counts: Record<string, number>;
}

/** A block's visitor filters over its items, as the request picks them. */
export interface ListFilters<T> {
  /** The filters offered (two options or more), in the block's order. */
  filters: OfferedFilter[];
  layout: FilterLayout | null;
  /** Whether some filter has a pick. */
  narrowed: boolean;
  /** How many items the picks keep. */
  kept: number;
  /**
   * Whether an option that would keep nothing is dimmed and refused. A timetable counts the day it
   * shows, but a pick holds across its days: it dims none.
   */
  dims: boolean;
  keeps(item: T): boolean;
  /** What a filtered item carries: its values, its name for the search, `hidden` when left out. */
  attrs(item: T, name: string): Record<string, string | boolean | undefined>;
}

/** The attribute of an item holding the values a parameter reads: every tag filter reads its tags. */
export function valuesAttr(param: string): string {
  if (param === "day") return "data-odeon-days";
  if (param === "type") return "data-odeon-types";
  if (param === "place") return "data-odeon-places";
  return "data-odeon-tags";
}

/**
 * The filters of `specs` a block offers over `items`, the picks of the request (`parseFilterPick`
 * of each parameter), the items they keep and each option's count. `dims: false` for a list that
 * shows part of what the picks hold (a timetable's day).
 */
export function listFilters<T>(
  ctx: RenderContext,
  items: readonly T[],
  specs: readonly FilterSpec<T>[],
  { dims = true }: { dims?: boolean } = {},
): ListFilters<T> {
  const offered = specs.filter((s) => s.options.length > 1);
  const optionValues = Object.fromEntries(
    offered.map((s) => [s.param, s.options.map((o) => o.value)]),
  );
  const picks = Object.fromEntries(
    offered.map((s) => [s.param, parseFilterPick(ctx.query.get(s.param), optionValues[s.param]!)]),
  );
  const held = new Map<T, FilterItemValues>(
    items.map((item) => [
      item,
      Object.fromEntries(offered.map((s) => [s.param, s.values(item) ?? []])),
    ]),
  );
  const counts = filterCounts(optionValues, [...held.values()], picks);
  const keeps = (item: T) => filterKeeps(held.get(item) ?? {}, picks);
  return {
    filters: offered.map((s) => ({
      param: s.param,
      name: s.name,
      options: s.options,
      picked: picks[s.param]!,
      counts: counts[s.param]!,
    })),
    layout: filterLayout(offered.map((s) => s.options.length)),
    narrowed: offered.some((s) => picks[s.param]!.length > 0),
    kept: items.filter(keeps).length,
    dims,
    keeps,
    attrs: (item, name) => {
      const values = held.get(item) ?? {};
      const byAttr = new Map<string, Set<string>>();
      for (const s of offered) {
        const attr = valuesAttr(s.param);
        const set = byAttr.get(attr) ?? new Set<string>();
        for (const v of values[s.param] ?? []) set.add(v);
        byAttr.set(attr, set);
      }
      return {
        "data-odeon-item": "",
        ...Object.fromEntries(
          [...byAttr].map(([attr, set]) => [attr, set.size ? [...set].join(" ") : undefined]),
        ),
        "data-odeon-name": name,
        hidden: keeps(item) ? undefined : true,
      };
    },
  };
}

/**
 * A message with a count in each plural form of the locale, `#` for the number, as `data-{category}`
 * attributes the runtime picks from with `Intl.PluralRules` (it holds no text). `wrap` puts each
 * form in a longer text.
 */
export function pluralAttrs(
  ctx: RenderContext,
  message: MessageDescriptor,
  wrap: (form: string) => string = (form) => form,
): Record<string, string> {
  let rules: Intl.PluralRules;
  let numbers: Intl.NumberFormat;
  try {
    rules = new Intl.PluralRules(ctx.locale);
    numbers = new Intl.NumberFormat(ctx.locale);
  } catch {
    rules = new Intl.PluralRules("en");
    numbers = new Intl.NumberFormat("en");
  }
  const wanted = rules.resolvedOptions().pluralCategories.length;
  const forms: Record<string, string> = {};
  // Counts are whole numbers: a form only fractions take is not one; millions take one in some
  // languages.
  for (const n of [...Array.from({ length: 201 }, (_, i) => i), 1000, 1_000_000]) {
    if (Object.keys(forms).length >= wanted) break;
    const key = `data-${rules.select(n)}`;
    if (key in forms) continue;
    const text = ctx.t(message, { count: n });
    const written = [numbers.format(n), String(n)].find((s) => text.includes(s));
    if (written !== undefined) forms[key] = wrap(text.replace(written, "#"));
  }
  return forms;
}

const pickHref = (ctx: RenderContext, param: string, values: string[], options: string[]) =>
  selfHref(ctx, { [param]: writeFilterPick(values, options) || undefined, page: undefined });

/** The address with `value` added to the filter's pick, or taken out of it. */
function toggledHref(ctx: RenderContext, f: OfferedFilter, value: string): string {
  const next = f.picked.includes(value)
    ? f.picked.filter((v) => v !== value)
    : [...f.picked, value];
  return pickHref(
    ctx,
    f.param,
    next,
    f.options.map((o) => o.value),
  );
}

function Chevron() {
  return (
    <svg class="filter-chevron" viewBox="0 0 12 12" aria-hidden="true" focusable="false">
      <path d="M2.5 4.5 6 8l3.5-3.5" />
    </svg>
  );
}

/** A filter as a row of toggle chips, without counts: the `chips` layout. */
function FilterChipRow({ ctx, filter }: { ctx: RenderContext; filter: OfferedFilter }) {
  return (
    <div
      class="chips filter-chips"
      role="group"
      aria-label={filter.name}
      data-odeon-filter={filter.param}
    >
      {filter.options.map((o) => (
        <a
          href={toggledHref(ctx, filter, o.value)}
          rel="nofollow"
          role="checkbox"
          aria-checked={filter.picked.includes(o.value) ? "true" : "false"}
          data-odeon-filter-value={o.value}
        >
          {o.label}
        </a>
      ))}
    </div>
  );
}

/**
 * A filter of the `bar` layout: a control that opens its options (`<details>`, so it opens without
 * the script), a popover on a wide screen and a bottom sheet on a narrow one.
 */
function FilterMenu({
  ctx,
  filter,
  kept,
  dims,
}: {
  ctx: RenderContext;
  filter: OfferedFilter;
  kept: number;
  dims: boolean;
}) {
  const { picked, name } = filter;
  const one = picked.length === 1 ? filter.options.find((o) => o.value === picked[0]) : undefined;
  const label =
    picked.length === 0
      ? name
      : one
        ? `${name}, ${one.label}`
        : `${name}, ${ctx.t(messages.filterSelected, { count: picked.length })}`;
  const values = filter.options.map((o) => o.value);
  return (
    <details class="filter" data-odeon-filter={filter.param} data-odeon-filter-name={name}>
      <summary
        class="filter-control"
        aria-label={label}
        {...pluralAttrs(ctx, messages.filterSelected, (form) => `${name}, ${form}`)}
      >
        <span data-odeon-filter-label="">{one ? one.label : name}</span>
        <span
          class="filter-badge"
          data-odeon-filter-badge=""
          hidden={picked.length < 2 ? true : undefined}
        >
          {picked.length}
        </span>
        <Chevron />
      </summary>
      <div class="filter-panel" role="group" aria-label={name}>
        <div class="filter-head">
          <p class="filter-title">{name}</p>
          <a
            class="filter-clear"
            href={picked.length ? pickHref(ctx, filter.param, [], values) : undefined}
            aria-disabled={picked.length ? undefined : "true"}
            data-odeon-filter-clear=""
          >
            {ctx.t(messages.filterClear)}
          </a>
        </div>
        {filter.options.length > FILTER_OPTION_SEARCH_MIN ? (
          // Shown by the runtime: searching needs it.
          <div class="filter-find" data-odeon-filter-find="" hidden>
            <input
              type="search"
              aria-label={ctx.t(messages.filterSearch)}
              placeholder={ctx.t(messages.filterSearch)}
              autocomplete="off"
              spellcheck={false}
            />
          </div>
        ) : null}
        <ul class="filter-options">
          {filter.options.map((o) => {
            const on = picked.includes(o.value);
            const count = filter.counts[o.value] ?? 0;
            const off = dims && count === 0 && !on;
            return (
              <li>
                <a
                  class="filter-option"
                  href={off ? undefined : toggledHref(ctx, filter, o.value)}
                  rel="nofollow"
                  role="checkbox"
                  aria-checked={on ? "true" : "false"}
                  aria-disabled={off ? "true" : undefined}
                  data-odeon-filter-value={o.value}
                >
                  <span class="filter-check" aria-hidden="true" />
                  <span class="filter-option-label" data-odeon-filter-text="">
                    {o.label}
                  </span>
                  <span class="filter-count" data-odeon-filter-count="">
                    {count}
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
        {/* Shown by the runtime: closing the panel needs it. */}
        <div class="filter-foot" data-odeon-filter-foot="" hidden>
          <ShowButton ctx={ctx} count={kept} />
        </div>
      </div>
    </details>
  );
}

/** "Show N results", which the runtime writes and makes close the panel. */
function ShowButton({ ctx, count }: { ctx: RenderContext; count: number }) {
  return (
    <button
      type="button"
      class="cta filter-show"
      data-odeon-filter-show=""
      {...pluralAttrs(ctx, messages.filterShow)}
    >
      {ctx.t(messages.filterShow, { count })}
    </button>
  );
}

/** The address with none of the block's filters picked. */
function clearAllHref(ctx: RenderContext, filters: readonly OfferedFilter[]): string {
  return selfHref(ctx, {
    ...Object.fromEntries(filters.map((f) => [f.param, undefined])),
    page: undefined,
  });
}

/**
 * A block's search box, its filters as its layout draws them, and the line that says how many
 * items are kept with "Clear all", in that order. The line shows while a pick narrows the list
 * and something is kept; when nothing is, the empty state says so. `before` goes first (the season chips of a
 * schedule). `search` is the search box's id and label, when the block offers one.
 */
export function Filters<T>({
  ctx,
  list,
  search,
  before,
}: {
  ctx: RenderContext;
  list: ListFilters<T>;
  search?: { id: string; label: string } | undefined;
  before?: Child;
}) {
  return (
    <div
      class="filters"
      data-odeon-filters=""
      data-odeon-filter-undimmed={list.dims ? undefined : ""}
    >
      {before}
      {search ? (
        // Shown by the runtime: searching needs it.
        <div class="filter-search" role="search" data-odeon-filter-search="" hidden>
          <label class="visually-hidden" for={search.id}>
            {search.label}
          </label>
          <input
            type="search"
            id={search.id}
            placeholder={search.label}
            autocomplete="off"
            spellcheck={false}
          />
        </div>
      ) : null}
      {list.layout === "chips" ? (
        <FilterChipRow ctx={ctx} filter={list.filters[0]!} />
      ) : list.layout === "bar" ? (
        <div class="filter-bar">
          {list.filters.map((f) => (
            <FilterMenu ctx={ctx} filter={f} kept={list.kept} dims={list.dims} />
          ))}
        </div>
      ) : null}
      <div class="filter-status" role="status" data-odeon-filter-status="">
        <p hidden={list.narrowed && list.kept > 0 ? undefined : true}>
          <span data-odeon-filter-results="" {...pluralAttrs(ctx, messages.filterResults)}>
            {ctx.t(messages.filterResults, { count: list.kept })}
          </span>
          <a href={clearAllHref(ctx, list.filters)} data-odeon-filter-clear-all="">
            {ctx.t(messages.filterClearAll)}
          </a>
        </p>
      </div>
    </div>
  );
}

/**
 * What a filtered block shows in place of its list when nothing is kept, `shown` when that is
 * so for another reason (an agenda's page, a calendar without a day). "Clear all" only where a
 * filter is offered. A live region, as the status line is, so its showing is announced.
 */
export function FilterEmpty<T>({
  ctx,
  list,
  shown = list.kept === 0,
}: {
  ctx: RenderContext;
  list: ListFilters<T>;
  shown?: boolean;
}) {
  return (
    <div
      class="filter-empty"
      role="status"
      data-odeon-filter-empty=""
      hidden={shown ? undefined : true}
    >
      <p>{ctx.t(messages.filterEmpty)}</p>
      {list.filters.length ? (
        <a
          class="cta cta-secondary"
          href={clearAllHref(ctx, list.filters)}
          data-odeon-filter-clear-all=""
        >
          {ctx.t(messages.filterClearAll)}
        </a>
      ) : null}
    </div>
  );
}

/** The tags of a kind that at least one of `items` holds, in the tags' order, as filter options. */
export function tagOptions(
  ctx: RenderContext,
  items: readonly { tagIds?: string[] | undefined }[],
  kind: string | undefined,
): FilterOption[] {
  if (!kind) return [];
  const held = new Set(items.flatMap((i) => i.tagIds ?? []));
  return (
    ctx.data.query({ source: "tags", filter: { kind }, sort: "position" }) as {
      id: string;
      name: string;
    }[]
  )
    .filter((tag) => held.has(tag.id))
    .map((tag) => ({ value: tag.id, label: tag.name }));
}
