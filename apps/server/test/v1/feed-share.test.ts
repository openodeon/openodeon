import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.ts";
import { startLive, type Live } from "../../src/live/index.ts";
import { createLogger } from "../../src/log.ts";
import { BASE_URL, testContainer } from "../helpers.ts";
import { appClient, feedSettled, json, sliceServer, type SliceServer } from "./helpers.ts";

let s: SliceServer;
let cookieB: string;
const lives: Live[] = [];
const editions: { a: string; b: string; a2: string } = { a: "", b: "", a2: "" };
const sessionsA: string[] = [];

interface Feed {
  cursor: string;
  upserts: { id: string; title?: string }[];
  tombstones: unknown[];
}

/** A process with the live channel and shared feed responses. */
function sharingApp(o: { ttlMs?: number; debounceMs?: number } = {}) {
  const live = startLive({
    connectionString: s.appUrl,
    log: createLogger(() => {}),
    maxSubscribers: 100,
    debounceMs: o.debounceMs ?? 300,
    statsIntervalMs: 0,
    feeds: { ttlMs: o.ttlMs ?? 300, maxEntries: 1000, maxBytes: 16 << 20 },
  });
  lives.push(live);
  const app = createApp(
    testContainer({
      pool: s.pool,
      log: createLogger(() => {}),
      live: live.hub,
      feeds: live.feeds,
    }),
  );
  const get = (path: string, headers: Record<string, string> = {}) =>
    app.request(BASE_URL + path, { headers });
  return { live, app, get, feeds: live.feeds! };
}

const plainGet = (path: string, headers: Record<string, string> = {}) =>
  s.request(path, { headers });

const feedPath = (edition: string, q: Record<string, string | number | undefined> = {}) => {
  const p = new URLSearchParams({ edition });
  for (const [k, v] of Object.entries(q)) if (v !== undefined) p.set(k, String(v));
  return `/v1/feeds/sessions?${p}`;
};

const post = (path: string, body: unknown, cookie = s.cookie) =>
  s.request(path, { method: "POST", cookie, json: body });

async function festival(cookie: string, slug: string) {
  const ev = await post(
    "/v1/events",
    {
      name: { en: "Fest" },
      slug,
      perpetual: false,
      locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
    },
    cookie,
  );
  expect(ev.status).toBe(201);
  const eventId = (await json<{ id: string }>(ev)).id;
  const edition = async (name: string) => {
    const res = await post(
      `/v1/editions?event=${eventId}`,
      {
        timeZone: "Europe/Paris",
        name: { en: name },
        startsOn: "2027-07-09",
        endsOn: "2027-07-11",
      },
      cookie,
    );
    expect(res.status).toBe(201);
    return (await json<{ id: string }>(res)).id;
  };
  return { eventId, edition };
}

async function addSession(cookie: string, editionId: string, en: string, fr: string) {
  const res = await post(
    "/v1/sessions",
    { editionId, label: { en, fr }, status: "published" },
    cookie,
  );
  expect(res.status).toBe(201);
  return (await json<{ id: string }>(res)).id;
}

const patchTitle = (id: string, title: string) =>
  s.request(`/v1/sessions/${id}`, {
    method: "PATCH",
    cookie: s.cookie,
    json: { label: { en: title, fr: title } },
  });

/** Reads a live stream until a `feed` event for `collection` arrives. */
async function nextFeedEvent(
  reader: { read(): Promise<{ done: boolean; value?: Uint8Array }> },
  collection: string,
) {
  const dec = new TextDecoder();
  let buf = "";
  const until = Date.now() + 10_000;
  for (;;) {
    if (Date.now() > until) throw new Error("no event");
    const { value, done } = await reader.read();
    if (done) throw new Error("stream ended");
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const frame = buf.slice(0, i);
      buf = buf.slice(i + 2);
      if (frame.includes("event: feed") && frame.includes(`"collection":"${collection}"`)) return;
    }
  }
}

beforeAll(async () => {
  s = await sliceServer("share-a");
  const a = await festival(s.cookie, "share-fest");
  editions.a = await a.edition("2027");
  editions.a2 = await a.edition("2028");
  cookieB = await s.signIn("share-b@example.test");
  await s.createOrg(cookieB, "share-b");
  // The same names in another organization: only the ids tell them apart.
  const b = await festival(cookieB, "share-fest");
  editions.b = await b.edition("2027");
  for (let i = 0; i < 5; i++) {
    sessionsA.push(await addSession(s.cookie, editions.a, `Set ${i}`, `Concert ${i}`));
    await addSession(cookieB, editions.b, `Set ${i}`, `Concert ${i}`);
    await addSession(s.cookie, editions.a2, `Next ${i}`, `Suivant ${i}`);
  }
  await feedSettled(s.pool);
});

afterAll(async () => {
  await Promise.all(lives.map((l) => l.close()));
  await s?.close();
});

describe("shared feed responses", () => {
  it("answer what an unshared read answers, for every organization, edition, locale, protocol, cursor and limit", async () => {
    const shared = sharingApp({ ttlMs: 300 });
    await shared.live.listener.ready;
    const cursorA = (await json<Feed>(await plainGet(feedPath(editions.a)))).cursor;
    const cases: [string, Record<string, string>][] = [];
    for (const edition of [editions.a, editions.b, editions.a2]) {
      for (const locale of [undefined, "en", "fr"]) {
        for (const limit of [undefined, 2]) {
          for (const since of [undefined, edition === editions.a ? cursorA : undefined]) {
            cases.push([feedPath(edition, { locale, limit, since }), appClient(1)]);
          }
        }
      }
    }
    const encodings = [undefined, "gzip", "gzip;q=0.5, deflate"];
    for (const accept of encodings) {
      const encoding: Record<string, string> = accept ? { "accept-encoding": accept } : {};
      // Each case twice at once, all cases at once: shared answers must still match their own.
      const sharedRes = await Promise.all(
        cases.flatMap(([path, h]) => [0, 1].map(() => shared.get(path, { ...h, ...encoding }))),
      );
      for (const [i, [path, h]] of cases.entries()) {
        const want = await plainGet(path, { ...h, ...encoding });
        const wantBytes = Buffer.from(await want.arrayBuffer());
        for (const got of [sharedRes[2 * i]!, sharedRes[2 * i + 1]!]) {
          expect(got.status, path).toBe(want.status);
          for (const name of [
            "etag",
            "content-encoding",
            "content-type",
            "vary",
            "cache-control",
          ]) {
            expect(got.headers.get(name), `${name} ${path}`).toBe(want.headers.get(name));
          }
          expect(Buffer.from(await got.arrayBuffer()).equals(wantBytes), path).toBe(true);
        }
      }
    }
    const stats = shared.feeds.stats();
    expect(stats.joined + stats.hits).toBeGreaterThan(0);
  });

  it("coalesce identical requests into one computation", async () => {
    const shared = sharingApp({ ttlMs: 300 });
    await shared.live.listener.ready;
    const before = shared.feeds.stats();
    const path = feedPath(editions.a, { limit: 3, locale: "fr" });
    const res = await Promise.all(Array.from({ length: 50 }, () => shared.get(path, appClient(1))));
    const bodies = new Set(await Promise.all(res.map((r) => r.text())));
    expect(bodies.size).toBe(1);
    const after = shared.feeds.stats();
    expect(after.computed - before.computed).toBe(1);
    expect(after.joined + after.hits - before.joined - before.hits).toBe(49);
  });

  it("answer the event of a change with the change, every time, under concurrency, in one process or two", async () => {
    // A time-to-live far above the debounce (the server's configuration refuses it), so a stale
    // response would still be stored when the event comes: only invalidation keeps it out.
    const one = sharingApp({ ttlMs: 30_000, debounceMs: 300 });
    const two = sharingApp({ ttlMs: 30_000, debounceMs: 300 });
    await Promise.all([one.live.listener.ready, two.live.listener.ready]);
    const stream = await one.get(`/v1/live?edition=${editions.a}`);
    expect(stream.status).toBe(200);
    const reader = stream.body!.getReader();
    const target = sessionsA[0]!;
    const headers = { ...appClient(1), "accept-encoding": "gzip" };
    for (let round = 0; round < 3; round++) {
      await feedSettled(s.pool);
      const cursor = (await json<Feed>(await one.get(feedPath(editions.a)))).cursor;
      const path = feedPath(editions.a, { since: cursor, locale: "en" });
      // Both processes hold the old answer, and keep reading while the change is written.
      await Promise.all([one.get(path, headers), two.get(path, headers)]);
      let hammering = true;
      const hammer = (async () => {
        while (hammering) await Promise.all([one.get(path, headers), two.get(path, headers)]);
      })();
      const title = `Moved ${round}`;
      expect((await patchTitle(target, title)).status).toBe(200);
      // Wait for the row to pass the horizon, so a fresh read must show it.
      await feedSettled(s.pool);
      await nextFeedEvent(reader, "sessions");
      hammering = false;
      await hammer;
      const answers = await Promise.all(
        Array.from({ length: 20 }, (_, i) => (i % 2 ? two : one).get(path, appClient(1))),
      );
      for (const res of answers) {
        const f = await json<Feed>(res);
        expect(f.upserts.find((u) => u.id === target)?.title, `round ${round}`).toBe(title);
      }
    }
    await reader.cancel();
  });

  it("do not keep a response that missed a row behind the feed horizon", async () => {
    const shared = sharingApp({ ttlMs: 5000, debounceMs: 5000 });
    await shared.live.listener.ready;
    await feedSettled(s.pool);
    const cursor = (await json<Feed>(await shared.get(feedPath(editions.a)))).cursor;
    const path = feedPath(editions.a, { since: cursor });
    // An older transaction, still open when the change commits, holds the row behind the horizon.
    const older = new pg.Client({ connectionString: s.ownerUrl });
    await older.connect();
    try {
      await older.query("BEGIN");
      await older.query("SELECT pg_current_xact_id()");
      expect((await patchTitle(sessionsA[1]!, "Behind")).status).toBe(200);
      const held = await json<Feed>(await shared.get(path));
      expect(held.upserts.map((u) => u.id)).not.toContain(sessionsA[1]);
      await older.query("COMMIT");
    } finally {
      await older.end();
    }
    // Shown as soon as nothing older runs, not after the 5 s time-to-live.
    await feedSettled(s.pool);
    const shown = await json<Feed>(await shared.get(path));
    expect(shown.upserts.find((u) => u.id === sessionsA[1])?.title).toBe("Behind");
  });
});
