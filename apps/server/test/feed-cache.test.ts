/**
 * Shared feed responses, without a database: coalescing, the time-to-live, invalidation
 * by a change of the feed's scope and collection, the listener barrier, the size bounds and the
 * shared gzip bytes. The integration tests are in v1/feed-share.test.ts.
 */
import { gunzipSync, gzipSync } from "node:zlib";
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
  it("gives a computation to every request that arrived before it started, whatever it holds", async () => {
    const t = setup();
    // Both arrive (and wait for the barrier) before the first one starts computing.
    const c = t.computation("partial", { settled: false });
    const reads = [t.cache.read("k", c.compute), t.cache.read("k", t.instant("other"))];
    await tick();
    t.cache.changed({ scope: "edition", id: EDITION, collection: "sessions" });
    c.release();
    expect((await Promise.all(reads)).map((r) => r.text)).toEqual(["partial", "partial"]);
    expect(t.calls()).toBe(1);
    expect(t.cache.stats().entries).toBe(0);
  });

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

  it("keeps requests of other keys apart", async () => {
    const t = setup();
    const a = await t.cache.read("a", t.instant("A"));
    const b = await t.cache.read("b", t.instant("B"));
    expect([a.text, b.text]).toEqual(["A", "B"]);
    expect((await t.cache.read("a", t.instant("A2"))).text).toBe("A");
    expect(t.calls()).toBe(2);
  });

  it("serves a stored response until its time-to-live from the start of its computation", async () => {
    const t = setup({ ttlMs: 1000 });
    const c = t.computation("v1");
    const first = t.cache.read("k", c.compute);
    await tick();
    t.advance(400); // the computation takes 400 ms
    c.release();
    await first;
    t.advance(500);
    expect((await t.cache.read("k", t.instant("v2"))).text).toBe("v1");
    t.advance(101); // 1001 ms after the computation started
    expect((await t.cache.read("k", t.instant("v3"))).text).toBe("v3");
    expect(t.cache.stats()).toMatchObject({ hits: 1, computed: 2 });
  });

  it("stores nothing with a time-to-live of 0", async () => {
    const t = setup({ ttlMs: 0 });
    await t.cache.read("k", t.instant("v1"));
    expect((await t.cache.read("k", t.instant("v2"))).text).toBe("v2");
    expect(t.cache.stats().entries).toBe(0);
  });

  describe("a response that depends on whole scopes and is not kept (the snapshot pointer)", () => {
    const EVENT = "33333333-3333-4333-8333-333333333333";
    const pointer = (text: string, t: ReturnType<typeof setup>) => {
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      return {
        release,
        compute: async (): Promise<ComputedFeed> => {
          await gate;
          return {
            text,
            etag: "",
            settled: true,
            scopes: [
              { kind: "event", id: EVENT },
              { kind: "edition", id: EDITION },
            ],
          };
        },
        read: (c: { compute: () => Promise<ComputedFeed> }) =>
          t.cache.read("pointer", c.compute, { keep: false }),
      };
    };

    it("is shared by the requests in flight and stored for no one", async () => {
      const t = setup();
      const a = pointer("p1", t);
      const first = a.read(a);
      await tick();
      // Arrives while the first runs, with no change heard since it started: joins it.
      const second = a.read(pointer("unused", t));
      await tick();
      a.release();
      expect((await first).text).toBe("p1");
      expect((await second).text).toBe("p1");
      expect(t.cache.stats()).toMatchObject({ computed: 1, joined: 1, entries: 0 });
      // Nothing was kept: the next request computes its own.
      const b = pointer("p2", t);
      b.release();
      expect((await b.read(b)).text).toBe("p2");
      expect(t.cache.stats()).toMatchObject({ computed: 2, hits: 0, entries: 0 });
    });

    it("is not given to a request that arrived after a change of any feed of its scopes", async () => {
      for (const change of [
        { scope: "edition", id: EDITION, collection: "sessions" },
        { scope: "event", id: EVENT, collection: "tags" },
        { scope: "event", id: EVENT, collection: "layout" },
      ] as const) {
        const t = setup();
        const a = pointer("before", t);
        const first = a.read(a);
        await tick();
        t.cache.changed(change);
        // Arrives after the change, while the computation that started before it still runs.
        const b = pointer("after", t);
        b.release();
        const second = b.read(b);
        await tick();
        a.release();
        expect((await first).text).toBe("before");
        expect((await second).text, change.collection).toBe("after");
      }
      // A change of another edition leaves the computation shared.
      const t = setup();
      const a = pointer("shared", t);
      const first = a.read(a);
      await tick();
      t.cache.changed({
        scope: "edition",
        id: "22222222-2222-4222-8222-222222222222",
        collection: "sessions",
      });
      const second = a.read(pointer("unused", t));
      await tick();
      a.release();
      expect((await first).text).toBe("shared");
      expect((await second).text).toBe("shared");
    });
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

  it("sends a joiner to a computation of its own when a change is heard before the shared one ends", async () => {
    const t = setup();
    const c = t.computation("old");
    const first = t.cache.read("k", c.compute);
    await tick(); // the shared computation has started
    const joiner = t.cache.read("k", t.instant("own"));
    await tick();
    t.cache.changed({ scope: "edition", id: EDITION, collection: "sessions" });
    c.release();
    expect((await first).text).toBe("old");
    expect((await joiner).text).toBe("own");
  });

  it("shares nothing that was not settled (rows behind the horizon)", async () => {
    const t = setup();
    const c = t.computation("partial", { settled: false });
    const reads = [t.cache.read("k", c.compute)];
    await tick();
    reads.push(t.cache.read("k", t.instant("again", { settled: false })));
    await tick();
    c.release();
    expect((await Promise.all(reads)).map((r) => r.text)).toEqual(["partial", "again"]);
    expect(t.cache.stats().entries).toBe(0);
    expect((await t.cache.read("k", t.instant("third"))).text).toBe("third");
  });

  it("sends a herd that cannot share a computation to one computation started after it, not one each", async () => {
    const t = setup();
    const first = t.computation("partial", { settled: false });
    const next = t.computation("next", { settled: false });
    const lead = t.cache.read("k", first.compute);
    await tick();
    const herd = Array.from({ length: 50 }, () => t.cache.read("k", next.compute));
    await tick();
    first.release();
    await tick();
    // While the follow-up runs, one more request joins it and is checked when it ends.
    const late = t.cache.read("k", t.instant("late"));
    await tick();
    next.release();
    expect((await lead).text).toBe("partial");
    // Started after every one of them arrived: theirs, though not settled.
    expect(new Set((await Promise.all(herd)).map((r) => r.text))).toEqual(new Set(["next"]));
    // The late one arrived after it started, and it was not settled: one more computation.
    expect((await late).text).toBe("late");
    expect(t.calls()).toBe(3);
    expect(t.cache.stats()).toMatchObject({ computed: 3, joined: 49, unshared: 0 });
  });

  it("sends a herd heard a change during the computation to one newer computation", async () => {
    const t = setup();
    const first = t.computation("old");
    const lead = t.cache.read("k", first.compute);
    await tick();
    const herd = Array.from({ length: 20 }, () => t.cache.read("k", t.instant("new")));
    await tick();
    t.cache.changed({ scope: "edition", id: EDITION, collection: "sessions" });
    first.release();
    expect((await lead).text).toBe("old");
    expect(new Set((await Promise.all(herd)).map((r) => r.text))).toEqual(new Set(["new"]));
    expect(t.calls()).toBe(2);
    // The newer one was settled and started after the change: stored.
    expect((await t.cache.read("k", t.instant("x"))).text).toBe("new");
  });

  it("shares nothing while the listener cannot confirm it heard every change", async () => {
    const t = setup();
    await t.cache.read("k", t.instant("v1"));
    t.setSynced(false);
    const r = await t.cache.read("k", t.instant("v2"));
    expect(r.text).toBe("v2");
    expect(r.gzip).toBeUndefined();
    t.setSynced(true);
    expect((await t.cache.read("k", t.instant("v3"))).text).toBe("v1");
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

  it("shares errors with no one: the requests that waited share the next computation", async () => {
    const t = setup();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const failing = async (): Promise<ComputedFeed> => {
      await gate;
      throw new Error("boom");
    };
    const first = t.cache.read("k", failing);
    const fine = t.computation("fine");
    const joiners = Array.from({ length: 5 }, () => t.cache.read("k", fine.compute));
    await tick();
    release();
    await expect(first).rejects.toThrow("boom");
    fine.release();
    expect((await Promise.all(joiners)).map((j) => j.text)).toEqual(Array(5).fill("fine"));
    expect(t.calls()).toBe(1);
  });

  it("keeps at most maxEntries, least recently used out", async () => {
    const t = setup({ maxEntries: 2 });
    await t.cache.read("a", t.instant("A"));
    await t.cache.read("b", t.instant("B"));
    await t.cache.read("a", t.instant("x")); // a is now the most recent
    await t.cache.read("c", t.instant("C"));
    expect(t.cache.stats()).toMatchObject({ entries: 2, evicted: 1 });
    expect((await t.cache.read("a", t.instant("A2"))).text).toBe("A");
    expect((await t.cache.read("b", t.instant("B2"))).text).toBe("B2");
  });

  it("keeps at most maxBytes, gzip included, and never stores a larger response", async () => {
    const big = "x".repeat(600);
    const t = setup({ maxBytes: 1000 });
    await t.cache.read("a", t.instant(big));
    await t.cache.read("b", t.instant(big));
    expect(t.cache.stats()).toMatchObject({ entries: 1, evicted: 1 });
    expect(t.cache.stats().bytes).toBeLessThanOrEqual(1000);
    await t.cache.read("huge", t.instant("y".repeat(2000)));
    expect((await t.cache.read("huge", t.instant("z"))).text).toBe("z");
    const r = await t.cache.read("b", t.instant("other"));
    await r.gzip!();
    // b, and the 1-byte response stored for `huge`.
    expect(t.cache.stats().bytes).toBe(601 + gzipSync(big).byteLength);
  });

  it("computes the gzip bytes once per response, the same as zlib's", async () => {
    const t = setup();
    const text = JSON.stringify({ upserts: Array.from({ length: 50 }, (_, i) => ({ id: i })) });
    const [a, b] = await Promise.all([
      t.cache.read("k", t.instant(text)),
      t.cache.read("k", t.instant(text)),
    ]);
    const [ga, gb] = await Promise.all([a.gzip!(), b.gzip!()]);
    expect(ga).toBe(gb);
    expect(Buffer.from(ga).equals(gzipSync(text))).toBe(true);
    expect(gunzipSync(ga).toString()).toBe(text);
  });

  it("forgets old changes without losing an invalidation", async () => {
    const t = setup({ maxEntries: 1 });
    await t.cache.read("k", t.instant("v1"));
    // Far more distinct scopes than the map keeps.
    for (let i = 0; i < 2000; i++) {
      t.cache.changed({ scope: "org", id: `org-${i}`, collection: "media" });
    }
    t.cache.changed({ scope: "edition", id: EDITION, collection: "sessions" });
    expect((await t.cache.read("k", t.instant("v2"))).text).toBe("v2");
  });
});
