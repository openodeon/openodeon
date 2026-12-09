import { siteMapColors } from "@openodeon/map-style";
import {
  FIXTURE_MAP_FEATURES,
  FIXTURE_MAPS,
  FIXTURE_PLACES,
  fixtureCollectionItems,
  fixtureMaps,
} from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { renderBlock } from "../../src/index.ts";
import type { RenderContext } from "../../src/types.ts";
import { memoryData } from "../memory-data.ts";
import {
  fixtureContext,
  fixtureFeeds,
  goldenBlock,
  mapConfigOf,
  ORG,
  resolver,
  STYLE_WEB,
} from "../harness.ts";

goldenBlock("map");

const FIXTURE_TILES = fixtureMaps[0]!.tiles!.name!;

const block = (variant: string | undefined, props: Record<string, unknown>) => ({
  id: "m",
  type: "map@1",
  ...(variant ? { variant } : {}),
  props,
});
const withPages = () =>
  fixtureContext("en", {
    change: (s) => {
      s.site!.detailPages = { places: s.pages![0]!.id };
    },
  });
/** The context with the `maps` feed (and maybe `map-features`) emptied. */
function without(ctx: RenderContext, feeds: string[]): RenderContext {
  const data = ctx.data;
  return {
    ...ctx,
    data: {
      ...data,
      list: ((feed: string) => (feeds.includes(feed) ? [] : data.list!(feed as never))) as never,
    },
  };
}
const rows = (html: string) =>
  [
    ...html.matchAll(
      /<li class="map-item" data-odeon-map-feature="([^"]+)"><p class="map-item-name">(?:<a [^>]*>)?([^<]+)/g,
    ),
  ].map((m) => [m[1], m[2]]);

describe("map@1", () => {
  it("draws the edition's map with every public feature, and the places no feature stands for", () => {
    const html = renderBlock(withPages(), block(undefined, {}));
    expect(html).toMatch(/^<section data-block-id="m" class="band map map-inline">/);
    const config = mapConfigOf(html);
    expect(config.variant).toBe("inline");
    expect(config.style).toBe(`/_/map/styles/${STYLE_WEB}.json`);
    const ids = [...new Set(config.features.features.map((f) => f.properties.id))];
    // The features in position order, then the places with coordinates and no feature (the
    // venue the map is of is not drawn on it).
    expect(ids).toEqual([
      FIXTURE_MAP_FEATURES.path,
      FIXTURE_MAP_FEATURES.main,
      FIXTURE_MAP_FEATURES.gate,
    ]);
  });

  it("lists what is on the map once each, linking to detail pages, as the page without script", () => {
    const html = renderBlock(withPages(), block(undefined, {}));
    expect(rows(html)).toEqual([
      [FIXTURE_MAP_FEATURES.path, "River walk"],
      [FIXTURE_MAP_FEATURES.main, "Main stage"],
      [FIXTURE_MAP_FEATURES.gate, "Main gate"],
    ]);
    expect(html).toContain(
      '<a href="/practical-info/main-stage" data-odeon-quick="">Main stage</a>',
    );
    expect(html).toContain("data-odeon-quick-dialog");
    // Without detail pages, names are text and there is no quick view.
    const plain = renderBlock(fixtureContext(), block(undefined, {}));
    expect(plain).not.toContain("data-odeon-quick");
  });

  it("names a map by id, and renders nothing for a map that is not in the feed", () => {
    const named = renderBlock(withPages(), block("full", { mapId: FIXTURE_MAPS.ground }));
    expect(named).toMatch(/class="band map map-full"/);
    expect(mapConfigOf(named).variant).toBe("full");
    expect(
      renderBlock(withPages(), block(undefined, { mapId: "3a900000-0000-4000-8000-0000000000ff" })),
    ).toBe("");
  });

  it("draws the edition's places on the theme's background when it has no map", () => {
    const html = renderBlock(without(withPages(), ["maps"]), block(undefined, { heading: "Map" }));
    const config = mapConfigOf(html);
    expect(config.style).toBeUndefined();
    expect(config.fallback?.sources).not.toHaveProperty("basemap");
    expect(config.opening).toMatchObject({ padding: 40, bearing: 0, pitch: 0 });
    expect([...new Set(config.features.features.map((f) => f.properties.id))]).toEqual([
      `place:${FIXTURE_PLACES.grounds}`,
      `place:${FIXTURE_PLACES.main}`,
    ]);
    expect(html).toContain("<h2");
  });

  it("builds the style in the page, in the snapshot's theme, for the editor's preview", () => {
    const ctx = withPages();
    ctx.urls = {
      ...ctx.urls,
      media: "/v1/media-files",
      map: { style: "/v1/map-styles/{name}", tiles: "/v1/map-tiles/", local: true },
    };
    const config = mapConfigOf(renderBlock(ctx, block(undefined, {})));
    expect(config.style).toBeUndefined();
    const style = config.fallback!;
    expect(style.layers[0]!.paint).toEqual({
      "background-color": siteMapColors(ctx.snapshot.theme).background,
    });
    // Streets from the map's tile file, read from the API by the preview's rewrite.
    expect(style.sources.basemap).toMatchObject({
      url: `pmtiles:///_/map/${ORG}/${FIXTURE_TILES}.pmtiles`,
    });
    expect(config.rewrite).toContainEqual(["/_/map/", "/v1/map-tiles/"]);
    // The plan, from the media route.
    expect(style.sources["overlay-plan"]).toMatchObject({
      url: expect.stringMatching(/^\/v1\/media-files\/.+\/w2048.webp$/),
    });
  });

  it("lists a feature whose name the map does not draw, and gives the canvas its name", () => {
    const ctx = withPages();
    const feeds = fixtureFeeds("en");
    ctx.data = memoryData({
      feeds: {
        ...feeds,
        "map-features": (feeds["map-features"] ?? []).map((f) =>
          f.id === FIXTURE_MAP_FEATURES.path ? { ...f, showLabel: false } : f,
        ) as never,
      },
      resolve: resolver(),
    });
    const html = renderBlock(ctx, block(undefined, {}));
    expect(rows(html)[0]).toEqual([FIXTURE_MAP_FEATURES.path, "River walk"]);
    const path = mapConfigOf(html).features.features.find(
      (f) => f.properties.id === FIXTURE_MAP_FEATURES.path,
    )!;
    expect(path.properties.name).toBe("River walk");
    expect(path.properties.label).toBeUndefined();
  });

  it("renders nothing when nothing would be on the map", () => {
    const ctx = without(withPages(), ["maps"]);
    const data = ctx.data;
    ctx.data = { ...data, query: (q) => (q.source === "places" ? [] : data.query(q)) };
    expect(renderBlock(ctx, block(undefined, { heading: "Map" }))).toBe("");
  });
});

describe("map@1 and custom items", () => {
  const TRUCK = fixtureCollectionItems[0]!;
  /** A point standing for the food truck La Crêpe Mobile, on the fixture map. */
  function withTruck(pages: boolean): RenderContext {
    const ctx = fixtureContext("en", {
      change: (s) => {
        if (pages) s.site!.detailPages = { collections: { "food-trucks": s.pages![1]!.id } };
      },
    });
    const feeds = fixtureFeeds("en");
    ctx.data = memoryData({
      feeds: {
        ...feeds,
        "map-features": [
          ...(feeds["map-features"] ?? []),
          {
            id: "3a910000-0000-4000-8000-0000000000aa",
            mapId: FIXTURE_MAPS.ground,
            geometry: { type: "Point", coordinates: [4.8318, 45.7575] },
            target: { entity: "collection:food-trucks", id: TRUCK.id },
            position: 9,
            schemaVersion: 1,
          },
        ] as never,
      },
      resolve: resolver(),
    });
    return ctx;
  }

  it("links a feature's row to its custom item's page, which the quick view opens", () => {
    const html = renderBlock(withTruck(true), block(undefined, {}));
    expect(html).toContain(
      '<a href="/legal/la-crepe-mobile-c0111000" data-odeon-quick="">La Crêpe Mobile</a>',
    );
    expect(html).toContain("data-odeon-quick-dialog");
    const plain = renderBlock(withTruck(false), block(undefined, {}));
    expect(plain).toContain('<p class="map-item-name">La Crêpe Mobile</p>');
  });
});
