import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  closeRing,
  EventMap,
  fixtureMaps,
  mapBoundsSchema,
  mapBoundsSize,
  mapGeometrySchema,
  roundCoordinate,
  roundGeometry,
  type MapPosition,
} from "../src/index.ts";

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
});
