/**
 * Builds `assets/sprite/sprite{,@2x}.{json,png}`: one SDF badge per `MapIcon`, from Lucide's
 * glyphs (`MAP_ICON_GLYPHS`). Run with `pnpm --filter @openodeon/map-style sprite`; the output is
 * checked in, and `test/assets.test.ts` checks it holds every icon.
 *
 * A badge's signed distance is the disc's, with the glyph's strokes cut out of it:
 * `max(disc, -strokes)`, where `strokes` is the distance to the glyph's centre lines minus half
 * the stroke width. Inside a cut the value sits just outside the edge, so the halo fills it.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { MAP_ICONS } from "@openodeon/schema";
import {
  MAP_ICON_GLYPHS,
  SPRITE_BADGE_SIZE,
  SPRITE_GLYPH_SIZE,
  SPRITE_GLYPH_STROKE,
  SPRITE_PADDING,
} from "../src/sprite.ts";
import { encodePng } from "./png.ts";
import {
  circle,
  encodeDistance,
  outlineDistance,
  svgPath,
  type Point,
  type Polyline,
} from "./sdf.ts";

type LucideNode = [tag: string, attrs: Record<string, string | number>];

async function glyph(name: string): Promise<LucideNode[]> {
  const mod = (await import(`lucide-react/dist/esm/icons/${name}.mjs`)) as {
    __iconData?: { node: LucideNode[] };
  };
  if (!mod.__iconData) throw new Error(`${name} is an alias in lucide-react; name its target`);
  return mod.__iconData.node;
}

/** A Lucide node as centre lines, in its 24-unit grid. */
function centreLines([tag, a]: LucideNode): Polyline[] {
  const n = (k: string) => Number(a[k] ?? 0);
  switch (tag) {
    case "path":
      return svgPath(String(a.d));
    case "circle":
      return [circle(n("cx"), n("cy"), n("r"))];
    case "line":
      return [
        [
          [n("x1"), n("y1")],
          [n("x2"), n("y2")],
        ],
      ];
    case "polyline":
    case "polygon": {
      const pts = String(a.points)
        .trim()
        .split(/[\s,]+/)
        .map(Number);
      const line: Polyline = [];
      for (let i = 0; i + 1 < pts.length; i += 2) line.push([pts[i]!, pts[i + 1]!]);
      if (tag === "polygon") line.push(line[0]!);
      return [line];
    }
    case "rect": {
      const [x, y, w, h] = [n("x"), n("y"), n("width"), n("height")];
      const r = Math.min(n("rx") || n("ry"), w / 2, h / 2);
      const d = r
        ? `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`
        : `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
      return svgPath(d);
    }
    default:
      throw new Error(`unsupported Lucide element ${tag}`);
  }
}

function badge(lines: Polyline[], ratio: number): { size: number; alpha: Uint8Array } {
  const size = (SPRITE_BADGE_SIZE + 2 * SPRITE_PADDING) * ratio;
  const c = size / 2;
  const radius = (SPRITE_BADGE_SIZE / 2) * ratio;
  const scale = (SPRITE_GLYPH_SIZE / 24) * ratio;
  const offset = c - 12 * scale;
  const scaled = lines.map((l) =>
    l.map(([x, y]): Point => [offset + x * scale, offset + y * scale]),
  );
  const half = (SPRITE_GLYPH_STROKE / 2) * scale;
  const alpha = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const p: Point = [x + 0.5, y + 0.5];
      const disc = Math.hypot(p[0] - c, p[1] - c) - radius;
      const strokes = outlineDistance(p, scaled) - half;
      // In image pixels; MapLibre reads an icon's field in its own pixels whatever the ratio.
      alpha[y * size + x] = encodeDistance(Math.max(disc, -strokes) / ratio);
    }
  }
  return { size, alpha };
}

const COLUMNS = 6;
const out = new URL("../assets/sprite/", import.meta.url);
mkdirSync(out, { recursive: true });

const shapes = await Promise.all(
  MAP_ICONS.map(async (icon) => (await glyph(MAP_ICON_GLYPHS[icon])).flatMap(centreLines)),
);

for (const ratio of [1, 2]) {
  const cell = (SPRITE_BADGE_SIZE + 2 * SPRITE_PADDING) * ratio;
  const rows = Math.ceil(MAP_ICONS.length / COLUMNS);
  const width = cell * COLUMNS;
  const height = cell * rows;
  const rgba = new Uint8Array(width * height * 4);
  const index: Record<string, object> = {};
  MAP_ICONS.forEach((icon, i) => {
    const x0 = (i % COLUMNS) * cell;
    const y0 = Math.floor(i / COLUMNS) * cell;
    const { size, alpha } = badge(shapes[i]!, ratio);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const o = ((y0 + y) * width + x0 + x) * 4;
        // White, the field in alpha: MapLibre reads an SDF icon's alpha channel.
        rgba[o] = rgba[o + 1] = rgba[o + 2] = 255;
        rgba[o + 3] = alpha[y * size + x]!;
      }
    }
    index[icon] = { x: x0, y: y0, width: size, height: size, pixelRatio: ratio, sdf: true };
  });
  const suffix = ratio === 1 ? "" : `@${ratio}x`;
  writeFileSync(new URL(`sprite${suffix}.png`, out), encodePng(width, height, rgba));
  writeFileSync(new URL(`sprite${suffix}.json`, out), `${JSON.stringify(index, null, 2)}\n`);
}
