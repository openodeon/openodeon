/**
 * Other editions on a site. A snapshot shows one edition, `event.editionId`, and lists in
 * `event.editions` the others its blocks name (`DataQuery.edition`): last year's lineup, a past
 * programme. Nothing else of another edition reaches the site.
 *
 * - A block whose query names a listed edition is rendered in it (`inEdition`): over that
 *   edition's feeds, in its time zone and festival days. A block that names an edition the
 *   snapshot does not list renders nothing.
 * - An item's page is found in the edition the snapshot shows, else in the listed ones, the
 *   latest first (`findInEditions`), and is rendered in the edition it is found in.
 * - A feed of another edition is named `<feed>@<edition id>` (`editionFeed`). Feeds that serve the
 *   same items in every edition (`WIDE_FEEDS`) are read once, from the snapshot's edition.
 */
import {
  blockQueries,
  type BlockJson,
  type DataQuery,
  type SnapshotEdition,
  type SnapshotEvent,
} from "@openodeon/schema";
import { flatBlocks } from "./query.ts";
import { timeFormat, type TimeFormat } from "./time.ts";
import type { DetailFeed, FeedItems, FeedName, RenderContext, SiteData } from "./types.ts";

/** Feeds that serve the same items whatever the edition asked. */
export const WIDE_FEEDS: readonly string[] = [
  "media",
  "tags",
  "categories",
  "seasons",
  "pages",
  "forms",
  "collections",
  "activity-types",
];

/** The name of `feed` as edition `edition` serves it: `sessions@<id>`, or `feed` itself. */
export function editionFeed(feed: string, edition: string | null | undefined): string {
  return edition && !WIDE_FEEDS.includes(feed) ? `${feed}@${edition}` : feed;
}

/** The edition a block's query names, when it is another than `shown`, the snapshot's. */
export function blockEdition(block: BlockJson, shown: string | null): string | undefined {
  const edition = blockQueries(block).find((q) => typeof q.edition === "string")?.edition;
  return edition === undefined || edition === shown ? undefined : edition;
}

/** The feed and the edition a name holds. No edition: the snapshot's. */
export function splitEditionFeed(name: string): { feed: string; edition?: string } {
  const at = name.lastIndexOf("@");
  return at === -1 ? { feed: name } : { feed: name.slice(0, at), edition: name.slice(at + 1) };
}

/**
 * The feeds a list of blocks reads, each drawn by its renderer in `renderers`: each query's source
 * and what each renderer declares. A custom collection's query reads `collection:<key>` and
 * `collections`, whose schema presents its items. A block whose query names another edition reads
 * that edition's feeds (`<feed>@<id>`) but those in `skipped`, and none when the snapshot's
 * `event` does not list it.
 */
export function blockFeeds(
  blocks: readonly BlockJson[],
  event: SnapshotEvent | undefined,
  renderers: ReadonlyMap<string, { reads: readonly FeedName[]; promo?: unknown }>,
  skipped: readonly string[] = [],
): Set<string> {
  const feeds = new Set<string>();
  for (const block of flatBlocks(blocks)) {
    const renderer = renderers.get(block.type);
    if (!renderer) continue;
    const edition = blockEdition(block, event?.editionId ?? null);
    if (edition && !event?.editions?.[edition]) continue;
    const add = (feed: string) => {
      if (edition && skipped.includes(feed)) return;
      feeds.add(editionFeed(feed, edition));
    };
    for (const feed of renderer.reads) add(feed);
    // Promos are the edition shown's: a block of another edition holds no slot.
    if (renderer.promo && !edition) feeds.add("promos");
    const query = block.props.query as { source?: unknown; collection?: unknown } | undefined;
    if (typeof query?.source !== "string") continue;
    if (query.source !== "custom") add(query.source);
    else if (typeof query.collection === "string") {
      add(`collection:${query.collection}`);
      feeds.add("collections");
    }
  }
  return feeds;
}

/** The other editions a snapshot lists, the latest first: by first day, then by id. */
export function listedEditions(event: SnapshotEvent): [string, SnapshotEdition][] {
  return Object.entries(event.editions ?? {}).sort(([a, x], [b, y]) => {
    const [p, q] = [x.startsOn ?? "", y.startsOn ?? ""];
    return p === q ? (a < b ? -1 : 1) : p < q ? 1 : -1;
  });
}

const feedOfQuery = (query: DataQuery): string =>
  query.source === "custom" ? `collection:${query.collection ?? ""}` : query.source;

/**
 * The data of a listed edition over `data`, the snapshot's: its own feeds, and the snapshot's for
 * those that are the same in every edition. Undefined when the caller does not hold it.
 */
export function editionData(data: SiteData, id: string): SiteData | undefined {
  const own = data.edition?.(id);
  if (!own) return undefined;
  const of = (feed: string) => (WIDE_FEEDS.includes(feed) ? data : own);
  return {
    query: (query) => of(feedOfQuery(query)).query(query),
    get: (feed, itemId) => of(feed).get(feed, itemId),
    list: (feed) => of(feed).list?.(feed) ?? [],
    bySlug: (feed, slug) => own.bySlug(feed, slug),
    inLocale: (locale) => {
      const other = data.inLocale?.(locale);
      return other ? editionData(other, id) : undefined;
    },
    edition: (other) => editionData(data, other),
  };
}

/** What `inEdition` reads and sets of a context: a page's (`RenderContext`) or a screen's. */
interface EditionContext<C> {
  snapshot: { event: SnapshotEvent };
  event: SnapshotEvent;
  data: SiteData;
  locale: string;
  timeZone: string;
  format: TimeFormat;
  shown?: C | undefined;
}

/**
 * `ctx` in edition `id`: its data, its time zone and its festival days. Without an id, or with the
 * id of the edition the snapshot shows, the context of that one. Undefined for an edition the
 * snapshot does not list or the caller does not hold.
 */
export function inEdition<C extends EditionContext<C>>(
  ctx: C,
  id: string | undefined,
): C | undefined {
  const shown = ctx.snapshot.event;
  const base = ctx.shown ?? ctx;
  if (id === undefined || id === shown.editionId) return base;
  if (id === ctx.event.editionId) return ctx;
  const edition = shown.editions?.[id];
  const data = edition ? editionData(base.data, id) : undefined;
  if (!edition || !data) return undefined;
  const { name, timeZone, dayStartsAt, startsOn, endsOn } = edition;
  const { startsOn: _s, endsOn: _e, editionName: _n, ...rest } = shown;
  return {
    ...base,
    data,
    event: {
      ...rest,
      editionId: id,
      timeZone,
      dayStartsAt,
      ...(startsOn ? { startsOn } : {}),
      ...(endsOn ? { endsOn } : {}),
      ...(name ? { editionName: name } : {}),
    },
    timeZone,
    format: timeFormat(ctx.locale, timeZone, dayStartsAt),
    shown: base,
  };
}

/** The name of the edition `ctx` is in when it is not the one the snapshot shows. */
export function otherEditionName(ctx: RenderContext): string | undefined {
  return ctx.shown ? ctx.event.editionName : undefined;
}

/**
 * An item of a detail feed wherever the site holds it: in the edition the snapshot shows, else in
 * the listed editions, the latest first. `edition` names a listed edition it was found in.
 */
export function findInEditions<F extends DetailFeed>(
  ctx: Pick<RenderContext, "data" | "event" | "shown">,
  _feed: F,
  look: (data: SiteData) => FeedItems[F] | undefined,
): { item: FeedItems[F]; edition?: string } | undefined {
  const base = ctx.shown ?? ctx;
  const own = look(base.data);
  if (own) return { item: own };
  for (const [id] of listedEditions(base.event)) {
    const data = editionData(base.data, id);
    const item = data ? look(data) : undefined;
    if (item) return { item, edition: id };
  }
  return undefined;
}

/**
 * The contexts of the site's other editions than the one `ctx` is in: the one the snapshot shows
 * first, then the listed ones the caller holds, the latest first.
 */
export function otherEditions(ctx: RenderContext): RenderContext[] {
  const base = ctx.shown ?? ctx;
  return [
    ...(ctx.shown ? [base] : []),
    ...listedEditions(base.event)
      .filter(([id]) => id !== ctx.event.editionId)
      .flatMap(([id]) => inEdition(base, id) ?? []),
  ];
}

/** `feeds`, and each of them that differs by edition as every listed edition serves it. */
export function inEveryEdition(event: SnapshotEvent, feeds: Iterable<string>): string[] {
  const out = new Set<string>();
  const ids = Object.keys(event.editions ?? {});
  for (const feed of feeds) {
    out.add(feed);
    for (const id of ids) out.add(editionFeed(feed, id));
  }
  return [...out];
}
