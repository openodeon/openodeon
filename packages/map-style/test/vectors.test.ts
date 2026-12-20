// Runs packages/schema/vectors/map.json, the cases every port of the conversion also runs.
import { readFileSync } from "node:fs";
import { validateStyleMin } from "@maplibre/maplibre-gl-style-spec";
import { canonicalJson } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import {
  appMapColors,
  buildMapStyle,
  mapAppStyle,
  mapAppStyleFiles,
  mapFeatureCollection,
  mapMediaIcons,
  mapMinZoom,
  mapOpeningView,
  mapSelectionFilters,
  mapStyleName,
  ringLabelPoint,
  siteMapColors,
  type MapAppLocations,
  type MapAppStyleFile,
  type MapFeatureCollection,
  type MapFeatureCollectionInput,
  type MapOpeningInput,
  type MapStyleInput,
} from "../src/index.ts";

interface Vectors {
  colors: {
    name: string;
    surface: "site" | "app";
    theme: { colors: Record<string, string> };
    expected: unknown;
  }[];
  styles: { name: string; input: MapStyleInput; expected: unknown; expectedName: string }[];
  selection: { selectedId: string | null; expected: unknown }[];
  collections: {
    name: string;
    input: MapFeatureCollectionInput;
    expected: unknown;
    expectedMediaIcons: string[];
  }[];
  labelPoints: { name: string; ring: number[][]; expected: number[] }[];
  appStyles: {
    name: string;
    style: object;
    locations: MapAppLocations;
    expectedOnline: unknown;
    expectedOffline: unknown;
    expectedFiles: MapAppStyleFile[];
  }[];
  openingViews: {
    name: string;
    map: MapOpeningInput | null;
    collection: MapFeatureCollection;
    expected: unknown;
  }[];
  minZooms: {
    name: string;
    bounds: [[number, number], [number, number]];
    width: number;
    height: number;
    expected: number;
  }[];
}

const vectors = JSON.parse(
  readFileSync(new URL("../../schema/vectors/map.json", import.meta.url), "utf8"),
) as Vectors;

describe("map.json", () => {
  it("colors", () => {
    for (const c of vectors.colors) {
      const colors = c.surface === "site" ? siteMapColors(c.theme) : appMapColors(c.theme);
      expect(colors, c.name).toEqual(c.expected);
    }
  });

  it("styles, which pass MapLibre's style spec", () => {
    for (const c of vectors.styles) {
      const style = buildMapStyle(c.input);
      expect(style, c.name).toEqual(c.expected);
      expect(mapStyleName(style), c.name).toBe(c.expectedName);
      // The name is the canonical JSON's, whatever the key order of the expected object.
      expect(canonicalJson(style), c.name).toBe(canonicalJson(c.expected));
      expect(validateStyleMin(style), c.name).toEqual([]);
    }
  });

  it("selection", () => {
    for (const c of vectors.selection) {
      expect(mapSelectionFilters(c.selectedId), String(c.selectedId)).toEqual(c.expected);
    }
  });

  it("collections", () => {
    for (const c of vectors.collections) {
      const collection = mapFeatureCollection(c.input);
      expect(collection, c.name).toEqual(c.expected);
      expect(mapMediaIcons(collection), c.name).toEqual(c.expectedMediaIcons);
    }
  });

  it("label points", () => {
    for (const c of vectors.labelPoints) {
      expect(ringLabelPoint(c.ring), c.name).toEqual(c.expected);
    }
  });

  it("app styles", () => {
    for (const c of vectors.appStyles) {
      const before = structuredClone(c.style);
      expect(mapAppStyle(c.style, c.locations), c.name).toEqual(c.expectedOffline);
      expect(mapAppStyle(c.style, { ...c.locations, files: null }), c.name).toEqual(
        c.expectedOnline,
      );
      expect(mapAppStyleFiles(c.style, c.locations.apiBase), c.name).toEqual(c.expectedFiles);
      // The stored style is kept by its name: rewriting never changes it.
      expect(c.style, c.name).toEqual(before);
    }
  });

  it("opening views", () => {
    for (const c of vectors.openingViews) {
      expect(mapOpeningView(c.map, c.collection), c.name).toEqual(c.expected);
    }
  });

  it("min zooms", () => {
    for (const c of vectors.minZooms) {
      const zoom = mapMinZoom(c.bounds, { width: c.width, height: c.height });
      expect(zoom, c.name).toBeCloseTo(c.expected, 9);
    }
  });
});
