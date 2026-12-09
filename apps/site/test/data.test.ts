// The data layer against an API server in memory, with a clock the test moves.
import { afterEach, describe, expect, it } from "vitest";
import { apiClient } from "../src/api.ts";
import {
  CATCH_UP_WAIT_MS,
  IDLE_DROP_MS,
  NotPublishedError,
  POLL_MS,
  SAFETY_CHECK_MS,
  SiteStore,
  SNAPSHOTS_MAX,
  UnavailableError,
  type DataOptions,
} from "../src/data.ts";
import { EDITION_ID, EVENT_ID, fakeServer, tick, until, webSnapshot } from "./fake-server.ts";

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

  it("asks for the web surface of the event by id, and by slug for the fallback event", async () => {
    const { server, store } = setup();
    server.publish("festival-demo", webSnapshot("en"));
    await store.snapshot(ref, "fr");
    await store.snapshot({ slug: "festival-demo" });
    const [byId, bySlug] = server.calls.filter((c) => c.path === "/v1/snapshots/current");
    expect(Object.fromEntries(byId!.query)).toMatchObject({
      event: EVENT_ID,
      locale: "fr",
      surface: "web",
    });
    expect(byId!.query.has("slug")).toBe(false);
    expect(Object.fromEntries(bySlug!.query)).toMatchObject({
      slug: "festival-demo",
      surface: "web",
    });
    expect(bySlug!.query.has("eventId")).toBe(false);
  });

  it("polls the pointer every 5 seconds without a stream", async () => {
    const { server, store, advance } = setup({ streams: false });
    const first = await store.snapshot(ref);
    advance(POLL_MS - 1);
    await store.snapshot(ref);
    expect(server.count("/v1/snapshots/current")).toBe(1);
    const next = webSnapshot("en", (s) => (s.site!.title = "Second"));
    server.publish(EVENT_ID, next);
    advance(1);
    const second = await store.snapshot(ref);
    expect(second.site!.title).toBe("Second");
    expect(store.nameOf(second)).not.toBe(store.nameOf(first));
  });

  it("looks at the pointer again on a layout event", async () => {
    const { server, store } = setup();
    const first = await store.snapshot(ref);
    await store.view(first, ["places"]);
    await until(() => store.stats().streamsUp === 1);
    await store.snapshot(ref);
    server.publish(
      EVENT_ID,
      webSnapshot("en", (s) => (s.site!.title = "Republished")),
    );
    server.emit("layout");
    // No request waits for it: the site asks by itself.
    await until(() => server.count("/v1/snapshots/current") >= 3);
    await tick(10);
    expect((await store.snapshot(ref)).site!.title).toBe("Republished");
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

  it("logs an ambiguous slug as a configuration error", async () => {
    const { store, logs } = setup();
    await expect(store.snapshot({ slug: "ambiguous" })).rejects.toBeInstanceOf(NotPublishedError);
    expect(logs).toContainEqual([
      "site.config_invalid",
      expect.objectContaining({ reason: "event_ambiguous", of: { slug: "ambiguous" } }),
    ]);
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

  it(`keeps ${SNAPSHOTS_MAX} snapshots at most`, async () => {
    const { server, store } = setup({ streams: false });
    for (let i = 0; i < SNAPSHOTS_MAX + 5; i++) {
      server.publish(
        `event-${i}`,
        webSnapshot("en", (s) => (s.site!.title = `Site ${i}`)),
      );
      await store.snapshot({ eventId: `event-${i}` });
    }
    expect(store.stats().snapshots).toBe(SNAPSHOTS_MAX);
  });
});

describe("feeds", () => {
  it("creates a collection the first time a render needs it, and follows the pages of a feed", async () => {
    const { server, store } = setup({ streams: false });
    for (let i = 0; i < 501; i++)
      server.upsert("places", place(`p${String(i).padStart(4, "0")}`, `Place ${i}`));
    const snapshot = await store.snapshot(ref);
    expect(server.count("/v1/feeds/places")).toBe(0);
    const view = await store.view(snapshot, ["places"]);
    expect(view.at(NOW).query({ source: "places" })).toHaveLength(501);
    const reads = server.calls.filter((c) => c.path === "/v1/feeds/places");
    expect(reads.map((c) => c.query.get("since"))).toEqual([null, "500"]);
    expect(Object.fromEntries(reads[0]!.query)).toMatchObject({
      edition: EDITION_ID,
      locale: "en",
      limit: "500",
    });
    expect(view.at(NOW).get("places", "p0007")?.name).toBe("Place 7");
    expect(view.at(NOW).bySlug("places", "place 7")?.id).toBe("p0007");
  });

  it("reads the feeds of another edition the snapshot lists, in that edition's time zone, without a stream of its own", async () => {
    const PAST = "0e000000-0000-4000-8000-000000002025";
    const OTHER = "0e000000-0000-4000-8000-000000002000";
    const { server, store, advance } = setup();
    server.publish(
      EVENT_ID,
      webSnapshot("en", (s) => {
        s.event.editions = { [PAST]: { timeZone: "Pacific/Auckland", dayStartsAt: "00:00" } };
      }),
    );
    server.upsert("places", place("p1", "Main"));
    server.upsert("places", place("old", "Lake"), "en", PAST);
    // 13:00 UTC on the 4th is 01:00 on the 5th in Auckland, and still the 4th in the zone of the
    // edition the snapshot shows.
    const set = { id: "s1", title: "Set", startsAt: "2025-07-04T13:00:00Z" };
    server.upsert("sessions", set, "en", PAST);
    const snapshot = await store.snapshot(ref);
    const view = await store.view(snapshot, [
      "places",
      `places@${PAST}`,
      `sessions@${PAST}`,
      // Not listed by the snapshot: never read.
      `places@${OTHER}`,
    ]);
    const data = view.at(NOW);
    expect(names(data)).toEqual(["Main"]);
    const past = data.edition!(PAST)!;
    expect(names(past)).toEqual(["Lake"]);
    expect(past.query({ source: "sessions", filter: { day: "2025-07-05" } })).toHaveLength(1);
    expect(past.query({ source: "sessions", filter: { day: "2025-07-04" } })).toHaveLength(0);
    expect(data.edition!(OTHER)).toBeUndefined();
    const editions = server.calls
      .filter((c) => c.path.startsWith("/v1/feeds/"))
      .map((c) => c.query.get("edition"));
    expect(new Set(editions)).toEqual(new Set([EDITION_ID, PAST]));

    // Only the edition shown is followed live. The listed one is looked at once a minute.
    await until(() => store.stats().streamsUp === 1);
    expect(
      server.calls.filter((c) => c.path === "/v1/live").map((c) => c.query.get("edition")),
    ).toEqual([EDITION_ID]);
    server.upsert("places", place("old2", "Dock"), "en", PAST);
    advance(SAFETY_CHECK_MS - 1);
    expect(names((await store.view(snapshot, [`places@${PAST}`])).at(NOW).edition!(PAST)!)).toEqual(
      ["Lake"],
    );
    advance(1);
    expect(names((await store.view(snapshot, [`places@${PAST}`])).at(NOW).edition!(PAST)!)).toEqual(
      ["Lake", "Dock"],
    );
  });

  it("reads custom collections at their two-segment path, and takes a feed the server lacks as empty", async () => {
    const { server, store, logs } = setup({ streams: false });
    server.upsert("collection:food-trucks", { id: "c1", data: {} });
    const view = await store.view(await store.snapshot(ref), [
      "collection:food-trucks",
      "collection:gone",
    ]);
    expect(server.count("/v1/feeds/collections/food-trucks")).toBe(1);
    expect(view.at(NOW).query({ source: "custom", collection: "gone" })).toEqual([]);
    expect(logs.some(([e]) => e === "site.feed_refused")).toBe(true);
  });

  it("without a stream, re-reads a feed at most every 5 seconds, from its cursor", async () => {
    const { server, store, advance } = setup({ streams: false });
    server.upsert("places", place("p1", "Main"));
    const snapshot = await store.snapshot(ref);
    const before = await store.view(snapshot, ["places"]);
    server.upsert("places", place("p2", "Tent"));
    advance(POLL_MS - 1);
    expect(names((await store.view(snapshot, ["places"])).at(NOW))).toEqual(["Main"]);
    advance(1);
    const after = await store.view(snapshot, ["places"]);
    expect(names(after.at(NOW))).toEqual(["Main", "Tent"]);
    expect(after.version).not.toBe(before.version);
    expect(
      server.calls
        .filter((c) => c.path === "/v1/feeds/places")
        .at(-1)!
        .query.get("since"),
    ).toBe("1");
    // Nothing changed: the counter stays, so cached pages stay.
    advance(POLL_MS);
    expect((await store.view(snapshot, ["places"])).version).toBe(after.version);
  });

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

  it("tries again when a change is announced before the feed serves it", async () => {
    const { server, store } = setup();
    const snapshot = await store.snapshot(ref);
    const view = await store.view(snapshot, ["places"]);
    await until(() => store.stats().streamsUp === 1);
    server.emit("feed", { collection: "places" });
    await tick(50);
    // The row shows up behind an older transaction, after the first catch-up found nothing.
    server.upsert("places", place("p1", "Late"));
    await until(() => names(view.at(NOW)).length === 1, 2000);
    expect(names((await store.view(snapshot, ["places"])).at(NOW))).toEqual(["Late"]);
  });

  it("resync reads every feed held", async () => {
    const { server, store } = setup();
    const snapshot = await store.snapshot(ref);
    await store.view(snapshot, ["places", "media"]);
    await until(() => store.stats().streamsUp === 1);
    const before = server.calls.length;
    server.upsert("media", { id: "m1" });
    server.emit("resync");
    await until(
      () => server.calls.slice(before).filter((c) => c.path.startsWith("/v1/feeds/")).length >= 2,
    );
  });

  it("falls back to polling when the stream is refused, and retries it with Retry-After", async () => {
    const { server, store, advance } = setup();
    server.state.live = "unavailable";
    server.upsert("places", place("p1", "Main"));
    const snapshot = await store.snapshot(ref);
    await store.view(snapshot, ["places"]);
    await tick(30);
    expect(store.stats().streamsUp).toBe(0);
    expect(server.count("/v1/live")).toBeGreaterThan(1);
    server.upsert("places", place("p2", "Tent"));
    advance(POLL_MS);
    expect(names((await store.view(snapshot, ["places"])).at(NOW))).toEqual(["Main", "Tent"]);

    // `live_full` names when to come back: one second, not the 10 ms of this test's backoff.
    server.state.live = "full";
    await tick(40);
    const refused = server.count("/v1/live");
    await tick(100);
    expect(server.count("/v1/live")).toBe(refused);
    server.state.live = "up";
    await until(() => store.stats().streamsUp === 1, 3000);
  });

  it("a dropped stream is reopened, and what it missed is read on the next request", async () => {
    const { server, store } = setup();
    server.upsert("places", place("p1", "Main"));
    const snapshot = await store.snapshot(ref);
    await store.view(snapshot, ["places"]);
    await until(() => store.stats().streamsUp === 1);
    server.dropStreams();
    await until(() => store.stats().streamsUp === 0);
    server.upsert("places", place("p2", "Tent"));
    await until(() => store.stats().streamsUp === 1);
    expect(names((await store.view(snapshot, ["places"])).at(NOW))).toEqual(["Main", "Tent"]);
  });

  it("waits for a first sync, but only 2 seconds for a catch-up", async () => {
    const { server, store, advance } = setup({ streams: false });
    server.upsert("places", place("p1", "Main"));
    const snapshot = await store.snapshot(ref);
    await store.view(snapshot, ["places"]);
    let open!: () => void;
    server.state.feedGate = new Promise((r) => (open = r));
    server.upsert("places", place("p2", "Tent"));
    advance(POLL_MS);
    const started = performance.now();
    const stale = await store.view(snapshot, ["places"]);
    const waited = performance.now() - started;
    expect(waited).toBeGreaterThanOrEqual(CATCH_UP_WAIT_MS - 50);
    expect(waited).toBeLessThan(CATCH_UP_WAIT_MS + 1000);
    expect(names(stale.at(NOW))).toEqual(["Main"]);
    // A first sync is waited for, however long.
    let done = false;
    const first = store.view(snapshot, ["media"]).then(() => (done = true));
    await tick(CATCH_UP_WAIT_MS + 200);
    expect(done).toBe(false);
    open();
    await first;
    await tick(10);
    expect(names((await store.view(snapshot, ["places"])).at(NOW))).toEqual(["Main", "Tent"]);
  }, 15_000);

  it("is unavailable when a feed was never synced and the server does not answer", async () => {
    const { server, store, advance } = setup({ streams: false });
    server.upsert("places", place("p1", "Main"));
    const snapshot = await store.snapshot(ref);
    await store.view(snapshot, ["places"]);
    server.state.down = true;
    advance(POLL_MS);
    expect(names((await store.view(snapshot, ["places"])).at(NOW))).toEqual(["Main"]);
    await expect(store.view(snapshot, ["media"])).rejects.toBeInstanceOf(UnavailableError);
  });

  it("holds other locales for alternates, and counts them in the version", async () => {
    const { server, store, advance } = setup({ streams: false });
    server.upsert("places", place("p1", "Main"), "en");
    server.upsert("places", place("p1", "Grande"), "fr");
    const snapshot = await store.snapshot(ref);
    const view = await store.view(snapshot, ["places"], {
      locales: ["en", "fr"],
      feeds: ["places"],
    });
    const data = view.at(NOW);
    expect(data.inLocale?.("fr")?.get("places", "p1")?.name).toBe("Grande");
    expect(data.inLocale?.("en")).toBeUndefined();
    expect(data.inLocale?.("de")).toBeUndefined();
    server.upsert("places", place("p1", "Principale"), "fr");
    advance(POLL_MS);
    const next = await store.view(snapshot, ["places"], {
      locales: ["en", "fr"],
      feeds: ["places"],
    });
    expect(next.version).not.toBe(view.version);
    expect(next.at(NOW).inLocale?.("fr")?.get("places", "p1")?.name).toBe("Principale");
  });

  it("keeps session boundaries sorted, and rebuilds them when the sessions feed changes", async () => {
    const { server, store, advance } = setup({ streams: false });
    server.upsert("sessions", {
      id: "s1",
      title: "A",
      startsAt: "2027-07-10T12:00:00Z",
      endsAt: "2027-07-10T13:00:00Z",
    });
    server.upsert("sessions", {
      id: "s2",
      title: "B",
      startsAt: "2027-07-10T10:00:00Z",
      endsAt: "2027-07-10T12:00:00Z",
    });
    const snapshot = await store.snapshot(ref);
    const view = await store.view(snapshot, ["sessions"]);
    const ms = (iso: string) => Date.parse(iso);
    expect(view.boundaries()).toEqual([
      ms("2027-07-10T10:00:00Z"),
      ms("2027-07-10T12:00:00Z"),
      ms("2027-07-10T13:00:00Z"),
    ]);
    server.remove("sessions", "s1");
    server.upsert("sessions", {
      id: "s2",
      title: "B",
      startsAt: "2027-07-10T10:30:00Z",
      endsAt: "2027-07-10T12:00:00Z",
    });
    advance(POLL_MS);
    expect((await store.view(snapshot, ["sessions"])).boundaries()).toEqual([
      ms("2027-07-10T10:30:00Z"),
      ms("2027-07-10T12:00:00Z"),
    ]);
  });

  it("an event without an edition has no data and reads no feed", async () => {
    const { server, store } = setup();
    server.publish(
      "no-edition",
      webSnapshot("en", (s) => (s.event.editionId = null)),
    );
    const view = await store.view(await store.snapshot({ eventId: "no-edition" }), ["places"]);
    expect(view.at(NOW).query({ source: "places" })).toEqual([]);
    expect(server.count("/v1/feeds/places")).toBe(0);
    expect(store.stats().editions).toBe(0);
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

  it("estimates memory from the bytes of the feed pages applied", async () => {
    const { store, snapshots } = await three(1_000_000);
    await store.view(snapshots[0]!, ["places"]);
    const { bytes } = store.stats();
    expect(bytes).toBeGreaterThan(20 * 40);
    expect(bytes).toBeLessThan(20 * 200);
  });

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

  it("never drops what the request in hand reads, even over the limit", async () => {
    const { store, snapshots } = await three(1);
    const view = await store.view(snapshots[0]!, ["places"]);
    expect(view.at(NOW).query({ source: "places" })).toHaveLength(20);
    expect(store.stats().locales).toBe(1);
  });

  it("drops what was not requested for 30 minutes, and closes the stream with the last locale", async () => {
    const { store, server, advance } = setup();
    server.publish(EVENT_ID, webSnapshot("fr"));
    const en = await store.snapshot(ref);
    const fr = await store.snapshot(ref, "fr");
    await store.view(en, ["places"]);
    await store.view(fr, ["places"]);
    await until(() => server.streams() === 1);
    advance(IDLE_DROP_MS - 1000);
    await store.view(fr, ["places"]);
    advance(2000);
    store.sweep();
    expect(store.stats()).toMatchObject({ editions: 1, locales: 1 });
    expect(server.streams()).toBe(1);
    advance(IDLE_DROP_MS + 1);
    store.sweep();
    expect(store.stats()).toMatchObject({ editions: 0, locales: 0, pointers: 0 });
    await until(() => server.streams() === 0);
  });
});
