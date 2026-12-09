// The checked-in sprite and glyphs: complete, and in the shape MapLibre reads.
import { readdirSync, readFileSync } from "node:fs";
import { MAP_ICONS } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import {
  emptyGlyphRange,
  glyphRangeName,
  MAP_FONTSTACK,
  SPRITE_BADGE_SIZE,
  SPRITE_PADDING,
  MAP_ASSETS_VERSION,
} from "../src/index.ts";
import { assetFiles, assetsVersion } from "../src/files.ts";

const asset = (path: string) => new URL(`../assets/${path}`, import.meta.url);

/** The fields of a protobuf message, as [field number, varint | bytes]. */
function* fields(b: Uint8Array): Generator<[number, number | Uint8Array]> {
  let i = 0;
  const varint = () => {
    let r = 0;
    let s = 1;
    let x: number;
    do {
      x = b[i++]!;
      r += (x & 0x7f) * s;
      s *= 128;
    } while (x & 0x80);
    return r;
  };
  while (i < b.length) {
    const key = varint();
    if ((key & 7) === 0) yield [key >> 3, varint()];
    else {
      const len = varint();
      yield [key >> 3, b.subarray(i, i + len)];
      i += len;
    }
  }
}

interface Glyph {
  id: number;
  bitmap?: Uint8Array;
  width: number;
  height: number;
  advance: number;
}

function decodeRange(bytes: Uint8Array) {
  const out = { name: "", range: "", glyphs: [] as Glyph[] };
  for (const [f, stack] of fields(bytes)) {
    if (f !== 1) continue;
    for (const [g, v] of fields(stack as Uint8Array)) {
      if (g === 1) out.name = new TextDecoder().decode(v as Uint8Array);
      if (g === 2) out.range = new TextDecoder().decode(v as Uint8Array);
      if (g === 3) {
        const glyph = {} as Record<string, unknown>;
        for (const [h, x] of fields(v as Uint8Array)) {
          glyph[["", "id", "bitmap", "width", "height", "left", "top", "advance"][h]!] = x;
        }
        out.glyphs.push(glyph as unknown as Glyph);
      }
    }
  }
  return out;
}

const pngSize = (path: string) => {
  const b = readFileSync(asset(path));
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
};

describe("sprite", () => {
  it.each([
    ["sprite", 1],
    ["sprite@2x", 2],
  ] as const)("%s holds every icon as an SDF image", (name, ratio) => {
    const index = JSON.parse(readFileSync(asset(`sprite/${name}.json`), "utf8")) as Record<
      string,
      { x: number; y: number; width: number; height: number; pixelRatio: number; sdf: boolean }
    >;
    expect(Object.keys(index)).toEqual([...MAP_ICONS]);
    const { width, height } = pngSize(`sprite/${name}.png`);
    const side = (SPRITE_BADGE_SIZE + 2 * SPRITE_PADDING) * ratio;
    for (const image of Object.values(index)) {
      expect(image).toMatchObject({ width: side, height: side, pixelRatio: ratio, sdf: true });
      expect(image.x + image.width).toBeLessThanOrEqual(width);
      expect(image.y + image.height).toBeLessThanOrEqual(height);
    }
  });
});

describe("glyphs", () => {
  const dir = asset(`glyphs/${MAP_FONTSTACK}/`);
  const files = readdirSync(dir);

  it("are ranges of the one fontstack", () => {
    expect(files).toContain("0-255.pbf");
    for (const file of files) {
      const range = decodeRange(readFileSync(new URL(file, dir)));
      expect(range.name).toBe(MAP_FONTSTACK);
      expect(`${range.range}.pbf`).toBe(file);
      for (const g of range.glyphs) {
        expect(glyphRangeName(g.id)).toBe(range.range);
        const size = g.width && g.height ? (g.width + 6) * (g.height + 6) : 0;
        expect(g.bitmap?.length ?? 0).toBe(size);
      }
    }
  });

  it("cover Latin text", () => {
    const ids = new Set(
      files.flatMap((f) => decodeRange(readFileSync(new URL(f, dir))).glyphs.map((g) => g.id)),
    );
    for (const ch of " AZaz09.,-'éèàçüößÆœ€’") expect(ids.has(ch.codePointAt(0)!)).toBe(true);
  });

  it("answer an empty range for any other", () => {
    expect(decodeRange(emptyGlyphRange(MAP_FONTSTACK, "1024-1279"))).toEqual({
      name: MAP_FONTSTACK,
      range: "1024-1279",
      glyphs: [],
    });
  });
});

describe("MAP_ASSETS_VERSION", () => {
  it("is the version of the files under assets/ (node scripts/assets-version.ts writes it)", () => {
    expect(MAP_ASSETS_VERSION).toBe(assetsVersion());
  });
  it("covers the sprite and every glyph range, and nothing else", () => {
    const files = assetFiles();
    expect(files).toContain("sprite/sprite@2x.png");
    expect(files.filter((f) => f.startsWith("glyphs/")).length).toBeGreaterThan(0);
    expect(files.every((f) => /\.(json|png|pbf)$/.test(f))).toBe(true);
  });
});
