/**
 * Where an area's icon and label sit. Plain arithmetic on `[longitude, latitude]` as planar
 * coordinates (a map is at most 20 km across), so every client computes the same point:
 *
 * 1. The ring's area centroid (the shoelace formula, relative to its first point). A ring of zero
 *    area takes the mean of its points, the closing one left out.
 * 2. If the centroid is inside the ring (even-odd rule), that is the point.
 * 3. Otherwise (a concave ring, an L or a C), the middle of the widest stretch inside the ring along
 *    the centroid's latitude. Edges are crossed half-open (`a.lat <= lat` differs from
 *    `b.lat <= lat`); the first widest stretch, from the west, wins a tie.
 *
 * The result is rounded as stored coordinates are (`roundCoordinate`).
 *
 * The pole of inaccessibility (polylabel) sits better in odd shapes, but it is an iterative search
 * whose result depends on the order cells are visited, so ports would differ in the last digits.
 */
import { roundCoordinate, type MapPosition } from "@openodeon/schema";

function inside(ring: readonly (readonly number[])[], x: number, y: number): boolean {
  let odd = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = [ring[i]![0]!, ring[i]![1]!];
    const [xj, yj] = [ring[j]![0]!, ring[j]![1]!];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) odd = !odd;
  }
  return odd;
}

/** The label point of a closed ring (its last point repeats its first). */
export function ringLabelPoint(ring: readonly (readonly number[])[]): MapPosition {
  const points = ring.slice(0, -1);
  const [x0, y0] = [points[0]![0]!, points[0]![1]!];
  let area = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    const ax = a[0]! - x0;
    const ay = a[1]! - y0;
    const bx = b[0]! - x0;
    const by = b[1]! - y0;
    const f = ax * by - bx * ay;
    area += f;
    cx += (ax + bx) * f;
    cy += (ay + by) * f;
  }
  let x: number;
  let y: number;
  if (area === 0) {
    x = points.reduce((s, p) => s + p[0]!, 0) / points.length;
    y = points.reduce((s, p) => s + p[1]!, 0) / points.length;
  } else {
    x = x0 + cx / (3 * area);
    y = y0 + cy / (3 * area);
  }
  if (area !== 0 && !inside(points, x, y)) {
    const xs: number[] = [];
    for (let i = 0; i < points.length; i++) {
      const a = points[i]!;
      const b = points[(i + 1) % points.length]!;
      if (a[1]! <= y !== b[1]! <= y) {
        xs.push(a[0]! + ((y - a[1]!) * (b[0]! - a[0]!)) / (b[1]! - a[1]!));
      }
    }
    xs.sort((p, q) => p - q);
    let best = -1;
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const width = xs[i + 1]! - xs[i]!;
      if (width > best) {
        best = width;
        x = (xs[i]! + xs[i + 1]!) / 2;
      }
    }
  }
  return [roundCoordinate(x), roundCoordinate(y)];
}
