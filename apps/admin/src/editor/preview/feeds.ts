/**
 * The published data under the preview: one core collection per feed of the edition and
 * locale shown, read from the public feeds (`GET /v1/feeds/{name}?edition=&locale=`) when a
 * rendered page first needs it, and caught up when the live channel says the feed changed.
 * Collections of a locale no longer shown are freed, the last two locales kept.
 */
import { splitEditionFeed } from "@openodeon/renderer-web";
import type { CoreCollection, PreviewCore } from "./core.ts";

/** Reads one page of a feed: the response's JSON text. */
export type FeedFetch = (
  feed: string,
  params: { edition: string; locale: string; since?: string; limit: number },
) => Promise<string>;

const PAGE = 500;
/** Locales whose collections stay in memory. */
const KEEP_LOCALES = 2;

/** `GET /v1/feeds/{name}` on this origin. `collection:<key>` is `/v1/feeds/collections/<key>`. */
export const fetchFeed: FeedFetch = async (feed, params) => {
  const path = feed.startsWith("collection:")
    ? `collections/${encodeURIComponent(feed.slice("collection:".length))}`
    : encodeURIComponent(feed);
  const q = new URLSearchParams({
    edition: params.edition,
    locale: params.locale,
    limit: String(params.limit),
    ...(params.since ? { since: params.since } : {}),
  });
  const res = await fetch(`/v1/feeds/${path}?${q}`, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`feed ${feed}: ${res.status}`);
  return res.text();
};

interface Held {
  collection: CoreCollection;
  /** The running sync, if any. */
  syncing: Promise<void> | null;
  /** Items by id, parsed from the state on demand (the `forms` feed). */
  items: unknown[] | null;
  /** The feed failed to load: the page renders without it. */
  failed: boolean;
}

export class FeedCollections {
  private readonly byLocale = new Map<string, Map<string, Held>>();
  private readonly listeners = new Set<() => void>();
  /** Locales by last use, the latest last. */
  private readonly recent: string[] = [];
  private changes = 0;

  private readonly core: PreviewCore;
  private readonly edition: string;
  private readonly fetch: FeedFetch;

  constructor(core: PreviewCore, edition: string, fetch: FeedFetch = fetchFeed) {
    this.core = core;
    this.edition = edition;
    this.fetch = fetch;
  }

  /** Bumped when any collection changed. */
  get revision(): number {
    return this.changes;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Whether every feed is held for the locale. */
  has(locale: string, feeds: readonly string[]): boolean {
    const m = this.byLocale.get(locale);
    return feeds.every((f) => m?.has(f) && !m.get(f)!.syncing);
  }

  /** Loads the feeds the locale does not hold yet. */
  async ensure(locale: string, feeds: readonly string[]): Promise<void> {
    this.touch(locale);
    const m = this.byLocale.get(locale)!;
    await Promise.all(
      feeds.map((feed) => {
        let held = m.get(feed);
        if (!held) {
          held = { collection: this.core.collection(), syncing: null, items: null, failed: false };
          m.set(feed, held);
          held.syncing = this.sync(locale, feed, held);
        }
        return held.syncing ?? Promise.resolve();
      }),
    );
  }

  /** Catches up one feed in every locale held (a `feed` event of the live channel). */
  async catchUp(feed: string): Promise<void> {
    await Promise.all(
      [...this.byLocale].flatMap(([locale, m]) => {
        const held = m.get(feed);
        if (!held) return [];
        held.syncing ??= this.sync(locale, feed, held);
        return [held.syncing];
      }),
    );
  }

  /** Catches up every feed held (`resync`, or the refresh control). */
  async catchUpAll(): Promise<void> {
    const feeds = new Set([...this.byLocale.values()].flatMap((m) => [...m.keys()]));
    await Promise.all([...feeds].map((f) => this.catchUp(f)));
  }

  collection(locale: string, feed: string): CoreCollection | undefined {
    return this.byLocale.get(locale)?.get(feed)?.collection;
  }

  /** Every item of a feed, for a feed that is no query source (`forms`). */
  items(locale: string, feed: string): unknown[] {
    const held = this.byLocale.get(locale)?.get(feed);
    if (!held) return [];
    if (!held.items) {
      const state = JSON.parse(held.collection.stateJson()) as {
        collections?: Record<string, { items?: Record<string, unknown> }>;
      };
      held.items = Object.values(state.collections ?? {}).flatMap((c) =>
        Object.values(c.items ?? {}),
      );
    }
    return held.items;
  }

  dispose(): void {
    for (const m of this.byLocale.values()) for (const h of m.values()) h.collection.free();
    this.byLocale.clear();
    this.listeners.clear();
  }

  private touch(locale: string) {
    const at = this.recent.indexOf(locale);
    if (at >= 0) this.recent.splice(at, 1);
    this.recent.push(locale);
    if (!this.byLocale.has(locale)) this.byLocale.set(locale, new Map());
    while (this.recent.length > KEEP_LOCALES) {
      const old = this.recent.shift()!;
      for (const h of this.byLocale.get(old)?.values() ?? []) h.collection.free();
      this.byLocale.delete(old);
    }
  }

  private async sync(locale: string, feed: string, held: Held): Promise<void> {
    try {
      for (;;) {
        // `<feed>@<edition>`: the feed of another edition a block of the draft names.
        const of = splitEditionFeed(feed);
        const text = await this.fetch(of.feed, {
          edition: of.edition ?? this.edition,
          locale,
          limit: PAGE,
          ...(held.collection.cursor ? { since: held.collection.cursor } : {}),
        });
        if (this.byLocale.get(locale)?.get(feed) !== held) return;
        const page = JSON.parse(text) as { more?: boolean };
        held.collection.applyFeed(text);
        held.items = null;
        held.failed = false;
        if (!page.more) break;
      }
    } catch {
      held.failed = true;
    } finally {
      held.syncing = null;
      this.changes++;
      for (const l of this.listeners) l();
    }
  }
}
