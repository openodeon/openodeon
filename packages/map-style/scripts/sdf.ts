/**
 * Signed distance fields computed from vector outlines, for the sprite and the glyphs. Distances
 * are exact to the outline (curves flattened finely), not estimated from a rasterized bitmap, so
 * the output depends on the source alone.
 *
 * Encoding (MapLibre's, as `node-fontnik` and TinySDF write it): a byte of `255 - 255 * (d / 8 +
 * 0.25)`, `d` the distance in pixels, positive outside. The edge is 192, 2 px inside saturates at
 * 255 and 6 px outside reaches 0, which is as far as a halo can reach.
 */

export type Point = [x: number, y: number];
/** An outline as straight segments: each polyline is open unless its last point repeats its first. */
export type Polyline = Point[];

export const SDF_RADIUS = 8;
export const SDF_CUTOFF = 0.25;

export function encodeDistance(d: number): number {
  const v = Math.round(255 - 255 * (d / SDF_RADIUS + SDF_CUTOFF));
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

/** Distance from `p` to the segment `a`–`b`. */
function segmentDistance(p: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  let t = len === 0 ? 0 : ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const x = a[0] + t * dx - p[0];
  const y = a[1] + t * dy - p[1];
  return Math.sqrt(x * x + y * y);
}

/** Distance from `p` to the nearest segment of `lines`. */
export function outlineDistance(p: Point, lines: readonly Polyline[]): number {
  let best = Infinity;
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const d = segmentDistance(p, line[i - 1]!, line[i]!);
      if (d < best) best = d;
    }
  }
  return best;
}

/** Whether `p` is inside closed `rings` by the non-zero winding rule (TrueType's and CFF's). */
export function insideNonZero(p: Point, rings: readonly Polyline[]): boolean {
  let winding = 0;
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      if (a[1] <= p[1]) {
        if (b[1] > p[1] && cross(a, b, p) > 0) winding++;
      } else if (b[1] <= p[1] && cross(a, b, p) < 0) winding--;
    }
  }
  return winding !== 0;
}

const cross = (a: Point, b: Point, p: Point) =>
  (b[0] - a[0]) * (p[1] - a[1]) - (p[0] - a[0]) * (b[1] - a[1]);

// Curves

const STEPS = 16;

export function quadratic(from: Point, c: Point, to: Point, out: Point[]): void {
  for (let i = 1; i <= STEPS; i++) {
    const t = i / STEPS;
    const u = 1 - t;
    out.push([
      u * u * from[0] + 2 * u * t * c[0] + t * t * to[0],
      u * u * from[1] + 2 * u * t * c[1] + t * t * to[1],
    ]);
  }
}

export function cubic(from: Point, c1: Point, c2: Point, to: Point, out: Point[]): void {
  for (let i = 1; i <= STEPS; i++) {
    const t = i / STEPS;
    const u = 1 - t;
    out.push([
      u * u * u * from[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * to[0],
      u * u * u * from[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * to[1],
    ]);
  }
}

/** An SVG elliptical arc (endpoint form, SVG 1.1 appendix F.6) appended as points to `out`. */
function arc(
  from: Point,
  rx: number,
  ry: number,
  rotation: number,
  large: boolean,
  sweep: boolean,
  to: Point,
  out: Point[],
): void {
  if (rx === 0 || ry === 0 || (from[0] === to[0] && from[1] === to[1])) {
    out.push(to);
    return;
  }
  rx = Math.abs(rx);
  ry = Math.abs(ry);
  const phi = (rotation * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (from[0] - to[0]) / 2;
  const dy = (from[1] - to[1]) / 2;
  const x1 = cos * dx + sin * dy;
  const y1 = -sin * dx + cos * dy;
  const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lambda > 1) {
    rx *= Math.sqrt(lambda);
    ry *= Math.sqrt(lambda);
  }
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, num / den));
  const cx1 = (k * rx * y1) / ry;
  const cy1 = (-k * ry * x1) / rx;
  const cx = cos * cx1 - sin * cy1 + (from[0] + to[0]) / 2;
  const cy = sin * cx1 + cos * cy1 + (from[1] + to[1]) / 2;
  const angle = (ux: number, uy: number, vx: number, vy: number) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const theta = angle(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
  let delta = angle((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry);
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  if (sweep && delta < 0) delta += 2 * Math.PI;
  const steps = Math.max(4, Math.ceil((Math.abs(delta) / (Math.PI / 2)) * STEPS));
  for (let i = 1; i <= steps; i++) {
    const t = theta + (delta * i) / steps;
    const ex = rx * Math.cos(t);
    const ey = ry * Math.sin(t);
    out.push(i === steps ? [to[0], to[1]] : [cos * ex - sin * ey + cx, sin * ex + cos * ey + cy]);
  }
}

/** A circle as a closed polyline. */
export function circle(cx: number, cy: number, r: number): Polyline {
  const n = Math.max(32, Math.ceil(r * 16));
  const out: Polyline = [];
  for (let i = 0; i <= n; i++) {
    const t = (2 * Math.PI * i) / n;
    out.push(i === n ? out[0]! : [cx + r * Math.cos(t), cy + r * Math.sin(t)]);
  }
  return out;
}

/** An SVG path's `d` as polylines: every command of SVG 1.1, absolute and relative. */
export function svgPath(d: string): Polyline[] {
  const tokens = d.match(/[MmLlHhVvCcSsQqTtAaZz]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) ?? [];
  const lines: Polyline[] = [];
  let i = 0;
  let cmd = "";
  let cur: Point = [0, 0];
  let start: Point = [0, 0];
  let line: Polyline | null = null;
  let lastControl: Point | null = null;
  let lastQuad: Point | null = null;
  const num = () => Number(tokens[i++]);
  // Arc flags may be written without separators ("a1 1 0 01 1 1"), a digit each.
  const flag = () => {
    const t = tokens[i]!;
    if (t.length > 1 && (t[0] === "0" || t[0] === "1")) {
      tokens[i] = t.slice(1);
      return t[0] === "1";
    }
    i++;
    return t === "1";
  };
  const point = (rel: boolean): Point => {
    const x = num();
    const y = num();
    return rel ? [cur[0] + x, cur[1] + y] : [x, y];
  };
  while (i < tokens.length) {
    if (/[A-Za-z]/.test(tokens[i]!)) cmd = tokens[i++]!;
    else if (cmd === "M") cmd = "L";
    else if (cmd === "m") cmd = "l";
    const rel = cmd === cmd.toLowerCase();
    const c = cmd.toUpperCase();
    let control: Point | null = null;
    let quad: Point | null = null;
    switch (c) {
      case "M": {
        cur = point(rel);
        start = cur;
        line = [cur];
        lines.push(line);
        break;
      }
      case "L":
      case "H":
      case "V": {
        const next: Point =
          c === "L"
            ? point(rel)
            : c === "H"
              ? [rel ? cur[0] + num() : num(), cur[1]]
              : [cur[0], rel ? cur[1] + num() : num()];
        line!.push(next);
        cur = next;
        break;
      }
      case "C":
      case "S": {
        const c1: Point =
          c === "C"
            ? point(rel)
            : lastControl
              ? [2 * cur[0] - lastControl[0], 2 * cur[1] - lastControl[1]]
              : cur;
        const c2 = point(rel);
        const to = point(rel);
        cubic(cur, c1, c2, to, line!);
        control = c2;
        cur = to;
        break;
      }
      case "Q":
      case "T": {
        const q: Point =
          c === "Q"
            ? point(rel)
            : lastQuad
              ? [2 * cur[0] - lastQuad[0], 2 * cur[1] - lastQuad[1]]
              : cur;
        const to = point(rel);
        quadratic(cur, q, to, line!);
        quad = q;
        cur = to;
        break;
      }
      case "A": {
        const rx = num();
        const ry = num();
        const rotation = num();
        const large = flag();
        const sweep = flag();
        const to = point(rel);
        arc(cur, rx, ry, rotation, large, sweep, to, line!);
        cur = to;
        break;
      }
      case "Z": {
        line!.push(start);
        cur = start;
        line = [cur];
        lines.push(line);
        break;
      }
      default:
        throw new Error(`unsupported path command ${cmd}`);
    }
    lastControl = control;
    lastQuad = quad;
  }
  return lines.filter((l) => l.length > 1);
}
