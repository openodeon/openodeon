/**
 * What the site holds in memory. It keeps no data of its own: everything here
 * is a copy of what the server serves, and can be dropped and read again.
 *
 * - Snapshots are immutable and kept by name, 256 at most across events. The pointer of an event
 *   and locale says which one is live: its web snapshot, or for the form's own page of an event
 *   without a site, its app snapshot.
 * - Feeds are `Collection`s of the Rust core per edition, locale and feed name, created the first
 *   time a render needs one.
 * - One live stream per edition a snapshot shows announces changes: a `feed` event starts a
 *   catch-up of that collection, `resync` of all of them, `layout` a new look at the pointer.
 *   Another edition, which a snapshot only lists because a block names it, has no stream: its
 *   feeds are looked at on request, once a minute at most.
 * - While the stream is up, a request re-checks nothing but a safety check once a minute. Without
 *   it, the pointer and each feed are polled on request, at most every 5 seconds.
 * - A request waits for a first sync, and for a catch-up in flight for at most 2 seconds.
 * - Memory is bounded by an estimate, the bytes of the feed pages applied. Past it the edition
 *   and locale least recently requested is dropped. One not requested for 30 minutes is dropped
 *   anyway, and the stream of an edition closes with its last locale.
 */
import * as core from "@openodeon/core-node";
import { createSiteData, splitEditionFeed, type SiteData } from "@openodeon/renderer-web";
import type { DataQuery, LayoutSnapshot } from "@openodeon/schema";
import { ApiError, eventKey, type ApiClient, type EventRef } from "./api.ts";
import { LiveStream, type LiveOptions } from "./live.ts";
import { sessionBoundaries } from "./time.ts";

export const SNAPSHOTS_MAX = 256;
/** How often the pointer and each feed are re-checked on request while the stream is up. */
export const SAFETY_CHECK_MS = 60_000;
/** The same without a stream. */
export const POLL_MS = 5_000;
/** How long a request waits for a catch-up in flight before it renders what the site has. */
export const CATCH_UP_WAIT_MS = 2_000;
export const IDLE_DROP_MS = 30 * 60_000;
export const DATA_MAX_BYTES_DEFAULT = 256 * 1024 * 1024;
const POINTERS_MAX = 20_000;
/**
 * A change can be announced before the feed serves it: a feed holds a row back while an older
 * transaction is open. A catch-up that an announcement started and that found nothing
 * is tried again after these delays.
 */
const ANNOUNCED_RETRIES_MS = [200, 500, 1_000, 2_000, 4_000];

/** No live version: the event is unknown, its site is not published, or the slug is ambiguous. */
export class NotPublishedError extends Error {}
/** The server did not answer and the site holds nothing to serve instead. */
export class UnavailableError extends Error {}

/** The event's organization is suspended: nothing of it is served. */
export class SuspendedError extends Error {}

type Log = (event: string, fields: Record<string, unknown>) => void;

export interface DataOptions {
  api: ApiClient;
  maxBytes?: number;
  /** The clock of the intervals above, in milliseconds. Not the clock pages render at. */
  clock?: () => number;
  log?: Log;
  live?: LiveOptions;
  /** False keeps the site from opening live streams: it polls. */
  streams?: boolean;
}

/** The data of one render: an edition in one locale, with other locales for alternates. */
export interface DataView {
  /**
   * The accessor the renderer reads, resolving queries at `now`. Call it right before the
   * synchronous render: the context is shared by every view of the edition.
   */
  at(now: Date): SiteData;
  /** Changes whenever a feed this view reads changed: part of the page cache's key. */
  version: string;
  /** Starts and ends of the edition's sessions, sorted, for pages with `when` queries. */
  boundaries(): readonly number[];
  /** A public form by id, when the `forms` feed was asked for. */
  form(
    id: string,
  ): { id: string; key?: unknown; fields?: unknown; redirectUrl?: unknown } | undefined;
}

interface Pointer {
  surface: "web" | "app";
  ref: EventRef;
  locale: string | undefined;
  /** The live snapshot's name, once known. */
  name?: string;
  unpublished?: boolean;
  /** The event's organization is suspended. */
  suspended?: boolean;
  /** The edition of that snapshot, whose stream announces a publish. */
  edition?: string | null;
  checkedAt: number;
  usedAt: number;
  stale: boolean;
  pending?: Promise<void>;
}

interface Feed {
  name: string;
  collection: core.Collection;
  syncedAt: number;
  stale: boolean;
  pending?: Promise<void>;
  retry?: NodeJS.Timeout;
}

const NEVER = Number.NEGATIVE_INFINITY;

/** Resolves with `promise`, or after `ms` whichever comes first. Never rejects. */
function within(promise: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    promise.then(done, done);
  });
}

const feedOf = (query: DataQuery): string =>
  query.source === "custom" ? `collection:${query.collection ?? ""}` : query.source;

const EMPTY_BOUNDARIES: readonly number[] = [];

/** One edition in one locale: its collections, flattened to that locale by the server. */
class LocaleData {
  readonly feeds = new Map<string, Feed>();
  /** Bumped on every feed change. */
  version = 0;
  /** Bytes of the feed pages applied. */
  bytes = 0;
  usedAt: number;
  /** The resolver's context of the render in progress: `{ now, timeZone, dayStartsAt }`. */
  context = "";
  readonly edition: Edition;
  readonly locale: string;
  /** Public forms by id, as the `forms` feed serves them. */
  readonly forms = new Map<string, { id: string; [key: string]: unknown }>();
  /** Items of the feeds that are not query sources and that the renderer lists. */
  readonly #listed = new Map<string, Map<string, { id: string }>>([
    ["maps", new Map()],
    ["map-features", new Map()],
    ["collections", new Map()],
    ["promos", new Map()],
    ["activity-types", new Map()],
    ["ticket-types", new Map()],
  ]);
  readonly #sessions = new Map<string, { startsAt?: unknown; endsAt?: unknown }>();
  /** Another edition the store holds in this locale: what a snapshot that lists it reads. */
  readonly #other: (editionId: string) => LocaleData | undefined;
  #boundaries: number[] | undefined;
  #data: { version: number; data: SiteData } | undefined;

  constructor(
    edition: Edition,
    locale: string,
    now: number,
    other: (editionId: string) => LocaleData | undefined,
  ) {
    this.edition = edition;
    this.locale = locale;
    this.usedAt = now;
    this.#other = other;
  }

  feed(name: string): Feed {
    let feed = this.feeds.get(name);
    if (!feed) {
      feed = { name, collection: new core.Collection(), syncedAt: NEVER, stale: false };
      this.feeds.set(name, feed);
    }
    return feed;
  }

  /**
   * Records what a feed page changed, for the feeds the site reads by itself: session times
   * (the boundaries of `when` pages), forms (the form a post names), the maps and their features,
   * the custom collections' definitions, the promos, the activity types and the ticket types.
   * `forms`, `maps`, `map-features`, `collections`, `promos`, `activity-types` and `ticket-types`
   * are not sources the core's resolver knows.
   */
  changed(feed: string, page: { upserts: { id: string }[]; tombstones: { id: string }[] }) {
    this.version += 1;
    const items =
      feed === "sessions"
        ? this.#sessions
        : feed === "forms"
          ? this.forms
          : (this.#listed.get(feed) ?? null);
    if (!items) return;
    for (const item of page.upserts) items.set(item.id, item);
    for (const t of page.tombstones) items.delete(t.id);
    if (feed === "sessions") this.#boundaries = undefined;
  }

  boundaries(): readonly number[] {
    this.#boundaries ??= sessionBoundaries(this.#sessions.values());
    return this.#boundaries;
  }

  /** The accessor over the collections, kept while no feed changed: its indexes are built once. */
  data(): SiteData {
    if (this.#data?.version === this.version) return this.#data.data;
    const data = createSiteData({
      query: (query) => {
        const feed = this.feeds.get(feedOf(query));
        if (!feed) return [];
        return JSON.parse(
          feed.collection.resolve(JSON.stringify(query), this.context),
        ) as unknown[];
      },
      // Feeds that are not sources of the resolver: the renderer reads them from here.
      items: (feed) =>
        feed === "forms"
          ? [...this.forms.values()]
          : this.#listed.has(feed)
            ? [...this.#listed.get(feed)!.values()]
            : undefined,
      inLocale: (locale) => {
        const other = this.edition.locales.get(locale);
        if (!other || other === this) return undefined;
        other.context = this.context;
        return other.data();
      },
      // Its context is that edition's own (`view` sets it): another time zone, other days.
      edition: (id) => {
        const other = this.#other(id);
        return other && other !== this ? other.data() : undefined;
      },
    });
    this.#data = { version: this.version, data };
    return data;
  }
}

interface Edition {
  id: string;
  locales: Map<string, LocaleData>;
  /** A snapshot shows it: it has a live stream, and is polled closely without one. */
  followed: boolean;
  stream?: LiveStream;
}

const emptyData = createSiteData({ query: () => [] });
const EMPTY_VIEW: DataView = {
  at: () => emptyData,
  version: "-",
  boundaries: () => EMPTY_BOUNDARIES,
  form: () => undefined,
};

export class SiteStore {
  readonly #api: ApiClient;
  readonly #max: number;
  readonly #clock: () => number;
  readonly #log: Log;
  readonly #liveOptions: LiveOptions | undefined;
  readonly #streams: boolean;
  readonly #snapshots = new Map<string, LayoutSnapshot>();
  readonly #loading = new Map<string, Promise<LayoutSnapshot>>();
  readonly #names = new WeakMap<LayoutSnapshot, string>();
  readonly #pointers = new Map<string, Pointer>();
  readonly #editions = new Map<string, Edition>();
  readonly #sweeper: NodeJS.Timeout;
  #closed = false;

  constructor(options: DataOptions) {
    this.#api = options.api;
    this.#max = options.maxBytes ?? DATA_MAX_BYTES_DEFAULT;
    this.#clock = options.clock ?? (() => performance.now());
    this.#log = options.log ?? (() => {});
    this.#liveOptions = options.live;
    this.#streams = options.streams ?? true;
    this.#sweeper = setInterval(() => this.sweep(), 60_000);
    this.#sweeper.unref();
  }

  /** Ends every stream and timer. */
  close(): void {
    this.#closed = true;
    clearInterval(this.#sweeper);
    for (const edition of this.#editions.values()) {
      edition.stream?.close();
      for (const data of edition.locales.values()) {
        for (const feed of data.feeds.values()) clearTimeout(feed.retry);
      }
    }
    this.#editions.clear();
  }

  /** What is held, for logs and tests. */
  stats() {
    let bytes = 0;
    let locales = 0;
    let streamsUp = 0;
    for (const edition of this.#editions.values()) {
      if (edition.stream?.up) streamsUp += 1;
      for (const data of edition.locales.values()) {
        bytes += data.bytes;
        locales += 1;
      }
    }
    return {
      snapshots: this.#snapshots.size,
      pointers: this.#pointers.size,
      editions: this.#editions.size,
      locales,
      bytes,
      streamsUp,
    };
  }

  // Snapshots.

  /**
   * The live web snapshot of an event in a locale (the default one when absent). Throws
   * `NotPublishedError` when there is none and `UnavailableError` when the server does not answer
   * and none is held.
   */
  snapshot(ref: EventRef, locale?: string): Promise<LayoutSnapshot> {
    return this.#current("web", ref, locale);
  }

  /**
   * The current app snapshot of an event in a locale: its live app, else the festival pack's
   * default app. The form's own page reads it when the event has no site. Throws
   * `NotPublishedError` for an event the server does not know, as `snapshot` does.
   */
  appSnapshot(ref: EventRef, locale?: string): Promise<LayoutSnapshot> {
    return this.#current("app", ref, locale);
  }

  async #current(
    surface: Pointer["surface"],
    ref: EventRef,
    locale: string | undefined,
  ): Promise<LayoutSnapshot> {
    const key = `${surface === "app" ? "app " : ""}${eventKey(ref)} ${locale ?? ""}`;
    const now = this.#clock();
    let pointer = this.#pointers.get(key);
    if (!pointer) {
      pointer = { surface, ref, locale, checkedAt: NEVER, usedAt: now, stale: false };
      this.#pointers.set(key, pointer);
      if (this.#pointers.size > POINTERS_MAX) {
        this.#pointers.delete(this.#pointers.keys().next().value!);
      }
    }
    pointer.usedAt = now;
    if (pointer.checkedAt === NEVER) {
      await (pointer.pending ?? this.#check(pointer));
    } else {
      const up = pointer.edition ? this.#editions.get(pointer.edition)?.stream?.up : false;
      const due = now - pointer.checkedAt >= (up ? SAFETY_CHECK_MS : POLL_MS);
      if (pointer.pending || pointer.stale || due) {
        await within(pointer.pending ?? this.#check(pointer), CATCH_UP_WAIT_MS);
      }
    }
    if (pointer.suspended) throw new SuspendedError(key);
    if (pointer.unpublished) throw new NotPublishedError(key);
    if (!pointer.name) throw new UnavailableError(key);
    return this.#byName(pointer.name);
  }

  /** The name of a snapshot this store returned: part of the page cache's key. */
  nameOf(snapshot: LayoutSnapshot): string | undefined {
    return this.#names.get(snapshot);
  }

  /** Reads the pointer and the snapshot it names. Never rejects: the pointer keeps what it had. */
  #check(pointer: Pointer): Promise<void> {
    const run = async () => {
      try {
        const { name } = await this.#api.pointer(pointer.ref, pointer.locale, pointer.surface);
        // The name is taken once its snapshot is held, so a publish never leaves a gap.
        const snapshot = await this.#byName(name);
        pointer.suspended = false;
        if (pointer.surface === "web" && !snapshot.site) {
          pointer.unpublished = true;
          delete pointer.name;
        } else {
          pointer.name = name;
          pointer.unpublished = false;
          pointer.edition = snapshot.event.editionId;
        }
        pointer.checkedAt = this.#clock();
      } catch (err) {
        if (err instanceof ApiError && err.suspended) {
          // Nothing held is served any more; asked again at the polling interval.
          pointer.suspended = true;
          delete pointer.name;
          pointer.checkedAt = this.#clock();
        } else if (err instanceof ApiError && !err.unavailable && err.status !== 0) {
          // 404 `site_not_published` or an unknown event; 409 for a slug two organizations use.
          if (err.code === "event_ambiguous") {
            this.#log("site.config_invalid", {
              reason: "event_ambiguous",
              of: pointer.ref,
              hint: "ODEON_SITE_EVENT names a slug that several organizations use",
            });
          }
          pointer.unpublished = true;
          delete pointer.name;
          pointer.checkedAt = this.#clock();
        } else {
          this.#log("site.pointer_failed", { of: pointer.ref, error: String(err) });
          // With a snapshot held, asked again at the polling interval; without, on the next request.
          if (pointer.name || pointer.unpublished) pointer.checkedAt = this.#clock();
        }
      } finally {
        pointer.stale = false;
        delete pointer.pending;
      }
    };
    pointer.pending = run();
    return pointer.pending;
  }

  async #byName(name: string): Promise<LayoutSnapshot> {
    const held = this.#snapshots.get(name);
    if (held) {
      this.#snapshots.delete(name);
      this.#snapshots.set(name, held);
      return held;
    }
    let loading = this.#loading.get(name);
    if (!loading) {
      loading = this.#api
        .snapshot(name)
        .then((snapshot) => {
          if (!snapshot.event) throw new ApiError(0, `/v1/snapshots/${name}`);
          this.#snapshots.set(name, snapshot);
          this.#names.set(snapshot, name);
          while (this.#snapshots.size > SNAPSHOTS_MAX) {
            this.#snapshots.delete(this.#snapshots.keys().next().value!);
          }
          return snapshot;
        })
        .catch((err: unknown) => {
          throw err instanceof ApiError && !err.unavailable
            ? err
            : new UnavailableError(String(err));
        })
        .finally(() => this.#loading.delete(name));
      this.#loading.set(name, loading);
    }
    return loading;
  }

  // Feeds.

  /**
   * The data a render of `snapshot` reads: `feeds` of its edition and locale, synced, and
   * `others.feeds` in `others.locales` for alternates. A feed named `<feed>@<edition>` is that of
   * another edition the snapshot lists (`event.editions`), which the renderer reads through
   * `SiteData.edition`; one of an edition it does not list is not read. Throws `UnavailableError`
   * when a feed was never synced and the server does not answer.
   */
  async view(
    snapshot: LayoutSnapshot,
    feeds: readonly string[],
    others?: { locales: readonly string[]; feeds: readonly string[] },
  ): Promise<DataView> {
    const editionId = snapshot.event.editionId;
    if (!editionId) return EMPTY_VIEW;
    const listed = snapshot.event.editions ?? {};
    const used = new Map<LocaleData, string>();
    /** The collections of the edition a feed name holds, in `locale`, and the feed's own name. */
    const of = (name: string, locale: string) => {
      const { feed, edition } = splitEditionFeed(name);
      if (edition !== undefined && edition !== editionId && !listed[edition]) return null;
      const id = edition ?? editionId;
      // Only the edition the snapshot shows is followed live: the others are read as they are asked.
      const data = this.#locale(id, locale, id === editionId);
      used.set(data, id);
      return { data, feed: data.feed(feed) };
    };
    const own = this.#locale(editionId, snapshot.locale, true);
    used.set(own, editionId);
    const reads = [
      ...feeds.map((f) => of(f, snapshot.locale)),
      ...(others?.locales ?? [])
        .filter((l) => l !== snapshot.locale)
        .flatMap((l) => (others?.feeds ?? []).map((f) => of(f, l))),
    ].filter((r) => r !== null);
    await Promise.all(reads.map((r) => this.#ensure(r.data, r.feed)));
    const all = [...used.keys()];
    this.#bound(new Set(all));
    const { timeZone, dayStartsAt, seasons } = snapshot.event;
    return {
      at(now) {
        // Each edition resolves its queries in its own time zone and festival days.
        for (const [data, id] of used) {
          const zone = id === editionId ? { timeZone, dayStartsAt } : listed[id]!;
          data.context = JSON.stringify({
            now: now.toISOString(),
            timeZone: zone.timeZone,
            dayStartsAt: zone.dayStartsAt,
            // The event's seasons, the same for every edition.
            ...(seasons ? { seasons } : {}),
          });
        }
        return own.data();
      },
      version: all.map((d) => d.version).join("."),
      boundaries: () => own.boundaries(),
      form: (id) => own.forms.get(id),
    };
  }

  #locale(editionId: string, locale: string, live: boolean): LocaleData {
    let edition = this.#editions.get(editionId);
    if (!edition) {
      edition = { id: editionId, locales: new Map(), followed: false };
      this.#editions.set(editionId, edition);
    }
    if (live) edition.followed = true;
    if (live && !edition.stream && this.#streams && !this.#closed) {
      edition.stream = this.#stream(edition);
    }
    let data = edition.locales.get(locale);
    if (!data) {
      data = new LocaleData(edition, locale, this.#clock(), (other) =>
        this.#editions.get(other)?.locales.get(locale),
      );
      edition.locales.set(locale, data);
    }
    data.usedAt = this.#clock();
    return data;
  }

  /** Waits as the ADR says: for a first sync, and at most 2 seconds for a catch-up. */
  async #ensure(data: LocaleData, feed: Feed): Promise<void> {
    if (feed.syncedAt === NEVER) {
      await (feed.pending ?? this.#catchUp(data, feed));
      if (feed.syncedAt === NEVER) throw new UnavailableError(`feed ${feed.name}`);
      return;
    }
    // An edition a snapshot only lists is a past one: it is looked at once a minute.
    const interval = data.edition.stream?.up || !data.edition.followed ? SAFETY_CHECK_MS : POLL_MS;
    if (feed.pending || feed.stale || this.#clock() - feed.syncedAt >= interval) {
      await within(feed.pending ?? this.#catchUp(data, feed), CATCH_UP_WAIT_MS);
    }
  }

  /**
   * Reads the feed from the collection's cursor until a page comes back short. Never rejects.
   * Resolves to whether anything changed.
   */
  #catchUp(data: LocaleData, feed: Feed): Promise<void> {
    const run = async (): Promise<boolean> => {
      let changed = false;
      feed.stale = false;
      try {
        for (;;) {
          const { page, text } = await this.#api.feed(
            feed.name,
            data.edition.id,
            data.locale,
            feed.collection.cursor ?? undefined,
          );
          const records = page.upserts.length + page.tombstones.length;
          feed.collection.applyFeed(text);
          if (records > 0) {
            changed = true;
            data.bytes += Buffer.byteLength(text);
            data.changed(feed.name, page);
          }
          if (!page.more) break;
        }
        feed.syncedAt = this.#clock();
      } catch (err) {
        if (err instanceof ApiError && !err.unavailable) {
          // A feed the server does not have (a custom collection that was removed): empty.
          if (feed.syncedAt === NEVER) feed.syncedAt = this.#clock();
          this.#log("site.feed_refused", { feed: feed.name, code: err.code, status: err.status });
        } else {
          this.#log("site.feed_failed", { feed: feed.name, error: String(err) });
          // Asked again at the polling interval, not on every request.
          if (feed.syncedAt !== NEVER) feed.syncedAt = this.#clock();
        }
      }
      return changed;
    };
    const pending = run();
    const settled = pending.then(() => {
      if (feed.pending === settled) delete feed.pending;
    });
    feed.pending = settled;
    this.#lastChange.set(feed, pending);
    return settled;
  }

  readonly #lastChange = new WeakMap<Feed, Promise<boolean>>();

  /** A change of this feed was announced: catch up now, and again if the feed is not there yet. */
  #announced(data: LocaleData, feed: Feed, attempt = 0): void {
    if (this.#closed || feed.syncedAt === NEVER) return;
    clearTimeout(feed.retry);
    const start = () => {
      void this.#catchUp(data, feed).then(async () => {
        const changed = await this.#lastChange.get(feed);
        const delay = ANNOUNCED_RETRIES_MS[attempt];
        if (changed || delay === undefined || this.#closed) return;
        feed.retry = setTimeout(() => this.#announced(data, feed, attempt + 1), delay);
        feed.retry.unref();
      });
    };
    // One catch-up at a time per collection: this one starts after the one in flight.
    if (feed.pending) void feed.pending.then(start);
    else start();
  }

  #stream(edition: Edition): LiveStream {
    const each = (fn: (data: LocaleData, feed: Feed) => void) => {
      for (const data of edition.locales.values()) {
        for (const feed of data.feeds.values()) fn(data, feed);
      }
    };
    const pointers = (fn: (pointer: Pointer) => void) => {
      for (const pointer of this.#pointers.values()) {
        if (pointer.edition === edition.id) fn(pointer);
      }
    };
    return new LiveStream(
      this.#api,
      edition.id,
      {
        // Events sent while the stream was closed are lost: look again on the next request.
        up: () => {
          each((_, feed) => (feed.stale = true));
          pointers((p) => (p.stale = true));
        },
        down: () => {},
        feed: (collection) =>
          each((data, feed) => {
            if (feed.name === collection) this.#announced(data, feed);
          }),
        resync: () => each((data, feed) => this.#announced(data, feed)),
        layout: () =>
          pointers((p) => {
            p.stale = true;
            if (!p.pending) void this.#check(p);
          }),
      },
      { ...this.#liveOptions, log: this.#log },
    );
  }

  // Bounds.

  #drop(data: LocaleData): void {
    const { edition } = data;
    for (const feed of data.feeds.values()) clearTimeout(feed.retry);
    edition.locales.delete(data.locale);
    if (edition.locales.size === 0) {
      edition.stream?.close();
      this.#editions.delete(edition.id);
    }
  }

  /** Past the limit, drops the edition and locale least recently requested, but not `keep`. */
  #bound(keep: ReadonlySet<LocaleData>): void {
    for (;;) {
      let total = 0;
      let oldest: LocaleData | undefined;
      for (const edition of this.#editions.values()) {
        for (const data of edition.locales.values()) {
          total += data.bytes;
          if (!keep.has(data) && (!oldest || data.usedAt < oldest.usedAt)) oldest = data;
        }
      }
      if (total <= this.#max || !oldest) return;
      this.#log("site.data_dropped", {
        edition: oldest.edition.id,
        locale: oldest.locale,
        bytes: oldest.bytes,
        reason: "limit",
      });
      this.#drop(oldest);
    }
  }

  /** Drops what was not requested for 30 minutes. Runs every minute. */
  sweep(): void {
    const before = this.#clock() - IDLE_DROP_MS;
    for (const edition of this.#editions.values()) {
      for (const data of edition.locales.values()) {
        if (data.usedAt < before) this.#drop(data);
      }
    }
    for (const [key, pointer] of this.#pointers) {
      if (pointer.usedAt < before && !pointer.pending) this.#pointers.delete(key);
    }
  }
}
