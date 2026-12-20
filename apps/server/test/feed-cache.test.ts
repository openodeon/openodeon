/**
 * Shared feed responses, without a database: coalescing, invalidation by a change of the feed's
 * scope and collection, and the listener barrier.
 */
import { describe, expect, it } from "vitest";
import { FeedResponses, type ComputedFeed } from "../src/feed-cache.ts";

const EDITION = "11111111-1111-4111-8111-111111111111";

function setup(o: { ttlMs?: number; maxEntries?: number; maxBytes?: number } = {}) {
  let now = 0;
  let synced = true;
  const cache = new FeedResponses({
    ttlMs: o.ttlMs ?? 1000,
    maxEntries: o.maxEntries ?? 100,
    maxBytes: o.maxBytes ?? 1 << 20,
    sync: async () => synced,
    now: () => now,
  });
  let calls = 0;
  /** A computation that finishes when `release` is called (or at once with `instant`). */
  const computation = (
    text: string,
    extra: Partial<ComputedFeed> = {},
  ): { compute: () => Promise<ComputedFeed>; release: () => void } => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    return {
      release,
      compute: async () => {
        calls++;
        await gate;
        return {
          text,
          etag: `W/"${text}"`,
          scope: { kind: "edition", id: EDITION },
          collection: "sessions",
          settled: true,
          ...extra,
        };
      },
    };
  };
  const instant = (text: string, extra: Partial<ComputedFeed> = {}) => {
    const c = computation(text, extra);
    c.release();
    return c.compute;
  };
  return {
    cache,
    computation,
    instant,
    calls: () => calls,
    advance: (ms: number) => (now += ms),
    setSynced: (v: boolean) => (synced = v),
  };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("FeedResponses", () => {
  it("shares one computation among identical requests in flight", async () => {
    const t = setup({ ttlMs: 0 });
    const c = t.computation("one");
    const reads = Array.from({ length: 20 }, () => t.cache.read("k", c.compute));
    await tick();
    c.release();
    const out = await Promise.all(reads);
    expect(t.calls()).toBe(1);
    expect(new Set(out.map((r) => r.text))).toEqual(new Set(["one"]));
    expect(t.cache.stats()).toMatchObject({ computed: 1, joined: 19, hits: 0, entries: 0 });
  });

  it("drops responses of a scope and collection that changed, and only those", async () => {
    const t = setup();
    await t.cache.read("sessions", t.instant("s1"));
    await t.cache.read("places", t.instant("p1", { collection: "places" }));
    t.cache.changed({ scope: "edition", id: EDITION, collection: "sessions" });
    t.cache.changed({
      scope: "edition",
      id: "22222222-2222-4222-8222-222222222222",
      collection: "places",
    });
    t.cache.changed({ scope: "event", id: EDITION, collection: "places" });
    expect((await t.cache.read("sessions", t.instant("s2"))).text).toBe("s2");
    expect((await t.cache.read("places", t.instant("p2", { collection: "places" }))).text).toBe(
      "p1",
    );
  });

  it("never shares a computation that started before a change", async () => {
    const t = setup();
    const c = t.computation("old");
    const first = t.cache.read("k", c.compute);
    await tick();
    // The change is heard while the computation runs; a request arrives after it.
    t.cache.changed({ scope: "edition", id: EDITION, collection: "sessions" });
    const later = t.cache.read("k", t.instant("new"));
    await tick();
    c.release();
    // The first request gets what it computed, as without sharing.
    expect((await first).text).toBe("old");
    expect((await later).text).toBe("new");
    // And the old one was not stored.
    expect((await t.cache.read("k", t.instant("newer"))).text).toBe("new");
  });

  it("drops everything after a gap in listening", async () => {
    const t = setup();
    const c = t.computation("during");
    await t.cache.read("k", t.instant("v1"));
    const flight = t.cache.read("j", c.compute);
    await tick();
    t.cache.reset();
    c.release();
    await flight;
    expect((await t.cache.read("k", t.instant("v2"))).text).toBe("v2");
    expect((await t.cache.read("j", t.instant("j2"))).text).toBe("j2");
  });
});
