/**
 * The map editor's geometry: limits, snapping in pixels, pasted coordinates, and an overlay's
 * corners placed, turned and aligned from two pairs of points.
 */
import { describe, expect, it } from "vitest";
import {
  alignCorners,
  boundsSizeKm,
  cornersCenter,
  cornersWidthM,
  geometryProblem,
  imagePointAt,
  initialCorners,
  mapPointAt,
  nudge,
  parseCoordinates,
  rotateScaleCorners,
  rotationBetween,
  snapPosition,
  storedGeometry,
  type Pixel,
} from "../../src/map/geometry.ts";
import type { MapPosition } from "@openodeon/schema";

// A flat projection for tests: 1e-5 degree is one pixel.
const project = ([lng, lat]: MapPosition): Pixel => ({ x: lng * 1e5, y: -lat * 1e5 });
const unproject = ({ x, y }: Pixel): MapPosition => [x / 1e5, -y / 1e5];

const close = (a: readonly number[], b: readonly number[], digits = 6) => {
  expect(a[0]).toBeCloseTo(b[0]!, digits);
  expect(a[1]).toBeCloseTo(b[1]!, digits);
};

describe("limits", () => {
  it("counts a ring's points without its closing point", () => {
    const ring = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 0],
    ];
    expect(geometryProblem({ type: "Polygon", coordinates: [ring] })).toBeNull();
    expect(geometryProblem({ type: "Polygon", coordinates: [ring.slice(0, 2)] })).toEqual({
      code: "too_few_points",
      min: 3,
    });
    expect(geometryProblem({ type: "LineString", coordinates: [[0, 0]] })).toMatchObject({
      code: "too_few_points",
      min: 2,
    });
    expect(geometryProblem({ type: "Point", coordinates: [200, 0] })).toEqual({
      code: "out_of_range",
    });
  });

  it("closes an open ring and rounds to 7 decimals", () => {
    const g = storedGeometry({
      type: "Polygon",
      coordinates: [
        [
          [1.123456789, 2],
          [3, 4],
          [5, 6.000000001],
        ],
      ],
    });
    expect(g.coordinates).toEqual([
      [
        [1.1234568, 2],
        [3, 4],
        [5, 6],
        [1.1234568, 2],
      ],
    ]);
  });
});

describe("snapping", () => {
  const area = {
    type: "Polygon" as const,
    coordinates: [
      [
        [1, 1],
        [1.001, 1],
        [1.001, 1.001],
        [1, 1.001],
        [1, 1],
      ],
    ],
  };

  it("snaps to the nearest vertex first", () => {
    const at = project([1.001 + 5e-5, 1]);
    expect(snapPosition(at, [area], project, unproject)).toEqual([1.001, 1]);
  });

  it("snaps onto an edge between its vertices", () => {
    const at = project([1.0005, 1 + 4e-5]);
    expect(snapPosition(at, [area], project, unproject)).toEqual([1.0005, 1]);
  });

  it("leaves a pointer far from every shape where it is", () => {
    expect(snapPosition(project([1.0005, 1.0005]), [area], project, unproject)).toBeUndefined();
  });

  it("nudges a point by pixels", () => {
    expect(nudge([1, 1], 10, 0, project, unproject)).toEqual([1.0001, 1]);
  });
});

describe("pasted coordinates", () => {
  it("reads latitude first, as maps apps copy them", () => {
    expect(parseCoordinates("45.9018, 6.1356")).toEqual([6.1356, 45.9018]);
    expect(parseCoordinates("45.9018 6.1356")).toEqual([6.1356, 45.9018]);
    expect(parseCoordinates("33.86°S 151.21°E")).toEqual([151.21, -33.86]);
    expect(parseCoordinates("somewhere")).toBeNull();
    expect(parseCoordinates("95, 10")).toBeNull();
  });
});

describe("bounds", () => {
  it("measures bounds in kilometres against the 20 km limit", () => {
    const small = boundsSizeKm({ west: 6.128, south: 45.897, east: 6.143, north: 45.906 });
    expect(small.width).toBeGreaterThan(1);
    expect(small.width).toBeLessThan(1.3);
    expect(small.tooLarge).toBe(false);
    expect(boundsSizeKm({ west: 6, south: 45, east: 6.5, north: 45.1 }).tooLarge).toBe(true);
  });
});

describe("overlays", () => {
  const center: MapPosition = [6.1356, 45.9018];

  it("places an image at a width in metres, north up, centred", () => {
    const c = initialCorners(center, 300, 2);
    expect(cornersWidthM(c)).toBeCloseTo(300, -0.5);
    close(cornersCenter(c), center, 6);
    expect(c[0][1]).toBe(c[1][1]);
    expect(c[0][0]).toBe(c[3][0]);
  });

  it("finds the image point under a map position and back", () => {
    const c = rotateScaleCorners(initialCorners(center, 300, 1.5), 0.3, 1.2);
    const p = mapPointAt(c, [0.25, 0.75]);
    const [u, v] = imagePointAt(c, p);
    expect(u).toBeCloseTo(0.25, 5);
    expect(v).toBeCloseTo(0.75, 5);
  });

  it("aligns a plan from two pairs of points: they land where they were matched", () => {
    const aspect = 1.6;
    const a: MapPosition = [6.134, 45.9025];
    const b: MapPosition = [6.137, 45.9008];
    const c = alignCorners(
      [
        [0.1, 0.2],
        [0.8, 0.9],
      ],
      [a, b],
      aspect,
    )!;
    close(mapPointAt(c, [0.1, 0.2]), a, 6);
    close(mapPointAt(c, [0.8, 0.9]), b, 6);
    // A similarity keeps the plan's proportions.
    const [tl, tr, , bl] = c;
    const w = Math.hypot(tr[0] - tl[0], (tr[1] - tl[1]) / Math.cos((45.9 * Math.PI) / 180));
    const h = Math.hypot(bl[0] - tl[0], (bl[1] - tl[1]) / Math.cos((45.9 * Math.PI) / 180));
    expect(w / h).toBeCloseTo(aspect, 1);
  });

  it("refuses an alignment from one point twice", () => {
    expect(
      alignCorners(
        [
          [0.5, 0.5],
          [0.5, 0.5],
        ],
        [center, [6.14, 45.9]],
        1,
      ),
    ).toBeNull();
  });

  it("turns and scales the whole plan from the handle's drag", () => {
    const c = initialCorners(center, 200, 1);
    const from = c[1];
    const r = rotateScaleCorners(c, Math.PI / 2, 2);
    const { angle, scale } = rotationBetween(c, from, r[1]);
    expect(angle).toBeCloseTo(Math.PI / 2, 4);
    expect(scale).toBeCloseTo(2, 4);
  });
});
