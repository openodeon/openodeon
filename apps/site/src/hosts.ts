/**
 * Which event a hostname serves. The site asks the server
 * (`GET /v1/site/host`) and keeps the answers in memory: a hit for 60 seconds, a miss for 10,
 * 10,000 names at most, and the last answer for up to an hour when the server does not answer.
 */
import type { SiteHost } from "./api.ts";

export const HOST_HIT_TTL_MS = 60_000;
export const HOST_MISS_TTL_MS = 10_000;
export const HOST_STALE_MS = 60 * 60_000;
export const HOST_CACHE_MAX = 10_000;

interface Entry {
  /** The last answer: null is a miss. */
  value: SiteHost | null;
  /** When `value` was read. */
  at: number;
  /**
   * When the server last gave `value`, kept through its failures. A miss is kept like a hit: on
   * an install with a fallback event, a miss is what serves the site.
   */
  answeredAt?: number;
  /** A lookup in flight: requests for the same name share it. */
  pending?: Promise<SiteHost | null>;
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
    const entry = this.#entries.get(name);
    if (entry) {
      // Most recently asked last, so the oldest name is the first to go.
      this.#entries.delete(name);
      this.#entries.set(name, entry);
      const ttl = entry.value ? HOST_HIT_TTL_MS : HOST_MISS_TTL_MS;
      if (this.#now() - entry.at < ttl) return entry.value;
      if (entry.pending) return entry.pending;
    }
    const pending = this.#refresh(name, entry);
    if (entry) entry.pending = pending;
    else this.#set(name, { value: null, at: Number.NEGATIVE_INFINITY, pending });
    return pending;
  }

  async #refresh(name: string, previous: Entry | undefined): Promise<SiteHost | null> {
    try {
      const value = await this.#lookup(name);
      const at = this.#now();
      this.#set(name, { value, at, answeredAt: at });
      return value;
    } catch (err) {
      const held = this.#entries.get(name);
      if (held) delete held.pending;
      const answeredAt = previous?.answeredAt;
      if (previous && answeredAt !== undefined && this.#now() - answeredAt < HOST_STALE_MS) {
        // Served as it was, and asked again in ten seconds, not on every request.
        const ttl = previous.value ? HOST_HIT_TTL_MS : HOST_MISS_TTL_MS;
        previous.at = this.#now() - (ttl - HOST_MISS_TTL_MS);
        return previous.value;
      }
      // Nothing to fall back on. The name is asked again on the next request.
      if (held === previous || held?.answeredAt === undefined) this.#entries.delete(name);
      throw err;
    }
  }

  #set(name: string, entry: Entry) {
    this.#entries.delete(name);
    this.#entries.set(name, entry);
    while (this.#entries.size > this.#max) {
      this.#entries.delete(this.#entries.keys().next().value!);
    }
  }
}
