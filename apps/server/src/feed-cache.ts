/**
 * Shared feed responses: identical public feed reads cost one computation, not one per
 * client. When a set-time change is published, every connected app re-syncs the same feed from the
 * same cursor within a second or two; this module answers them from one computation.
 *
 * Two mechanisms, one key (everything that changes a response: the feed, the edition, the locale,
 * the cursor, the limit, the protocol and the route's namespace, which fixes the media URL base):
 *
 * - Single-flight: a request that arrives while the same response is being computed waits for that
 *   computation and shares its result (the JSON text, its entity tag and its gzip bytes). When the
 *   result cannot be given to it (a change was heard since the computation started, it was not
 *   settled, or it failed), the request joins the next computation of the key, started after the first one ended
 *   and so after every request waiting on it arrived: such a computation is valid for each of
 *   them as it would be for a request of its own. A key runs one computation at a time, a herd
 *   included, plus requests whose next computation could not be given to them either (each
 *   computes its own).
 * - A cache: a computed response is served again until a change of its feed is heard, and for at
 *   most `ttlMs` after its computation started (default 30 s), bounded by entries and bytes,
 *   least recently used first out. While gates are open the same first syncs and deltas are asked
 *   for every second; with a one-second lifetime each was computed again every second.
 *
 * Correctness. A shared response R, whose database reads started at time s, is served to a request
 * that arrived at time a only when
 *
 * 1. the listener has heard every feed notification committed before a: before looking, the
 *    request waits for a barrier, a NOTIFY the listener sends to itself and receives back.
 *    Postgres delivers notifications in commit order, so every notification committed before the
 *    barrier was handed to `changed` first. Without a working listener nothing is shared;
 * 2. no notification of R's scope and collection was heard after s began: every notification bumps
 *    a counter for its scope and collection, synchronously, before the live hub schedules its
 *    event. Together with 1, every change of the feed committed before a was committed before s,
 *    so R's snapshot holds it;
 * 3. R's snapshot held no row of its feed behind the horizon (`settled`): a feed serves a row only
 *    once every older transaction has ended, so a row committed before s could still be missing
 *    from R while a computation at a would serve it. Such a response is used only by the request
 *    that computed it and by those that arrived before it started, and is not stored;
 * 4. for a cache hit, a - s <= ttlMs; this bounds what no notification announces: an edition
 *    deleted, the event's locales, a suspension. Every change of a feed's items moves a row's
 *    position and is announced, a derived one too (a participant's new name touches the sessions
 *    named after it), so the lifetime bounds nothing an app with a cursor would be sent.
 *
 * Rules 1 to 3 hold for any R whose computation started after a: its snapshot is later than the
 * request, as a computation of the request's own would be.
 *
 * So a request is answered with what a computation started at its own arrival would have served,
 * except for changes that send no notification, which show up at most `ttlMs` later. The cache is
 * per process; every process hears every notification and runs its own barrier, so replicas need
 * no coordination.
 */
import { promisify } from "node:util";
import { gzip as gzipCb } from "node:zlib";
import type { FeedChange, FeedScopeKind } from "@openodeon/core";
import type { Logger } from "./log.ts";

const gzip = promisify(gzipCb);

export interface FeedResponseOptions {
  /** How long a computed response is served again, from the start of its computation; 0: never. */
  ttlMs: number;
  /** Responses kept at most. */
  maxEntries: number;
  /** Bytes (JSON and gzip) kept at most. */
  maxBytes: number;
  /**
   * Resolves true once every feed notification committed before the call has been handed to
   * `changed`, false when that cannot be known (no listener connection): nothing is shared then.
   */
  sync: () => Promise<boolean>;
  log?: Logger;
  /** A `feed.cache` log line this often, when anything changed. Default 60 s; 0 turns it off. */
  statsIntervalMs?: number;
  /** Clock, for tests. */
  now?: () => number;
}

/** What a computation returns: a feed's response, or one that depends on every feed of some scopes. */
export type ComputedFeed = {
  text: string;
  etag: string;
  /** No row it depends on waited behind the horizon: the response may be shared. */
  settled: boolean;
} & (
  | {
      /** The live channel's scope of the feed: the notifications that announce its changes. */
      scope: { kind: FeedScopeKind; id: string };
      /** The feed name, as notifications name it. */
      collection: string;
    }
  | {
      /**
       * A response that any notification of these scopes makes stale, whatever it names: the
       * snapshot pointer, whose heads are those of every feed of its edition, event and
       * organization, and whose name a `layout` notification of the event changes.
       */
      scopes: { kind: FeedScopeKind; id: string }[];
    }
);

/** A response to send: its JSON, entity tag and, for a shared one, its gzip bytes. */
export interface FeedResponseBody {
  text: string;
  etag: string;
  /** The gzip of `text`, computed once per shared response; absent when not shared. */
  gzip?: () => Promise<Uint8Array>;
}

export interface FeedCacheStats {
  /** Answered from a stored response. */
  hits: number;
  /** Answered by a computation another request started. */
  joined: number;
  /** Computations run. */
  computed: number;
  /** Requests answered without sharing: no listener, a computation that failed or was not settled. */
  unshared: number;
  /** Responses dropped before their time was up (size bounds). */
  evicted: number;
  /** Stored responses now, and their bytes. */
  entries: number;
  bytes: number;
}

interface Entry extends FeedResponseBody {
  key: string;
  /** The notifications that make it stale: its feed's, or every one of its scopes. */
  scopeKeys: string[];
  /** Changes heard before the computation started. */
  startSeq: number;
  startedAt: number;
  settled: boolean;
  bytes: number;
  gz: Promise<Uint8Array> | null;
}

interface Flight {
  startSeq: number;
  startedAt: number;
  /** Orders the flight among request arrivals (`#ticks`). */
  tick: number;
  promise: Promise<Entry>;
}

const scopeKeyOf = (kind: FeedScopeKind, id: string, collection: string) =>
  `${kind}\n${id}\n${collection}`;
/** In place of a collection: any notification of the scope. No feed has this name. */
const ANY = "*";

export class FeedResponses {
  readonly #o: Required<Omit<FeedResponseOptions, "log">> & { log?: Logger };
  /** Insertion order is use order: the first entry is the least recently used. */
  readonly #entries = new Map<string, Entry>();
  readonly #flights = new Map<string, Flight>();
  /** The change counter at the last notification of each scope and collection. */
  readonly #changed = new Map<string, number>();
  #seq = 0;
  /** Counts request arrivals and flight starts, so a flight is known to start after a request. */
  #ticks = 0;
  /** Responses computed before this counter value are never served (the listener had a gap). */
  #floor = 0;
  #bytes = 0;
  #lastSweep = 0;
  #lastStats = "";
  readonly #statsTimer: NodeJS.Timeout | null;
  readonly #stats = { hits: 0, joined: 0, computed: 0, unshared: 0, evicted: 0 };

  constructor(o: FeedResponseOptions) {
    this.#o = { statsIntervalMs: 60_000, now: () => performance.now(), ...o };
    this.#statsTimer =
      this.#o.log && this.#o.statsIntervalMs > 0
        ? setInterval(() => this.#logStats(false), this.#o.statsIntervalMs)
        : null;
    this.#statsTimer?.unref();
  }

  stats(): FeedCacheStats {
    return { ...this.#stats, entries: this.#entries.size, bytes: this.#bytes };
  }

  /**
   * A feed notification: responses of this scope and collection computed before now are no longer
   * shared. The listener calls it before the hub schedules the event that announces the change.
   */
  changed(change: FeedChange): void {
    const seq = ++this.#seq;
    this.#changed.set(scopeKeyOf(change.scope, change.id, change.collection), seq);
    this.#changed.set(scopeKeyOf(change.scope, change.id, ANY), seq);
    if (this.#changed.size > 4 * this.#o.maxEntries + 1000) this.#pruneChanged();
  }

  /** The listener missed notifications (it lost its connection): nothing computed so far is shared. */
  reset(): void {
    this.#floor = ++this.#seq;
    this.#entries.clear();
    this.#changed.clear();
    this.#bytes = 0;
  }

  close(): void {
    if (this.#statsTimer) clearInterval(this.#statsTimer);
    this.#logStats(true);
    this.reset();
  }

  /**
   * The response for `key`: shared with identical requests when that is safe (see the module
   * comment), else computed for this request alone. `keep: false` shares a computation with the
   * requests in flight and stores nothing: for a response that also depends on what no
   * notification announces and must not be late, as the snapshot pointer does on the date.
   * `joining` is called before the request waits for a computation another request started.
   */
  async read(
    key: string,
    compute: () => Promise<ComputedFeed>,
    o: { keep?: boolean; joining?: () => void } = {},
  ): Promise<FeedResponseBody> {
    const arrived = this.#o.now();
    const tick = ++this.#ticks;
    if (!(await this.#o.sync())) return this.#alone(compute);
    return this.#shared(key, compute, arrived, tick, o.keep !== false, o.joining);
  }

  async #shared(
    key: string,
    compute: () => Promise<ComputedFeed>,
    arrived: number,
    tick: number,
    keep: boolean,
    joining?: () => void,
  ): Promise<FeedResponseBody> {
    const hit = this.#entries.get(key);
    if (hit) {
      if (this.#valid(hit) && arrived - hit.startedAt <= this.#o.ttlMs) {
        this.#entries.delete(key);
        this.#entries.set(key, hit);
        this.#stats.hits++;
        return hit;
      }
      this.#drop(hit);
    }

    // At most two rounds: the flight running when the request looked, then one started after it
    // arrived, which is valid for it whatever it holds.
    for (let round = 0; round < 2; round++) {
      const flight = this.#flights.get(key);
      if (!flight || flight.startSeq < this.#floor) return this.#start(key, compute, keep);
      joining?.();
      const entry = await flight.promise.catch(() => null);
      // Errors are shared with no one. The requests that waited on a failed computation go to the
      // next one of the key, which one of them starts: a herd stays one computation.
      if (!entry) continue;
      // Checked once the scope is known. A change heard since the flight started (even after this
      // request arrived), or a response that was not settled, sends the request to the next
      // computation of the key.
      if (flight.tick > tick || this.#valid(entry)) {
        this.#stats.joined++;
        return entry;
      }
    }
    return this.#alone(compute);
  }

  /** A computation of `key` that requests arriving while it runs may join. */
  async #start(
    key: string,
    compute: () => Promise<ComputedFeed>,
    keep: boolean,
  ): Promise<FeedResponseBody> {
    const startSeq = this.#seq;
    const startedAt = this.#o.now();
    const f: Flight = {
      startSeq,
      startedAt,
      tick: ++this.#ticks,
      promise: null as unknown as Promise<Entry>,
    };
    // Forgotten before anyone waiting on it resumes, so they find the next computation.
    f.promise = compute()
      .then((c) => this.#entry(key, c, startSeq, startedAt))
      .finally(() => {
        if (this.#flights.get(key) === f) this.#flights.delete(key);
      });
    this.#flights.set(key, f);
    this.#stats.computed++;
    const entry = await f.promise;
    if (keep && this.#valid(entry) && this.#o.ttlMs > 0) this.#store(entry);
    return entry;
  }

  async #alone(compute: () => Promise<ComputedFeed>): Promise<FeedResponseBody> {
    this.#stats.unshared++;
    this.#stats.computed++;
    const c = await compute();
    return { text: c.text, etag: c.etag };
  }

  #entry(key: string, c: ComputedFeed, startSeq: number, startedAt: number): Entry {
    const entry: Entry = {
      key,
      text: c.text,
      etag: c.etag,
      scopeKeys:
        "scopes" in c
          ? c.scopes.map((s) => scopeKeyOf(s.kind, s.id, ANY))
          : [scopeKeyOf(c.scope.kind, c.scope.id, c.collection)],
      startSeq,
      startedAt,
      settled: c.settled,
      bytes: Buffer.byteLength(c.text),
      gz: null,
      gzip: () => {
        if (!entry.gz) {
          entry.gz = gzip(c.text).then((b) => {
            const bytes = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
            if (this.#entries.get(key) === entry) {
              entry.bytes += bytes.byteLength;
              this.#bytes += bytes.byteLength;
              this.#bound();
            }
            return bytes;
          });
        }
        return entry.gz;
      },
    };
    return entry;
  }

  /** Shareable now: settled, computed after the last gap and after the last change it depends on. */
  #valid(e: Entry): boolean {
    return (
      e.settled &&
      e.startSeq >= this.#floor &&
      e.scopeKeys.every((k) => (this.#changed.get(k) ?? 0) <= e.startSeq)
    );
  }

  #store(e: Entry): void {
    if (e.bytes > this.#o.maxBytes) return;
    const old = this.#entries.get(e.key);
    if (old) this.#drop(old);
    this.#entries.set(e.key, e);
    this.#bytes += e.bytes;
    this.#sweep();
    this.#bound();
  }

  #drop(e: Entry): void {
    if (this.#entries.get(e.key) !== e) return;
    this.#entries.delete(e.key);
    this.#bytes -= e.bytes;
  }

  /** Least recently used out until within both bounds. */
  #bound(): void {
    for (const e of this.#entries.values()) {
      if (this.#entries.size <= this.#o.maxEntries && this.#bytes <= this.#o.maxBytes) return;
      this.#drop(e);
      this.#stats.evicted++;
    }
  }

  /** Drops expired responses, at most once per time-to-live unless `force`. */
  #sweep(force = false): void {
    const now = this.#o.now();
    if (!force && now - this.#lastSweep < this.#o.ttlMs) return;
    this.#lastSweep = now;
    for (const e of this.#entries.values()) {
      if (now - e.startedAt > this.#o.ttlMs) this.#drop(e);
    }
  }

  /**
   * Forgets changes heard before every response and computation still held started: they can no
   * longer make anything invalid (a response is invalid only for a change after its start).
   */
  #pruneChanged(): void {
    this.#sweep(true);
    let min = this.#seq;
    for (const e of this.#entries.values()) min = Math.min(min, e.startSeq);
    for (const f of this.#flights.values()) min = Math.min(min, f.startSeq);
    for (const [k, seq] of this.#changed) if (seq <= min) this.#changed.delete(k);
  }

  #logStats(always: boolean): void {
    if (!this.#o.log) return;
    const s = this.stats();
    const text = JSON.stringify(s);
    if (!always && text === this.#lastStats) return;
    this.#lastStats = text;
    this.#o.log.info("feed.cache", { ...s });
  }
}
