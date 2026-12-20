import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BUNDLED_FEEDS, bundledFeedFile, bundledFeeds } from "../src/build.ts";

describe("bundled content", () => {
  it("bundles the feeds the shared script reads, then each custom collection a block queries", () => {
    const script = readFileSync(
      new URL("../../../scripts/bundle-content.sh", import.meta.url),
      "utf8",
    );
    expect(script).toContain("packages/schema/src/bundle-feeds.json");
    const snapshot = {
      screens: [
        {
          blocks: [
            { props: { query: { source: "custom", collection: "stands" } } },
            { children: [{ props: { query: { source: "custom", collection: "bars" } } }] },
            { props: { query: { source: "custom", collection: "stands" } } },
            { props: { query: { source: "sessions" } } },
          ],
        },
      ],
    };
    expect(bundledFeeds(snapshot)).toEqual([
      ...BUNDLED_FEEDS,
      "collection:bars",
      "collection:stands",
    ]);
    expect(bundledFeedFile("collection:stands")).toBe("collection-stands.json");
    expect(bundledFeedFile("sessions")).toBe("sessions.json");
  });
});

describe("the source a build names (LICENSE-APP-STORE)", () => {
  it("is computed the same way by the bundle script", () => {
    const script = readFileSync(
      new URL("../../../scripts/bundle-content.sh", import.meta.url),
      "utf8",
    );
    expect(script).toContain("repository=https://github.com/openodeon/openodeon");
    expect(script).toContain("source_url=$repository/tree/v$release");
    expect(script).toContain("source_url=${ODEON_SOURCE_URL:-$source_url}");
  });
});
