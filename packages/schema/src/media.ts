/**
 * Widths and heights a media variant may ask for (CONTRACT.md "Media"): enough for every
 * common screen width and the usual proportions (1:1, 4:3, 3:2, 16:9: 640x360, 1024x768, 960x640,
 * 1920x1080, ...). The server renders these only, redirecting another width to the next one; the
 * apps get them generated (`MediaVariants.widths` in Swift, `MediaVariants.WIDTHS` in Kotlin).
 *
 * Sizes may be added. Removing a height breaks URLs that clients have built with it.
 */
export const VARIANT_SIZES = [
  64, 96, 128, 144, 160, 192, 240, 256, 288, 320, 360, 384, 432, 480, 512, 540, 576, 640, 720, 768,
  800, 864, 960, 1024, 1080, 1152, 1200, 1280, 1440, 1536, 1600, 1920, 2048, 2160, 2560, 2880, 3200,
  3840,
] as const;

/** The smallest ladder size at least `px`, or the largest. */
export function ladderSize(px: number): number {
  return VARIANT_SIZES.find((s) => s >= px) ?? VARIANT_SIZES[VARIANT_SIZES.length - 1]!;
}
