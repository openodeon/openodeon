/**
 * What a render depends on besides the snapshot and the data: the query parameters the renderer
 * reads, the moment, and `when` queries. The server's caching of a page follows from them.
 */
import type { BlockJson, Moment } from "@openodeon/schema";
import type { SnapshotPage } from "./types.ts";

/**
 * The query parameters the renderer reads, so tracking parameters never reach a page. Of these a
 * page keeps what its blocks know (`pageQuery`), and the page cache keys on that. A block that reads
 * a new parameter adds it here and to its `query`.
 *
 * - `day`, `month`, `season`, `tag`, `type`, `place`, `page`: the day, the calendar's month, the
 *   season, the tags, the activity types, the places and the page of a list a visitor picked, and
 *   `tag.<kind>` (`TAG_KIND_PARAM`), the tags of one kind where a block offers a filter per kind.
 *   A visitor filter's pick of several values is one value, `a,b`.
 * - `sent`, `error`, `reason`, `fields`: the outcome of a form post.
 *
 * `q`, a list's search text, is left out on purpose: the client filters by it, and reading
 * it here would make every keystroke a cache entry.
 */
export const RENDER_QUERY_PARAMS = [
  "day",
  "month",
  "page",
  "season",
  "tag",
  "type",
  "place",
  "sent",
  "error",
  "reason",
  "fields",
] as const;

const READ = new Set<string>(RENDER_QUERY_PARAMS);

export type QueryInput = URLSearchParams | string | Record<string, string> | undefined;

/** `tag.<kind>`: the tag of one kind a visitor picked, `<kind>` a tag kind's slug. */
const TAG_KIND_PARAM = /^tag\.[a-z0-9]+(-[a-z0-9]+)*$/;
/** The most `tag.<kind>` parameters read: a block filters by five kinds at most. */
const TAG_KIND_PARAMS_MAX = 5;

/** The parameters the renderer reads, the first value of each, sorted by name. */
export function renderQuery(query: QueryInput): URLSearchParams {
  const all = new URLSearchParams(query);
  const kinds = [...new Set([...all.keys()].filter((k) => TAG_KIND_PARAM.test(k)))]
    .sort()
    .slice(0, TAG_KIND_PARAMS_MAX);
  const out = new URLSearchParams();
  for (const key of [...READ, ...kinds].sort()) {
    const value = all.get(key);
    if (value !== null && value !== "") out.set(key, value);
  }
  return out;
}

/** The query as a cache key: `day=2027-07-10&page=2`. Empty when no parameter is read. */
export function cacheQuery(query: QueryInput): string {
  return renderQuery(query).toString();
}

/** A form outcome is in the query: the page is `no-store` and `noindex`. */
export function isFormOutcome(query: URLSearchParams): boolean {
  return query.has("sent") || query.has("error");
}

/**
 * Whether a block placed for `moments` shows at `moment`. No moments means always. A venue is
 * always `open`, so a block placed for dated moments only never shows on it.
 */
export function showsAt(block: Pick<BlockJson, "moments">, moment: Moment): boolean {
  return !block.moments?.length || block.moments.includes(moment);
}

/** The blocks that show at `moment`. A hidden section hides its children. */
export function visibleBlocks(blocks: readonly BlockJson[], moment: Moment): BlockJson[] {
  const out: BlockJson[] = [];
  for (const block of blocks) {
    if (!showsAt(block, moment)) continue;
    out.push(
      block.children ? { ...block, children: visibleBlocks(block.children, moment) } : block,
    );
  }
  return out;
}

/** Every block of a list with the children of its sections, in order. */
export function flatBlocks(blocks: readonly BlockJson[]): BlockJson[] {
  return blocks.flatMap((b) => [b, ...(b.children ? flatBlocks(b.children) : [])]);
}

function hasWhen(block: BlockJson): boolean {
  const query = block.props.query as { filter?: { when?: unknown } } | undefined;
  return typeof query?.filter?.when === "string";
}

/**
 * Whether a page holds a data query with `when` (`upcoming`, `now`, `next`, `today`, `thisWeek`,
 * `thisMonth`, `past`), in any block and for any moment. Such a page also changes at every session
 * start and end. What changes with the festival day (`today`, the week and month of `thisWeek` and
 * `thisMonth`, a venue's dates that name their year) changes every page's time key already, at
 * each day boundary.
 */
export function pageUsesWhen(page: Pick<SnapshotPage, "blocks">): boolean {
  return flatBlocks(page.blocks as BlockJson[]).some(hasWhen);
}
