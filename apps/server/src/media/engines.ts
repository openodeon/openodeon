/**
 * Making a variant, with sharp in this process. The engine is asked for an exact output size
 * (`variantSize` decided it from the stored dimensions), applies EXIF orientation, strips
 * metadata, flattens transparency onto white for JPEG, and crops from the centre for `cover`.
 */
import type { VariantFormat } from "@openodeon/core";
import sharp from "sharp";
import { MAX_PIXELS } from "./inspect.ts";

export interface RenderRequest {
  /** The original's type (sniffed at upload). */
  contentType: string;
  /** Reads the original's bytes. */
  load(): Promise<Uint8Array>;
  width: number;
  height: number;
  fit: "contain" | "cover";
  quality: number;
  format: VariantFormat;
}

export interface VariantEngine {
  render(r: RenderRequest): Promise<Uint8Array>;
}

// Variants run under our own concurrency limit; sharp's operation cache would only hold memory.
sharp.cache(false);

export function sharpEngine(): VariantEngine {
  return {
    async render(r) {
      const input = await r.load();
      let img = sharp(input, { limitInputPixels: MAX_PIXELS, animated: false })
        .rotate()
        .resize(r.width, r.height, {
          fit: r.fit === "cover" ? "cover" : "fill",
          position: "centre",
        });
      switch (r.format) {
        case "jpeg":
          img = img.flatten({ background: "#ffffff" }).jpeg({ quality: r.quality });
          break;
        case "png":
          img = img.png();
          break;
        case "webp":
          img = img.webp({ quality: r.quality });
          break;
        case "avif":
          // Effort 3 of 9: sharp's default, 4, takes two to four times as long for files about a
          // tenth smaller at the widths pages use, and a variant is encoded while its reader waits.
          img = img.avif({ quality: r.quality, effort: 3 });
          break;
      }
      return new Uint8Array(await img.toBuffer());
    },
  };
}
