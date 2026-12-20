// The data layer against an API server in memory, with a clock the test moves.
import { afterEach, describe, expect, it } from "vitest";
import { apiClient } from "../src/api.ts";
import {
  NotPublishedError,
  POLL_MS,
  SAFETY_CHECK_MS,
  SiteStore,
  UnavailableError,
  type DataOptions,
} from "../src/data.ts";
import { EVENT_ID, fakeServer, tick, until, webSnapshot } from "./fake-server.ts";

const ref = { eventId: EVENT_ID };
const stores: SiteStore[] = [];
afterEach(() => {
  for (const s of stores.splice(0)) s.close();
});

function setup(options: Partial<DataOptions> = {}) {
  const server = fakeServer();
  let now = 1_000_000;
  const logs: [string, Record<string, unknown>][] = [];
  const store = new SiteStore({
    api: apiClient("http://api.test", server.fetch),
    clock: () => now,
    log: (event, fields) => logs.push([event, fields]),
    live: { retryMs: 10, maxRetryMs: 20 },
    ...options,
  });
  stores.push(store);
  server.publish(EVENT_ID, webSnapshot("en"));
  server.publish(EVENT_ID, webSnapshot("fr"));
  return { server, store, logs, advance: (ms: number) => (now += ms) };
}

const place = (id: string, name: string) => ({ id, name, slug: name.toLowerCase() });
const names = (data: { query(q: { source: "places" }): unknown[] }) =>
  (data.query({ source: "places" }) as { name: string }[]).map((p) => p.name);
const NOW = new Date("2027-07-01T00:00:00Z");

describe("snapshots", () => {
  it("reads the pointer and the snapshot once, and keeps them while the stream is up", async () => {
    const { server, store, advance } = setup();
    const snapshot = await store.snapshot(ref);
    expect(snapshot.locale).toBe("en");
    expect(store.nameOf(snapshot)).toMatch(/^[0-9a-f]{64}$/);
    await store.view(snapshot, ["places"]);
    await until(() => store.stats().streamsUp === 1);
    // The stream coming up marks everything for one more look.
    await store.snapshot(ref);
    const checks = server.count("/v1/snapshots/current");
    advance(SAFETY_CHECK_MS - 1);
    expect(await store.snapshot(ref)).toBe(snapshot);
    expect(server.count("/v1/snapshots/current")).toBe(checks);
    // The safety check, once a minute.
    advance(1);
    await store.snapshot(ref);
    expect(server.count("/v1/snapshots/current")).toBe(checks + 1);
    expect(
      server.calls.filter(
        (c) => c.path.startsWith("/v1/snapshots/") && c.path !== "/v1/snapshots/current",
      ),
    ).toHaveLength(1);
  });

  it("an unpublished site is not published, until it is again", async () => {
    const { server, store, advance } = setup({ streams: false });
    await store.snapshot(ref);
    server.unpublish(EVENT_ID);
    advance(POLL_MS);
    await expect(store.snapshot(ref)).rejects.toBeInstanceOf(NotPublishedError);
    await expect(store.snapshot({ eventId: "unknown" })).rejects.toBeInstanceOf(NotPublishedError);
    server.publish(EVENT_ID, webSnapshot("en"));
    advance(POLL_MS);
    expect((await store.snapshot(ref)).locale).toBe("en");
  });

  it("serves what it holds while the server does not answer, and is unavailable without", async () => {
    const { server, store, advance } = setup({ streams: false });
    const snapshot = await store.snapshot(ref);
    server.state.down = true;
    advance(POLL_MS);
    expect(await store.snapshot(ref)).toBe(snapshot);
    const failed = server.count("/v1/snapshots/current");
    // Asked again at the polling interval, not on every request.
    expect(await store.snapshot(ref)).toBe(snapshot);
    expect(server.count("/v1/snapshots/current")).toBe(failed);
    await expect(store.snapshot(ref, "fr")).rejects.toBeInstanceOf(UnavailableError);
    server.state.down = false;
    expect((await store.snapshot(ref, "fr")).locale).toBe("fr");
  });
});

describe("feeds", () => {
  it("with the stream up, a feed event starts a catch-up and nothing else re-checks", async () => {
    const { server, store, advance } = setup();
    server.upsert("places", place("p1", "Main"));
    const snapshot = await store.snapshot(ref);
    await store.view(snapshot, ["places"]);
    await until(() => store.stats().streamsUp === 1);
    await store.view(snapshot, ["places"]);
    const reads = server.count("/v1/feeds/places");
    advance(SAFETY_CHECK_MS - 1);
    await store.view(snapshot, ["places"]);
    expect(server.count("/v1/feeds/places")).toBe(reads);

    server.upsert("places", place("p2", "Tent"));
    server.emit("feed", { collection: "places" });
    await until(() => server.count("/v1/feeds/places") > reads);
    await tick(10);
    expect(names((await store.view(snapshot, ["places"])).at(NOW))).toEqual(["Main", "Tent"]);

    // A feed the site does not hold is not read.
    server.emit("feed", { collection: "sessions" });
    await tick(20);
    expect(server.count("/v1/feeds/sessions")).toBe(0);

    // The safety check.
    advance(SAFETY_CHECK_MS);
    const settled = server.count("/v1/feeds/places");
    await store.view(snapshot, ["places"]);
    expect(server.count("/v1/feeds/places")).toBe(settled + 1);
  });
});

describe("the memory bounds", () => {
  const edition = (n: number) => `ed000000-0000-4000-8000-00000000000${n}`;

  async function three(maxBytes: number) {
    const t = setup({ maxBytes });
    const views = [];
    for (const n of [1, 2, 3]) {
      t.server.publish(
        `event-${n}`,
        webSnapshot("en", (s) => (s.event.editionId = edition(n))),
      );
      for (let i = 0; i < 20; i++) {
        t.server.upsert(
          "places",
          place(`p${i}`, `A place with a long name ${i}`),
          "en",
          edition(n),
        );
      }
      views.push(await t.store.snapshot({ eventId: `event-${n}` }));
    }
    return { ...t, snapshots: views };
  }

  it("past the limit, drops the edition and locale least recently requested, and its stream", async () => {
    const probe = await three(1);
    await probe.store.view(probe.snapshots[0]!, ["places"]);
    const one = probe.store.stats().bytes;
    // Room for two editions, not three.
    const t = await three(one * 2 + 10);
    for (const s of t.snapshots.slice(0, 2)) {
      await t.store.view(s, ["places"]);
      t.advance(1000);
    }
    await until(() => t.store.stats().streamsUp === 2);
    // The first is requested again, so the second is the least recent.
    await t.store.view(t.snapshots[0]!, ["places"]);
    t.advance(1000);
    await t.store.view(t.snapshots[2]!, ["places"]);
    expect(t.store.stats()).toMatchObject({ editions: 2, locales: 2 });
    expect(t.logs).toContainEqual([
      "site.data_dropped",
      expect.objectContaining({ edition: edition(2), locale: "en", reason: "limit" }),
    ]);
    await until(() => t.server.streams() === 2);
    // Dropped data is read again from the start when it is next needed.
    const reads = t.server.count("/v1/feeds/places");
    const back = await t.store.view(t.snapshots[1]!, ["places"]);
    expect(back.at(NOW).query({ source: "places" })).toHaveLength(20);
    expect(t.server.calls.at(-1)!.query.get("since")).toBeNull();
    expect(t.server.count("/v1/feeds/places")).toBe(reads + 1);
  });
});
