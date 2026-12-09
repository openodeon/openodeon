/**
 * The map's glyphs (`assets/glyphs/<fontstack>/<start>-<end>.pbf`, built by
 * `scripts/build-glyphs.ts`): the site's bundled body font, Space Grotesk, at weight 500, as SDF
 * ranges of 256 code points. Only the ranges the font covers are files; a renderer asking for
 * another gets `emptyGlyphRange`, and draws those characters with its local font fallback.
 */

/** The one fontstack every `text-font` of the style names. */
export const MAP_FONTSTACK = "Space Grotesk Medium";

/** `<start>-<end>` of the range holding `codePoint`, as MapLibre requests it. */
export function glyphRangeName(codePoint: number): string {
  const start = Math.floor(codePoint / 256) * 256;
  return `${start}-${start + 255}`;
}

/**
 * One glyph of a range, as MapLibre's `glyphs.proto` holds it: the SDF `bitmap` is
 * `(width + 6) × (height + 6)` bytes (a 3 px border), `left` and `top` place it from the pen
 * position (`top` from 25 px above the baseline at 24 px), `advance` moves the pen.
 */
export interface GlyphBitmap {
  id: number;
  bitmap: Uint8Array;
  width: number;
  height: number;
  left: number;
  top: number;
  advance: number;
}

function varint(n: number, out: number[]): void {
  while (n > 0x7f) {
    out.push((n & 0x7f) | 0x80);
    n = Math.floor(n / 128);
  }
  out.push(n);
}

const zigzag = (n: number) => (n < 0 ? -2 * n - 1 : 2 * n);

function varintField(field: number, n: number, out: number[]): void {
  varint(field << 3, out);
  varint(n, out);
}

function bytesField(field: number, bytes: ArrayLike<number>, out: number[]): void {
  varint((field << 3) | 2, out);
  varint(bytes.length, out);
  for (let i = 0; i < bytes.length; i++) out.push(bytes[i]!);
}

/** A glyph range as the `glyphs` protobuf message: one fontstack of `name` and `range`. */
export function encodeGlyphRange(
  fontstack: string,
  range: string,
  glyphs: readonly GlyphBitmap[],
): Uint8Array {
  const utf8 = new TextEncoder();
  const stack: number[] = [];
  bytesField(1, utf8.encode(fontstack), stack);
  bytesField(2, utf8.encode(range), stack);
  for (const g of glyphs) {
    const glyph: number[] = [];
    varintField(1, g.id, glyph);
    if (g.bitmap.length) bytesField(2, g.bitmap, glyph);
    varintField(3, g.width, glyph);
    varintField(4, g.height, glyph);
    varintField(5, zigzag(g.left), glyph);
    varintField(6, zigzag(g.top), glyph);
    varintField(7, g.advance, glyph);
    bytesField(3, glyph, stack);
  }
  const out: number[] = [];
  bytesField(1, stack, out);
  return Uint8Array.from(out);
}

/** A range without glyphs, which a server answers for a range it has no file for. */
export function emptyGlyphRange(fontstack: string, range: string): Uint8Array {
  return encodeGlyphRange(fontstack, range, []);
}
