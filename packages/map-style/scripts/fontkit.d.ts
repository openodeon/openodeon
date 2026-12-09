// The part of fontkit (MIT, no types of its own) the glyph script uses.
declare module "fontkit" {
  interface PathCommand {
    command: "moveTo" | "lineTo" | "quadraticCurveTo" | "bezierCurveTo" | "closePath";
    args: number[];
  }
  interface Glyph {
    id: number;
    advanceWidth: number;
    path: { commands: PathCommand[] };
  }
  interface Font {
    unitsPerEm: number;
    characterSet: number[];
    hasGlyphForCodePoint(codePoint: number): boolean;
    glyphForCodePoint(codePoint: number): Glyph;
    getVariation(settings: Record<string, number>): Font;
  }
  export function create(buffer: Uint8Array): Font;
}

// wawoff2 (MIT): Google's WOFF2 decoder in WebAssembly.
declare module "wawoff2" {
  const wawoff2: { decompress(buffer: Uint8Array): Promise<Uint8Array> };
  export default wawoff2;
}
