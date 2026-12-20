import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  formatAppLinkTarget,
  isAppLinkCollectionKey,
  isAppLinkFeatureId,
  isAppLinkId,
  isAppLinkTarget,
  parseAppLinkTarget,
} from "../src/app-link.ts";
import { parseAccessToken } from "../src/orders.ts";

describe("app link targets", () => {
  it("refuses what the grammar does not allow", () => {
    for (const bad of [
      "settings",
      "session",
      "session/a/b",
      "session/a b",
      "session/a.b",
      `session/${"a".repeat(65)}`,
      "screen",
      "collection/Food/t1",
      "collection/-food/t1",
      "collection/food--trucks/t1",
      "collection/food/t1/x",
      "session/abc/extra",
      "map/a/b",
      "settings/",
      "SETTINGS",
      "session/%zz",
      "collection/food",
      "map/m1/x",
      "map?feature=a.b",
      "map?feature=place:",
      "page/abc",
      "x".repeat(300),
    ]) {
      expect(isAppLinkTarget(bad), bad).toBe(false);
    }
  });
});

// packages/schema/vectors/app-links.json, the cases the Rust core runs for the apps. The server
// reads a target as the apps' scheme does, but for three things: the empty target is the home,
// `settings` is refused, and a buyer's link whose token is not one is refused.
describe("the shared app link vectors", () => {
  type Expected = Record<string, unknown> | null;
  const vectors = JSON.parse(
    readFileSync(new URL("../vectors/app-links.json", import.meta.url), "utf8"),
  ) as {
    ids: { valid: string[]; invalid: string[] };
    collectionKeys: { valid: string[]; invalid: string[] };
    featureIds: { valid: string[]; invalid: string[] };
    tokens: { token: string; expected: string | null }[];
    targets: { target: string; scheme: Expected; web: Expected }[];
    written: { target: { kind: string }; written: string }[];
  };

  it("reads a target as the apps' scheme does", () => {
    for (const c of vectors.targets) {
      const empty = c.web?.kind === "home" && c.scheme === null && !/[^/?#]/.test(c.target);
      const refused = c.scheme?.kind === "settings" || c.scheme?.kind === "badClaim";
      const expected = empty ? { kind: "home" } : refused ? null : c.scheme;
      expect(parseAppLinkTarget(c.target), c.target).toEqual(expected);
    }
    expect(vectors.targets.length).toBeGreaterThanOrEqual(80);
  });

  it("writes a target in its one form", () => {
    for (const c of vectors.written) {
      if (c.target.kind === "settings") continue;
      expect(formatAppLinkTarget(c.target as never), c.written).toBe(c.written);
      expect(parseAppLinkTarget(c.written), c.written).toEqual(c.target);
    }
  });

  it("knows an id, a collection's key and a feature's id", () => {
    const groups = [
      [vectors.ids, isAppLinkId],
      [vectors.collectionKeys, isAppLinkCollectionKey],
      [vectors.featureIds, isAppLinkFeatureId],
    ] as const;
    for (const [group, check] of groups) {
      for (const s of group.valid) expect(check(s), s).toBe(true);
      for (const s of group.invalid) expect(check(s), s).toBe(false);
    }
  });

  it("knows what an access token names", () => {
    for (const c of vectors.tokens) {
      expect(parseAccessToken(c.token)?.kind ?? null, c.token).toBe(c.expected);
    }
  });
});
