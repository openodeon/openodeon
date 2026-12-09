import { fixtureMapFeatures, fixtureMaps } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { resourceDef } from "../src/index.ts";
import { createSchema, updateSchema } from "../src/resources/schemas.ts";
import { normalizeGeometry } from "../src/resources/maps.ts";

describe("the map's input", () => {
  const features = resourceDef("map-features");
  const maps = resourceDef("maps");

  it("rounds a geometry and closes a ring, and leaves what it cannot read to the schema", () => {
    expect(normalizeGeometry({ type: "Point", coordinates: [2.123456789, -0.00000001] })).toEqual({
      type: "Point",
      coordinates: [2.1234568, 0],
    });
    expect(
      normalizeGeometry({
        type: "Polygon",
        coordinates: [
          [
            [0, 0],
            [1, 0],
            [1, 1],
          ],
        ],
      }),
    ).toEqual({
      type: "Polygon",
      coordinates: [
        [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 0],
        ],
      ],
    });
    for (const bad of [null, "x", { type: "Circle" }, { type: "Point", coordinates: ["a", 1] }]) {
      expect(normalizeGeometry(bad)).toEqual(bad);
    }
  });

  it("validates writes after rounding, in every input schema", () => {
    const geometry = { type: "Point", coordinates: [4.83120000001, 45.7569] };
    const create = createSchema(features).parse({
      editionId: crypto.randomUUID(),
      mapId: crypto.randomUUID(),
      geometry,
    });
    expect(create.geometry).toEqual({ type: "Point", coordinates: [4.8312, 45.7569] });
    expect(updateSchema(features).parse({ geometry }).geometry).toEqual(create.geometry);
    // An optional field is still removed with null; a required one cannot be.
    expect(updateSchema(maps).parse({ bounds: null }).bounds).toBeNull();
    expect(updateSchema(features).safeParse({ geometry: null }).success).toBe(false);
    expect(updateSchema(maps).parse({ center: { latitude: 1.000000001, longitude: 2 } })).toEqual({
      center: { latitude: 1, longitude: 2 },
    });
    expect(
      updateSchema(maps).parse({ view: { west: 1.000000001, south: 1, east: 1.01, north: 1.01 } }),
    ).toEqual({ view: { west: 1, south: 1, east: 1.01, north: 1.01 } });
    // The schema still refuses what rounding cannot fix.
    expect(
      updateSchema(maps).safeParse({ bounds: { west: 1, south: 1, east: 0, north: 2 } }).success,
    ).toBe(false);
  });

  it("stores the fixtures as they are", () => {
    for (const m of fixtureMaps) {
      const { id: _id, tiles: _tiles, schemaVersion: _v, ...rest } = m;
      expect(
        createSchema(maps).safeParse({ ...rest, editionId: crypto.randomUUID() }).success,
      ).toBe(true);
    }
    for (const f of fixtureMapFeatures) {
      const { id: _id, schemaVersion: _v, ...rest } = f;
      const parsed = createSchema(features).parse({ ...rest, editionId: crypto.randomUUID() });
      expect(parsed.geometry).toEqual(f.geometry);
    }
  });
});
