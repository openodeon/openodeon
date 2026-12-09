/**
 * HTTP caching of what the site renders: the `Cache-Control` values,
 * the bound the clock puts on them, entity tags, and the in-process cache of rendered pages.
 */
import { createHash } from "node:crypto";

/** How long a response may be reused, in seconds, and how long stale while it is revalidated. */
export interface Freshness {
  maxAge: number;
  staleWhileRevalidate?: number;
}

/**
 * A publish changes the snapshot's name, so the next request renders the new version. Nothing
 * purges a browser or a CDN, which is why a page is fresh for 60 seconds only and carries no
 * longer `s-maxage`: a shared cache may hold the old page as long as a browser, no longer.
 */
export const PAGE_FRESHNESS: Freshness = { maxAge: 60, staleWhileRevalidate: 300 };
export const SITEMAP_FRESHNESS: Freshness = { maxAge: 3600 };

export const CACHE_NOT_FOUND = "public, max-age=60";
/** Redirects, `robots.txt`, the manifest and the favicon. */
export const CACHE_HOUR = "public, max-age=3600";
export const CACHE_IMMUTABLE = "public, max-age=31536000, immutable";
export const NO_STORE = "no-store";

/**
 * A public `Cache-Control` bounded by the next instant the response can change: no copy may be
 * served fresh past it, and `stale-while-revalidate` is dropped when the stale window would cross
 * it. Without such an instant, the policy as given. `now` and `nextChange` are epoch milliseconds.
 */
export function boundedCacheControl(
  freshness: Freshness,
  now: number,
  nextChange: number | null,
): string {
  const until = nextChange === null ? null : Math.max(1, Math.ceil((nextChange - now) / 1000));
  const maxAge = until === null ? freshness.maxAge : Math.min(freshness.maxAge, until);
  const parts = ["public", `max-age=${maxAge}`];
  const stale = freshness.staleWhileRevalidate;
  if (stale !== undefined && (until === null || until > maxAge + stale)) {
    parts.push(`stale-while-revalidate=${stale}`);
  }
  return parts.join(", ");
}

/**
 * The entity tag of a body: its sha256, so it is the same on every site process and across
 * restarts.
 */
export function etagOf(body: string | Uint8Array): string {
  return `"${createHash("sha256").update(body).digest("base64url")}"`;
}

/** Weak comparison of an `If-None-Match` header (a list, or `*`) against one entity tag. */
export function etagMatches(header: string | null | undefined, etag: string): boolean {
  if (!header) return false;
  const strip = (t: string) => t.trim().replace(/^W\//, "");
  const want = strip(etag);
  return header.split(",").some((t) => {
    const v = t.trim();
    return v === "*" || strip(v) === want;
  });
}

/**
 * The key of a rendered page: the snapshot's name, the counter its data bumps on every feed
 * change, the time key, the origin and the path with its canonical query. The origin is in the
 * key because pages embed absolute URLs.
 */
export function pageKey(parts: {
  snapshot: string;
  data: string;
  time: string;
  origin: string;
  path: string;
  query: string;
}): string {
  return [
    parts.snapshot,
    parts.data,
    parts.time,
    parts.origin,
    parts.query ? `${parts.path}?${parts.query}` : parts.path,
  ].join(" ");
}

export interface CachedPage {
  body: Buffer;
  /** Computed once per render and kept, so a conditional request answers 304 without rendering. */
  etag: string;
  contentType: string;
  /**
   * Epoch milliseconds past which the page is rendered again whatever its key: a page that shows
   * a promo drawn at random lives a minute, and none outlives the next start or end of a promo
   * or the closing of a form it shows.
   */
  expires?: number;
  /**
   * Epoch milliseconds of the next change the key does not name: the start or end of a promo the
   * page has a slot for, or the closing of a form it shows.
   */
  nextChange?: number;
}

/** What an entry costs beyond its body: the key, the tag and the map's own records. */
const ENTRY_OVERHEAD = 256;

/**
 * Rendered pages kept in the process, bounded in bytes, least recently used out first. A limit
 * of 0 keeps nothing.
 */
export class PageCache {
  readonly #entries = new Map<string, CachedPage>();
  readonly #max: number;
  #bytes = 0;

  constructor(maxBytes: number) {
    this.#max = maxBytes;
  }

  get bytes(): number {
    return this.#bytes;
  }

  get size(): number {
    return this.#entries.size;
  }

  #cost(key: string, page: CachedPage): number {
    return page.body.byteLength + 2 * key.length + ENTRY_OVERHEAD;
  }

  /** The page under `key`, unless it expired at `now` (epoch milliseconds), which drops it. */
  get(key: string, now = Number.NEGATIVE_INFINITY): CachedPage | undefined {
    const page = this.#entries.get(key);
    if (!page) return undefined;
    if (page.expires !== undefined && page.expires <= now) {
      this.delete(key);
      return undefined;
    }
    this.#entries.delete(key);
    this.#entries.set(key, page);
    return page;
  }

  set(key: string, page: CachedPage): void {
    const cost = this.#cost(key, page);
    this.delete(key);
    // A page larger than the whole cache is not kept, and evicts nothing.
    if (cost > this.#max) return;
    this.#entries.set(key, page);
    this.#bytes += cost;
    while (this.#bytes > this.#max) {
      this.delete(this.#entries.keys().next().value!);
    }
  }

  delete(key: string): void {
    const page = this.#entries.get(key);
    if (!page) return;
    this.#entries.delete(key);
    this.#bytes -= this.#cost(key, page);
  }
}
