import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  appLinkHost,
  appLinkPath,
  appLinkTargetSchema,
  formatAppLinkTarget,
  isAppLinkCollectionKey,
  isAppLinkFeatureId,
  isAppLinkId,
  isAppLinkTarget,
  isSecretAppLinkTarget,
  parseAppLinkTarget,
} from "../src/app-link.ts";
import { parseAccessToken } from "../src/orders.ts";

const ID = "0b7c1f2e-3a4b-4c5d-8e9f-a0b1c2d3e4f5";

describe("app link targets", () => {
  it("reads every form the apps' scheme opens", () => {
    expect(parseAppLinkTarget("")).toEqual({ kind: "home" });
    expect(parseAppLinkTarget(`session/${ID}`)).toEqual({
      kind: "entity",
      entity: "session",
      id: ID,
    });
    for (const e of ["activity", "participant", "place", "article"]) {
      expect(parseAppLinkTarget(`${e}/abc_D-9`)).toEqual({
        kind: "entity",
        entity: e,
        id: "abc_D-9",
      });
    }
    expect(parseAppLinkTarget("screen/home-2")).toEqual({ kind: "screen", id: "home-2" });
    expect(parseAppLinkTarget("collection/food-trucks/t1")).toEqual({
      kind: "collection",
      key: "food-trucks",
      id: "t1",
    });
    expect(parseAppLinkTarget("map")).toEqual({ kind: "map", mapId: null, feature: null });
    expect(parseAppLinkTarget("map/m1")).toEqual({ kind: "map", mapId: "m1", feature: null });
    expect(parseAppLinkTarget("map?feature=f1")).toEqual({
      kind: "map",
      mapId: null,
      feature: "f1",
    });
    expect(parseAppLinkTarget(`map/m1?feature=place%3A${ID}`)).toEqual({
      kind: "map",
      mapId: "m1",
      feature: `place:${ID}`,
    });
    expect(parseAppLinkTarget(`map/m1?feature=place:${ID}`)).toEqual({
      kind: "map",
      mapId: "m1",
      feature: `place:${ID}`,
    });
  });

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

  it("reads the lenient forms the apps read, and writes them back canonical", () => {
    for (const [given, canonical] of [
      ["session/abc/", "session/abc"],
      ["session//abc", "session/abc"],
      ["/session/abc", "session/abc"],
      ["Session/abc", "session/abc"],
      ["SCREEN/s1", "screen/s1"],
      ["Collection/food-trucks/t1/", "collection/food-trucks/t1"],
      ["session/%61bc", "session/abc"],
      ["session/abc?utm_source=mail", "session/abc"],
      ["session/abc?feature=f1", "session/abc"],
      ["map?feature=a&x=1", "map?feature=a"],
      ["map?x=1&feature=a&feature=b", "map?feature=a"],
      ["map/?other=1", "map"],
      ["map/m1/", "map/m1"],
      ["?x=1", ""],
      ["/", ""],
      ["?feature=f1", ""],
    ]) {
      const parsed = parseAppLinkTarget(given!);
      expect(parsed, given).not.toBeNull();
      expect(formatAppLinkTarget(parsed!), given).toBe(canonical);
    }
  });

  it("writes a target back as it reads it, the feature percent-encoded", () => {
    for (const t of [
      "",
      "session/abc",
      "screen/s1",
      "collection/food-trucks/t1",
      "map",
      "map/m1",
      "map?feature=f1",
      `map/m1?feature=place%3A${ID}`,
    ]) {
      expect(formatAppLinkTarget(parseAppLinkTarget(t)!)).toBe(t);
    }
    expect(formatAppLinkTarget(parseAppLinkTarget(`map?feature=place:${ID}`)!)).toBe(
      `map?feature=place%3A${ID}`,
    );
  });

  it("reads a buyer's order and ticket links, whose tokens hold dots", () => {
    const mac = "AbCdEfGhIjKlMnOpQrSt_-";
    const order = `${ID}.${mac}`;
    const view = `${ID}.v.${mac}`;
    const manage = `${ID}.m.${mac}`;
    expect(parseAppLinkTarget(`order/${order}`)).toEqual({ kind: "order", token: order });
    expect(parseAppLinkTarget(`ticket/${view}`)).toEqual({ kind: "ticket", token: view });
    expect(parseAppLinkTarget(`Ticket/${manage}/?x=1`)).toEqual({ kind: "ticket", token: manage });
    for (const t of [`order/${order}`, `ticket/${view}`, `ticket/${manage}`]) {
      const parsed = parseAppLinkTarget(t)!;
      expect(formatAppLinkTarget(parsed)).toBe(t);
      expect(isSecretAppLinkTarget(parsed)).toBe(true);
      // Content never names one.
      expect(appLinkTargetSchema.safeParse(t).success, t).toBe(false);
    }
    for (const bad of [
      `order/${view}`,
      `ticket/${order}`,
      `order/${order}/x`,
      "order",
      `order/${ID}`,
      `order/${ID}.${mac.slice(1)}`,
      `ticket/${ID}.x.${mac}`,
      `order/${ID.toUpperCase()}.${mac}`,
    ]) {
      expect(parseAppLinkTarget(bad), bad).toBeNull();
    }
    expect(isSecretAppLinkTarget(parseAppLinkTarget(`session/${ID}`)!)).toBe(false);
    expect(appLinkTargetSchema.safeParse(`session/${ID}`).success).toBe(true);
  });

  it("names hosts without a port and paths under /app", () => {
    for (const ok of ["fest.sites.example", "localhost", "app.example.com", "127.0.0.1"]) {
      expect(appLinkHost.safeParse(ok).success, ok).toBe(true);
    }
    for (const bad of ["Fest.example", "fest.example:443", "-a.example", "a..b", ""]) {
      expect(appLinkHost.safeParse(bad).success, bad).toBe(false);
    }
    for (const ok of ["/app", `/app/${ID}`, `/odeon/app/${ID}`]) {
      expect(appLinkPath.safeParse(ok).success, ok).toBe(true);
    }
    for (const bad of ["app", "/app/", "/apps", `/app/${ID}/x`, "/app/abc"]) {
      expect(appLinkPath.safeParse(bad).success, bad).toBe(false);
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
