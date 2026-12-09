/** An in-memory data accessor, so tests render without a server. */
import type { DataQuery } from "@openodeon/schema";
import { createSiteData } from "../src/data.ts";
import type { FeedItems, FeedName, SiteData } from "../src/types.ts";

export type MemoryFeeds = { [F in FeedName]?: FeedItems[F][] } & Record<
  string,
  unknown[] | undefined
>;

export interface MemoryDataOptions {
  /** Items per feed, already flattened to one locale. A custom collection is `collection:<key>`. */
  feeds: MemoryFeeds;
  /**
   * The query resolver: the core's `resolveQuery(query, items, context)` wrapped to take and
   * return values. Without one, a query gives every item of its source in stored order, cut to
   * its `limit`: enough for tests that do not depend on filters or sorts.
   */
  resolve?: (query: DataQuery, items: unknown[]) => unknown[];
  /** The same data in other locales, by tag. */
  locales?: Record<string, SiteData>;
  /** Other editions the snapshot lists, by id. */
  editions?: Record<string, SiteData>;
}

/** A `SiteData` over arrays. */
export function memoryData(options: MemoryDataOptions): SiteData {
  const feedOf = (q: DataQuery) =>
    q.source === "custom" ? `collection:${q.collection}` : q.source;
  return createSiteData({
    query(query) {
      const items = options.feeds[feedOf(query)] ?? [];
      if (options.resolve) return options.resolve(query, items);
      return query.limit === undefined ? [...items] : items.slice(0, query.limit);
    },
    items: (feed) => options.feeds[feed] ?? [],
    ...(options.locales ? { inLocale: (locale: string) => options.locales?.[locale] } : {}),
    ...(options.editions ? { edition: (id: string) => options.editions?.[id] } : {}),
  });
}
