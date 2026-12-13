/**
 * Image, video and font files as the server's upload reads them: a media item names the type and the size the
 * server reads from its bytes.
 */
import sharp from "sharp";

/** Runs `fn` over `items`, at most `n` at a time. */
export async function pool<T>(items: T[], n: number, fn: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) await fn(items[next++]!);
    }),
  );
}

export interface Measured {
  contentType: string;
  width?: number;
  height?: number;
}

const TYPES: Record<string, string> = {
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml",
};

/** The type and size of a file as the server's upload reads them; undefined for one it refuses. */
export async function measure(bytes: Uint8Array): Promise<Measured | undefined> {
  const ascii = (at: number, n: number) => String.fromCharCode(...bytes.subarray(at, at + n));
  if (bytes.length > 12 && ascii(4, 4) === "ftyp") {
    const brand = ascii(8, 4);
    if (["isom", "iso2", "iso4", "iso5", "iso6", "mp41", "mp42", "avc1", "M4V "].includes(brand))
      return { contentType: "video/mp4" };
  }
  // A font, by its sfnt version tag: TrueType outlines, or CFF.
  if (bytes.length > 12 && bytes[0] === 0 && bytes[1] === 1 && bytes[2] === 0 && bytes[3] === 0)
    return { contentType: "font/ttf" };
  if (bytes.length > 12 && ascii(0, 4) === "OTTO") return { contentType: "font/otf" };
  try {
    const m = await sharp(bytes, { limitInputPixels: false }).metadata();
    const contentType =
      m.format === "heif" && m.compression === "av1" ? "image/avif" : TYPES[m.format ?? ""];
    const width = m.autoOrient?.width ?? m.width;
    const height = m.autoOrient?.height ?? m.height;
    if (!contentType || !width || !height || width * height > 100_000_000) return undefined;
    return { contentType, width, height };
  } catch {
    return undefined;
  }
}

/** A drawing as a PNG of its own size. */
export async function rasterize(svg: string): Promise<Uint8Array> {
  return new Uint8Array(await sharp(Buffer.from(svg)).png().toBuffer());
}
