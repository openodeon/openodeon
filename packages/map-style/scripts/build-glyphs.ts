/**
 * Builds `assets/glyphs/<MAP_FONTSTACK>/<range>.pbf` from the site's bundled Space Grotesk
 * (`packages/renderer-web/assets/fonts/space-grotesk.woff2`, OFL) at weight 500. Run with
 * `pnpm --filter @openodeon/map-style glyphs`; the output is checked in.
 *
 * Glyphs are SDFs at 24 px with a 3 px border, MapLibre's format (`node-fontnik`'s): the distance
 * of each pixel's centre to the outline, signed by the non-zero rule.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as fontkit from "fontkit";
import wawoff2 from "wawoff2";
import {
  encodeGlyphRange,
  glyphRangeName,
  MAP_FONTSTACK,
  type GlyphBitmap,
} from "../src/glyphs.ts";
import {
  cubic,
  encodeDistance,
  insideNonZero,
  outlineDistance,
  quadratic,
  type Point,
  type Polyline,
} from "./sdf.ts";

const SIZE = 24;
const BORDER = 3;
/** MapLibre places a glyph's `top` from this many pixels above the baseline (fontnik's Noto value). */
const TOP_OFFSET = 25;
const WEIGHT = 500;

const source = new URL("../../renderer-web/assets/fonts/space-grotesk.woff2", import.meta.url);
// fontkit reads WOFF2, but not a variable one's composite glyphs: the file is unpacked first.
const ttf = await wawoff2.decompress(readFileSync(source));
const font = fontkit.create(ttf).getVariation({ wght: WEIGHT });
const scale = SIZE / font.unitsPerEm;

function outline(codePoint: number): Polyline[] {
  const rings: Polyline[] = [];
  let ring: Polyline = [];
  let cur: Point = [0, 0];
  const close = () => {
    if (ring.length > 1) rings.push([...ring, ring[0]!]);
    ring = [];
  };
  for (const { command, args } of font.glyphForCodePoint(codePoint).path.commands) {
    const a = args.map((v) => v * scale);
    switch (command) {
      case "moveTo":
        close();
        cur = [a[0]!, a[1]!];
        ring.push(cur);
        break;
      case "lineTo":
        cur = [a[0]!, a[1]!];
        ring.push(cur);
        break;
      case "quadraticCurveTo":
        quadratic(cur, [a[0]!, a[1]!], [a[2]!, a[3]!], ring);
        cur = [a[2]!, a[3]!];
        break;
      case "bezierCurveTo":
        cubic(cur, [a[0]!, a[1]!], [a[2]!, a[3]!], [a[4]!, a[5]!], ring);
        cur = [a[4]!, a[5]!];
        break;
      case "closePath":
        close();
        break;
    }
  }
  close();
  return rings;
}

function render(codePoint: number): GlyphBitmap {
  const glyph = font.glyphForCodePoint(codePoint);
  const advance = Math.round(glyph.advanceWidth * scale);
  const rings = outline(codePoint);
  const points = rings.flat();
  if (!points.length) {
    return {
      id: codePoint,
      bitmap: new Uint8Array(),
      width: 0,
      height: 0,
      left: 0,
      top: -TOP_OFFSET,
      advance,
    };
  }
  const left = Math.floor(Math.min(...points.map((p) => p[0])));
  const right = Math.ceil(Math.max(...points.map((p) => p[0])));
  const bottom = Math.floor(Math.min(...points.map((p) => p[1])));
  const top = Math.ceil(Math.max(...points.map((p) => p[1])));
  const width = right - left;
  const height = top - bottom;
  const w = width + 2 * BORDER;
  const h = height + 2 * BORDER;
  const bitmap = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Font units grow upwards, bitmap rows downwards.
      const p: Point = [left - BORDER + x + 0.5, top + BORDER - y - 0.5];
      const d = outlineDistance(p, rings);
      bitmap[y * w + x] = encodeDistance(insideNonZero(p, rings) ? -d : d);
    }
  }
  return { id: codePoint, bitmap, width, height, left, top: top - TOP_OFFSET, advance };
}

const out = new URL(`../assets/glyphs/${MAP_FONTSTACK}/`, import.meta.url);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const ranges = new Map<string, number[]>();
for (const cp of [...new Set(font.characterSet)].sort((a, b) => a - b)) {
  if (cp > 0xffff || !font.hasGlyphForCodePoint(cp)) continue;
  const name = glyphRangeName(cp);
  ranges.set(name, [...(ranges.get(name) ?? []), cp]);
}
for (const [range, codePoints] of ranges) {
  writeFileSync(
    new URL(`${range}.pbf`, out),
    encodeGlyphRange(MAP_FONTSTACK, range, codePoints.map(render)),
  );
}
