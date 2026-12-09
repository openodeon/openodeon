import { readFileSync } from "node:fs";
import { validateStyleMin } from "@maplibre/maplibre-gl-style-spec";
import {
  APP_COLOR_PRESETS,
  fixtureMapFeatures,
  fixtureMaps,
  isRaised,
  MAP_FEATURE_OPACITY_DEFAULT,
  mapFeatureLayers,
} from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import {
  appMapColors,
  buildMapStyle,
  MAP_FEATURE_LAYER_IDS,
  MAP_FONTSTACK,
  mapFeatureCollection,
  mapMaxBounds,
  siteMapColors,
  type MapStyleInput,
} from "../src/index.ts";

const vectorInputs = (
  JSON.parse(readFileSync(new URL("../../schema/vectors/map.json", import.meta.url), "utf8")) as {
    styles: { input: MapStyleInput }[];
  }
).styles.map((s) => s.input);

const map = fixtureMaps[0]!;
const urls = {
  glyphs: "/_/assets/map/glyphs/{fontstack}/{range}.pbf",
  sprite: "/_/assets/map/sprite",
  tiles: "pmtiles:///_/map/x.pmtiles",
  overlay: "/_/media/{imageId}",
};

const inputs: MapStyleInput[] = [
  ...vectorInputs,
  { colors: siteMapColors(), map, locale: "en", urls },
  { colors: appMapColors({ colors: APP_COLOR_PRESETS.dark }), map, locale: "zh-Hant-TW", urls },
  { colors: appMapColors(), map: { ...map, basemap: "none" }, locale: "fr", urls },
];

describe("buildMapStyle", () => {
  it.each(inputs.map((input, i) => [i, input] as const))(
    "passes the style spec (%i)",
    (_, input) => {
      expect(validateStyleMin(buildMapStyle(input))).toEqual([]);
    },
  );

  it("holds no URL but the caller's", () => {
    for (const input of inputs) {
      const given = Object.values(input.urls)
        .filter((u): u is string => typeof u === "string")
        .map((u) => u.split("{")[0]!);
      const strings = JSON.stringify(buildMapStyle(input)).match(/"[^"]*"/g) ?? [];
      for (const s of strings.map((q) => JSON.parse(q) as string)) {
        if (/^[a-z][a-z0-9+.-]*:\/\/|^\//i.test(s) && !s.startsWith("//")) {
          expect(given.some((g) => s.startsWith(g))).toBe(true);
        }
      }
    }
  });

  it("takes an overlay's URL from a function, and leaves out an image it has none for", () => {
    const overlays = [
      {
        id: "a",
        imageId: "11111111-1111-4111-8111-111111111111",
        corners: [
          [2.3, 48.9],
          [2.4, 48.9],
          [2.4, 48.8],
          [2.3, 48.8],
        ],
      },
      {
        id: "b",
        imageId: "22222222-2222-4222-8222-222222222222",
        corners: [
          [2.3, 48.9],
          [2.4, 48.9],
          [2.4, 48.8],
          [2.3, 48.8],
        ],
      },
    ];
    const style = buildMapStyle({
      colors: siteMapColors(),
      map: { ...map, overlays },
      locale: "en",
      urls: { ...urls, overlay: (id) => (id.startsWith("1") ? `/m/${id}/w2048.webp` : null) },
    });
    expect(style.sources["overlay-a"]).toMatchObject({
      type: "image",
      url: `/m/${overlays[0]!.imageId}/w2048.webp`,
    });
    expect(style.sources["overlay-b"]).toBeUndefined();
    expect(style.layers.map((l) => l.id)).not.toContain("overlay-b");
  });

  it("draws streets only for a streets map with tiles", () => {
    const sources = (input: MapStyleInput) => Object.keys(buildMapStyle(input).sources);
    expect(sources({ colors: siteMapColors(), map, locale: "en", urls })).toContain("basemap");
    expect(
      sources({ colors: siteMapColors(), map, locale: "en", urls: { ...urls, tiles: undefined } }),
    ).not.toContain("basemap");
    expect(
      sources({ colors: siteMapColors(), map: { ...map, basemap: "none" }, locale: "en", urls }),
    ).not.toContain("basemap");
  });

  it("labels the basemap in the locale, then the local name", () => {
    const style = buildMapStyle({ colors: siteMapColors(), map, locale: "pt-BR", urls });
    const roads = style.layers.find((l) => l.id === "basemap-road-labels")!;
    expect((roads.layout as Record<string, unknown>)["text-field"]).toEqual([
      "coalesce",
      ["get", "name:pt-BR"],
      ["get", "name:pt"],
      ["get", "name"],
    ]);
  });

  it("names one fontstack, the bundled one", () => {
    const fonts = new Set<string>();
    for (const l of buildMapStyle({ colors: siteMapColors(), map, locale: "en", urls }).layers) {
      const font = (l.layout as Record<string, unknown> | undefined)?.["text-font"];
      if (font) for (const f of font as string[]) fonts.add(f);
    }
    expect([...fonts]).toEqual([MAP_FONTSTACK]);
  });

  it("draws the features over everything else, in MAP_LAYERS order", () => {
    const ids = buildMapStyle({ colors: siteMapColors(), map, locale: "en", urls }).layers.map(
      (l) => l.id,
    );
    const L = MAP_FEATURE_LAYER_IDS;
    const firstFeature = ids.indexOf(L.areas);
    expect(ids.slice(firstFeature)).toEqual(Object.values(L));
    expect(ids.slice(0, firstFeature).every((id) => !id.startsWith("feature-"))).toBe(true);
    // areas, raised areas, paths, icons
    const order = [L.areas, L.raisedAreas, L.paths, L.icons].map((id) => ids.indexOf(id));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("puts the camera in the style and leaves bounds to the client", () => {
    const style = buildMapStyle({ colors: siteMapColors(), map, locale: "en", urls });
    expect(style).toMatchObject({ center: [4.832, 45.7578], zoom: 16.5, bearing: 15, pitch: 30 });
    expect(mapMaxBounds(map)).toEqual([
      [4.826, 45.754],
      [4.838, 45.762],
    ]);
    expect(mapMaxBounds({})).toBeNull();
  });
});

describe("mapFeatureCollection on the schema's fixtures", () => {
  it("draws with the schema's defaults and layers", () => {
    // Items flatten `name`; the fixtures are entities, so their names are dropped here.
    const features = fixtureMapFeatures.map(({ name: _, ...f }) => f);
    const places = [
      { id: features[1]!.target!.id, kind: "stage", name: "Main stage", position: 0 },
    ];
    const fc = mapFeatureCollection({ map, features, places: places as never });
    for (const f of features) {
      const drawn = fc.features.filter((d) => d.properties.id === f.id);
      expect(drawn.map((d) => d.properties.layer)).toEqual(
        f.target?.entity === "place" && !places.some((p) => p.id === f.target!.id)
          ? []
          : mapFeatureLayers(f),
      );
      for (const d of drawn) {
        if (d.properties.layer !== "icons") {
          expect(d.properties.opacity).toBe(f.opacity ?? MAP_FEATURE_OPACITY_DEFAULT);
        }
        expect(d.properties.layer === "raisedAreas").toBe(
          isRaised(f) && d.geometry.type === "Polygon",
        );
      }
    }
  });
});
