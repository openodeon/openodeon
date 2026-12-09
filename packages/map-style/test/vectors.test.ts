// Runs packages/schema/vectors/map.json, the cases every port of the conversion also runs.
import { readFileSync } from "node:fs";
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

describe("colors", () => {
  it.each(vectors.colors.map((c) => [c.name, c] as const))("%s", (_, c) => {
    const colors = c.surface === "site" ? siteMapColors(c.theme) : appMapColors(c.theme);
    expect(colors).toEqual(c.expected);
  });
});

describe("styles", () => {
  it.each(vectors.styles.map((c) => [c.name, c] as const))("%s", (_, c) => {
    const style = buildMapStyle(c.input);
    expect(style).toEqual(c.expected);
    expect(mapStyleName(style)).toBe(c.expectedName);
    // The name is the canonical JSON's, whatever the key order of the expected object.
    expect(canonicalJson(style)).toBe(canonicalJson(c.expected));
  });
});

describe("selection", () => {
  it.each(vectors.selection.map((c) => [String(c.selectedId), c] as const))("%s", (_, c) => {
    expect(mapSelectionFilters(c.selectedId)).toEqual(c.expected);
  });
});

describe("collections", () => {
  it.each(vectors.collections.map((c) => [c.name, c] as const))("%s", (_, c) => {
    const collection = mapFeatureCollection(c.input);
    expect(collection).toEqual(c.expected);
    expect(mapMediaIcons(collection)).toEqual(c.expectedMediaIcons);
  });
});

describe("label points", () => {
  it.each(vectors.labelPoints.map((c) => [c.name, c] as const))("%s", (_, c) => {
    expect(ringLabelPoint(c.ring)).toEqual(c.expected);
  });
});

describe("app styles", () => {
  it.each(vectors.appStyles.map((c) => [c.name, c] as const))("%s", (_, c) => {
    const before = structuredClone(c.style);
    expect(mapAppStyle(c.style, c.locations)).toEqual(c.expectedOffline);
    expect(mapAppStyle(c.style, { ...c.locations, files: null })).toEqual(c.expectedOnline);
    expect(mapAppStyleFiles(c.style, c.locations.apiBase)).toEqual(c.expectedFiles);
    // The stored style is kept by its name: rewriting never changes it.
    expect(c.style).toEqual(before);
  });
});

describe("opening views", () => {
  it.each(vectors.openingViews.map((c) => [c.name, c] as const))("%s", (_, c) => {
    expect(mapOpeningView(c.map, c.collection)).toEqual(c.expected);
  });
});

describe("min zooms", () => {
  it.each(vectors.minZooms.map((c) => [c.name, c] as const))("%s", (_, c) => {
    expect(mapMinZoom(c.bounds, { width: c.width, height: c.height })).toBeCloseTo(c.expected, 9);
  });
});
