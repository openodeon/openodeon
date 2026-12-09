import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  BUNDLED_FEEDS,
  buildSource,
  bundledFeedFile,
  bundledFeeds,
  contentFileSchema,
  mapTargetFeeds,
} from "../src/build.ts";

const file = (path: string) => ({ path, sha256: "0".repeat(64), size: 1, contentType: "x/y" });
const UUID = "0b7c1f2e-3a4b-4c5d-8e9f-a0b1c2d3e4f5";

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

  it("names the bundle's files by the bundled feeds", () => {
    for (const ok of [
      "manifest.json",
      "fr/snapshot.json",
      "pt-BR/media.json",
      "fr/forms.json",
      "en/collection-a-b.json",
      // The maps' files, as the script writes them.
      `map-styles/${"a".repeat(64)}.json`,
      `map-tiles/org_1-A/${"b".repeat(64)}.pmtiles`,
      `media/org_1-A/${UUID}/AbC_d-0123456789abcdefg/w2048.webp`,
    ]) {
      expect(contentFileSchema.safeParse(file(ok)).success, ok).toBe(true);
    }
    for (const bad of [
      "fr/pages.json",
      "../x/sessions.json",
      "fr/collection-A.json",
      "sessions.json",
      "map-styles/abc.json",
      `map-styles/${"a".repeat(64)}`,
      `map-tiles/${"b".repeat(64)}.pmtiles`,
      `map-tiles/org/../${"b".repeat(64)}.pmtiles`,
      `map-tiles/org/${"b".repeat(64)}.mbtiles`,
      `media/org/${UUID}/sig`,
      `media/org/${UUID}/sig/..`,
      `media/org/not-a-uuid/sig/w2048.webp`,
      `media/../${UUID}/sig/w2048.webp`,
    ]) {
      expect(contentFileSchema.safeParse(file(bad)).success, bad).toBe(false);
    }
  });
});

describe("mapTargetFeeds", () => {
  it("names the custom collections map features stand for, once, sorted", () => {
    expect(
      mapTargetFeeds([
        { target: { entity: "collection:food-trucks", id: "a" } },
        { target: { entity: "place", id: "b" } },
        { target: { entity: "collection:bars", id: "c" } },
        { target: { entity: "collection:food-trucks", id: "d" } },
        { target: { entity: "collection:", id: "e" } },
        { name: "Lake" },
      ]),
    ).toEqual(["collection:bars", "collection:food-trucks"]);
  });
});

describe("the source a build names (LICENSE-APP-STORE)", () => {
  const COMMIT = "0123456789abcdef0123456789abcdef01234567";

  it("is the release's tag, or the commit while unreleased, or the repository", () => {
    expect(buildSource({ version: "0.4.0", commit: COMMIT })).toEqual({
      release: "0.4.0",
      url: "https://github.com/openodeon/openodeon/tree/v0.4.0",
    });
    expect(buildSource({ version: "0.0.0", commit: COMMIT })).toEqual({
      release: "0123456789ab",
      url: `https://github.com/openodeon/openodeon/tree/${COMMIT}`,
    });
    expect(buildSource({ version: "0.0.0", commit: "not-a-commit" })).toEqual({
      release: "0.0.0",
      url: "https://github.com/openodeon/openodeon",
    });
  });

  it("is the install's own address when it runs modified code", () => {
    const url = "https://git.example.org/fest/openodeon/tree/abc";
    expect(buildSource({ version: "0.4.0", url })).toEqual({ release: "0.4.0", url });
  });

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
