/**
 * `createSiteData`: a `SiteData` from the two things a caller has over the core's collections,
 * resolving a query and listing a feed. Lookups by id and by slug are indexed on first use. And
 * what the blocks of the website and of the app read through one: a block's query
 * (`queryItems`), and items under their tags (`tagGroups`).
 */
import { QUERY_SOURCES, type DataQuery } from "@openodeon/schema";
import type { DetailFeed, FeedItems, FeedName, QueryFeed, SiteData } from "./types.ts";

export interface SiteDataSource {
  /**
   * The items a query resolves to: `JSON.parse(collection.resolve(JSON.stringify(query), context))`
   * over the collection of the query's source, with `context` holding the render's `now`.
   */
  query(query: DataQuery): unknown[];
  /**
   * Every item of a feed, for the id and slug indexes. Default: `query({ source: feed })`. Pass
   * it when the caller keeps the list across renders. The feeds that are not query sources
   * (`forms`, `maps`, `map-features`, `collections`, `promos`, `activity-types` and
   * `ticket-types`) have their
   * items from here only: without `items`, no form is found and a form block renders nothing, no
   * map is drawn, custom items are presented without their collection's schema, no promo shows and
   * activities are shown without their type. `undefined` for a feed means the default.
   */
  items?(feed: FeedName): unknown[] | undefined;
  /** The same edition in another locale, when the caller holds it. */
  inLocale?(locale: string): SiteData | undefined;
  /** Another edition the snapshot lists, in the same locale, when the caller holds it. */
  edition?(id: string): SiteData | undefined;
}

const isQueryFeed = (feed: FeedName): feed is QueryFeed =>
  (QUERY_SOURCES as readonly string[]).includes(feed);

/**
 * A `SiteData` over a query resolver. Indexes live as long as the returned object: make one per
 * render, or keep one while the feeds it reads have not changed.
 */
export function createSiteData(source: SiteDataSource): SiteData {
  const byId = new Map<FeedName, Map<string, unknown>>();
  const bySlug = new Map<FeedName, Map<string, unknown>>();
  const list = (feed: FeedName) =>
    (source.items?.(feed) ?? (isQueryFeed(feed) ? source.query({ source: feed }) : [])) as {
      id: string;
      slug?: string;
    }[];
  const ids = (feed: FeedName) => {
    let index = byId.get(feed);
    if (!index) {
      index = new Map(list(feed).map((item) => [item.id, item]));
      byId.set(feed, index);
    }
    return index;
  };
  const slugs = (feed: FeedName) => {
    let index = bySlug.get(feed);
    if (!index) {
      index = new Map();
      // The first item wins, should two share a slug.
      for (const item of ids(feed).values() as Iterable<{ slug?: string }>) {
        if (item.slug && !index.has(item.slug)) index.set(item.slug, item);
      }
      bySlug.set(feed, index);
    }
    return index;
  };
  return {
    query: (query) => source.query(query),
    get: <F extends FeedName>(feed: F, id: string) => ids(feed).get(id) as FeedItems[F] | undefined,
    list: <F extends FeedName>(feed: F) => [...ids(feed).values()] as FeedItems[F][],
    bySlug: <F extends DetailFeed>(feed: F, slug: string) =>
      slugs(feed).get(slug) as FeedItems[F] | undefined,
    ...(source.inLocale ? { inLocale: source.inLocale } : {}),
    ...(source.edition ? { edition: source.edition } : {}),
  };
}

/**
 * The items a data block shows: its query resolved by the caller's core. A data block whose query
 * resolves to nothing renders nothing, its heading included: return `null` when this is
 * empty. `fallback` is the block's default query, used when the props hold none.
 */
export function queryItems<F extends QueryFeed>(
  ctx: { data: SiteData },
  source: F,
  query: DataQuery | undefined,
  fallback?: Omit<DataQuery, "source">,
): FeedItems[F][] {
  const q = query ?? { source, ...fallback };
  if (q.source !== source) return [];
  return ctx.data.query(q) as FeedItems[F][];
}

/** Items under one heading: a tag's, or the rest. `key` is the tag's id, empty for the rest. */
export interface TagGroup<T> {
  key: string;
  label: string;
  items: T[];
}

/**
 * `items` under each tag of `kind` that one of them holds, in the tags' order, an item under the
 * first of its tags. Items without such a tag come last under `other`. Without a kind, or when no
 * item holds a tag of it, there is one group without a label.
 */
export function tagGroups<T extends { tagIds?: string[] | undefined }>(
  ctx: { data: SiteData },
  items: T[],
  kind: string | undefined,
  other: string,
): TagGroup<T>[] {
  const tags = kind
    ? (ctx.data.query({
        source: "tags",
        filter: { kind },
        sort: "position",
      }) as FeedItems["tags"][])
    : [];
  const groups: TagGroup<T>[] = tags.map((tag) => ({ key: tag.id, label: tag.name, items: [] }));
  const rest: T[] = [];
  for (const item of items) {
    const group = groups.find((g) => item.tagIds?.includes(g.key));
    (group ? group.items : rest).push(item);
  }
  const filled = groups.filter((g) => g.items.length > 0);
  if (filled.length === 0) return [{ key: "", label: "", items }];
  if (rest.length > 0) filled.push({ key: "", label: other, items: rest });
  return filled;
}
