/**
 * The live channel: `GET /v1/live` streams `feed` events when a feed of the edition changes, from
 * one Postgres listener per process, with a subscriber cap, several processes on one database, and
 * a resync after the listener lost its connection; events held until their change can be served.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { startLive, type Live } from "../src/live/index.ts";
import { createLogger } from "../src/log.ts";
import { BASE_URL, testContainer } from "./helpers.ts";
import { json, sliceServer, type SliceServer } from "./v1/helpers.ts";

let s: SliceServer;
let eventId: string;
let editionA: string;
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
  readonly #reader: {
    read(): Promise<{ done: boolean; value?: Uint8Array }>;
    cancel(): Promise<void>;
  };
  readonly #dec = new TextDecoder();
  #buf = "";
  #pending: Promise<{ done: boolean; value?: Uint8Array }> | null = null;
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
});
