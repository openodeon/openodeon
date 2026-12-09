import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  closeRing,
  EventMap,
  feeds,
  fixtureMapFeatures,
  fixtureMaps,
  isFeedCollection,
  isRaised,
  MAP_FEATURE_OPACITY_DEFAULT,
  MAP_ICONS,
  MAP_LINE_POINTS_MAX,
  MAP_OVERLAYS_MAX,
  MAP_POLYGON_POINTS_MAX,
  mapBlock,
  mapBoundsSchema,
  mapBoundsSize,
  MapFeature,
  mapFeatureLayers,
  mapFeatureOpacity,
  mapGeometrySchema,
  placeMapIcon,
  roundCoordinate,
  roundGeometry,
  type MapPosition,
} from "../src/index.ts";

const [gate, main, path] = fixtureMapFeatures as [MapFeature, MapFeature, MapFeature];
const map = fixtureMaps[0]!;
const ok = (schema: z.ZodType, v: unknown) => schema.safeParse(v).success;

/** A closed ring of `n` distinct points around a small circle. */
const ring = (n: number): MapPosition[] =>
  closeRing(
    Array.from({ length: n }, (_, i): MapPosition => [
      roundCoordinate(4.832 + 0.001 * Math.cos((2 * Math.PI * i) / n)),
      roundCoordinate(45.758 + 0.001 * Math.sin((2 * Math.PI * i) / n)),
    ]),
  );

describe("coordinates", () => {
  it("round to 7 decimals, without -0", () => {
    expect(roundCoordinate(4.83271234567)).toBe(4.8327123);
    expect(roundCoordinate(-0.00000001)).toBe(0);
    expect(Object.is(roundCoordinate(-0.00000001), 0)).toBe(true);
    expect(roundCoordinate(45.7581)).toBe(45.7581);
  });

  it("are in range and stored rounded", () => {
    const point = (coordinates: unknown) => ({ type: "Point", coordinates });
    expect(ok(mapGeometrySchema, point([4.832, 45.758]))).toBe(true);
    expect(ok(mapGeometrySchema, point([180, -90]))).toBe(true);
    expect(ok(mapGeometrySchema, point([181, 45]))).toBe(false);
    expect(ok(mapGeometrySchema, point([4.8, 91]))).toBe(false);
    expect(ok(mapGeometrySchema, point([4.83271234567, 45.758]))).toBe(false);
    expect(ok(mapGeometrySchema, point([4.8]))).toBe(false);
    expect(ok(mapGeometrySchema, point([4.8, 45, 12]))).toBe(false);
  });

  it("roundGeometry rounds every coordinate and closes a ring", () => {
    expect(roundGeometry({ type: "Point", coordinates: [4.832000004, 45.75800006] })).toEqual({
      type: "Point",
      coordinates: [4.832, 45.7580001],
    });
    const open = {
      type: "Polygon" as const,
      coordinates: [
        [
          [4.83200001, 45.758],
          [4.833, 45.758],
          [4.833, 45.75900004],
        ],
      ],
    };
    const stored = roundGeometry(open);
    expect(stored).toEqual({
      type: "Polygon",
      coordinates: [
        [
          [4.832, 45.758],
          [4.833, 45.758],
          [4.833, 45.759],
          [4.832, 45.758],
        ],
      ],
    });
    expect(ok(mapGeometrySchema, stored)).toBe(true);
    expect(ok(mapGeometrySchema, open)).toBe(false);
    // An already closed ring is kept as it is.
    expect(closeRing(ring(3))).toEqual(ring(3));
  });
});

describe("geometry", () => {
  it("is a Point, a LineString or a Polygon, tagged by type", () => {
    for (const f of fixtureMapFeatures) expect(ok(mapGeometrySchema, f.geometry)).toBe(true);
    expect(ok(mapGeometrySchema, { type: "MultiPoint", coordinates: [[4.8, 45.7]] })).toBe(false);
    expect(ok(mapGeometrySchema, { coordinates: [4.8, 45.7] })).toBe(false);
  });

  it("a polygon is one closed ring of 3 to 500 points", () => {
    const polygon = (...rings: MapPosition[][]) => ({ type: "Polygon", coordinates: rings });
    expect(ok(mapGeometrySchema, polygon(ring(3)))).toBe(true);
    expect(ok(mapGeometrySchema, polygon(ring(MAP_POLYGON_POINTS_MAX)))).toBe(true);
    expect(ring(MAP_POLYGON_POINTS_MAX)).toHaveLength(MAP_POLYGON_POINTS_MAX + 1);
    expect(ok(mapGeometrySchema, polygon(ring(MAP_POLYGON_POINTS_MAX + 1)))).toBe(false);
    expect(ok(mapGeometrySchema, polygon(ring(2)))).toBe(false);
    expect(ok(mapGeometrySchema, polygon(ring(4).slice(0, -1)))).toBe(false);
    // No holes.
    expect(ok(mapGeometrySchema, polygon(ring(5), ring(3)))).toBe(false);
    expect(ok(mapGeometrySchema, polygon())).toBe(false);
  });

  it("a line has 2 to 500 points", () => {
    const line = (n: number) => ({
      type: "LineString",
      coordinates: Array.from({ length: n }, (_, i) => [roundCoordinate(4.8 + i * 1e-5), 45.7]),
    });
    expect(ok(mapGeometrySchema, line(2))).toBe(true);
    expect(ok(mapGeometrySchema, line(MAP_LINE_POINTS_MAX))).toBe(true);
    expect(ok(mapGeometrySchema, line(1))).toBe(false);
    expect(ok(mapGeometrySchema, line(MAP_LINE_POINTS_MAX + 1))).toBe(false);
  });
});

describe("EventMap", () => {
  const parse = (patch: Record<string, unknown>) =>
    EventMap.schema.safeParse({ ...map, ...patch }).success;

  it("bounds: west before east, south before north, at most 20 km a side", () => {
    expect(parse({ bounds: undefined })).toBe(true);
    expect(parse({ bounds: { west: 4.838, south: 45.754, east: 4.826, north: 45.762 } })).toBe(
      false,
    );
    expect(parse({ bounds: { west: 4.826, south: 45.762, east: 4.838, north: 45.754 } })).toBe(
      false,
    );
    // About 19 km by 18 km around Lyon.
    const near = { west: 4.72, south: 45.68, east: 4.96, north: 45.84 };
    expect(mapBoundsSize(near).width).toBeLessThan(20_000);
    expect(mapBoundsSize(near).height).toBeLessThan(20_000);
    expect(ok(mapBoundsSchema, near)).toBe(true);
    expect(ok(mapBoundsSchema, { ...near, east: 5 })).toBe(false);
    expect(ok(mapBoundsSchema, { ...near, north: 45.9 })).toBe(false);
    // The width is measured along the edge nearer the equator.
    const equator = { west: 10, south: -0.05, east: 10.19, north: 0.05 };
    expect(mapBoundsSize(equator).width).toBeGreaterThan(20_000);
    expect(ok(mapBoundsSchema, equator)).toBe(false);
    expect(ok(mapBoundsSchema, { ...near, west: 4.720000001 })).toBe(false);
  });

  it("camera, basemap and overlays", () => {
    expect(parse({ bearing: 360 })).toBe(false);
    expect(parse({ pitch: 86 })).toBe(false);
    expect(parse({ zoom: 23 })).toBe(false);
    expect(parse({ basemap: "satellite" })).toBe(false);
    expect(parse({ basemap: undefined })).toBe(false);
    const overlay = map.overlays![0]!;
    expect(parse({ overlays: [{ ...overlay, corners: overlay.corners.slice(0, 3) }] })).toBe(false);
    expect(parse({ overlays: [{ ...overlay, opacity: 1.5 }] })).toBe(false);
    expect(parse({ overlays: [overlay, overlay] })).toBe(false);
    const many = Array.from({ length: MAP_OVERLAYS_MAX + 1 }, (_, i) => ({
      ...overlay,
      id: `o${i}`,
    }));
    expect(parse({ overlays: many.slice(0, MAP_OVERLAYS_MAX) })).toBe(true);
    expect(parse({ overlays: many })).toBe(false);
  });

  it("tiles are read-only and their name is a sha256", () => {
    expect(parse({ tiles: undefined })).toBe(true);
    expect(parse({ tiles: { state: "building" } })).toBe(true);
    expect(parse({ tiles: { state: "ready", name: "abc" } })).toBe(false);
  });

  it("items carry the style names, which documents do not", () => {
    const item = {
      ...map,
      name: "Plan du site",
      styles: { web: "a".repeat(64), app: "b".repeat(64) },
    };
    expect(EventMap.itemSchema.safeParse(item).success).toBe(true);
    expect(EventMap.itemSchema.safeParse({ ...item, styles: { web: "x" } }).success).toBe(false);
    expect(Object.keys(EventMap.schema.shape)).not.toContain("styles");
    expect(
      feeds.maps.upsert.safeParse({ ...item, updatedAt: "2027-07-01T09:00:00Z" }).success,
    ).toBe(true);
  });
});

describe("MapFeature", () => {
  const parse = (f: MapFeature, patch: Record<string, unknown>) =>
    MapFeature.schema.safeParse({ ...f, ...patch }).success;

  it("a name only without a target", () => {
    expect(parse(path, {})).toBe(true);
    expect(parse(gate, { name: { en: "Gate" } })).toBe(false);
    expect(parse(path, { target: { entity: "place", id: gate.target!.id } })).toBe(false);
  });

  it("targets a place or a custom collection's item", () => {
    const id = gate.target!.id;
    expect(parse(gate, { target: { entity: "collection:exhibitors", id } })).toBe(true);
    expect(parse(gate, { target: { entity: "session", id } })).toBe(false);
    expect(parse(gate, { target: { entity: "collection:", id } })).toBe(false);
    expect(parse(gate, { target: { entity: "place", id: "stage-1" } })).toBe(false);
  });

  it("only an area is raised, from a base below its top", () => {
    expect(isRaised(main)).toBe(true);
    expect(isRaised({ ...main, height: 0 })).toBe(false);
    expect(isRaised({ ...main, height: undefined })).toBe(false);
    expect(isRaised(gate)).toBe(false);
    expect(parse(gate, { height: 3 })).toBe(false);
    expect(parse(path, { base: 1 })).toBe(false);
    expect(parse(main, { base: 12 })).toBe(false);
    expect(parse(main, { base: 0, height: undefined })).toBe(true);
    expect(parse(main, { height: -1 })).toBe(false);
  });

  it("layers, opacity, size and icons", () => {
    expect(mapFeatureLayers(gate)).toEqual(["icons"]);
    expect(mapFeatureLayers(path)).toEqual(["paths"]);
    expect(mapFeatureLayers(main)).toEqual(["raisedAreas", "icons"]);
    expect(mapFeatureLayers({ ...main, height: undefined })).toEqual(["areas", "icons"]);
    expect(mapFeatureOpacity(gate)).toBe(MAP_FEATURE_OPACITY_DEFAULT);
    expect(mapFeatureOpacity(main)).toBe(0.8);
    expect(parse(gate, { opacity: 1.2 })).toBe(false);
    expect(parse(gate, { size: "xl" })).toBe(false);
    expect(parse(gate, { icon: "unicorn" })).toBe(false);
    expect(parse(gate, { color: "red" })).toBe(false);
  });

  it("every place kind has a default icon of the set", () => {
    expect(placeMapIcon("stage")).toBe("stage");
    expect(placeMapIcon("hangar")).toBe("pin");
    expect(new Set(MAP_ICONS).size).toBe(MAP_ICONS.length);
  });

  it("items flatten the name", () => {
    const item = { ...path, name: "Promenade du fleuve", updatedAt: "2027-07-01T09:00:00Z" };
    expect(feeds["map-features"].upsert.safeParse(item).success).toBe(true);
    expect(feeds["map-features"].response.shape.collection.safeParse("map-features").success).toBe(
      true,
    );
    expect(isFeedCollection("maps") && isFeedCollection("map-features")).toBe(true);
  });
});

describe("map@1", () => {
  it("a fixture names the fixture map", () => {
    expect(mapBlock.fixtures.some((f) => f.block.props.mapId === map.id)).toBe(true);
  });
});
