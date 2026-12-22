/**
 * Which event a hostname serves. The site asks the server
 * (`GET /v1/site/host`) and keeps the answers in memory, 10,000 names at most. A hit is asked again
 * after 60 seconds and a miss after 10, behind the request, which is served the answer held. Past two
 * minutes (a miss: 30 seconds) a request waits for the new one, at most 2 seconds (`refresh.ts`). The
 * last answer is served for up to an hour when the server does not answer.
 */
import type { SiteHost } from "./api.ts";
import { HELD_MAX_AGE_MS, Refresher } from "./refresh.ts";

export const HOST_HIT_TTL_MS = 60_000;
export const HOST_MISS_TTL_MS = 10_000;
/** The age past which a request waits for a miss to be asked again (a hit: `HELD_MAX_AGE_MS`). */
export const HOST_MISS_MAX_AGE_MS = 30_000;
export const HOST_STALE_MS = 60 * 60_000;
export const HOST_CACHE_MAX = 10_000;

interface Entry {
  /** The last answer: null is a miss. */
  value: SiteHost | null;
  /** Why the last lookup failed. */
  error?: unknown;
  refresh: Refresher;
}

export interface HostCacheOptions {
  lookup: (name: string) => Promise<SiteHost | null>;
  now?: () => number;
  max?: number;
}

/**
 * A hostname as looked up: lowercase, without port and without a trailing dot. Null for
 * something that cannot be a hostname, so junk in `Host` never reaches the server or the cache.
 */
export function hostName(header: string | undefined): string | null {
  if (!header) return null;
  let host = header.trim().toLowerCase();
  if (host.startsWith("[")) {
    const end = host.indexOf("]");
    if (end === -1) return null;
    host = host.slice(0, end + 1);
  } else {
    host = host.replace(/:\d*$/, "");
  }
  host = host.replace(/\.$/, "");
  if (host.length === 0 || host.length > 253) return null;
  return /^(\[[0-9a-f:.]+\]|[a-z0-9_.-]+)$/.test(host) ? host : null;
}

export class HostCache {
  readonly #entries = new Map<string, Entry>();
  readonly #lookup: HostCacheOptions["lookup"];
  readonly #now: () => number;
  readonly #max: number;

  constructor(options: HostCacheOptions) {
    this.#lookup = options.lookup;
    this.#now = options.now ?? Date.now;
    this.#max = options.max ?? HOST_CACHE_MAX;
  }

  get size(): number {
    return this.#entries.size;
  }

  /**
   * The event of a hostname, or null when none answers at it. Throws what the lookup threw when
   * the server does not answer and no hit of the last hour is held.
   */
  async resolve(name: string): Promise<SiteHost | null> {
    const entry = this.#entries.get(name) ?? this.#entry(name);
    // Most recently asked last, so the oldest name is the first to go.
    this.#set(name, entry);
    const { refresh } = entry;
    // A miss is kept like a hit: on an install with a fallback event, a miss serves the site.
    if (refresh.answered && refresh.age < HOST_STALE_MS) {
      if (entry.value) await refresh.ready(HOST_HIT_TTL_MS, HELD_MAX_AGE_MS);
      else await refresh.ready(HOST_MISS_TTL_MS, HOST_MISS_MAX_AGE_MS);
      return entry.value;
    }
    // Nothing to fall back on: the name is asked again on each request.
    await refresh.start();
    if (refresh.answered && refresh.age < HOST_STALE_MS) return entry.value;
    if (this.#entries.get(name) === entry) this.#entries.delete(name);
    throw entry.error;
  }

  #entry(name: string): Entry {
    const entry: Omit<Entry, "refresh"> = { value: null };
    const refresh = new Refresher(this.#now, async () => {
      try {
        entry.value = await this.#lookup(name);
        return true;
      } catch (err) {
        entry.error = err;
        return false;
      }
    });
    return Object.assign(entry, { refresh });
  }

  #set(name: string, entry: Entry) {
    this.#entries.delete(name);
    this.#entries.set(name, entry);
    while (this.#entries.size > this.#max) {
      this.#entries.delete(this.#entries.keys().next().value!);
    }
  }
}
