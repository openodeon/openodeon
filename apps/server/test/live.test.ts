/**
 * The live channel's foundation: `GET /v1/live` streams `feed` events when a feed of the
 * edition changes, from one Postgres listener per process, debounced, with heartbeats, a
 * subscriber cap, slow clients dropped, several processes on one database, and a resync after the
 * listener lost its connection; events held until their change can be served.
 */
import net from "node:net";
import { serve } from "@hono/node-server";
import { FEED_CHANNEL } from "@openodeon/core";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { LiveHub, startLive, type Live } from "../src/live/index.ts";
import { startFeedListener } from "../src/live/listener.ts";
import { createLogger } from "../src/log.ts";
import { BASE_URL, testContainer } from "./helpers.ts";
import { json, sliceServer, type SliceServer } from "./v1/helpers.ts";

let s: SliceServer;
let eventId: string;
let editionA: string;
let editionA2: string;
let editionB: string;
const lives: Live[] = [];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * A live channel on the test database, and an app serving only it. Events go out when their window
 * closes unless `held`: the horizon is the cluster's, and the other test files' transactions on the
 * shared Postgres would delay them by times no test here can bound.
 */
function liveApp(o: Partial<Parameters<typeof startLive>[0]> = {}, held = false) {
  const live = startLive({
    connectionString: s.appUrl,
    log: createLogger(() => {}),
    maxSubscribers: 100,
    debounceMs: 50,
    statsIntervalMs: 0,
    ...(held ? {} : { horizon: null }),
    ...o,
  });
  lives.push(live);
  const app = createApp(
    testContainer({ pool: s.pool, log: createLogger(() => {}), live: live.hub }),
  );
  const subscribe = async (edition: string, headers: Record<string, string> = {}) => {
    const res = await app.request(`${BASE_URL}/v1/live?edition=${edition}`, { headers });
    return { res, sse: res.status === 200 ? new SseReader(res.body!) : null };
  };
  return { live, app, subscribe };
}

interface Frame {
  event?: string;
  id?: string;
  data?: unknown;
  retry?: number;
  comment?: string;
}

class SseReader {
  readonly #reader: ReadableStreamDefaultReader<Uint8Array>;
  readonly #dec = new TextDecoder();
  #buf = "";
  #pending: ReturnType<ReadableStreamDefaultReader<Uint8Array>["read"]> | null = null;
  done = false;

  constructor(body: ReadableStream<Uint8Array>) {
    this.#reader = body.getReader();
  }

  /** The next frame, null after `timeout` ms without one, undefined once the stream ended. */
  async frame(timeout = 3000): Promise<Frame | null | undefined> {
    const until = Date.now() + timeout;
    for (;;) {
      const i = this.#buf.indexOf("\n\n");
      if (i >= 0) {
        const text = this.#buf.slice(0, i);
        this.#buf = this.#buf.slice(i + 2);
        const f: Frame = {};
        for (const line of text.split("\n")) {
          if (line.startsWith(":")) f.comment = line.slice(1).trim();
          else if (line.startsWith("event: ")) f.event = line.slice(7);
          else if (line.startsWith("id: ")) f.id = line.slice(4);
          else if (line.startsWith("data: ")) f.data = JSON.parse(line.slice(6));
          else if (line.startsWith("retry: ")) f.retry = Number(line.slice(7));
        }
        return f;
      }
      if (this.done) return undefined;
      const left = until - Date.now();
      if (left <= 0) return null;
      this.#pending ??= this.#reader.read();
      const r = await Promise.race([this.#pending, sleep(left).then(() => null)]);
      if (r === null) return null;
      this.#pending = null;
      if (r.done) this.done = true;
      else this.#buf += this.#dec.decode(r.value, { stream: true });
    }
  }

  /** Events (not comments) that arrive within `ms`. */
  async events(ms = 400): Promise<{ event: string; data: unknown }[]> {
    const out: { event: string; data: unknown }[] = [];
    const until = Date.now() + ms;
    for (;;) {
      const left = until - Date.now();
      if (left <= 0) return out;
      const f = await this.frame(left);
      if (!f) return out;
      if (f.event) out.push({ event: f.event, data: f.data });
    }
  }

  /** Waits for the first event. */
  async next(timeout = 3000) {
    for (;;) {
      const f = await this.frame(timeout);
      if (!f) return f;
      if (f.event) return { event: f.event, data: f.data };
    }
  }

  cancel() {
    return this.#reader.cancel().catch(() => {});
  }
}

const post = (path: string, body: unknown) =>
  s.request(path, { method: "POST", cookie: s.cookie, json: body });

async function createEdition(event: string, name: string): Promise<string> {
  const res = await post(`/v1/editions?event=${event}`, {
    timeZone: "Europe/Paris",
    name: { en: name },
    startsOn: "2027-07-09",
    endsOn: "2027-07-11",
  });
  expect(res.status).toBe(201);
  return (await json<{ id: string }>(res)).id;
}

const sessionBody = (editionId: string, title: string) => ({
  editionId,
  label: { en: title },
});
const session = (editionId: string, title: string) =>
  post("/v1/sessions", sessionBody(editionId, title));

async function ownerQuery(text: string, values: unknown[] = []) {
  const c = new pg.Client({ connectionString: s.ownerUrl });
  await c.connect();
  try {
    return (await c.query(text, values)).rows;
  } finally {
    await c.end();
  }
}

beforeAll(async () => {
  s = await sliceServer("live-org");
  const ev = await post("/v1/events", {
    name: { en: "Fest" },
    slug: "live-fest",
    perpetual: false,
    locales: { defaultLocale: "en", enabledLocales: ["en"] },
  });
  eventId = (await json<{ id: string }>(ev)).id;
  editionA = await createEdition(eventId, "2027");
  editionA2 = await createEdition(eventId, "2028");
  const other = await post("/v1/events", {
    name: { en: "Fest" },
    slug: "other-fest",
    perpetual: false,
    locales: { defaultLocale: "en", enabledLocales: ["en"] },
  });
  editionB = await createEdition((await json<{ id: string }>(other)).id, "2027");
});

afterAll(async () => {
  await Promise.all(lives.map((l) => l.close()));
  await s?.close();
});

describe("notifications from Postgres", () => {
  it("sends one small notification per scope and collection per transaction, ids only", async () => {
    const c = new pg.Client({ connectionString: s.appUrl });
    await c.connect();
    const got: string[] = [];
    c.on("notification", (m) => got.push(m.payload!));
    await c.query("LISTEN odeon_feed");
    try {
      const items = Array.from({ length: 40 }, (_, i) => sessionBody(editionA, `Bulk ${i}`));
      const res = await post("/v1/sessions/bulk", { items });
      expect(res.status).toBe(200);
      await sleep(300);
      const sessions = got.map((p) => JSON.parse(p)).filter((p) => p.collection === "sessions");
      expect(sessions).toEqual([
        {
          scope: "edition",
          id: editionA,
          collection: "sessions",
          xid: expect.stringMatching(/^\d+$/),
        },
      ]);
      const tag = await post(`/v1/tags?event=${eventId}`, { kind: "mood", name: { en: "Calm" } });
      expect(tag.status).toBe(201);
      await sleep(300);
      expect(got.map((p) => JSON.parse(p)).filter((p) => p.collection === "tags")).toEqual([
        { scope: "event", id: eventId, collection: "tags", xid: expect.stringMatching(/^\d+$/) },
      ]);
      expect(Math.max(...got.map((p) => Buffer.byteLength(p)))).toBeLessThan(200);
    } finally {
      await c.end();
    }
  });
});

describe("GET /v1/live", () => {
  it("streams a retry hint, then one event per change to every subscriber of the edition only", async () => {
    const { subscribe } = liveApp();
    const a1 = (await subscribe(editionA)).sse!;
    const a2 = (await subscribe(editionA)).sse!;
    const b = (await subscribe(editionB)).sse!;
    const first = await a1.frame();
    expect(first!.retry).toBeGreaterThanOrEqual(5000);
    await lives.at(-1)!.listener.ready;

    expect((await session(editionA, "Opening")).status).toBe(201);
    const want = [{ event: "feed", data: { collection: "sessions" } }];
    expect(await a1.events()).toEqual(want);
    expect(await a2.events()).toEqual(want);
    expect(await b.events()).toEqual([]);
    await Promise.all([a1.cancel(), a2.cancel(), b.cancel()]);
  });

  it("sends `layout` when the site of the event goes live, and nothing for a draft save", async () => {
    const { subscribe, live } = liveApp();
    const a = (await subscribe(editionA)).sse!;
    const b = (await subscribe(editionB)).sse!;
    await a.frame();
    await live.listener.ready;
    const page = await json<{ id: string }>(
      await s.request(`/v1/pages?event=${eventId}`, {
        method: "POST",
        cookie: s.cookie,
        json: { slug: { en: "home" }, title: { en: "Home" }, status: "published" },
      }),
    );
    // A new page is a draft of the site: the `pages` feed serves nothing new.
    expect(await a.events()).toEqual([]);
    for (const [method, path, body] of [
      ["PATCH", `/v1/pages/${page.id}`, { title: { en: "Start" } }],
      ["PATCH", `/v1/site?event=${eventId}`, { title: { en: "Fest" }, homePageId: page.id }],
    ] as const) {
      const res = await s.request(path, { method, cookie: s.cookie, json: body });
      expect(res.status, await res.clone().text()).toBe(200);
    }
    expect(await a.events()).toEqual([]);
    const published = await s.request(`/v1/site/publish?event=${eventId}`, {
      method: "POST",
      cookie: s.cookie,
      json: {},
    });
    expect(published.status, await published.clone().text()).toBe(200);
    const events = await a.events();
    expect(events.toSorted((x, y) => x.event.localeCompare(y.event))).toEqual([
      { event: "feed", data: { collection: "pages" } },
      { event: "layout", data: {} },
    ]);
    // Another event's subscribers hear nothing.
    expect(await b.events(100)).toEqual([]);
    await Promise.all([a.cancel(), b.cancel()]);
  });

  it("coalesces the changes of one window into one event", async () => {
    const { subscribe, live } = liveApp({ debounceMs: 2500 });
    await live.listener.ready;
    const a = (await subscribe(editionA)).sse!;
    const before = live.hub.stats();
    const t0 = Date.now();
    for (let i = 0; i < 4; i++) expect((await session(editionA, `Set ${i}`)).status).toBe(201);
    const items = Array.from({ length: 30 }, (_, i) => sessionBody(editionA, `More ${i}`));
    expect((await post("/v1/sessions/bulk", { items })).status).toBe(200);
    // Five transactions inside one window.
    expect(Date.now() - t0).toBeLessThan(2500);
    expect(await a.events(3500)).toEqual([{ event: "feed", data: { collection: "sessions" } }]);
    expect(live.hub.stats().notifications - before.notifications).toBe(5);
    await a.cancel();
  });

  it("debounces per scope and collection, and reaches the organization for media", async () => {
    const { subscribe, live } = liveApp({ debounceMs: 100 });
    const a = (await subscribe(editionA)).sse!;
    const change = (collection: string) => ({
      scope: "edition" as const,
      id: editionA,
      collection,
    });
    for (let i = 0; i < 1000; i++) live.hub.notify(change(i % 2 ? "sessions" : "places"));
    live.hub.notify({ scope: "event", id: eventId, collection: "tags" });
    live.hub.notify({ scope: "org", id: s.orgId, collection: "media" });
    live.hub.notify({ scope: "org", id: "another-org", collection: "media" });
    const got = await a.events(400);
    expect(got.map((e) => (e.data as { collection: string }).collection).sort()).toEqual([
      "media",
      "places",
      "sessions",
      "tags",
    ]);
    await a.cancel();
  });

  it("sends event-wide feeds to every edition of the event", async () => {
    const { subscribe, live } = liveApp();
    await live.listener.ready;
    const a = (await subscribe(editionA)).sse!;
    const a2 = (await subscribe(editionA2)).sse!;
    const b = (await subscribe(editionB)).sse!;
    const tag = await post(`/v1/tags?event=${eventId}`, { kind: "genre", name: { en: "Jazz" } });
    expect(tag.status).toBe(201);
    const tags = [{ event: "feed", data: { collection: "tags" } }];
    expect(await a.events()).toEqual(tags);
    expect(await a2.events()).toEqual(tags);
    expect(await b.events()).toEqual([]);
    await Promise.all([a.cancel(), a2.cancel(), b.cancel()]);
  });

  it("names custom collections by their feed, and their definitions as collections", async () => {
    const { subscribe, live } = liveApp();
    await live.listener.ready;
    const a = (await subscribe(editionA)).sse!;
    const col = await post(`/v1/collections?event=${eventId}`, {
      key: "exhibitors",
      name: { en: "Exhibitors" },
      jsonSchema: {
        type: "object",
        properties: { booth: { type: "string" } },
      },
    });
    expect(col.status).toBe(201);
    const item = await post("/v1/collection-items", {
      collectionId: (await json<{ id: string }>(col)).id,
      data: { booth: "A1" },
    });
    expect(item.status).toBe(201);
    const events = await a.events();
    expect(events.map((e) => (e.data as { collection: string }).collection).sort()).toEqual([
      "collection:exhibitors",
      "collections",
    ]);
    await a.cancel();
  });

  it("sends heartbeats", async () => {
    const { subscribe } = liveApp({ heartbeatMs: 50 });
    const a = (await subscribe(editionA)).sse!;
    await a.frame(); // retry hint
    const f = await a.frame(1000);
    expect(f).toEqual({ comment: "heartbeat" });
    await a.cancel();
  });

  it("answers a reconnect (Last-Event-ID) with resync", async () => {
    const { subscribe } = liveApp();
    const a = (await subscribe(editionA, { "last-event-id": "17" })).sse!;
    expect(await a.next()).toEqual({ event: "resync", data: {} });
    await a.cancel();
  });

  it("refuses subscribers over the cap and frees the place when one leaves", async () => {
    const { subscribe, live } = liveApp({ maxSubscribers: 2 });
    const a = (await subscribe(editionA)).sse!;
    const b = (await subscribe(editionB)).sse!;
    const full = await subscribe(editionA);
    expect(full.res.status).toBe(503);
    const retryAfter = Number(full.res.headers.get("retry-after"));
    expect(retryAfter).toBeGreaterThanOrEqual(30);
    expect(retryAfter).toBeLessThanOrEqual(60);
    expect(full.res.headers.get("connection")).toBe("close");
    expect(full.res.headers.get("x-odeon-proto")).not.toBeNull();
    expect(full.res.headers.get("x-request-id")).not.toBeNull();
    expect(await json(full.res)).toEqual({ error: { code: "live_full" } });
    await a.cancel();
    expect(live.hub.stats().subscribers).toBe(1);
    const again = await subscribe(editionA);
    expect(again.res.status).toBe(200);
    expect(live.hub.stats()).toMatchObject({ subscribers: 2, rejectedClients: 1 });
    await Promise.all([b.cancel(), again.sse!.cancel()]);
  });

  it("shares a full process: an organization holding fewer takes the largest holder's oldest stream", async () => {
    const { live } = liveApp({ maxSubscribers: 4 });
    const hub = live.hub;
    const scope = (orgId: string, editionId: string) => ({ orgId, eventId: editionId, editionId });
    // One organization alone fills the process.
    const big = [1, 2, 3, 4].map(() => new SseReader(hub.subscribe(scope("org-x", "ed-x"))!));
    expect(hub.full()).toBe(true);
    expect(hub.subscribe(scope("org-x", "ed-x"))).toBeNull();
    // A full process refuses a stream of X's edition before any lookup, and looks Y's up.
    expect(hub.refusesEdition("ed-x")).toBe(true);
    expect(hub.refusesEdition("ed-y")).toBe(false);
    // Y gets in, and X's oldest stream ends: its client reconnects and is refused.
    const y1 = hub.subscribe(scope("org-y", "ed-y"));
    expect(y1).not.toBeNull();
    await big[0]!.frame(); // retry hint
    expect(await big[0]!.frame()).toBeUndefined();
    expect(hub.orgStreams("org-x")).toBe(3);
    // Y again: X holds 3, Y 1, so X gives one more; then they are even and Y is refused too.
    expect(hub.subscribe(scope("org-y", "ed-y"))).not.toBeNull();
    expect(hub.subscribe(scope("org-y", "ed-y"))).toBeNull();
    expect(hub.subscribe(scope("org-x", "ed-x"))).toBeNull();
    expect(hub.refusesEdition("ed-y")).toBe(true);
    expect([hub.orgStreams("org-x"), hub.orgStreams("org-y")]).toEqual([2, 2]);
    // A third organization takes one of the largest holders' (2 > 0 + 1).
    expect(hub.subscribe(scope("org-z", "ed-z"))).not.toBeNull();
    expect(hub.stats()).toMatchObject({ subscribers: 4, evictedClients: 3, rejectedClients: 3 });
    // A preview never takes anyone's place.
    expect(hub.subscribe(scope("org-w", "ed-w"), { draft: true })).toBeNull();
    // The live_streams limit of an organization still applies first.
    const { live: two } = liveApp({ maxSubscribers: 2 });
    expect(two.hub.subscribe(scope("org-x", "ed-x"))).not.toBeNull();
    expect(two.hub.subscribe(scope("org-x", "ed-x"), { orgLimit: 1 })).toBeNull();
    await Promise.all(big.map((r) => r.cancel()));
  });

  it("refuses a full process before looking the edition up, with spread Retry-After", async () => {
    const { subscribe, live } = liveApp({ maxSubscribers: 0 });
    // An unknown edition would be 404: a full process does not look it up.
    const unknown = await subscribe("00000000-0000-4000-8000-000000000000");
    expect(unknown.res.status).toBe(503);
    expect(await json(unknown.res)).toEqual({ error: { code: "live_full" } });
    const waits = new Set<number>();
    for (let i = 0; i < 200; i++) {
      const { res } = await subscribe(editionA);
      expect(res.status).toBe(503);
      const v = Number(res.headers.get("retry-after"));
      expect(Number.isInteger(v) && v >= 30 && v <= 60).toBe(true);
      waits.add(v);
      await res.arrayBuffer();
    }
    // Refused together, they do not come back together.
    expect(waits.size).toBeGreaterThan(10);
    expect(live.hub.stats()).toMatchObject({ subscribers: 0, rejectedClients: 201 });
  });

  it("closes the connection of a refused stream", async () => {
    const { app } = liveApp({ maxSubscribers: 0 });
    const server = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" });
    await new Promise((r) => server.once("listening", r));
    const port = (server.address() as { port: number }).port;
    try {
      // Two requests on one keep-alive connection: the first is refused and the server closes,
      // so the second is never answered.
      const req = `GET /v1/live?edition=${editionA} HTTP/1.1\r\nHost: x\r\nConnection: keep-alive\r\n\r\n`;
      const text = await new Promise<string>((resolve, reject) => {
        let got = "";
        const so = net.connect(port, "127.0.0.1", () => so.write(req + req));
        so.setEncoding("latin1");
        so.on("data", (d: string) => (got += d));
        so.on("error", reject);
        so.on("close", () => resolve(got));
      });
      expect(text.match(/^HTTP\/1\.1 503/gm)).toHaveLength(1);
      expect(text).toMatch(/\r\nconnection: close\r\n/i);
      expect(text).toMatch(/\r\nretry-after: (3\d|4\d|5\d|60)\r\n/i);
      expect(text).toContain('{"error":{"code":"live_full"}}');
    } finally {
      await new Promise((r) => server.close(r));
    }
  });

  it("drops a client that does not read instead of buffering for it", async () => {
    const { subscribe, live } = liveApp({ heartbeatMs: 5, maxBufferBytes: 256 });
    const { res } = await subscribe(editionA);
    expect(res.status).toBe(200); // never read
    for (let i = 0; i < 100 && live.hub.stats().droppedClients === 0; i++) await sleep(10);
    expect(live.hub.stats()).toMatchObject({ droppedClients: 1, subscribers: 0 });
  });

  it("answers 404 for an unknown edition and 503 without a live channel", async () => {
    const { subscribe } = liveApp();
    const res = (await subscribe("00000000-0000-4000-8000-000000000000")).res;
    expect(res.status).toBe(404);
    expect(await json(res)).toEqual({ error: { code: "edition_not_found" } });
    const plain = await s.request(`/v1/live?edition=${editionA}`);
    expect(plain.status).toBe(503);
    expect(await json(plain)).toEqual({ error: { code: "live_unavailable" } });
  });

  it("fans the same change out from two server processes on one database", async () => {
    const one = liveApp();
    const two = liveApp();
    await Promise.all([one.live.listener.ready, two.live.listener.ready]);
    const a = (await one.subscribe(editionA)).sse!;
    const b = (await two.subscribe(editionA)).sse!;
    // A place is the event's: putting it in the edition is what changes the edition's feed.
    const place = await post(`/v1/places?event=${eventId}`, {
      kind: "stage",
      name: { en: "Main" },
    });
    expect(place.status).toBe(201);
    const { id: placeId } = await json<{ id: string }>(place);
    expect((await post("/v1/place-entries", { editionId: editionA, placeId })).status).toBe(201);
    const want = [{ event: "feed", data: { collection: "places" } }];
    expect(await a.events()).toEqual(want);
    expect(await b.events()).toEqual(want);
    await Promise.all([a.cancel(), b.cancel()]);
  });

  it("listens again after losing its connection and tells everyone to resync", async () => {
    const { subscribe, live } = liveApp();
    await live.listener.ready;
    const a = (await subscribe(editionA)).sse!;
    const pid = live.listener.pid();
    expect(pid).not.toBeNull();
    await ownerQuery("SELECT pg_terminate_backend($1)", [pid]);
    expect(await a.next(5000)).toEqual({ event: "resync", data: {} });
    expect(live.hub.stats().listenerReconnects).toBe(1);
    expect(live.listener.pid()).not.toBe(pid);
    expect((await session(editionA, "After the gap")).status).toBe(201);
    expect(await a.events()).toEqual([{ event: "feed", data: { collection: "sessions" } }]);
    await a.cancel();
  });

  it("ends every stream on close", async () => {
    const { subscribe, live } = liveApp();
    const a = (await subscribe(editionA)).sse!;
    await a.frame();
    await live.close();
    expect(await a.frame()).toBeUndefined();
    expect(live.hub.stats().subscribers).toBe(0);
  });

  it("streams over a real socket", async () => {
    const { app } = liveApp({ heartbeatMs: 50 });
    const server = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" });
    await new Promise((r) => server.once("listening", r));
    const port = (server.address() as { port: number }).port;
    const ac = new AbortController();
    try {
      const res = await fetch(`http://127.0.0.1:${port}/v1/live?edition=${editionA}`, {
        signal: ac.signal,
      });
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
      const r = new SseReader(res.body!);
      expect((await r.frame())!.retry).toBeGreaterThan(0);
      expect(await r.frame()).toEqual({ comment: "heartbeat" });
    } finally {
      ac.abort();
      await new Promise((r) => server.close(r));
    }
  });
});

describe("events and the horizon", () => {
  // Other test files hold transactions on the shared Postgres: an event is servable once they end.
  const SERVABLE_MS = 20_000;
  const feed = async (since?: string) => {
    const q = new URLSearchParams({ edition: editionA, ...(since ? { since } : {}) });
    const res = await s.request(`/v1/feeds/sessions?${q}`);
    expect(res.status).toBe(200);
    const page = await json<{
      cursor: string;
      upserts: { id: string }[];
      tombstones: { id: string }[];
    }>(res);
    // A draft session is served as a tombstone: either way the feed names it.
    return { cursor: page.cursor, ids: [...page.upserts, ...page.tombstones].map((r) => r.id) };
  };
  /** A transaction of another connection, open with a transaction id, until `end`. */
  async function openTransaction() {
    const c = new pg.Client({ connectionString: s.ownerUrl });
    await c.connect();
    await c.query("BEGIN");
    const xid = (await c.query("SELECT pg_current_xact_id()::text AS xid")).rows[0].xid as string;
    return {
      xid: BigInt(xid),
      end: async () => {
        await c.query("COMMIT");
        await c.end();
      },
    };
  }

  it("holds an event until every older transaction ended, so a sync on it shows the change", async () => {
    const { subscribe, live } = liveApp({}, true);
    await live.listener.ready;
    const a = (await subscribe(editionA)).sse!;
    await a.frame(); // retry hint
    const { cursor } = await feed();
    const older = await openTransaction();
    let ended = false;
    try {
      const res = await session(editionA, "Behind the horizon");
      expect(res.status).toBe(201);
      const { id } = await json<{ id: string }>(res);
      // Committed, but behind the open transaction: not served yet, and not announced.
      expect(await a.events(1000)).toEqual([]);
      expect((await feed(cursor)).ids).not.toContain(id);
      await older.end();
      ended = true;
      expect(await a.next(SERVABLE_MS)).toEqual({
        event: "feed",
        data: { collection: "sessions" },
      });
      expect((await feed(cursor)).ids).toContain(id);
    } finally {
      if (!ended) await older.end();
      await a.cancel();
    }
  });

  it("waits for a newer transaction only when the change is newer than it", async () => {
    const { subscribe, live } = liveApp({}, true);
    await live.listener.ready;
    const a = (await subscribe(editionA)).sse!;
    // The change's transaction is older than the one left open: it is served at once.
    const res = await session(editionA, "Before the long one");
    const newer = await openTransaction();
    try {
      expect(res.status).toBe(201);
      expect(await a.next(SERVABLE_MS)).toEqual({
        event: "feed",
        data: { collection: "sessions" },
      });
    } finally {
      await newer.end();
      await a.cancel();
    }
  });

  it("holds a notification without a transaction id for every transaction open when it was heard", async () => {
    const { subscribe, live } = liveApp({}, true);
    await live.listener.ready;
    const a = (await subscribe(editionA)).sse!;
    const older = await openTransaction();
    let ended = false;
    try {
      await ownerQuery("SELECT pg_notify('odeon_feed', $1)", [
        JSON.stringify({ scope: "edition", id: editionA, collection: "places" }),
      ]);
      expect(await a.events(600)).toEqual([]);
      await older.end();
      ended = true;
      expect(await a.next(SERVABLE_MS)).toEqual({ event: "feed", data: { collection: "places" } });
    } finally {
      if (!ended) await older.end();
      await a.cancel();
    }
  });

  it("sends a held event anyway after horizonMaxWaitMs, and says so", async () => {
    const lines: string[] = [];
    const { subscribe, live } = liveApp(
      {
        log: createLogger((l) => lines.push(l)),
        horizonMaxWaitMs: 800,
      },
      true,
    );
    await live.listener.ready;
    const a = (await subscribe(editionA)).sse!;
    const older = await openTransaction();
    try {
      expect((await session(editionA, "Late")).status).toBe(201);
      expect(await a.events(400)).toEqual([]);
      expect(await a.next(SERVABLE_MS)).toEqual({
        event: "feed",
        data: { collection: "sessions" },
      });
      expect(lines.some((l) => JSON.parse(l).event === "live.horizon_late")).toBe(true);
    } finally {
      await older.end();
      await a.cancel();
    }
  });

  it("sends an event at horizonMaxWaitMs when a horizon read never answers", async () => {
    // Read timeouts past the deadline: the deadline's own timer sends it.
    for (const horizonTimeoutMs of [undefined, 60_000]) {
      const lines: string[] = [];
      let reads = 0;
      const hub = new LiveHub({
        log: createLogger((l) => lines.push(l)),
        maxSubscribers: 10,
        debounceMs: 10,
        statsIntervalMs: 0,
        horizonPollMs: 20,
        horizonMaxWaitMs: 300,
        ...(horizonTimeoutMs ? { horizonTimeoutMs } : {}),
        horizon: () => {
          reads++;
          return new Promise<never>(() => {});
        },
      });
      try {
        const a = new SseReader(hub.subscribe({ orgId: "o", eventId: "e", editionId: "ed" })!);
        await a.frame(); // retry hint
        const t0 = Date.now();
        hub.notify({ scope: "edition", id: "ed", collection: "sessions" }, 15n);
        expect(await a.next(2000)).toEqual({ event: "feed", data: { collection: "sessions" } });
        expect(Date.now() - t0).toBeGreaterThanOrEqual(290);
        expect(Date.now() - t0).toBeLessThan(1000);
        expect(lines.some((l) => JSON.parse(l).event === "live.horizon_late")).toBe(true);
        // Timed-out reads are read again; one that never times out is never repeated.
        if (horizonTimeoutMs) expect(reads).toBe(1);
        else expect(reads).toBeGreaterThan(1);
        await a.cancel();
      } finally {
        hub.close();
      }
    }
  });

  it("names a spread in an event that reaches more streams than the clients' own spread covers", async () => {
    const hub = new LiveHub({
      log: createLogger(() => {}),
      maxSubscribers: 10,
      debounceMs: 10,
      statsIntervalMs: 0,
      horizon: null,
      // Two re-syncs a second: four streams take 2 s, more than the clients' own 1.5 s.
      resyncsPerSecond: 2,
    });
    try {
      const scope = (editionId: string) => ({ orgId: "o", eventId: "e", editionId });
      const big = [0, 1, 2, 3].map(() => new SseReader(hub.subscribe(scope("big"))!));
      const small = new SseReader(hub.subscribe(scope("small"))!);
      for (const r of [...big, small]) await r.frame(); // retry hint
      hub.notify({ scope: "edition", id: "big", collection: "sessions" });
      hub.notify({ scope: "edition", id: "small", collection: "sessions" });
      for (const r of big) {
        expect(await r.next(2000)).toEqual({
          event: "feed",
          data: { collection: "sessions", spreadMs: 2000 },
        });
      }
      // Three streams or fewer stay under the rate within 1.5 s: no spread is named.
      expect(await small.next(2000)).toEqual({ event: "feed", data: { collection: "sessions" } });
      // The event's streams: a layout change reaches all five.
      hub.notify({ scope: "event", id: "e", collection: "layout" });
      expect(await small.next(2000)).toEqual({ event: "layout", data: { spreadMs: 2500 } });
      for (const r of [...big, small]) await r.cancel();
    } finally {
      hub.close();
    }
  });

  it("reads the horizon once per poll for every waiting event", async () => {
    let reads = 0;
    let xmin = 10n;
    const hub = new LiveHub({
      log: createLogger(() => {}),
      maxSubscribers: 10,
      debounceMs: 10,
      statsIntervalMs: 0,
      horizonPollMs: 50,
      horizon: async () => {
        reads++;
        return { xmin, xmax: 20n };
      },
    });
    try {
      const a = new SseReader(hub.subscribe({ orgId: "o", eventId: "e", editionId: "ed" })!);
      await a.frame(); // retry hint
      for (const collection of ["sessions", "places", "categories"]) {
        hub.notify({ scope: "edition", id: "ed", collection }, 15n);
      }
      // A change without an id waits for the xmax of a read made after it was heard.
      hub.notify({ scope: "edition", id: "ed", collection: "faqs" });
      await sleep(400);
      expect(await a.events(50)).toEqual([]);
      const polled = reads;
      // Three events and one more waiting, and about one read per 50 ms, not one per event.
      expect(polled).toBeGreaterThanOrEqual(3);
      expect(polled).toBeLessThanOrEqual(12);
      xmin = 16n;
      const got = await a.events(300);
      expect(got.map((e) => (e.data as { collection: string }).collection).sort()).toEqual([
        "categories",
        "places",
        "sessions",
      ]);
      xmin = 20n;
      expect(await a.next(SERVABLE_MS)).toEqual({ event: "feed", data: { collection: "faqs" } });
      // Nothing waits: no more reads.
      const after = reads;
      await sleep(200);
      expect(reads).toBe(after);
      await a.cancel();
    } finally {
      hub.close();
    }
  });
});

describe("the listener", () => {
  it("takes a barrier that does not come back for a lost connection, and listens again", async () => {
    // A proxy between the listener and Postgres that can stop forwarding without closing anything:
    // what a silent network drop looks like.
    const target = new URL(s.appUrl);
    const sockets: net.Socket[] = [];
    let silent = false;
    const proxy = net.createServer((client) => {
      const upstream = net.connect(Number(target.port || 5432), target.hostname);
      sockets.push(client, upstream);
      client.on("data", (d) => silent || upstream.write(d));
      upstream.on("data", (d) => silent || client.write(d));
      client.on("error", () => upstream.destroy());
      upstream.on("error", () => client.destroy());
      client.on("close", () => upstream.destroy());
      upstream.on("close", () => client.destroy());
    });
    await new Promise<void>((r) => proxy.listen(0, "127.0.0.1", r));
    const via = new URL(s.appUrl);
    via.hostname = "127.0.0.1";
    via.port = String((proxy.address() as net.AddressInfo).port);
    let restored = 0;
    const listener = startFeedListener({
      connectionString: via.toString(),
      log: createLogger(() => {}),
      onChange: () => {},
      onRestored: () => restored++,
    });
    try {
      await listener.ready;
      expect(await listener.sync()).toBe(true);
      const pid = listener.pid();
      silent = true;
      const t0 = Date.now();
      expect(await listener.sync()).toBe(false);
      expect(Date.now() - t0).toBeLessThan(3000);
      // The dead connection was dropped at once; new connections go through.
      expect(listener.pid()).toBeNull();
      silent = false;
      for (let i = 0; i < 100 && restored === 0; i++) await sleep(50);
      expect(restored).toBe(1);
      expect(listener.pid()).not.toBe(pid);
      expect(await listener.sync()).toBe(true);
    } finally {
      await listener.close();
      for (const so of sockets) so.destroy();
      await new Promise((r) => proxy.close(r));
    }
  });

  it("replaces its connection without missing, repeating or reordering a notification", async () => {
    // Other test files notify on the same database: only this test's ids count.
    const mark = `rotate-${Date.now()}-`;
    const got: number[] = [];
    let restored = 0;
    const listener = startFeedListener({
      connectionString: s.appUrl,
      log: createLogger(() => {}),
      onChange: (c) => {
        if (c.id.startsWith(mark)) got.push(Number(c.id.slice(mark.length)));
      },
      onRestored: () => restored++,
    });
    const writer = new pg.Client({ connectionString: s.appUrl });
    await writer.connect();
    let sent = 0;
    let writing = true;
    let writes = Promise.resolve();
    try {
      await listener.ready;
      // A steady stream of changes while the connections change hands.
      writes = (async () => {
        while (writing) {
          const payload = { scope: "edition", id: `${mark}${sent}`, collection: "sessions" };
          await writer.query("SELECT pg_notify($1, $2)", [FEED_CHANNEL, JSON.stringify(payload)]);
          sent++;
        }
      })();
      const pids = new Set([listener.pid()]);
      for (let i = 0; i < 5; i++) {
        // Barriers asked while the connections change hands still come back.
        const [rotated, barrier] = await Promise.all([listener.rotate(), listener.sync()]);
        expect(rotated).toBe(true);
        expect(barrier).toBe(true);
        pids.add(listener.pid());
      }
      expect(pids.size).toBe(6);
      // One rotation at a time.
      const [first, second] = await Promise.all([listener.rotate(), listener.rotate()]);
      expect([first, second]).toEqual([true, false]);
      writing = false;
      await writes;
      expect(await listener.sync()).toBe(true);
      expect(sent).toBeGreaterThan(20);
      expect(got).toEqual(Array.from({ length: sent }, (_, i) => i));
      expect(restored).toBe(0);
    } finally {
      writing = false;
      await writes.catch(() => {});
      await writer.end();
      await listener.close();
    }
  });
});
