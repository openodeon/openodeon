/**
 * The file types the media library holds, as the server sniffs them from the
 * bytes. Raster images and SVG have variants; PDF (floor plans) and video (a hero's background)
 * are served as they are. A video is stored as uploaded: nothing transcodes it. On the server
 * that would need ffmpeg in the image and a job queue. In the browser it would need WebCodecs and
 * a library of several hundred kilobytes, with a result that depends on the uploader's browser.
 */
export const IMAGE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
  "image/gif",
  "image/svg+xml",
] as const;
export const VIDEO_TYPES = ["video/mp4", "video/webm"] as const;
export const MEDIA_TYPES: readonly string[] = [...IMAGE_TYPES, "application/pdf", ...VIDEO_TYPES];

export const isVideoType = (contentType: string): boolean =>
  (VIDEO_TYPES as readonly string[]).includes(contentType);

/** Whether variants can be made of a file of this type. */
export const hasVariants = (contentType: string): boolean =>
  (IMAGE_TYPES as readonly string[]).includes(contentType);

/**
 * Types served as attachments: a browser that navigates to one downloads it rather than running it
 * on the server's origin. `<img>` and apps ignore the header, so they still display SVG.
 */
export const ATTACHMENT_TYPES: readonly string[] = ["image/svg+xml", "application/pdf"];
