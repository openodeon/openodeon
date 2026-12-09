import { describe, expect, it } from "vitest";
import { mapCameraView, mapFeatureBounds, type MapFeatureCollection } from "../src/index.ts";

const collection = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [4.5, 51.9] },
      properties: { id: "a", layer: "icons", position: 0, minZoom: 0 },
    },
    {
      type: "Feature",
      geometry: {
        type: "LineString",
        coordinates: [
          [4.4, 51.8],
          [4.6, 52],
        ],
      },
      properties: { id: "b", layer: "paths", position: 1, minZoom: 0 },
    },
  ],
} as MapFeatureCollection;

describe("mapFeatureBounds", () => {
  it("frames every feature, or those of one id", () => {
    expect(mapFeatureBounds(collection)).toEqual([
      [4.4, 51.8],
      [4.6, 52],
    ]);
    expect(mapFeatureBounds(collection, "a")).toEqual([
      [4.5, 51.9],
      [4.5, 51.9],
    ]);
    expect(mapFeatureBounds(collection, "c")).toBeNull();
  });
});

describe("mapCameraView", () => {
  it("is the box a straight-down viewport shows", () => {
    // At zoom 0 a 512 px viewport is the whole world's width.
    const world = mapCameraView({ center: [0, 0], zoom: 0 }, { width: 512, height: 512 });
    expect(world.west).toBe(-180);
    expect(world.east).toBe(180);
    expect(world.north).toBeCloseTo(85.0511288, 6);
    // One zoom further shows half as far on each side.
    const at = { width: 1024, height: 512 };
    const v = mapCameraView({ center: [6.1356, 45.9018], zoom: 17 }, at);
    const w = mapCameraView({ center: [6.1356, 45.9018], zoom: 18 }, at);
    expect((v.east - v.west) / (w.east - w.west)).toBeCloseTo(2, 4);
    expect((v.east + v.west) / 2).toBeCloseTo(6.1356, 6);
    // 1024 px at zoom 17 is 2^-17 of the world's 360°, twice over.
    expect(v.east - v.west).toBeCloseTo((360 * 1024) / (512 * 2 ** 17), 6);
  });

  it("holds the whole turned viewport", () => {
    const at = { width: 1000, height: 200 };
    const flat = mapCameraView({ center: [6, 46], zoom: 17 }, at);
    const turned = mapCameraView({ center: [6, 46], zoom: 17, bearing: 90 }, at);
    const wide = (b: typeof flat) => b.east - b.west;
    const tall = (b: typeof flat) => b.north - b.south;
    // A quarter turn swaps what is wide and what is tall, on the ground.
    expect(wide(turned) / wide(flat)).toBeCloseTo(0.2, 2);
    expect(tall(turned) / tall(flat)).toBeCloseTo(5, 1);
  });
});
