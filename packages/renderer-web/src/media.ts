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
 * A page given `urls.images` (a media host with a CDN in front) reads resized images there instead,
 * and everything else under `urls.media` still.
 *
 * A media id that is not in the `media` feed, an item without a `url`, and a file that is not an
 * image where an image is asked for, all render nothing.
 */
import { ladderSize, VARIANT_SIZES, type MediaItem } from "@openodeon/schema";
import type { RenderContext } from "./types.ts";

type MediaContext = Pick<RenderContext, "data" | "urls">;

/** The widths and heights a variant may ask for, shared with the server and the apps. */
const LADDER = new Set<number>(VARIANT_SIZES);

/** Widths a responsive image offers, when the caller names none. */
const DEFAULT_WIDTHS = [320, 480, 640, 960, 1280, 1920, 2560] as const;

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
  let segments: string[];
  try {
    segments = new URL(media.url).pathname.split("/").filter(Boolean);
  } catch {
    return null;
  }
  // `{org}/{media}/{signature}`: the last three segments, whatever the API's own prefix is.
  const tail = segments.slice(-3);
  if (tail.length !== 3) return null;
  return `${prefix}/${tail.join("/")}${variant ? `/${variant}` : ""}`;
}

export interface ImageOptions {
  /** The widest the image is laid out, in CSS pixels: picks `src`. Default 960. */
  width?: number;
  /** The `sizes` attribute. Default `100vw`. */
  sizes?: string;
  /** Width over height of a cropped box, e.g. `16 / 9`. Absent: the image keeps its proportions. */
  ratio?: number;
  /** The widths offered in `srcset`. Default 320 to 2560. */
  widths?: readonly number[];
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
  width?: number;
  height?: number;
  /** The media item's own alt text. Empty for a decorative image. */
  alt: string;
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
export type ImageSource = Pick<MediaItem, "url" | "width" | "height" | "alt" | "contentType">;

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
  const height = (w: number) => (ratio ? w / ratio : undefined);
  const variant = (w: number, format: string) =>
    `${ratio ? `w${w}-h${height(w)}-cover` : `w${w}`}.${format}`;
  const max = media.width ?? Number.POSITIVE_INFINITY;
  // Each width on the ladder (rounded up, as the server would), once, with a height on it too.
  const steps = [...new Set((options.widths ?? DEFAULT_WIDTHS).map(ladderSize))].filter((w) => {
    const h = height(w);
    return h === undefined || LADDER.has(h);
  });
  let widths = steps.filter((w) => w <= max);
  // An image narrower than every step: the smallest step, which the server never enlarges.
  if (widths.length === 0) widths = steps.slice(0, 1);
  if (widths.length === 0) return { src: original, alt };
  const target = options.width ?? 960;
  const chosen = widths.find((w) => w >= target) ?? widths.at(-1)!;
  // Resized images come from the media host when the page is given one (`urls.images`).
  const url = (w: number, format = "webp") =>
    mediaUrl(ctx, media, variant(w, format), ctx.urls.images ?? ctx.urls.media)!;
  const several = widths.length > 1;
  const size =
    media.width && media.height
      ? {
          width: Math.min(chosen, media.width),
          height: Math.round(
            ratio
              ? Math.min(chosen, media.width) / ratio
              : (media.height * Math.min(chosen, media.width)) / media.width,
          ),
        }
      : ratio
        ? { width: chosen, height: Math.round(chosen / ratio) }
        : {};
  return {
    src: url(chosen),
    ...(several
      ? { srcset: widths.map((w) => `${url(w)} ${w}w`).join(", "), sizes: options.sizes ?? "100vw" }
      : {}),
    avif: several ? widths.map((w) => `${url(w, "avif")} ${w}w`).join(", ") : url(chosen, "avif"),
    ...size,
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
