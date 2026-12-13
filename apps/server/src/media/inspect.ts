/**
 * Checks a file before it enters the library: the type sniffed from its bytes must be one the
 * library holds, an image must decode as that type, and its size is read (after EXIF orientation,
 * which variants apply) and its ThumbHash made. A video is only sniffed: it has no size here and
 * no variants. A font is sniffed, with its table directory, and held to `FONT_MAX_BYTES`.
 */
import {
  FONT_MAX_BYTES,
  isFontType,
  isVideoType,
  ServiceError,
  type InspectedFile,
} from "@openodeon/core";
import sharp, { type Metadata } from "sharp";
import { sniff, svgHasEntities } from "./sniff.ts";
import { thumbhashOf } from "./thumbhash.ts";

/** Largest image accepted, in pixels (width x height): 100 megapixels. */
export const MAX_PIXELS = 100_000_000;

/** sharp's name for each sniffed image type. */
const SHARP_FORMAT: Record<string, string> = {
  "image/jpeg": "jpeg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "heif",
  "image/svg+xml": "svg",
};

/** Width and height of an image as displayed (EXIF orientation applied). */
export async function imageSize(bytes: Uint8Array): Promise<{ width: number; height: number }> {
  const m = await sharp(bytes, { limitInputPixels: MAX_PIXELS }).metadata();
  const w = m.autoOrient?.width ?? m.width;
  const h = m.autoOrient?.height ?? m.height;
  if (!w || !h) throw new Error("image without a size");
  return { width: w, height: h };
}

export async function inspect(bytes: Uint8Array): Promise<InspectedFile> {
  if (bytes.byteLength === 0) throw new ServiceError("empty_file", 400);
  const contentType = sniff(bytes);
  if (!contentType) throw new ServiceError("unsupported_type", 422);
  // A PDF and a video are kept as they are: nothing here reads inside them.
  if (contentType === "application/pdf" || isVideoType(contentType)) return { bytes, contentType };
  // A font too, past its table directory (`sniff`), and under the size a phone should download.
  if (isFontType(contentType)) {
    if (bytes.byteLength > FONT_MAX_BYTES) throw new ServiceError("font_too_large", 422);
    return { bytes, contentType };
  }
  if (contentType === "image/svg+xml" && svgHasEntities(bytes)) {
    throw new ServiceError("unsupported_type", 422);
  }
  let meta: Metadata;
  try {
    meta = await sharp(bytes, { limitInputPixels: false }).metadata();
  } catch {
    throw new ServiceError("unreadable_image", 422);
  }
  const format = SHARP_FORMAT[contentType];
  if (meta.format !== format || (format === "heif" && meta.compression !== "av1")) {
    throw new ServiceError("unreadable_image", 422);
  }
  const width = meta.autoOrient?.width ?? meta.width;
  const height = meta.autoOrient?.height ?? meta.height;
  if (!width || !height) throw new ServiceError("unreadable_image", 422);
  if (width * height > MAX_PIXELS) throw new ServiceError("image_too_large", 422);
  // An image whose pixels cannot be scaled has no variants either: it is refused here.
  let thumbhash: string;
  try {
    thumbhash = await thumbhashOf(bytes);
  } catch {
    throw new ServiceError("unreadable_image", 422);
  }
  return { bytes, contentType, width, height, thumbhash };
}
