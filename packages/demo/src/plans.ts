/**
 * The plan the festival's map is drawn on, as SVG. It is drawn in the coordinates of its map: a
 * point is placed in the image the way MapLibre places an image by its four corners (linear in
 * longitude and in Web Mercator y), so a stage or a tent of the plan is under the shape of the map
 * that stands for it. The plan takes every place from the map's shapes; the rest (waves, trees,
 * tents) is scenery of the plan alone. Colours are quiet: the shapes carry the colour, and the
 * plan names nothing a shape already names.
 */
import type { Art } from "./art.ts";
import type { Corners, DMap, LngLat } from "./types.ts";

type XY = [number, number];

const FONT = 'font-family="Helvetica, Arial, sans-serif"';
const R = 6378137;
const mercY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
const n = (v: number) => Math.round(v * 10) / 10;

/** Numbers in [0, 1) that depend only on `key` (mulberry32). */
function random(key: string): () => number {
  let a = 0;
  for (const c of key) a = (Math.imul(a, 31) + c.charCodeAt(0)) | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The image space of a plan whose corners are `corners`, `width` pixels wide. */
class Sheet {
  readonly width: number;
  readonly height: number;
  /** Pixels per metre on the ground. */
  readonly m: number;
  private parts: string[] = [];
  private readonly west: number;
  private readonly east: number;
  private readonly top: number;
  private readonly bottom: number;

  constructor(corners: Corners, width: number) {
    const [[west, north], , [east, south]] = corners;
    this.west = west;
    this.east = east;
    this.top = mercY(north);
    this.bottom = mercY(south);
    const across = ((east - west) * Math.PI) / 180;
    this.width = width;
    this.height = Math.round((width * (this.top - this.bottom)) / across);
    this.m = width / (across * R * Math.cos((((north + south) / 2) * Math.PI) / 180));
  }

  /** Where `[lng, lat]` is in the image. */
  p = ([lng, lat]: LngLat): XY => [
    ((lng - this.west) / (this.east - this.west)) * this.width,
    ((this.top - mercY(lat)) / (this.top - this.bottom)) * this.height,
  ];

  add(svg: string): void {
    this.parts.push(svg);
  }

  /** A ring or a line of map points; `smooth` rounds its corners into a curve. */
  path(points: LngLat[], attrs: string, o: { closed?: boolean; smooth?: boolean } = {}): void {
    this.add(`<path d="${d(points.map(this.p), o)}" ${attrs}/>`);
  }

  /** A rectangle of `w` by `h` metres centred on a map point, turned by `angle` degrees. */
  box(at: LngLat, w: number, h: number, attrs: string, angle = 0): void {
    const [x, y] = this.p(at);
    const W = w * this.m;
    const H = h * this.m;
    const turn = angle ? ` transform="rotate(${angle} ${n(x)} ${n(y)})"` : "";
    this.add(
      `<rect x="${n(x - W / 2)}" y="${n(y - H / 2)}" width="${n(W)}" height="${n(H)}" ${attrs}${turn}/>`,
    );
  }

  circle(at: LngLat, r: number, attrs: string): void {
    const [x, y] = this.p(at);
    this.add(`<circle cx="${n(x)}" cy="${n(y)}" r="${n(r * this.m)}" ${attrs}/>`);
  }

  /** A map point `dx`, `dy` metres east and north of `at`. */
  off([lng, lat]: LngLat, dx: number, dy: number): LngLat {
    const k = 180 / Math.PI / R;
    return [lng + (dx * k) / Math.cos((lat * Math.PI) / 180), lat + dy * k];
  }

  /** Trees in the ring `area`, `count` of them, none within `clear` metres of a point in `keep`. */
  trees(key: string, area: LngLat[], count: number, keep: [LngLat, number][] = []): void {
    const r = random(key);
    const ring = area.map(this.p);
    const xs = ring.map((q) => q[0]);
    const ys = ring.map((q) => q[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const away = keep.map(([at, metres]) => [this.p(at), metres * this.m] as const);
    let out = "";
    for (let i = 0, tries = 0; i < count && tries < count * 20; tries++) {
      const q: XY = [x0 + r() * (x1 - x0), y0 + r() * (y1 - y0)];
      if (!inside(q, ring) || away.some(([c, d]) => Math.hypot(q[0] - c[0], q[1] - c[1]) < d))
        continue;
      const size = (2.6 + r() * 3) * this.m;
      out +=
        `<circle cx="${n(q[0] + size * 0.25)}" cy="${n(q[1] + size * 0.3)}" r="${n(size)}" fill="#9fb48c" opacity=".45"/>` +
        `<circle cx="${n(q[0])}" cy="${n(q[1])}" r="${n(size)}" fill="#bccfa9" stroke="#9fb68d" stroke-width="${n(this.m * 0.4)}"/>`;
      i++;
    }
    this.add(out);
  }

  /** A north arrow and a scale bar, in the corner at `at` (a map point, their top left). */
  legend(at: LngLat, metres: number): void {
    const [x, y] = this.p(at);
    const u = Math.min(this.width, this.height) / 100;
    const bar = metres * this.m;
    const ink = "#55606a";
    this.add(
      `<g ${FONT} fill="${ink}">` +
        `<rect x="${n(x)}" y="${n(y)}" width="${n(bar + 4 * u)}" height="${n(9 * u)}" rx="${n(u)}" fill="#ffffff" opacity=".8"/>` +
        `<path d="M${n(x + 2 * u)} ${n(y + 6.6 * u)} l${n(1.4 * u)} ${n(-4.6 * u)} l${n(1.4 * u)} ${n(4.6 * u)} l${n(-1.4 * u)} ${n(-1.1 * u)}z"/>` +
        `<text x="${n(x + 3.4 * u)}" y="${n(y + 8.4 * u)}" font-size="${n(1.6 * u)}" font-weight="700" text-anchor="middle">N</text>` +
        `<rect x="${n(x + 6 * u)}" y="${n(y + 5.2 * u)}" width="${n(bar / 2)}" height="${n(0.7 * u)}"/>` +
        `<rect x="${n(x + 6 * u + bar / 2)}" y="${n(y + 5.2 * u)}" width="${n(bar / 2)}" height="${n(0.7 * u)}" fill="none" stroke="${ink}" stroke-width="${n(0.15 * u)}"/>` +
        `<text x="${n(x + 6 * u)}" y="${n(y + 4.2 * u)}" font-size="${n(1.5 * u)}">0</text>` +
        `<text x="${n(x + 6 * u + bar)}" y="${n(y + 4.2 * u)}" font-size="${n(1.5 * u)}" text-anchor="end">${metres} m</text>` +
        `</g>`,
    );
  }

  art(): Art {
    return {
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${this.width}" height="${this.height}" viewBox="0 0 ${this.width} ${this.height}">${this.parts.join("")}</svg>`,
      width: this.width,
      height: this.height,
    };
  }
}

/** An SVG path through `q`; `smooth` makes a Catmull-Rom curve of it. */
function d(q: XY[], { closed = false, smooth = false }: { closed?: boolean; smooth?: boolean }) {
  if (!smooth || q.length < 3)
    return `M${q.map(([x, y]) => `${n(x)} ${n(y)}`).join("L")}${closed ? "Z" : ""}`;
  const at = (i: number) =>
    closed ? q[(i + q.length) % q.length]! : q[Math.max(0, Math.min(q.length - 1, i))]!;
  let s = `M${n(q[0]![0])} ${n(q[0]![1])}`;
  const last = closed ? q.length : q.length - 1;
  for (let i = 0; i < last; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const c1: XY = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2: XY = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    s += `C${n(c1[0])} ${n(c1[1])} ${n(c2[0])} ${n(c2[1])} ${n(p2[0])} ${n(p2[1])}`;
  }
  return closed ? `${s}Z` : s;
}

function inside([x, y]: XY, ring: XY[]): boolean {
  let yes = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) yes = !yes;
  }
  return yes;
}

/** The box of a ring: west, south, east, north. */
function extent(ring: LngLat[]) {
  const lngs = ring.map((q) => q[0]);
  const lats = ring.map((q) => q[1]);
  return {
    west: Math.min(...lngs),
    south: Math.min(...lats),
    east: Math.max(...lngs),
    north: Math.max(...lats),
  };
}
function corners(map: DMap) {
  if (!map.plan) throw new Error(`the map ${map.ref} has no plan`);
  return map.plan.corners;
}

const middle = (points: LngLat[]): LngLat => {
  const e = extent(points);
  return [(e.west + e.east) / 2, (e.south + e.north) / 2];
};

/** The latitude of the line `line` (west to east) at `lng`; its ends' beyond them. */
function latAt(line: LngLat[], lng: number): number {
  if (lng <= line[0]![0]) return line[0]![1];
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1]!, line[i]!];
    if (lng <= b[0]) return a[1] + ((b[1] - a[1]) * (lng - a[0])) / (b[0] - a[0] || 1);
  }
  return line.at(-1)![1];
}

/**
 * A festival site by the sea, drawn from the map's shapes, which say what is where by their icon:
 * - the first path is the seafront promenade: the sand and the sea are south of it;
 * - the first `entrance` is the gate: the fence runs from it, the road and the way in are north of
 *   it, an avenue leads from it to the promenade and a path from the avenue to each stage and tent;
 * - a `stage` area is a stage on hard standing (the large one with its arena and backstage), a
 *   `stage` point a small stage, on a jetty when it is out at sea;
 * - a `room` is a tent, a `food` area a food court and a small `food` point a stall, a `bar` a deck;
 * - a `camping` area is a field of tents, a `parking` area a car park, a `transport` point a bay
 *   on the road;
 * - `water` is a tap, `toilets` a block, any other icon a cabin;
 * - an area with no icon is a pine grove, cleared around whatever stands in it.
 */
export function festivalSite(map: DMap): Art {
  const s = new Sheet(corners(map), 2400);
  const { m } = s;
  const [[west, north], , [east, south]] = corners(map);
  const shapes = map.features.filter((f) => (f.status ?? "published") === "published");
  const by = (icon: string, shape: "point" | "area") =>
    shapes.filter((f) => f.icon === icon && f.shape === shape).map((f) => f.points);
  const points = (icon: string) => by(icon, "point").map((q) => q[0]!);
  const line = (w: number, color: string) =>
    `fill="none" stroke="${color}" stroke-width="${n(w * m)}" stroke-linecap="round" stroke-linejoin="round"`;
  const gravel = (w: number) => line(w, "#e8dfcc");
  const cabin = `fill="#f6f4ee" stroke="#a9a39a" stroke-width="${n(0.4 * m)}"`;
  const ring = (e: ReturnType<typeof extent>): LngLat[] => [
    [e.west, e.north],
    [e.east, e.north],
    [e.east, e.south],
    [e.west, e.south],
  ];
  /** Hard standing `metres` around an area. */
  const pad = (area: LngLat[], metres: number) => {
    const e = extent(area);
    const a = s.off([e.west, e.north], -metres, metres);
    const b = s.off([e.east, e.south], metres, -metres);
    s.path(
      ring({ west: a[0], north: a[1], east: b[0], south: b[1] }),
      `fill="#dcdad3" stroke="#c4c1b9" stroke-width="${n(0.5 * m)}"`,
      { closed: true },
    );
  };

  const gate = points("entrance")[0] ?? [(west + east) / 2, north];
  const promenade = shapes.find((f) => f.shape === "path")?.points;
  const fenceWest = s.off([west, north], 22, 0)[0];
  const fenceEast = s.off([east, north], -22, 0)[0];
  const fenceNorth = gate[1];
  const front = promenade ?? [
    [west, south],
    [east, south],
  ];
  const fenceEnd = (lng: number): LngLat => [lng, latAt(front, lng)];

  s.add(`<rect width="${s.width}" height="${s.height}" fill="#e6ebdc"/>`);
  // Inside the fence the grass is mown.
  s.path(
    [
      [fenceWest, fenceNorth],
      [fenceEast, fenceNorth],
      fenceEnd(fenceEast),
      ...front.filter(([lng]) => lng > fenceWest && lng < fenceEast).toReversed(),
      fenceEnd(fenceWest),
    ],
    `fill="#e9efdf"`,
    { closed: true },
  );

  // South of the promenade: the sand, then the sea.
  let shore: LngLat[] | undefined;
  if (promenade) {
    const along: LngLat[] = [[west, promenade[0]![1]], ...promenade, [east, promenade.at(-1)![1]]];
    shore = along.map((q) => s.off(q, 0, -42));
    const corner = (q: LngLat) => s.p(q).map(n).join(" ");
    s.add(
      `<path d="${d(along.map(s.p), { smooth: true })}L${corner([east, south])}L${corner([west, south])}Z" fill="#efe6cc"/>` +
        `<path d="${d(shore.map(s.p), { smooth: true })}L${corner([east, south])}L${corner([west, south])}Z" fill="#cfdfe8"/>`,
    );
    s.path(shore, line(1.2, "#e3edf1"), { smooth: true });
    const wave = random(`waves-${map.ref}`);
    for (let i = 0; i < 9; i++) {
      const lng = west + (0.08 + 0.84 * wave()) * (east - west);
      const top = latAt(shore, lng);
      const at: LngLat = [lng, top - (0.25 + 0.6 * wave()) * (top - south)];
      s.path([s.off(at, -4, 0), s.off(at, 0, 0.9), s.off(at, 4, 0)], line(0.8, "#b7cdda"), {
        smooth: true,
      });
    }
  }
  const atSea = (q: LngLat) => shore !== undefined && q[1] < latAt(shore, q[0]);

  // Outside the fence: the road along the top with its bays, the way in, car parks, campsites.
  const bays = points("transport");
  const roadLat = bays.length ? Math.max(...bays.map((q) => q[1])) : s.off(gate, 0, 55)[1];
  s.path(
    [
      [west, roadLat],
      [east, roadLat],
    ],
    `stroke="#d6d4cf" stroke-width="${n(9 * m)}"`,
  );
  s.path([[gate[0], roadLat], gate], `stroke="#e2dccf" stroke-width="${n(8 * m)}"`);
  for (const at of bays)
    s.box(s.off(at, 0, -7), 16, 4, `fill="#e3e1dc" stroke="#aaa69e" stroke-width="${n(0.3 * m)}"`);
  for (const area of by("parking", "area")) {
    const e = extent(area);
    s.path(ring(e), `fill="#dedbd5" stroke="#cbc7c0" stroke-width="${n(0.6 * m)}"`, {
      closed: true,
    });
    for (let q = s.off([e.west, e.north], 3, 0); q[0] < e.east; q = s.off(q, 3, 0))
      s.path(
        [q, s.off(q, 0, -5)],
        `stroke="#c9c5bd" stroke-width="${n(0.3 * m)}" stroke-linecap="butt"`,
      );
  }
  for (const [i, area] of by("camping", "area").entries()) {
    const e = extent(area);
    s.path(ring(e), `fill="#dde8cf" stroke="#b9c9a6" stroke-width="${n(0.6 * m)}"`, {
      closed: true,
    });
    const r = random(`camp-${map.ref}-${i}`);
    const tents = ["#e9b872", "#d98e73", "#8fb5c4", "#c9c08a", "#b9a3c9"];
    for (let row = s.off([e.west, e.north], 5, -5); row[1] > e.south; row = s.off(row, 0, -7))
      for (let q = row; q[0] < e.east; q = s.off(q, 6, 0)) {
        if (r() < 0.22) continue;
        s.box(
          s.off(q, r() - 0.5, r() - 0.5),
          3.2,
          2.6,
          `fill="${tents[Math.floor(r() * tents.length)]}" opacity=".75" rx="${n(0.6 * m)}"`,
          r() * 50 - 25,
        );
      }
  }

  // Pine groves: the ground now, the trees after everything that stands among them.
  const groves = shapes.filter((f) => f.shape === "area" && !f.icon).map((f) => f.points);
  for (const grove of groves) s.path(grove, `fill="#dfe7d2"`, { closed: true, smooth: true });

  // Paths: the avenue from the gate to the promenade, a path from it to each stage and tent, and
  // the promenade itself.
  const avenueEnd: LngLat = [gate[0], latAt(front, gate[0])];
  const served = shapes.filter(
    (f) => (f.icon === "stage" || f.icon === "room") && !atSea(middle(f.points)),
  );
  for (const f of served) {
    const at = middle(f.points);
    if (at[1] > fenceNorth || at[1] < avenueEnd[1]) continue;
    s.path([[gate[0], at[1]], at], gravel(4));
  }
  s.path([gate, avenueEnd], gravel(7));
  if (promenade) {
    s.path(promenade, gravel(6), { smooth: true });
    // Palms along the promenade.
    for (let lng = fenceWest; lng < fenceEast; lng = s.off([lng, gate[1]], 24, 0)[0]) {
      const at = s.off([lng, latAt(promenade, lng)], 0, -6);
      s.circle(at, 2.4, `fill="#bccfa9" stroke="#9fb68d" stroke-width="${n(0.4 * m)}"`);
      s.circle(at, 0.6, `fill="#9a8a6a"`);
    }
  }

  // Stages. An area is a stage on hard standing; the large ones have the arena in front, towards
  // the sea, a crowd barrier, a mixing desk and the backstage compound behind.
  const big = new Set(
    shapes.filter((f) => f.icon === "stage" && f.size === "l").map((f) => f.points),
  );
  for (const stage of by("stage", "area")) {
    const e = extent(stage);
    if (big.has(stage)) {
      const edge = s.off([e.west, e.south], 0, -3)[1];
      const back = s.off([e.west, e.south], 0, -80)[1];
      const [w0, e0] = [s.off([e.west, edge], -28, 0)[0], s.off([e.east, edge], 28, 0)[0]];
      const [w1, e1] = [s.off([e.west, edge], -14, 0)[0], s.off([e.east, edge], 14, 0)[0]];
      s.path(
        [
          [w0, edge],
          [e0, edge],
          [e1, back],
          [w1, back],
        ],
        `fill="#e1e6d4" stroke="#cfd5c1" stroke-width="${n(0.6 * m)}"`,
        { closed: true },
      );
      const yard = s.off([e.east, e.north], 5, 26);
      s.path(
        ring({
          west: s.off([e.west, e.north], -5, 0)[0],
          north: yard[1],
          east: yard[0],
          south: e.north,
        }),
        `fill="#e2e0da" stroke="#b9b6ad" stroke-width="${n(0.5 * m)}" stroke-dasharray="${n(2 * m)} ${n(1 * m)}"`,
        { closed: true },
      );
      for (const [i, dx] of [8, 24, 40].entries())
        s.box(
          s.off([e.west, e.north], dx, 10 + (i % 2) * 5),
          12,
          2.5,
          `fill="#d1cec7" stroke="#aaa69e" stroke-width="${n(0.3 * m)}"`,
        );
      s.path(
        [s.off([e.west, edge], -2, -4), s.off([e.east, edge], 2, -4)],
        `stroke="#a9a59d" stroke-width="${n(0.6 * m)}"`,
      );
      s.box(
        [(e.west + e.east) / 2, s.off([e.west, back], 0, 22)[1]],
        7,
        5,
        `fill="#d6d3cc" stroke="#aaa69e" stroke-width="${n(0.4 * m)}"`,
      );
    }
    pad(stage, big.has(stage) ? 4 : 2);
    s.path(stage, `fill="#cfccc4" stroke="#9e978b" stroke-width="${n(0.5 * m)}"`, {
      closed: true,
    });
  }
  for (const at of points("stage")) {
    if (atSea(at)) {
      // Out at sea: a jetty from the promenade to a platform.
      s.path(
        [[at[0], latAt(front, at[0])], s.off(at, 0, 6)],
        `stroke="#c7b79c" stroke-width="${n(3 * m)}" stroke-linecap="butt"`,
      );
      s.box(at, 18, 13, `fill="#d3c4a8" stroke="#ad9d80" stroke-width="${n(0.4 * m)}"`);
      s.box(at, 11, 6, `fill="#c7b79c"`);
      continue;
    }
    if (groves.some((g) => inside(s.p(at), g.map(s.p)))) s.circle(at, 20, `fill="#e8eddc"`);
    s.box(at, 11, 7, `fill="#d9cfbc" stroke="#ad9f86" stroke-width="${n(0.4 * m)}"`);
    s.box(s.off(at, 0, 1.5), 9, 2.5, `fill="#c9bea8"`);
  }

  // Tents: a big top for an area, a marquee for a point.
  const bigTop = (e: ReturnType<typeof extent>) => {
    const [x0, y0] = s.p([e.west, e.north]);
    const [x1, y1] = s.p([e.east, e.south]);
    const r = Math.min(y1 - y0, x1 - x0) / 2;
    s.add(
      `<rect x="${n(x0)}" y="${n(y0)}" width="${n(x1 - x0)}" height="${n(y1 - y0)}" rx="${n(r)}" fill="#f7f5ef" stroke="#a9a39a" stroke-width="${n(0.5 * m)}"/>` +
        `<path d="M${n(x0 + r)} ${n((y0 + y1) / 2)}H${n(x1 - r)}" stroke="#b9b3a9" stroke-width="${n(0.4 * m)}"/>` +
        [x0 + r, x1 - r]
          .flatMap((cx) =>
            [1, 3, 5, 7].map((i) => {
              const a = (i * Math.PI) / 4;
              return `<path d="M${n(cx)} ${n((y0 + y1) / 2)}l${n(Math.cos(a) * r)} ${n(Math.sin(a) * r)}" stroke="#d6d1c7" stroke-width="${n(0.3 * m)}"/>`;
            }),
          )
          .join(""),
    );
  };
  for (const tent of by("room", "area")) {
    pad(tent, 3);
    bigTop(extent(tent));
  }
  for (const at of points("room")) {
    const a = s.off(at, -9, 6);
    const b = s.off(at, 9, -6);
    bigTop({ west: a[0], north: a[1], east: b[0], south: b[1] });
  }

  // Food: a court of stalls along two sides with tables, a stall apiece for the small points, a
  // deck for a bar.
  for (const court of by("food", "area")) {
    const e = extent(court);
    pad(court, 0);
    const stall = `fill="#f1ede4" stroke="#b4aea2" stroke-width="${n(0.3 * m)}"`;
    for (let q = s.off([e.west, e.north], 3, -4); q[1] > e.south; q = s.off(q, 0, -5.5))
      s.box(q, 4, 4, stall);
    for (let q = s.off([e.west, e.north], 9, -3); q[0] < e.east; q = s.off(q, 5.5, 0))
      s.box(q, 4, 4, stall);
    for (let row = s.off([e.west, e.north], 11, -13); row[1] > e.south; row = s.off(row, 0, -6))
      for (let q = row; q[0] < s.off([e.east, e.north], -3, 0)[0]; q = s.off(q, 5, 0))
        s.box(q, 2.4, 0.9, `fill="#cbbfa6" stroke="#b0a58e" stroke-width="${n(0.15 * m)}"`);
  }
  for (const f of shapes.filter((x) => x.icon === "food" && x.shape === "point")) {
    const at = f.points[0]!;
    s.box(
      at,
      2.6,
      6,
      `fill="#f4f1ea" stroke="#9f998d" stroke-width="${n(0.35 * m)}" rx="${n(0.4 * m)}"`,
    );
    s.box(s.off(at, 0, -2.2), 2.6, 1.6, `fill="#d8d3c9"`);
  }
  for (const at of points("bar")) {
    s.box(at, 18, 10, `fill="#d9cdb6" stroke="#b3a68d" stroke-width="${n(0.4 * m)}"`);
    s.box(s.off(at, 0, 2), 8, 3, `fill="#c8bba2"`);
  }

  // Services: taps, toilet blocks, a viewing platform, and a cabin for the rest.
  for (const at of points("water"))
    s.circle(at, 2.5, `fill="#dbe7ec" stroke="#a7bcc6" stroke-width="${n(0.4 * m)}"`);
  for (const at of points("toilets")) {
    s.box(at, 9, 3.5, `fill="#e3e1dc" stroke="#aaa69e" stroke-width="${n(0.3 * m)}"`);
    const [x, y] = s.p(at);
    s.add(
      `<text ${FONT} x="${n(x)}" y="${n(y + 0.8 * m)}" font-size="${n(2.2 * m)}" font-weight="700" fill="#9a968e" text-anchor="middle">WC</text>`,
    );
  }
  for (const at of points("accessibility")) {
    s.box(at, 10, 6, `fill="#e6e2d6" stroke="#a9a39a" stroke-width="${n(0.4 * m)}"`);
    s.path(
      [s.off(at, -5, -3), s.off(at, -11, -3)],
      `stroke="#a9a39a" stroke-width="${n(1.4 * m)}"`,
    );
  }
  for (const icon of [
    "info",
    "firstAid",
    "tickets",
    "lockers",
    "charging",
    "atm",
    "merch",
    "booth",
  ])
    for (const at of points(icon))
      s.box(at, icon === "firstAid" ? 9 : 6, icon === "firstAid" ? 5 : 6, cabin);

  // The pines, clear of everything drawn among them.
  const clear: [LngLat, number][] = shapes
    .filter((f) => f.icon)
    .map((f) => [middle(f.points), f.icon === "stage" ? 21 : 9]);
  for (const [i, grove] of groves.entries()) {
    const e = extent(grove);
    const [w, h] = [(e.east - e.west) / (east - west), (e.north - e.south) / (north - south)];
    s.trees(`grove-${map.ref}-${i}`, grove, Math.round(w * h * 900), clear);
  }

  // The fence, open at the gate, down to the promenade on both sides.
  const fence = `fill="none" stroke="#7d8790" stroke-width="${n(0.7 * m)}" stroke-dasharray="${n(3 * m)} ${n(1.2 * m)}"`;
  const post = s.off(gate, 6, 0)[0] - gate[0];
  s.path([[gate[0] - post, fenceNorth], [fenceWest, fenceNorth], fenceEnd(fenceWest)], fence);
  s.path([[gate[0] + post, fenceNorth], [fenceEast, fenceNorth], fenceEnd(fenceEast)], fence);
  for (const side of [-1, 1])
    s.box([gate[0] + side * post, fenceNorth], 1.6, 1.6, `fill="#7d8790"`);

  s.legend(s.off([west, south], 10, 42), 50);
  return s.art();
}
