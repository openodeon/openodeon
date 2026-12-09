// The URLs each surface's map style names: site paths for `web`, `odeon://` URLs an app
// rewrites for `app`. The feed's side (storing, naming, theme changes) is tested through /v1 in
// apps/server/test/v1/map-styles.test.ts.
import { buildMapStyle, siteMapColors } from "@openodeon/map-style";
import { fixtureMaps } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { MAP_APP_URL_PREFIXES, MAP_WEB_ASSETS, mapStyleUrls } from "../src/map-styles.ts";

const ORG = "org_1";
const IMAGE = fixtureMaps[0]!.overlays![0]!.imageId;
const at = {
  orgId: ORG,
  tiles: "a".repeat(64),
  media: (id: string) => (id === IMAGE ? `${ORG}/${id}/sig` : null),
};

describe("map style URLs", () => {
  it("names site paths in the web style", () => {
    const urls = mapStyleUrls("web", at);
    expect(urls.glyphs).toBe(`${MAP_WEB_ASSETS}glyphs/{fontstack}/{range}.pbf`);
    expect(urls.sprite).toBe(`${MAP_WEB_ASSETS}sprite/sprite`);
    expect(urls.tiles).toBe(`pmtiles:///_/map/${ORG}/${"a".repeat(64)}.pmtiles`);
    const style = buildMapStyle({
      colors: siteMapColors(),
      map: fixtureMaps[0]!,
      locale: "en",
      urls,
    });
    expect(style.sources["overlay-plan"]).toMatchObject({
      url: `/_/media/${ORG}/${IMAGE}/sig/w2048.webp`,
    });
  });

  it("names odeon:// URLs in the app style, one prefix per kind of file", () => {
    const urls = mapStyleUrls("app", at);
    expect(urls.glyphs).toBe("odeon://map/glyphs/{fontstack}/{range}.pbf");
    expect(urls.sprite).toBe("odeon://map/sprite/sprite");
    expect(urls.tiles).toBe(`pmtiles://odeon://map-tiles/${ORG}/${"a".repeat(64)}.pmtiles`);
    expect(typeof urls.overlay === "function" && urls.overlay(IMAGE)).toBe(
      `odeon://media/${ORG}/${IMAGE}/sig/w2048.webp`,
    );
    expect(MAP_APP_URL_PREFIXES).toEqual({
      assets: "odeon://map/",
      tiles: "odeon://map-tiles/",
      media: "odeon://media/",
    });
  });

  it("names no tiles without a file, and leaves out an overlay without a public image", () => {
    const urls = mapStyleUrls("web", { orgId: ORG, media: () => null });
    expect(urls.tiles).toBeUndefined();
    const style = buildMapStyle({
      colors: siteMapColors(),
      map: fixtureMaps[0]!,
      locale: "en",
      urls,
    });
    expect(style.sources.basemap).toBeUndefined();
    expect(style.sources["overlay-plan"]).toBeUndefined();
  });
});
