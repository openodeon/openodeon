/**
 * Media addresses. A media item's `url` is its public address on the API,
 * `…/v1/media-files/{org}/{media}/{signature}`. Pages point at the same file under `urls.media`
 * (`/_/media` on the site), so visitors never need the API host:
 *
 *   {urls.media}/{org}/{media}/{signature}              the original
 *   {urls.media}/{org}/{media}/{signature}/{variant}    a resized image
 *
 * A variant is `w<width>[-h<height>][-cover][-q<quality>].<format>`, with sizes from a fixed
 * ladder. A page names the format itself: an image is offered as AVIF in a `<source>` and as WebP
 * in its `<img>` (`Picture`), so a URL is one file whoever asks.
 *
 * Every image on a page is offered at the same few widths (`SITE_VARIANT_WIDTHS`, up to the first
 * that holds all of it) and whole: a
 * block that shows it in a box of other proportions crops it in CSS. A picture so has the same
 * addresses in a list, on its own page and in every block, and a browser that has loaded one has
 * it for the others.
 *
 * A page given `urls.images` (a media host with a CDN in front) reads resized images there instead,
 * and everything else under `urls.media` still.
 *
 * A media id that is not in the `media` feed, an item without a `url`, and a file that is not an
 * image where an image is asked for, all render nothing.
 */
import { SITE_VARIANT_WIDTHS, type MediaItem } from "@openodeon/schema";
import type { RenderContext } from "./types.ts";

type MediaContext = Pick<RenderContext, "data" | "urls">;

export function mediaItem(ctx: MediaContext, id: string | null | undefined): MediaItem | undefined {
  return id ? ctx.data.get("media", id) : undefined;
}

export function isImage(media: Pick<MediaItem, "contentType">): boolean {
  return media.contentType.startsWith("image/");
}

/**
 * The address of a media item that is a video a browser plays, with its type. Null for
 * anything else: an id that is not in the feed, an image, an item without an address.
 */
export function mediaVideo(
  ctx: MediaContext,
  id: string | null | undefined,
): { src: string; type: string } | null {
  const media = mediaItem(ctx, id);
  if (!media || !/^video\/(mp4|webm)$/.test(media.contentType)) return null;
  const src = mediaUrl(ctx, media);
  return src ? { src, type: media.contentType } : null;
}

/**
 * The address of a media file under `urls.media`, or of one of its variants. Null when the item
 * has no public address.
 */
export function mediaUrl(
  ctx: Pick<RenderContext, "urls">,
  media: Pick<MediaItem, "url"> | undefined,
  variant?: string,
  /** The prefix, when it is not `urls.media`. */
  prefix: string = ctx.urls.media,
): string | null {
  if (!media?.url) return null;
  const tail = mediaTail(media.url);
  if (tail === null) return null;
  return `${prefix}/${tail}${variant ? `/${variant}` : ""}`;
}

/**
 * The tails read so far, by address. An image is asked for once per variant (ten times), and a
 * page of ninety images parsed its addresses 1,859 times.
 */
const tails = new Map<string, string | null>();

/**
 * `{org}/{media}/{signature}`: the last three segments of a media file's address, whatever the
 * API's own prefix is. Null for an address that does not parse or has fewer.
 */
function mediaTail(url: string): string | null {
  let tail = tails.get(url);
  if (tail === undefined) {
    // An install's media are many: the bound is for a process that has seen them all.
    if (tails.size >= 10_000) tails.clear();
    try {
      const segments = new URL(url).pathname.split("/").filter(Boolean).slice(-3);
      tail = segments.length === 3 ? segments.join("/") : null;
    } catch {
      tail = null;
    }
    tails.set(url, tail);
  }
  return tail;
}

export interface ImageOptions {
  /** The widest the image is laid out, in CSS pixels: picks `src`. Default 960. */
  width?: number;
  /** The `sizes` attribute. Default `100vw`. */
  sizes?: string;
  /**
   * Width over height of the box the image fills, e.g. `16 / 9`: the image is cropped to it
   * around its centre, in CSS. Absent: the image keeps its proportions.
   */
  ratio?: number;
}

/**
 * An image ready for `<img>`: same-origin, responsive, with its size and alt text. `src` and
 * `srcset` are WebP variants (an SVG: the file itself).
 */
export interface ImageModel {
  src: string;
  srcset?: string;
  sizes?: string;
  /**
   * The `srcset` of the same variants as AVIF, for a `<source type="image/avif">` before the
   * `<img>`. Absent for an image without variants.
   */
  avif?: string;
  /** The size of the box the image fills: its own, or that of its `ratio`. */
  width?: number;
  height?: number;
  /** The `ratio` asked for: the files are whole, and the `<img>` crops them (`imageStyle`). */
  ratio?: number;
  /**
   * The image's average colour (`#rrggbb`, from its ThumbHash), shown behind it until it has
   * loaded. Absent for an image with transparency, which would show it for good, and for one
   * without a ThumbHash.
   */
  color?: string;
  /** The media item's own alt text. Empty for a decorative image. */
  alt: string;
}

/**
 * The average colour a ThumbHash holds, as `#rrggbb`, or null for one that does not read or that
 * says its image has transparency.
 */
export function thumbhashColor(thumbhash: string | undefined): string | null {
  if (!thumbhash) return null;
  let bytes: string;
  try {
    bytes = atob(thumbhash);
  } catch {
    return null;
  }
  if (bytes.length < 5) return null;
  const header = bytes.charCodeAt(0) | (bytes.charCodeAt(1) << 8) | (bytes.charCodeAt(2) << 16);
  if (header >> 23) return null;
  const l = (header & 63) / 63;
  const p = ((header >> 6) & 63) / 31.5 - 1;
  const q = ((header >> 12) & 63) / 31.5 - 1;
  const b = l - (2 / 3) * p;
  const r = (3 * l - b + q) / 2;
  const g = r - q;
  const hex = (v: number) =>
    Math.round(255 * Math.min(1, Math.max(0, v)))
      .toString(16)
      .padStart(2, "0");
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

/**
 * The `style` of the `<img>` of `image`: its colour behind it, and its `ratio` as `--crop`, which
 * the page's stylesheet turns into the box it is cropped to unless the block's own rules give it
 * another (`img[data-crop]`, design/css.ts). Undefined when it has neither.
 */
export function imageStyle(image: Pick<ImageModel, "ratio" | "color">): string | undefined {
  const parts = [
    ...(image.ratio ? [`--crop:${Math.round(image.ratio * 10000) / 10000}`] : []),
    ...(image.color ? [`background-color:${image.color}`] : []),
  ];
  return parts.length ? parts.join(";") : undefined;
}

/**
 * A media item as a responsive image, or null when it is missing, has no address or is not an
 * image. An SVG is served as it is. A variant is never wider than the original.
 */
export function mediaImage(
  ctx: MediaContext,
  id: string | null | undefined,
  options: ImageOptions = {},
): ImageModel | null {
  const media = mediaItem(ctx, id);
  if (!media || !isImage(media)) return null;
  return imageModel(ctx, media, options);
}

/** What `imageModel` reads of an image: a media item, or a promo's image with its media item's type. */
export type ImageSource = Pick<
  MediaItem,
  "url" | "width" | "height" | "alt" | "contentType" | "thumbhash"
>;

/** An image as `mediaImage` makes it, from the item itself rather than its id. */
export function imageModel(
  ctx: Pick<RenderContext, "urls">,
  media: ImageSource,
  options: ImageOptions = {},
): ImageModel | null {
  const original = mediaUrl(ctx, media);
  if (original === null) return null;
  const alt = media.alt ?? "";
  if (media.contentType === "image/svg+xml") {
    return {
      src: original,
      alt,
      ...(media.width && media.height ? { width: media.width, height: media.height } : {}),
    };
  }
  const { ratio } = options;
  const max = media.width ?? Number.POSITIVE_INFINITY;
  // Each width up to the first that holds the whole image, which the server answers with the
  // image at its own size (it never enlarges): an image 600 wide is offered at 288 and at 600.
  const cover = SITE_VARIANT_WIDTHS.find((w) => w >= max) ?? Number.POSITIVE_INFINITY;
  const widths: number[] = SITE_VARIANT_WIDTHS.filter((w) => w <= cover);
  // How much of a file's width the box shows: all of it, unless the image is wider than the box
  // is, when its sides are cropped away. A file `w` wide then fills a box `w * shown` wide, which
  // is the width its `srcset` candidate declares, so the browser takes a file that fills the box.
  const own = media.width && media.height ? media.width / media.height : undefined;
  const shown = ratio && own && own > ratio ? ratio / own : 1;
  const fills = (w: number) => Math.round(Math.min(w, max) * shown);
  const target = options.width ?? 960;
  const chosen = widths.find((w) => fills(w) >= target) ?? widths.at(-1)!;
  // Resized images come from the media host when the page is given one (`urls.images`).
  const url = (w: number, format = "webp") =>
    mediaUrl(ctx, media, `w${w}.${format}`, ctx.urls.images ?? ctx.urls.media)!;
  const several = widths.length > 1;
  const boxWidth = fills(chosen);
  const size = ratio
    ? { width: boxWidth, height: Math.round(boxWidth / ratio) }
    : media.width && media.height
      ? { width: boxWidth, height: Math.round((media.height * boxWidth) / media.width) }
      : {};
  const color = thumbhashColor(media.thumbhash);
  return {
    src: url(chosen),
    ...(several
      ? {
          srcset: widths.map((w) => `${url(w)} ${fills(w)}w`).join(", "),
          sizes: options.sizes ?? "100vw",
        }
      : {}),
    avif: several
      ? widths.map((w) => `${url(w, "avif")} ${fills(w)}w`).join(", ")
      : url(chosen, "avif"),
    ...size,
    ...(ratio ? { ratio } : {}),
    ...(color ? { color } : {}),
    alt,
  };
}

/** The 1200 by 630 JPEG a social card shows, absolute when the render has an origin. */
export function socialImageUrl(
  ctx: MediaContext & Pick<RenderContext, "origin">,
  id: string | null | undefined,
): string | null {
  const media = mediaItem(ctx, id);
  if (!media || !isImage(media)) return null;
  const url = mediaUrl(ctx, media, "w1200-h630-cover.jpeg");
  return url === null ? null : `${ctx.origin}${url}`;
}

/** A square PNG of an image, `size` pixels wide: the site icon at 32, 180, 192 and 512. */
export function iconUrl(
  ctx: MediaContext,
  id: string | null | undefined,
  size: number,
): string | null {
  const media = mediaItem(ctx, id);
  if (!media || !isImage(media)) return null;
  return mediaUrl(ctx, media, `w${size}-h${size}-cover.png`);
}
