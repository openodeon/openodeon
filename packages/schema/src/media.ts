/**
 * Widths and heights a media variant may ask for (CONTRACT.md "Media"): enough for every
 * common screen width and the usual proportions (1:1, 4:3, 3:2, 16:9: 640x360, 1024x768, 960x640,
 * 1920x1080, ...). The server renders these only, redirecting another width to the next one.
 *
 * Sizes may be added. Removing a height breaks URLs that clients have built with it.
 */
export const VARIANT_SIZES = [
  64, 96, 128, 144, 160, 192, 240, 256, 288, 320, 360, 384, 432, 480, 512, 540, 576, 640, 720, 768,
  800, 864, 960, 1024, 1080, 1152, 1200, 1280, 1440, 1536, 1600, 1920, 2048, 2160, 2560, 2880, 3200,
  3840,
] as const;

/**
 * The widths the apps ask for, of the ladder: every view of a picture takes the smallest of these
 * that covers it, so views of about the same size show one file, loaded once,
 * and the server renders these of an image when it is uploaded. The apps get them generated
 * (`MediaVariants.widths` in Swift, `MediaVariants.WIDTHS` in Kotlin).
 */
export const APP_VARIANT_WIDTHS = [288, 640, 1280, 2560] as const;

/**
 * How much narrower than its view a picture may be before the next width is taken: a view of
 * 1320 pixels shows the 1280 file, not the 2560 one.
 */
export const APP_VARIANT_SLACK = 1.1;

/**
 * The widths the website offers of an image (`srcset`), whatever the block and however it crops:
 * the apps' and two between them for wide screens. A picture so has the same addresses on every
 * page, and the server renders them when it is uploaded.
 */
export const SITE_VARIANT_WIDTHS = [288, 640, 960, 1280, 1920, 2560] as const;

/**
 * A media item's `thumbhash`: the bytes of a ThumbHash (5 to 25), in base64 with padding.
 */
export const THUMBHASH = /^[A-Za-z0-9+/]{6,34}={0,2}$/;

/** The smallest ladder size at least `px`, or the largest. */
export function ladderSize(px: number): number {
  return VARIANT_SIZES.find((s) => s >= px) ?? VARIANT_SIZES[VARIANT_SIZES.length - 1]!;
}
