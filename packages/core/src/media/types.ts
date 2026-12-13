/**
 * The file types the media library holds, as the server sniffs them from the
 * bytes. Raster images and SVG have variants; PDF (floor plans), video (a hero's background) and
 * fonts (a theme's own font file) are served as they are. A video is stored as uploaded: nothing transcodes it. On the server
 * that would need ffmpeg in the image and a job queue. In the browser it would need WebCodecs and
 * a library of several hundred kilobytes, with a result that depends on the uploader's browser.
 */
import { THEME_FONT_FILE_TYPES } from "@openodeon/schema";

export const IMAGE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
  "image/gif",
  "image/svg+xml",
] as const;
export const VIDEO_TYPES = ["video/mp4", "video/webm"] as const;
/** A theme's font file: TrueType or OpenType (`THEME_FONT_FILE_TYPES`). */
export const FONT_TYPES: readonly string[] = THEME_FONT_FILE_TYPES;
export const MEDIA_TYPES: readonly string[] = [
  ...IMAGE_TYPES,
  "application/pdf",
  ...VIDEO_TYPES,
  ...FONT_TYPES,
];

export const isFontType = (contentType: string): boolean => FONT_TYPES.includes(contentType);

/**
 * The largest font file the library takes. A font is read by every browser's and every phone's
 * font engine and downloaded by each app before it shows: a family of Latin, Greek and Cyrillic
 * with all its weights is under 1 MiB, and this leaves room for a large script.
 */
export const FONT_MAX_BYTES = 5 * 1024 * 1024;

export const isVideoType = (contentType: string): boolean =>
  (VIDEO_TYPES as readonly string[]).includes(contentType);

/** Whether variants can be made of a file of this type. */
export const hasVariants = (contentType: string): boolean =>
  (IMAGE_TYPES as readonly string[]).includes(contentType);

/**
 * Types served as attachments: a browser that navigates to one downloads it rather than running it
 * on the server's origin. `<img>` and apps ignore the header, so they still display SVG.
 */
export const ATTACHMENT_TYPES: readonly string[] = [
  "image/svg+xml",
  "application/pdf",
  ...FONT_TYPES,
];
