/**
 * What a page reads of the request's query. A visitor writes the address, so a value that picks
 * nothing on the page is left out before the page is keyed and rendered: it is the plain page, and
 * takes no entry of the page cache.
 *
 * Each block says which parameters it reads and which values it knows (`BlockRenderer.query`).
 * They may be more than it offers (a tag none of its items holds), never fewer: a value left out
 * here is one no block of the page would take.
 */
import {
  DAY_CHIPS_MAX,
  monthOf,
  parseFilterPick,
  type BlockJson,
  type LayoutSnapshot,
  type SessionItem,
} from "@openodeon/schema";
import type { BlockRenderer, QueryReads, QueryScope } from "./blocks/contract.ts";
import { blockEdition, editionData } from "./editions.ts";
import { flatBlocks, renderQuery, type QueryInput } from "./query.ts";
import { sessionDay, timeFormat } from "./time.ts";
import type { FeedItems, FeedName, SiteData, SnapshotPage } from "./types.ts";

const itemsOf = <F extends FeedName>(data: SiteData, feed: F): FeedItems[F][] =>
  data.list?.(feed) ?? [];

/** The ids of the tags of `kind`. */
export function tagIds({ data }: QueryScope, kind: string): string[] {
  return itemsOf(data, "tags").flatMap((tag) => (tag.kind === kind ? [tag.id] : []));
}

/** The ids of a feed's items. */
export function feedIds({ data }: QueryScope, feed: "activity-types" | "places"): string[] {
  return itemsOf(data, feed).map((item) => item.id);
}

/** How many pages of `size` a feed's items fill. */
export function pagesOf({ data }: QueryScope, feed: "articles" | "sessions", size: number): number {
  return Math.ceil(itemsOf(data, feed).length / size);
}

/** The festival days found of each edition's data, by time zone and start of the day. */
const found = new WeakMap<SiteData, Map<string, string[]>>();

/** The festival days the edition has sessions on, in order. */
export function sessionDays({ data, held, timeZone, dayStartsAt }: QueryScope): string[] {
  let byZone = found.get(held);
  if (!byZone) found.set(held, (byZone = new Map()));
  const key = `${timeZone} ${dayStartsAt}`;
  let days = byZone.get(key);
  if (!days) {
    const format = timeFormat("en", timeZone, dayStartsAt);
    const set = new Set<string>();
    for (const session of itemsOf(data, "sessions") as SessionItem[]) {
      const day = sessionDay(format, session);
      if (day !== undefined) set.add(day);
    }
    days = [...set].sort();
    byZone.set(key, days);
  }
  return days;
}

/** The options of a day filter: the days, and past `DAY_CHIPS_MAX` of them their months too. */
export function dayFilterOptions(scope: QueryScope): string[] {
  const days = sessionDays(scope);
  return days.length > DAY_CHIPS_MAX ? [...days, ...new Set(days.map(monthOf))] : days;
}

/** Whether `value` is a date of the calendar (`YYYY-MM-DD`). */
export function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const at = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(at) && new Date(at).toISOString().startsWith(value);
}

/** What each block of the page reads of the query. */
function readsOf(
  snapshot: LayoutSnapshot,
  data: SiteData,
  page: SnapshotPage,
  renderers: ReadonlyMap<string, BlockRenderer>,
  variantOf: (renderer: BlockRenderer, block: BlockJson) => string,
): QueryReads[] {
  const { event } = snapshot;
  return flatBlocks(page.blocks as BlockJson[]).flatMap((block) => {
    const renderer = renderers.get(block.type);
    if (!renderer?.query) return [];
    // In the edition it is rendered in, or not at all.
    const id = blockEdition(block, event.editionId);
    const edition = id === undefined ? event : event.editions?.[id];
    const held = id === undefined ? data : data.edition?.(id);
    const own = id === undefined ? data : editionData(data, id);
    if (!edition || !held || !own) return [];
    const { timeZone, dayStartsAt } = edition;
    const scope: QueryScope = {
      data: own,
      held,
      timeZone,
      dayStartsAt,
      seasons: Object.keys(event.seasons ?? {}),
    };
    return [renderer.query({ scope, props: block.props, variant: variantOf(renderer, block) })];
  });
}

/**
 * The query of a request as `page` reads it, sorted by name: the parameters its blocks read, with
 * values they know, a filter's pick in one order and `page` within the pages there are. The
 * outcome of a form post is kept as it is, on any page: such a page is never cached. Without a
 * page (an item's page, a 404) nothing else is.
 */
export function readQuery(
  snapshot: LayoutSnapshot,
  data: SiteData,
  page: SnapshotPage | undefined,
  query: QueryInput,
  renderers: ReadonlyMap<string, BlockRenderer>,
  variantOf: (renderer: BlockRenderer, block: BlockJson) => string,
): URLSearchParams {
  const asked = renderQuery(query);
  const out = new URLSearchParams();
  if (asked.size === 0) return out;
  const reads = page ? readsOf(snapshot, data, page, renderers, variantOf) : [];
  for (const [param, value] of asked) {
    if (param === "sent" || param === "error") out.set(param, value);
    else if (param === "reason" || param === "fields") {
      if (asked.has("error")) out.set(param, value);
    } else if (param === "page") {
      const pages = Math.max(1, ...reads.map((r) => r.pages ?? 1));
      const n = Math.min(pages, Number.parseInt(value, 10));
      if (n > 1) out.set(param, String(n));
    } else if (reads.some((r) => r.values?.[param]?.(value))) out.set(param, value);
    else {
      const options = [...new Set(reads.flatMap((r) => r.picks?.[param] ?? []))];
      const pick = parseFilterPick(value, options).join(",");
      if (pick) out.set(param, pick);
    }
  }
  return out;
}
