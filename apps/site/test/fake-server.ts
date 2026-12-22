// An API server in memory, for tests of the site that need to control what the server says and
// when: hosts, pointers, snapshots, feeds, the live stream, drafts, forms and hits.
import {
  fixtureLayoutSnapshot,
  fixtureSiteSnapshot,
  PROTOCOL,
  snapshotName,
  type LayoutSnapshot,
} from "@openodeon/schema";
import type { Fetch, SiteHost } from "../src/api.ts";

export const EVENT_ID = "e7e00000-0000-4000-8000-000000000001";
export const EDITION_ID = fixtureSiteSnapshot.event.editionId!;

interface Record_ {
  seq: number;
  upsert?: { id: string; [key: string]: unknown };
  tombstone?: string;
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
const error = (status: number, code: string, extra: Record<string, unknown> = {}) =>
  json({ error: { code, ...extra } }, status);

/** The fixture site as the web snapshot of a locale, changed by `change`. */
export function webSnapshot(
  locale = "en",
  change?: (snapshot: LayoutSnapshot) => void,
): LayoutSnapshot {
  const snapshot = structuredClone({ ...fixtureSiteSnapshot, locale });
  for (const page of snapshot.pages ?? []) page.slug = page.slugs[locale] ?? page.slug;
  change?.(snapshot);
  return snapshot;
}

/**
 * The fixture app as the app snapshot of a locale, on the fixture site's event and edition:
 * what the pointer names for `surface=app`.
 */
export function appSnapshot(
  locale = "en",
  change?: (snapshot: LayoutSnapshot) => void,
): LayoutSnapshot {
  const snapshot = structuredClone({
    ...fixtureLayoutSnapshot,
    locale,
    event: { ...fixtureSiteSnapshot.event },
  });
  change?.(snapshot);
  return snapshot;
}

export function fakeServer() {
  const hosts = new Map<string, SiteHost>();
  const snapshots = new Map<string, LayoutSnapshot>();
  /**
   * `"<event key> <locale>"` to a snapshot name, `"app <event key> <locale>"` for the app's.
   * Event keys are ids or slugs.
   */
  const pointers = new Map<string, string>();
  const feeds = new Map<string, Record_[]>();
  const drafts = new Map<string, Record<string, LayoutSnapshot>>();
  const streams = new Set<ReadableStreamDefaultController<Uint8Array>>();
  const calls: {
    method: string;
    path: string;
    query: URLSearchParams;
    headers: Headers;
    body?: string;
  }[] = [];
  let seq = 0;
  const state = {
    /** Every request fails, as when the server is restarting. */
    down: false,
    /** The organization is suspended: its reads answer `503 organization_suspended`. */
    suspended: false,
    /** `up`: streams open. `unavailable` and `full`: the live channel's refusals. */
    live: "up" as "up" | "unavailable" | "full",
    /** What `POST /v1/forms/{id}/submissions` answers. */
    submit: (() => new Response(null, { status: 204 })) as (body: unknown) => Response,
    /** What `POST /v1/hits` answers. */
    hit: (() => new Response(null, { status: 204 })) as (body: unknown) => Response,
    /** Delays a feed read: resolve it to let the read answer. */
    feedGate: undefined as Promise<void> | undefined,
    /** Holds every request but the live stream, as a server that hangs does, until it resolves. */
    gate: undefined as Promise<void> | undefined,
    /**
     * What `GET /v1/events/{id}/checkout` answers besides the event, edition and locale asked
     * for: sales closed, unless a test opens them. Null: the server fails.
     */
    checkout: { open: false, questions: [], sessions: {} } as Record<string, unknown> | null,
    /** The edition's test key: with it the checkout answers the test catalog, open. */
    testKey: "staff-test-key",
  };
  const feedOf = (edition: string, locale: string, collection: string) => {
    const key = `${edition} ${locale} ${collection}`;
    let records = feeds.get(key);
    if (!records) feeds.set(key, (records = []));
    return records;
  };
  const utf8 = new TextEncoder();

  const fetch: Fetch = async (url, init) => {
    const u = new URL(url);
    const method = init.method ?? "GET";
    calls.push({
      method,
      path: u.pathname,
      query: u.searchParams,
      headers: new Headers(init.headers),
      ...(typeof init.body === "string" ? { body: init.body } : {}),
    });
    if (state.gate && u.pathname !== "/v1/live") await state.gate;
    if (state.down) throw new Error("connection refused");
    const q = u.searchParams;
    const path = u.pathname;
    if (state.suspended && /^\/v1\/(site\/host|snapshots|feeds|live)/.test(path)) {
      return error(503, "organization_suspended");
    }
    if (path === "/v1/site/host") {
      const host = hosts.get(q.get("name") ?? "");
      return host ? json(host) : error(404, "host_not_found");
    }
    if (path === "/v1/snapshots/current") {
      const key = q.get("event") ?? q.get("slug") ?? "";
      if (key === "ambiguous") return error(409, "event_ambiguous");
      const locale = q.get("locale") ?? "";
      if (q.get("surface") === "app") {
        // Every event has an app snapshot; one this server never published is unknown.
        const name = pointers.get(`app ${key} ${locale}`);
        return name ? json({ name, proto: PROTOCOL.current }) : error(404, "event_not_found");
      }
      const name = pointers.get(`${key} ${locale}`);
      return name ? json({ name, proto: PROTOCOL.current }) : error(404, "site_not_published");
    }
    if (path.startsWith("/v1/snapshots/")) {
      const snapshot = snapshots.get(path.slice("/v1/snapshots/".length));
      return snapshot ? json(snapshot) : error(404, "not_found");
    }
    if (path.startsWith("/v1/feeds/")) {
      await state.feedGate;
      const rest = path.slice("/v1/feeds/".length);
      const collection = rest.startsWith("collections/")
        ? `collection:${rest.slice("collections/".length)}`
        : rest;
      if (collection === "collection:gone") return error(404, "feed_not_found");
      const since = Number(q.get("since") ?? 0);
      const limit = Number(q.get("limit") ?? 500);
      const after = feedOf(q.get("edition")!, q.get("locale")!, collection).filter(
        (r) => r.seq > since,
      );
      const records = after.slice(0, limit);
      return json({
        proto: PROTOCOL.current,
        collection,
        cursor: String(records.at(-1)?.seq ?? since),
        more: after.length > limit,
        upserts: records.flatMap((r) => (r.upsert ? [r.upsert] : [])),
        tombstones: records.flatMap((r) =>
          r.tombstone ? [{ id: r.tombstone, deletedAt: "2027-01-01T00:00:00Z" }] : [],
        ),
      });
    }
    if (path === "/v1/live") {
      if (state.live === "unavailable") return error(503, "live_unavailable");
      if (state.live === "full") {
        return json({ error: { code: "live_full" } }, 503, { "retry-after": "1" });
      }
      let mine: ReadableStreamDefaultController<Uint8Array>;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          mine = controller;
          streams.add(controller);
          controller.enqueue(utf8.encode("retry: 20\n: ok\n\n"));
        },
        cancel() {
          streams.delete(mine);
        },
      });
      init.signal?.addEventListener("abort", () => {
        if (streams.delete(mine)) mine.error(new Error("aborted"));
      });
      return new Response(body, { headers: { "content-type": "text/event-stream" } });
    }
    if (path === "/v1/site/draft") {
      const draft = drafts.get(q.get("token") ?? "");
      if (!draft) return error(401, "invalid_token");
      const snapshot = draft[q.get("locale") ?? ""] ?? draft[""];
      return snapshot
        ? json(snapshot, 200, { "cache-control": "private, no-store" })
        : error(404, "not_found");
    }
    const challenge = /^\/v1\/forms\/([^/]+)\/challenge$/.exec(path);
    if (challenge) return json({ challenge: `${challenge[1]}.c`, bits: 8 });
    if (/^\/v1\/forms\/[^/]+\/submissions$/.test(path) && method === "POST") {
      return state.submit(JSON.parse(String(init.body)));
    }
    const checkout = /^\/v1\/events\/([^/]+)\/checkout$/.exec(path);
    if (checkout) {
      if (state.suspended) return error(503, "organization_suspended");
      if (!state.checkout) return error(500, "internal_error");
      const testKey = q.get("testKey");
      if (testKey !== null) {
        if (testKey !== state.testKey) return error(403, "test_key_invalid");
        return json({
          eventId: checkout[1],
          editionId: q.get("edition"),
          locale: q.get("locale"),
          ...state.checkout,
          test: true,
          open: true,
          currency: "EUR",
        });
      }
      return json({
        eventId: checkout[1],
        editionId: q.get("edition"),
        locale: q.get("locale"),
        ...state.checkout,
      });
    }
    if (path === "/v1/hits" && method === "POST") return state.hit(JSON.parse(String(init.body)));
    if (path.startsWith("/v1/media-files/")) {
      if (path.includes("missing")) return error(404, "not_found");
      if (path.endsWith("/w300.webp")) {
        return new Response(null, { status: 308, headers: { location: "w320.webp" } });
      }
      return new Response("image-bytes", {
        status: init.headers && new Headers(init.headers).get("range") ? 206 : 200,
        headers: {
          "content-type": "image/png",
          etag: '"m1"',
          "cache-control": "public, max-age=1",
        },
      });
    }
    if (path.startsWith("/v1/map-tiles/")) {
      if (path.includes("/0000")) return error(404, "not_found");
      const range = new Headers(init.headers).get("range");
      if (range === "bytes=99-") {
        return new Response(null, { status: 416, headers: { "content-range": "bytes */10" } });
      }
      return new Response(range ? "PMTi" : "PMTiles---", {
        status: range ? 206 : 200,
        headers: {
          "content-type": "application/vnd.pmtiles",
          etag: '"t1"',
          "accept-ranges": "bytes",
          ...(range ? { "content-range": "bytes 0-3/10" } : {}),
        },
      });
    }
    return error(404, "not_found");
  };

  return {
    fetch,
    calls,
    state,
    hosts,
    drafts,
    /** Requests of a path made so far. */
    count: (path: string) => calls.filter((c) => c.path === path).length,
    /** Makes `snapshot` the live one of an event (by id or slug) in a locale. Returns its name. */
    publish(event: string, snapshot: LayoutSnapshot, locale?: string): string {
      const name = snapshotName(snapshot);
      snapshots.set(name, snapshot);
      const { defaultLocale } = snapshot.event;
      pointers.set(`${event} ${locale ?? snapshot.locale}`, name);
      if ((locale ?? snapshot.locale) === defaultLocale) pointers.set(`${event} `, name);
      return name;
    },
    /** Makes `snapshot` the app snapshot of an event in its locale (and the default locale's). */
    publishApp(event: string, snapshot: LayoutSnapshot): string {
      const name = snapshotName(snapshot);
      snapshots.set(name, snapshot);
      pointers.set(`app ${event} ${snapshot.locale}`, name);
      if (snapshot.locale === snapshot.event.defaultLocale) pointers.set(`app ${event} `, name);
      return name;
    },
    unpublish(event: string) {
      for (const key of pointers.keys()) if (key.startsWith(`${event} `)) pointers.delete(key);
    },
    upsert(
      collection: string,
      item: { id: string; [key: string]: unknown },
      locale = "en",
      edition = EDITION_ID,
    ) {
      seq += 1;
      // A later write of an item is newer: the core keeps the last writer.
      const updatedAt = new Date(Date.UTC(2027, 0, 1) + seq * 1000).toISOString();
      feedOf(edition, locale, collection).push({ seq, upsert: { updatedAt, ...item } });
    },
    remove(collection: string, id: string, locale = "en", edition = EDITION_ID) {
      feedOf(edition, locale, collection).push({ seq: ++seq, tombstone: id });
    },
    /** Sends an event on every open stream. */
    emit(event: "feed" | "resync" | "layout", data: unknown = {}) {
      for (const stream of streams) {
        stream.enqueue(utf8.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      }
    },
    /** Ends every open stream, as a server restart does. */
    dropStreams() {
      for (const stream of streams) stream.close();
      streams.clear();
    },
    streams: () => streams.size,
  };
}

export type FakeServer = ReturnType<typeof fakeServer>;

export const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

export async function until(ok: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error("condition not met in time");
    await tick(5);
  }
}
