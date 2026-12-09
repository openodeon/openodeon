/**
 * The live channel's fan-out. One hub per server process holds every SSE subscriber in
 * memory, indexed by edition, event and organization, and turns feed changes from the process's one
 * Postgres listener into events:
 *
 *   id: 42
 *   event: feed
 *   data: {"collection":"sessions"}
 *
 * and a change of what an event's site has live into `event: layout` with data `{}`. A
 * write of an event's app draft becomes `event: draft` with data `{}`, for the streams
 * opened with an app preview link only: an attendee's app never hears that a draft changed.
 *
 * Changes are debounced per scope and collection: the first change opens a window of `debounceMs`,
 * later ones in the window join it, and one event goes out when it closes. A bulk import of many
 * transactions sends a handful of events, not one per transaction.
 *
 * An event goes out only once its changes can be served. A feed serves a row only when every
 * transaction older than the row's has ended (its cursor stays under the snapshot's xmin,
 * packages/core/src/feed.ts), so a change committed while an older transaction is still open is
 * not in a read made on the event. Each notification carries the writer's full transaction id
 * (xid8, so no wraparound); once its window closed, an event waits until
 * `pg_snapshot_xmin(pg_current_snapshot())` has passed the ids of all its changes, read through
 * `horizon` every `horizonPollMs` while any event waits (one read serves them all); a read without
 * an answer in `horizonTimeoutMs` counts as none, and its late answer is ignored. A notification
 * without an id waits for the `xmax` of the first read made after it was heard, which is past the
 * writer's id since the writer had committed. Changes heard while an event waits join it. An event
 * that waited `horizonMaxWaitMs` since its first change goes out anyway, on a timer of its own
 * whatever the reads do, logged as `live.horizon_late`: an open transaction that old, or a horizon
 * that cannot be read, holds every feed of the cluster back.
 *
 * Limits: at most `maxSubscribers` streams per process (more get 503 `live_full`), at most an
 * organization's `live_streams` limit of its attendees' streams in this process (more
 * also get `live_full`; app preview streams are neither counted nor refused), and a client that
 * does not read is dropped once `maxBufferBytes` wait for it, never buffered without bound.
 *
 * A full process is shared fairly between organizations: a new
 * attendee's stream of an organization holding at least two fewer streams than the largest holder
 * is taken, and the largest holder's oldest stream is ended to make room. Its client reconnects
 * and is refused as the largest holder. So one organization alone may fill the process, and others
 * still get in, up to an equal share each.
 * After the listener lost its connection, every subscriber gets `event: resync`: changes made
 * during the gap were not heard, so clients check all their feeds. The resync waits for the
 * horizon like an event of a notification without an id, heard when the listener was back.
 */
import {
  APP_DRAFT_COLLECTION,
  LAYOUT_COLLECTION,
  type FeedChange,
  type LiveScope,
} from "@openodeon/core";
import type { Logger } from "../log.ts";

export interface LiveHubOptions {
  log: Logger;
  /** Streams this process serves at most. */
  maxSubscribers: number;
  /** How long changes of one scope and collection are gathered into one event. */
  debounceMs: number;
  /** Comment line sent to every stream this often, so proxies keep it open. Default 25 s. */
  heartbeatMs?: number;
  /** Unread bytes a stream may hold before its client is dropped. Default 64 KiB. */
  maxBufferBytes?: number;
  /** Base of the `retry:` hint; each stream gets a value between it and twice it. Default 5 s. */
  retryMs?: number;
  /** A `live.stats` log line this often, when anything changed. Default 60 s; 0 turns it off. */
  statsIntervalMs?: number;
  /**
   * Re-syncs a second this process wants after an event: an event that reaches more streams than
   * its clients' own 1.5 s spread would keep under this rate carries `spreadMs`, the time to
   * spread their reads over, 30 s at most. Default 1,000; 0 sends none.
   */
  resyncsPerSecond?: number;
  /**
   * Reads the cluster's horizon, null when it cannot be read now. Without it events go out when
   * their window closes.
   */
  horizon?: (() => Promise<Horizon | null>) | null;
  /** How often the horizon is read while an event waits for it. Default 200 ms. */
  horizonPollMs?: number;
  /** How long after its first change an event waits for the horizon at most. Default 30 s. */
  horizonMaxWaitMs?: number;
  /** How long a horizon read may take before it counts as none. Default 5 × `horizonPollMs`. */
  horizonTimeoutMs?: number;
}

/** `pg_current_snapshot()`'s bounds, as full transaction ids. */
export interface Horizon {
  /** The oldest transaction still running: every older one has ended. */
  xmin: bigint;
  /** The next transaction id: every transaction that committed before the read is older. */
  xmax: bigint;
}

/** Counters the event-day load test reads from the `live.stats` log lines. */
export interface LiveStats {
  /** Open streams now. */
  subscribers: number;
  /** Most open streams at once since the process started. */
  peakSubscribers: number;
  /** Feed notifications received from Postgres. */
  notifications: number;
  /** Events written to streams (one per subscriber reached), heartbeats not counted. */
  eventsSent: number;
  /** Streams closed because their client did not read. */
  droppedClients: number;
  /** Subscriptions refused because the process was full. */
  rejectedClients: number;
  /** Streams ended to make room for an organization holding fewer (a full process's fair share). */
  evictedClients: number;
  /** Times the listener connection was lost and listened again. */
  listenerReconnects: number;
}

/** An event to send: gathering changes while its window is open, then waiting for the horizon. */
interface Pending {
  /** Null for the resync after a gap in listening. */
  change: FeedChange | null;
  /** The event goes out once the horizon's xmin reaches it: the largest change's id plus one. */
  need: bigint;
  /**
   * A change without an id was heard after this many horizon reads had started: the first read
   * started after it raises `need` to its xmax. Null when nothing waits for that.
   */
  bindAfter: number | null;
  /** When the first change was heard (Date.now()). */
  since: number;
  /** Its window has closed. */
  due: boolean;
}

const RESYNC_KEY = "\0resync";
/** The spread every client applies to an event by itself (the sync crate's `EVENT_SPREAD_MS`). */
const CLIENT_SPREAD_MS = 1_500;
/** The longest spread an event asks for. */
const MAX_SPREAD_MS = 30_000;

interface Subscriber {
  scope: LiveScope;
  /** Opened with an app preview link: it also hears `draft`. */
  draft: boolean;
  /** Ends the stream when the preview link does. */
  timer: NodeJS.Timeout | null;
  controller: ReadableStreamDefaultController<Uint8Array>;
  open: boolean;
}

const utf8 = new TextEncoder();
const HEARTBEAT = utf8.encode(": heartbeat\n\n");

export class LiveHub {
  readonly #o: Required<LiveHubOptions>;
  readonly #byEdition = new Map<string, Set<Subscriber>>();
  readonly #byEvent = new Map<string, Set<Subscriber>>();
  readonly #byOrg = new Map<string, Set<Subscriber>>();
  /** Open streams of each organization that are not app previews: its `live_streams` usage. */
  readonly #liveByOrg = new Map<string, number>();
  readonly #all = new Set<Subscriber>();
  readonly #pending = new Map<string, Pending>();
  readonly #timers = new Set<NodeJS.Timeout>();
  /** Horizon reads started so far. */
  #reads = 0;
  #reading = false;
  #readTimer: NodeJS.Timeout | null = null;
  /** Fires at the earliest `horizonMaxWaitMs` deadline of a waiting event. */
  #deadline: NodeJS.Timeout | null = null;
  #deadlineAt = Infinity;
  readonly #heartbeat: NodeJS.Timeout;
  readonly #statsTimer: NodeJS.Timeout | null;
  #lastStats = "";
  #nextId = 0;
  #closed = false;
  readonly #stats: LiveStats = {
    subscribers: 0,
    peakSubscribers: 0,
    notifications: 0,
    eventsSent: 0,
    droppedClients: 0,
    rejectedClients: 0,
    evictedClients: 0,
    listenerReconnects: 0,
  };

  constructor(o: LiveHubOptions) {
    this.#o = {
      heartbeatMs: 25_000,
      maxBufferBytes: 64 * 1024,
      retryMs: 5_000,
      statsIntervalMs: 60_000,
      resyncsPerSecond: 1_000,
      horizon: null,
      horizonPollMs: 200,
      horizonMaxWaitMs: 30_000,
      horizonTimeoutMs: 5 * (o.horizonPollMs ?? 200),
      ...o,
    };
    this.#heartbeat = setInterval(() => this.#beat(), this.#o.heartbeatMs);
    this.#heartbeat.unref();
    this.#statsTimer =
      this.#o.statsIntervalMs > 0
        ? setInterval(() => this.#logStats(false), this.#o.statsIntervalMs)
        : null;
    this.#statsTimer?.unref();
  }

  stats(): LiveStats {
    return { ...this.#stats, subscribers: this.#all.size };
  }

  /** The streams this process takes at most (`maxSubscribers`). */
  get capacity(): number {
    return this.#o.maxSubscribers;
  }

  /**
   * True when a new stream would be refused (the process holds `maxSubscribers` or is closing).
   * `GET /v1/live` asks before anything else, so a refusal costs no lookup.
   */
  full(): boolean {
    return this.#closed || this.#all.size >= this.#o.maxSubscribers;
  }

  /** Open streams of an organization in this process, app previews not counted. */
  orgStreams(orgId: string): number {
    return this.#liveByOrg.get(orgId) ?? 0;
  }

  /**
   * The organization a full process would take a stream from to admit one of `orgId`: the one
   * holding the most streams, when it holds at least two more than `orgId` (so taking one leaves
   * it at least as many). Null when the newcomer is refused. Ties go to the first found.
   *
   * There is no fixed share per organization and no room kept for newcomers: the first would
   * refuse a lone organization below the cap, the second would waste streams on an install with
   * one organization. The share is per process, like the cap.
   */
  #victim(orgId: string): string | null {
    const mine = this.orgStreams(orgId);
    let top: string | null = null;
    let most = mine + 1;
    for (const [org, n] of this.#liveByOrg) {
      if (n > most) {
        top = org;
        most = n;
      }
    }
    return top;
  }

  /**
   * Whether a full process refuses a new stream of the edition without looking it up: true when an
   * open stream of the edition shows its organization, and that organization would get no room
   * (`#victim`). An edition the process holds no stream of needs its lookup to know.
   */
  refusesEdition(editionId: string): boolean {
    if (this.#closed) return true;
    if (!this.full()) return false;
    const subs = this.#byEdition.get(editionId);
    if (!subs) return false;
    for (const sub of subs) return this.#victim(sub.scope.orgId) === null;
    return false;
  }

  /** Counts a stream refused without calling `subscribe`. */
  refused(): void {
    this.#stats.rejectedClients++;
  }

  /**
   * A new stream for `scope`, or null when the process is full. `resumed` (the client sent
   * `Last-Event-ID`) starts it with `event: resync`: events are not replayed, so a client that
   * reconnects checks all its feeds. `draft` makes it a stream of an app preview link:
   * it also gets `event: draft`, and ends at `until` (milliseconds since the epoch), when the link
   * does, so its client asks again and learns that the link expired. `orgLimit` is the
   * organization's `live_streams` limit: a stream that is not a preview is refused (null) once
   * the organization holds that many in this process.
   */
  subscribe(
    scope: LiveScope,
    o: { resumed?: boolean; draft?: boolean; until?: number; orgLimit?: number | null } = {},
  ): ReadableStream<Uint8Array> | null {
    const draft = o.draft === true;
    if (!draft && o.orgLimit != null && this.orgStreams(scope.orgId) >= o.orgLimit) {
      this.refused();
      return null;
    }
    if (this.full()) {
      // A full process makes room for an organization holding fewer than the largest holder.
      const victim = this.#closed || draft ? null : this.#victim(scope.orgId);
      const evicted = victim ? this.#oldest(victim) : null;
      if (!evicted) {
        this.refused();
        return null;
      }
      this.#stats.evictedClients++;
      this.#end(evicted);
    }
    let sub!: Subscriber;
    const retry = this.#o.retryMs + Math.floor(Math.random() * this.#o.retryMs);
    const stream = new ReadableStream<Uint8Array>(
      {
        start: (controller) => {
          sub = { scope, controller, open: true, draft, timer: null };
          controller.enqueue(utf8.encode(`retry: ${retry}\n: ok\n\n`));
          if (o.resumed) this.#event(sub, this.#frame("resync", {}));
        },
        cancel: () => this.#remove(sub),
      },
      new ByteLengthQueuingStrategy({ highWaterMark: this.#o.maxBufferBytes }),
    );
    this.#all.add(sub);
    add(this.#byEdition, scope.editionId, sub);
    add(this.#byEvent, scope.eventId, sub);
    add(this.#byOrg, scope.orgId, sub);
    if (!draft) this.#liveByOrg.set(scope.orgId, this.orgStreams(scope.orgId) + 1);
    this.#stats.peakSubscribers = Math.max(this.#stats.peakSubscribers, this.#all.size);
    if (o.until !== undefined) {
      // setTimeout takes at most 2^31-1 ms; a link lasts 7 days at most.
      sub.timer = setTimeout(() => this.#end(sub), Math.max(0, o.until - Date.now()));
      sub.timer.unref();
    }
    return stream;
  }

  /**
   * A feed notification from Postgres, written by transaction `xid` (null when the notification
   * names none): sent to its subscribers when its debounce window has closed and the change can be
   * served.
   */
  notify(change: FeedChange, xid: bigint | null = null): void {
    this.#stats.notifications++;
    if (this.#closed) return;
    const key = `${change.scope}\n${change.id}\n${change.collection}`;
    const p = this.#pending.get(key);
    if (p) {
      this.#join(p, xid);
      return;
    }
    const added = this.#add(key, change, xid);
    const t = setTimeout(() => {
      this.#timers.delete(t);
      added.due = true;
      this.#settle();
    }, this.#o.debounceMs);
    t.unref();
    this.#timers.add(t);
  }

  /** The listener was away and is back: changes may have been missed, so everyone resyncs. */
  listenerRestored(): void {
    this.#stats.listenerReconnects++;
    if (this.#closed) return;
    const p = this.#pending.get(RESYNC_KEY);
    if (p) this.#join(p, null);
    else this.#add(RESYNC_KEY, null, null).due = true;
    this.#settle();
  }

  #add(key: string, change: FeedChange | null, xid: bigint | null): Pending {
    const p: Pending = { change, need: 0n, bindAfter: null, since: Date.now(), due: false };
    this.#join(p, xid);
    this.#pending.set(key, p);
    return p;
  }

  #join(p: Pending, xid: bigint | null): void {
    if (xid === null) p.bindAfter = this.#reads;
    else if (xid + 1n > p.need) p.need = xid + 1n;
  }

  /** Sends what is due and servable, and reads the horizon again while anything still waits. */
  #settle(h?: { horizon: Horizon | null; read: number }): void {
    if (this.#closed) return;
    const now = Date.now();
    let waiting = false;
    let earliest = Infinity;
    for (const [key, p] of this.#pending) {
      if (h?.horizon && p.bindAfter !== null && h.read > p.bindAfter) {
        if (h.horizon.xmax > p.need) p.need = h.horizon.xmax;
        p.bindAfter = null;
      }
      if (!p.due) continue;
      const servable =
        !this.#o.horizon ||
        (h?.horizon != null && p.bindAfter === null && h.horizon.xmin >= p.need);
      if (!servable && now - p.since < this.#o.horizonMaxWaitMs) {
        waiting = true;
        earliest = Math.min(earliest, p.since + this.#o.horizonMaxWaitMs);
        continue;
      }
      if (!servable) {
        this.#o.log.error("live.horizon_late", {
          collection: p.change?.collection ?? "resync",
          waitedMs: now - p.since,
          need: p.need.toString(),
          xmin: h?.horizon?.xmin.toString() ?? null,
        });
      }
      this.#pending.delete(key);
      if (p.change) this.#fanOut(p.change);
      else {
        const frame = this.#frame("resync", this.#spread(this.#all.size));
        for (const sub of this.#all) this.#event(sub, frame);
      }
    }
    this.#arm(earliest, now);
    // An event that just became due reads at once; later reads are `horizonPollMs` apart.
    if (waiting) this.#read(h ? this.#o.horizonPollMs : 0);
  }

  /** Settles at `at`, the earliest deadline of a waiting event, whether or not a read answers. */
  #arm(at: number, now: number): void {
    if (at === this.#deadlineAt) return;
    if (this.#deadline) clearTimeout(this.#deadline);
    this.#deadline = null;
    this.#deadlineAt = at;
    if (at === Infinity) return;
    this.#deadline = setTimeout(
      () => {
        this.#deadline = null;
        this.#deadlineAt = Infinity;
        this.#settle();
      },
      Math.max(0, at - now),
    );
    this.#deadline.unref();
  }

  #read(delayMs: number): void {
    if (this.#reading || this.#readTimer || this.#closed) return;
    const horizon = this.#o.horizon!;
    this.#readTimer = setTimeout(() => {
      this.#readTimer = null;
      this.#reading = true;
      // Counted before the query is sent: a change heard after this cannot be bound by it.
      const read = ++this.#reads;
      let done = false;
      const finish = (value: Horizon | null) => {
        if (done) return;
        done = true;
        clearTimeout(timeout);
        this.#reading = false;
        this.#settle({ horizon: value, read });
      };
      // A late answer is dropped: binding to a later read only waits longer.
      const timeout = setTimeout(() => finish(null), this.#o.horizonTimeoutMs);
      timeout.unref();
      horizon()
        .catch(() => null)
        .then(finish);
    }, delayMs);
    this.#readTimer.unref();
  }

  /** Ends every stream and stops the timers. Clients reconnect to another process. */
  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    clearInterval(this.#heartbeat);
    if (this.#statsTimer) clearInterval(this.#statsTimer);
    for (const t of this.#timers) clearTimeout(t);
    this.#timers.clear();
    if (this.#readTimer) clearTimeout(this.#readTimer);
    if (this.#deadline) clearTimeout(this.#deadline);
    this.#pending.clear();
    for (const sub of this.#all) this.#end(sub);
    this.#logStats(true);
  }

  /** The organization's oldest stream that is not an app preview. */
  #oldest(orgId: string): Subscriber | null {
    for (const sub of this.#byOrg.get(orgId) ?? []) if (!sub.draft) return sub;
    return null;
  }

  /** Ends one stream. */
  #end(sub: Subscriber): void {
    if (!sub.open) return;
    this.#remove(sub);
    try {
      sub.controller.close();
    } catch {
      // already closed or errored
    }
  }

  #fanOut(change: FeedChange): void {
    const index =
      change.scope === "edition"
        ? this.#byEdition
        : change.scope === "event"
          ? this.#byEvent
          : this.#byOrg;
    const subs = index.get(change.id);
    if (!subs) return;
    // A publish, rollback or unpublish of the event's site: clients that know the
    // event ask for the pointer again, the others ignore it.
    const spread = this.#spread(subs.size);
    if (change.collection === LAYOUT_COLLECTION) {
      const frame = this.#frame("layout", spread);
      for (const sub of subs) this.#event(sub, frame);
      return;
    }
    if (change.collection === APP_DRAFT_COLLECTION) {
      const frame = this.#frame("draft", {});
      for (const sub of subs) if (sub.draft) this.#event(sub, frame);
      return;
    }
    const frame = this.#frame("feed", { collection: change.collection, ...spread });
    for (const sub of subs) this.#event(sub, frame);
  }

  /**
   * What an event that reaches `streams` of them says about when to act on it: nothing while the
   * clients' own spread keeps their reads under `resyncsPerSecond`, else the time to spread over.
   */
  #spread(streams: number): { spreadMs?: number } {
    const rate = this.#o.resyncsPerSecond;
    if (rate <= 0) return {};
    const ms = Math.min(MAX_SPREAD_MS, Math.ceil((streams / rate) * 1000));
    return ms > CLIENT_SPREAD_MS ? { spreadMs: ms } : {};
  }

  /** One event's bytes, encoded once for every stream it goes to: they all read the same id. */
  #frame(name: string, data: object): Uint8Array {
    const id = ++this.#nextId;
    return utf8.encode(`id: ${id}\nevent: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  #event(sub: Subscriber, frame: Uint8Array): void {
    if (this.#write(sub, frame)) this.#stats.eventsSent++;
  }

  #beat(): void {
    for (const sub of this.#all) this.#write(sub, HEARTBEAT);
  }

  /** Queues bytes for a stream, or drops the client when it has left too much unread. */
  #write(sub: Subscriber, bytes: Uint8Array): boolean {
    if (!sub.open) return false;
    const room = sub.controller.desiredSize;
    if (room !== null && room <= 0) {
      this.#stats.droppedClients++;
      this.#remove(sub);
      // error() discards what is queued, so a stuck client releases its buffer at once.
      sub.controller.error(new Error("live_slow_client"));
      return false;
    }
    try {
      sub.controller.enqueue(bytes);
    } catch {
      // The stream ended under us (the client went away): forget it.
      this.#remove(sub);
      return false;
    }
    return true;
  }

  #remove(sub: Subscriber | undefined): void {
    if (!sub?.open) return;
    sub.open = false;
    if (sub.timer) clearTimeout(sub.timer);
    this.#all.delete(sub);
    remove(this.#byEdition, sub.scope.editionId, sub);
    remove(this.#byEvent, sub.scope.eventId, sub);
    remove(this.#byOrg, sub.scope.orgId, sub);
    if (!sub.draft) {
      const n = this.orgStreams(sub.scope.orgId) - 1;
      if (n > 0) this.#liveByOrg.set(sub.scope.orgId, n);
      else this.#liveByOrg.delete(sub.scope.orgId);
    }
  }

  #logStats(always: boolean): void {
    const s = this.stats();
    const text = JSON.stringify(s);
    if (!always && text === this.#lastStats) return;
    this.#lastStats = text;
    this.#o.log.info("live.stats", { ...s });
  }
}

function add<K>(m: Map<K, Set<Subscriber>>, k: K, sub: Subscriber) {
  let s = m.get(k);
  if (!s) m.set(k, (s = new Set()));
  s.add(sub);
}

function remove<K>(m: Map<K, Set<Subscriber>>, k: K, sub: Subscriber) {
  const s = m.get(k);
  if (!s) return;
  s.delete(sub);
  if (s.size === 0) m.delete(k);
}
