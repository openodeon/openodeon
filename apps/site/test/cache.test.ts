// `boundedCacheControl`, `etagMatches` and the page cache.
import { describe, expect, it } from "vitest";
import {
  boundedCacheControl,
  etagMatches,
  PAGE_FRESHNESS,
  PageCache,
  SITEMAP_FRESHNESS,
} from "../src/cache.ts";

describe("boundedCacheControl", () => {
  const now = Date.parse("2027-07-09T10:00:00Z");

  it("caps max-age at the seconds left, rounded up, never below one", () => {
    expect(boundedCacheControl(PAGE_FRESHNESS, now, now + 30_000)).toBe("public, max-age=30");
    expect(boundedCacheControl(PAGE_FRESHNESS, now, now + 1_500)).toBe("public, max-age=2");
    expect(boundedCacheControl(PAGE_FRESHNESS, now, now)).toBe("public, max-age=1");
    expect(boundedCacheControl(PAGE_FRESHNESS, now, now - 5_000)).toBe("public, max-age=1");
    expect(boundedCacheControl(SITEMAP_FRESHNESS, now, now + 600_000)).toBe("public, max-age=600");
  });
});

describe("entity tags", () => {
  it("matches the same tag, weak or strong, alone or in a list", () => {
    expect(etagMatches('"abc"', '"abc"')).toBe(true);
    expect(etagMatches('W/"abc"', '"abc"')).toBe(true);
    expect(etagMatches('"x", W/"abc" , "y"', '"abc"')).toBe(true);
    expect(etagMatches("*", '"abc"')).toBe(true);
  });
});

describe("PageCache", () => {
  const page = (size: number) => ({
    body: Buffer.alloc(size),
    etag: '"e"',
    contentType: "text/html",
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
});
