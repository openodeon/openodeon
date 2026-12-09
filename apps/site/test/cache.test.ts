// `boundedCacheControl`, `etagMatches` and the page key.
import { describe, expect, it } from "vitest";
import {
  boundedCacheControl,
  etagMatches,
  etagOf,
  PAGE_FRESHNESS,
  PageCache,
  pageKey,
  SITEMAP_FRESHNESS,
} from "../src/cache.ts";

describe("boundedCacheControl", () => {
  const now = Date.parse("2027-07-09T10:00:00Z");

  it("is the policy as given with no change ahead", () => {
    expect(boundedCacheControl(PAGE_FRESHNESS, now, null)).toBe(
      "public, max-age=60, stale-while-revalidate=300",
    );
    expect(boundedCacheControl(SITEMAP_FRESHNESS, now, null)).toBe("public, max-age=3600");
  });

  it("keeps the policy when the change is beyond the stale window", () => {
    expect(boundedCacheControl(PAGE_FRESHNESS, now, now + 361_000)).toBe(
      "public, max-age=60, stale-while-revalidate=300",
    );
  });

  it("drops stale-while-revalidate when a stale copy could outlive the change", () => {
    expect(boundedCacheControl(PAGE_FRESHNESS, now, now + 360_000)).toBe("public, max-age=60");
    expect(boundedCacheControl(PAGE_FRESHNESS, now, now + 120_000)).toBe("public, max-age=60");
  });

  it("caps max-age at the seconds left, rounded up, never below one", () => {
    expect(boundedCacheControl(PAGE_FRESHNESS, now, now + 30_000)).toBe("public, max-age=30");
    expect(boundedCacheControl(PAGE_FRESHNESS, now, now + 1_500)).toBe("public, max-age=2");
    expect(boundedCacheControl(PAGE_FRESHNESS, now, now)).toBe("public, max-age=1");
    expect(boundedCacheControl(PAGE_FRESHNESS, now, now - 5_000)).toBe("public, max-age=1");
    expect(boundedCacheControl(SITEMAP_FRESHNESS, now, now + 600_000)).toBe("public, max-age=600");
  });
});

describe("entity tags", () => {
  it("is the sha256 of the body: the same on every process", () => {
    expect(etagOf("<html></html>")).toBe(etagOf(Buffer.from("<html></html>")));
    expect(etagOf("a")).toMatch(/^"[A-Za-z0-9_-]{43}"$/);
    expect(etagOf("a")).not.toBe(etagOf("b"));
  });

  it("matches the same tag, weak or strong, alone or in a list", () => {
    expect(etagMatches('"abc"', '"abc"')).toBe(true);
    expect(etagMatches('W/"abc"', '"abc"')).toBe(true);
    expect(etagMatches('"x", W/"abc" , "y"', '"abc"')).toBe(true);
    expect(etagMatches("*", '"abc"')).toBe(true);
  });

  it("rejects other tags and missing headers", () => {
    expect(etagMatches('"abd"', '"abc"')).toBe(false);
    expect(etagMatches("", '"abc"')).toBe(false);
    expect(etagMatches(null, '"abc"')).toBe(false);
    expect(etagMatches(undefined, '"abc"')).toBe(false);
  });
});

describe("pageKey", () => {
  const parts = {
    snapshot: "s1",
    data: "4",
    time: "during.2027-07-10",
    origin: "https://festival.example",
    path: "en /programme",
    query: "day=2027-07-10",
  };

  it("is keyed by snapshot, data counter, time key, origin, path and canonical query", () => {
    const key = pageKey(parts);
    for (const [name, other] of Object.entries({
      snapshot: "s2",
      data: "5",
      time: "after.2027-07-12",
      origin: "https://demo.sites.example",
      path: "fr /programme",
      query: "day=2027-07-11",
    })) {
      expect(pageKey({ ...parts, [name]: other }), name).not.toBe(key);
    }
    expect(pageKey({ ...parts })).toBe(key);
    expect(pageKey({ ...parts, query: "" })).not.toContain("?");
  });
});

describe("PageCache", () => {
  const page = (size: number) => ({
    body: Buffer.alloc(size),
    etag: '"e"',
    contentType: "text/html",
  });

  it("drops a page past its expiry: one drawn with a promo lives a minute", () => {
    const cache = new PageCache(10_000);
    cache.set("a", { ...page(100), expires: 60_000 });
    expect(cache.get("a", 59_999)).toBeDefined();
    expect(cache.get("a", 60_000)).toBeUndefined();
    expect(cache.bytes).toBe(0);
  });

  it("returns what it holds and counts its bytes", () => {
    const cache = new PageCache(10_000);
    cache.set("a", page(1000));
    expect(cache.get("a")?.body.byteLength).toBe(1000);
    expect(cache.get("b")).toBeUndefined();
    expect(cache.bytes).toBeGreaterThanOrEqual(1000);
    cache.set("a", page(500));
    expect(cache.size).toBe(1);
    expect(cache.bytes).toBeLessThan(1000);
    cache.delete("a");
    expect(cache.bytes).toBe(0);
  });

  it("evicts the least recently used past the limit", () => {
    const cache = new PageCache(4000);
    cache.set("a", page(1000));
    cache.set("b", page(1000));
    cache.set("c", page(1000));
    cache.get("a");
    cache.set("d", page(1000));
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")).toBeDefined();
    expect(cache.get("c")).toBeDefined();
    expect(cache.get("d")).toBeDefined();
    expect(cache.bytes).toBeLessThanOrEqual(4000);
  });

  it("does not keep a page larger than the limit, and 0 keeps nothing", () => {
    const cache = new PageCache(2000);
    cache.set("a", page(1000));
    cache.set("big", page(5000));
    expect(cache.get("big")).toBeUndefined();
    expect(cache.get("a")).toBeDefined();
    const off = new PageCache(0);
    off.set("a", page(1));
    expect(off.size).toBe(0);
  });
});
