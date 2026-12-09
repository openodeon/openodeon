/**
 * The map editor's geometry, pure and without the renderer, so the store,
 * the canvas and the tests share it:
 *
 * - The schema's limits on a shape (`geometryProblem`): 3 to 500 ring points, 2 to 500 line points,
 *   a closed ring (`closeRing`), coordinates rounded to 7 decimals (`roundGeometry`).
 * - Snapping a pointer to the vertices and edges of the other shapes, in screen pixels.
 * - Moving a shape, nudging a point by pixels, and the frame of a set of positions.
 * - An overlay's four corners: placed at a width in metres, moved, rotated and scaled as a whole,
 *   and aligned from two pairs of points (a similarity transform, in Web Mercator, which keeps
 *   angles, so a plan keeps its shape on the ground).
 */
import {
  closeRing,
  MAP_LINE_POINTS_MAX,
  MAP_LINE_POINTS_MIN,
  MAP_POLYGON_POINTS_MAX,
  MAP_POLYGON_POINTS_MIN,
  mapBoundsSize,
  roundCoordinate,
  roundGeometry,
  type MapBounds,
  type MapGeometry,
  type MapPosition,
} from "@openodeon/schema";

export type Pixel = { x: number; y: number };
export type Project = (p: MapPosition) => Pixel;
export type Unproject = (p: Pixel) => MapPosition;

// Limits

export type GeometryProblem =
  | { code: "too_few_points"; min: number }
  | { code: "too_many_points"; max: number }
  | { code: "out_of_range" };

/** The points of a ring without the closing one, whether it is closed or not. */
export function openRing(ring: readonly (readonly number[])[]): MapPosition[] {
  const pts = ring.map((p): MapPosition => [p[0]!, p[1]!]);
  const first = pts[0];
  const last = pts.at(-1);
  if (pts.length > 1 && first && last && first[0] === last[0] && first[1] === last[1]) pts.pop();
  return pts;
}

/** How many points a shape has, as the limits count them (a ring without its closing point). */
export function pointCount(g: MapGeometry): number {
  switch (g.type) {
    case "Point":
      return 1;
    case "LineString":
      return g.coordinates.length;
    case "Polygon":
      return openRing(g.coordinates[0] ?? []).length;
  }
}

/** Why a shape cannot be saved, by the schema's limits, or null. */
export function geometryProblem(g: MapGeometry): GeometryProblem | null {
  const all =
    g.type === "Point"
      ? [g.coordinates]
      : g.type === "LineString"
        ? g.coordinates
        : (g.coordinates[0] ?? []);
  if (all.some(([lng, lat]) => !(Math.abs(lng!) <= 180 && Math.abs(lat!) <= 90)))
    return { code: "out_of_range" };
  const n = pointCount(g);
  if (g.type === "LineString") {
    if (n < MAP_LINE_POINTS_MIN) return { code: "too_few_points", min: MAP_LINE_POINTS_MIN };
    if (n > MAP_LINE_POINTS_MAX) return { code: "too_many_points", max: MAP_LINE_POINTS_MAX };
  }
  if (g.type === "Polygon") {
    if (n < MAP_POLYGON_POINTS_MIN) return { code: "too_few_points", min: MAP_POLYGON_POINTS_MIN };
    if (n > MAP_POLYGON_POINTS_MAX) return { code: "too_many_points", max: MAP_POLYGON_POINTS_MAX };
  }
  return null;
}

/** A shape as the API stores it: rounded, its ring closed, one ring only. */
export function storedGeometry(g: MapGeometry): MapGeometry {
  if (g.type === "Polygon") {
    return roundGeometry({ type: "Polygon", coordinates: [closeRing(g.coordinates[0] ?? [])] });
  }
  return roundGeometry(g);
}

export const roundPosition = (p: readonly number[]): MapPosition => [
  roundCoordinate(p[0]!),
  roundCoordinate(p[1]!),
];

// Snapping

/** How close, in pixels, a pointer must come to a vertex to snap to it. */
export const SNAP_VERTEX_PX = 10;
/** How close, in pixels, a pointer must come to an edge to snap onto it. */
export const SNAP_EDGE_PX = 7;

/** The vertices and segments a shape offers to snap to. */
function partsOf(g: MapGeometry): {
  vertices: MapPosition[];
  segments: [MapPosition, MapPosition][];
} {
  if (g.type === "Point") return { vertices: [g.coordinates as MapPosition], segments: [] };
  const line =
    g.type === "LineString"
      ? g.coordinates.map((p): MapPosition => [p[0]!, p[1]!])
      : closeRing(g.coordinates[0] ?? []);
  const segments: [MapPosition, MapPosition][] = [];
  for (let i = 1; i < line.length; i++) segments.push([line[i - 1]!, line[i]!]);
  const vertices = g.type === "Polygon" ? openRing(line) : line;
  return { vertices, segments };
}

const dist = (a: Pixel, b: Pixel) => Math.hypot(a.x - b.x, a.y - b.y);

/** The point of segment `a`–`b` closest to `p`, with its parameter along the segment. */
function closestOnSegment(p: Pixel, a: Pixel, b: Pixel): { point: Pixel; t: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len));
  return { point: { x: a.x + t * dx, y: a.y + t * dy }, t };
}

/**
 * Where a pointer at `at` (pixels) snaps among `shapes`: the nearest vertex within
 * `SNAP_VERTEX_PX`, else the nearest point of an edge within `SNAP_EDGE_PX` (interpolated between
 * its two ends, so it lies on the edge as the map draws it), else nothing.
 */
export function snapPosition(
  at: Pixel,
  shapes: readonly MapGeometry[],
  project: Project,
  unproject: Unproject,
): MapPosition | undefined {
  let vertex: { d: number; p: MapPosition } | undefined;
  let edge: { d: number; p: MapPosition } | undefined;
  for (const g of shapes) {
    const { vertices, segments } = partsOf(g);
    for (const v of vertices) {
      const d = dist(at, project(v));
      if (d <= SNAP_VERTEX_PX && (!vertex || d < vertex.d)) vertex = { d, p: v };
    }
    if (vertex) continue;
    for (const [a, b] of segments) {
      const pa = project(a);
      const pb = project(b);
      const { point, t } = closestOnSegment(at, pa, pb);
      const d = dist(at, point);
      if (d <= SNAP_EDGE_PX && (!edge || d < edge.d)) {
        edge = { d, p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] };
      }
    }
  }
  if (vertex) return roundPosition(vertex.p);
  return edge ? roundPosition(unproject(project(edge.p))) : undefined;
}

// Moving

/** A position moved by `dx`, `dy` screen pixels. */
export function nudge(
  p: MapPosition,
  dx: number,
  dy: number,
  project: Project,
  unproject: Unproject,
): MapPosition {
  const px = project(p);
  return roundPosition(unproject({ x: px.x + dx, y: px.y + dy }));
}

/** The positions of a shape. */
export function positionsOf(g: MapGeometry): MapPosition[] {
  if (g.type === "Point") return [[g.coordinates[0]!, g.coordinates[1]!]];
  if (g.type === "LineString") return g.coordinates.map((p) => [p[0]!, p[1]!]);
  return openRing(g.coordinates[0] ?? []);
}

/** The smallest bounds holding every position, or null for none. */
export function frameOf(positions: readonly MapPosition[]): MapBounds | null {
  if (!positions.length) return null;
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const [lng, lat] of positions) {
    west = Math.min(west, lng);
    east = Math.max(east, lng);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  return { west, south, east, north };
}

/** The size of bounds in kilometres, and whether a side passes the schema's 20 km. */
export function boundsSizeKm(b: MapBounds): { width: number; height: number; tooLarge: boolean } {
  const { width, height } = mapBoundsSize(b);
  return {
    width: width / 1000,
    height: height / 1000,
    tooLarge: width > 20_000 || height > 20_000,
  };
}

/**
 * Coordinates a person pasted: `lat, lng` as maps apps copy them (`45.9018, 6.1356`), with or
 * without a comma, degrees with N/S/E/W. Null when it reads as nothing sensible.
 */
export function parseCoordinates(text: string): MapPosition | null {
  const parts = text
    .trim()
    .replace(/°/g, " ")
    .split(/[\s,;]+/)
    .filter(Boolean);
  const nums: number[] = [];
  for (const part of parts) {
    const m = /^([+-]?\d+(?:\.\d+)?)([NSEWnsew])?$/.exec(part);
    if (m) {
      const v = Number(m[1]);
      nums.push(m[2] && /[SWsw]/.test(m[2]) ? -v : v);
    } else if (/^[NSEWnsew]$/.test(part) && nums.length) {
      if (/[SWsw]/.test(part)) nums[nums.length - 1] = -nums[nums.length - 1]!;
    } else return null;
  }
  if (nums.length !== 2) return null;
  const [lat, lng] = nums as [number, number];
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return roundPosition([lng, lat]);
}

// Web Mercator, for overlays: a similarity there keeps a plan's angles on the ground.

const R = 6_378_137;
type XY = [x: number, y: number];

export function toMercator([lng, lat]: readonly number[]): XY {
  const phi = (Math.max(-85.0511, Math.min(85.0511, lat!)) * Math.PI) / 180;
  return [(lng! * Math.PI * R) / 180, R * Math.log(Math.tan(Math.PI / 4 + phi / 2))];
}

export function fromMercator([x, y]: readonly number[]): MapPosition {
  return [
    (x! / R) * (180 / Math.PI),
    (2 * Math.atan(Math.exp(y! / R)) - Math.PI / 2) * (180 / Math.PI),
  ];
}

/** Metres on the ground per Mercator metre at a latitude. */
const groundScale = (lat: number) => Math.cos((lat * Math.PI) / 180);

/** An overlay's corners: top-left, top-right, bottom-right, bottom-left. */
export type Corners = [MapPosition, MapPosition, MapPosition, MapPosition];

const roundCorners = (c: XY[]): Corners => c.map((p) => roundPosition(fromMercator(p))) as Corners;

/**
 * Where an image is put first ("placed at the venue's coordinates at a width the
 * organizer gives in metres"): centred on `center`, `widthM` metres wide, north up, its height
 * from its proportions (`aspect`, width over height).
 */
export function initialCorners(center: MapPosition, widthM: number, aspect: number): Corners {
  const [cx, cy] = toMercator(center);
  const w = widthM / groundScale(center[1]) / 2;
  const h = w / (aspect > 0 ? aspect : 1);
  return roundCorners([
    [cx - w, cy + h],
    [cx + w, cy + h],
    [cx + w, cy - h],
    [cx - w, cy - h],
  ]);
}

const mercCorners = (c: readonly (readonly number[])[]): XY[] => c.map(toMercator);

/** The centre of an overlay: the mean of its corners. */
export function cornersCenter(c: readonly (readonly number[])[]): MapPosition {
  const m = mercCorners(c);
  return fromMercator([m.reduce((s, p) => s + p[0], 0) / 4, m.reduce((s, p) => s + p[1], 0) / 4]);
}

/** Corners moved so their centre is `to`. */
export function moveCorners(c: readonly (readonly number[])[], to: MapPosition): Corners {
  const [fx, fy] = toMercator(cornersCenter(c));
  const [tx, ty] = toMercator(to);
  return roundCorners(mercCorners(c).map(([x, y]) => [x + tx - fx, y + ty - fy]));
}

/**
 * Corners turned by `angle` radians (counter-clockwise on the map) and scaled by `scale` around
 * their centre: the handle that rotates and resizes a plan as a whole.
 */
export function rotateScaleCorners(
  c: readonly (readonly number[])[],
  angle: number,
  scale: number,
): Corners {
  const [ox, oy] = toMercator(cornersCenter(c));
  const cos = Math.cos(angle) * scale;
  const sin = Math.sin(angle) * scale;
  return roundCorners(
    mercCorners(c).map(([x, y]) => {
      const dx = x - ox;
      const dy = y - oy;
      return [ox + dx * cos - dy * sin, oy + dx * sin + dy * cos];
    }),
  );
}

/**
 * The rotation and scale that take the handle at `from` to `to`, around the corners' centre:
 * what dragging the rotate handle does.
 */
export function rotationBetween(
  c: readonly (readonly number[])[],
  from: MapPosition,
  to: MapPosition,
): { angle: number; scale: number } {
  const [ox, oy] = toMercator(cornersCenter(c));
  const [ax, ay] = toMercator(from);
  const [bx, by] = toMercator(to);
  const a = Math.atan2(ay - oy, ax - ox);
  const b = Math.atan2(by - oy, bx - ox);
  const da = Math.hypot(ax - ox, ay - oy);
  const db = Math.hypot(bx - ox, by - oy);
  return { angle: b - a, scale: da > 0 ? db / da : 1 };
}

/**
 * The point of the image (`u` across, `v` down, 0 to 1) under a position of the map, for corners
 * as they are now: the inverse of the projective map from the unit square to the four corners.
 */
export function imagePointAt(c: readonly (readonly number[])[], p: MapPosition): [number, number] {
  const h = homography(mercCorners(c));
  const inv = invert3(h);
  const [x, y] = toMercator(p);
  const u = inv[0] * x + inv[1] * y + inv[2];
  const v = inv[3] * x + inv[4] * y + inv[5];
  const w = inv[6] * x + inv[7] * y + inv[8];
  return [u / w, v / w];
}

/** The position of the map under a point of the image, for corners as they are now. */
export function mapPointAt(
  c: readonly (readonly number[])[],
  [u, v]: [number, number],
): MapPosition {
  const h = homography(mercCorners(c));
  const w = h[6] * u + h[7] * v + h[8];
  return fromMercator([(h[0] * u + h[1] * v + h[2]) / w, (h[3] * u + h[4] * v + h[5]) / w]);
}

/**
 * Corners aligned from two pairs: the image's points `image[i]` (`u`, `v` of an image `aspect`
 * wide over high) go to the map's `map[i]`. A similarity (move, turn, uniform scale) is fixed by
 * two pairs; the plan keeps its proportions. Null when the two image points, or the two map
 * points, are the same.
 */
export function alignCorners(
  image: readonly [[number, number], [number, number]],
  map: readonly [MapPosition, MapPosition],
  aspect: number,
): Corners | null {
  // Image points in units of its height, so a step across and a step down measure the same.
  const k = aspect > 0 ? aspect : 1;
  const p1: XY = [image[0][0] * k, -image[0][1]];
  const p2: XY = [image[1][0] * k, -image[1][1]];
  const q1 = toMercator(map[0]);
  const q2 = toMercator(map[1]);
  const dp: XY = [p2[0] - p1[0], p2[1] - p1[1]];
  const dq: XY = [q2[0] - q1[0], q2[1] - q1[1]];
  const den = dp[0] * dp[0] + dp[1] * dp[1];
  if (den < 1e-12 || Math.hypot(dq[0], dq[1]) < 1e-6) return null;
  // a = dq / dp, as complex numbers.
  const ar = (dq[0] * dp[0] + dq[1] * dp[1]) / den;
  const ai = (dq[1] * dp[0] - dq[0] * dp[1]) / den;
  const apply = ([x, y]: XY): XY => [
    q1[0] + ar * (x - p1[0]) - ai * (y - p1[1]),
    q1[1] + ai * (x - p1[0]) + ar * (y - p1[1]),
  ];
  return roundCorners([apply([0, 0]), apply([k, 0]), apply([k, -1]), apply([0, -1])]);
}

/** The width on the ground of an overlay's top edge, in metres. */
export function cornersWidthM(c: readonly (readonly number[])[]): number {
  const [tl, tr] = mercCorners(c);
  const mid = cornersCenter(c);
  return Math.hypot(tr![0] - tl![0], tr![1] - tl![1]) * groundScale(mid[1]);
}

/** The 3×3 matrix (row-major) taking the unit square's corners to `q` (tl, tr, br, bl). */
type Mat3 = [number, number, number, number, number, number, number, number, number];

function homography(q: XY[]): Mat3 {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q as [XY, XY, XY, XY];
  // Heckbert's square-to-quad: (0,0)→q0, (1,0)→q1, (1,1)→q2, (0,1)→q3.
  const dx1 = x1 - x2;
  const dx2 = x3 - x2;
  const dy1 = y1 - y2;
  const dy2 = y3 - y2;
  const sx = x0 - x1 + x2 - x3;
  const sy = y0 - y1 + y2 - y3;
  let g = 0;
  let h = 0;
  if (Math.abs(sx) > 1e-9 || Math.abs(sy) > 1e-9) {
    const den = dx1 * dy2 - dx2 * dy1;
    g = (sx * dy2 - dx2 * sy) / den;
    h = (dx1 * sy - sx * dy1) / den;
  }
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1];
}

function invert3(m: Mat3): Mat3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [
    A / det,
    -(b * i - c * h) / det,
    (b * f - c * e) / det,
    B / det,
    (a * i - c * g) / det,
    -(a * f - c * d) / det,
    C / det,
    -(a * h - b * g) / det,
    (a * e - b * d) / det,
  ];
}
