/**
 * Resized images of a media item (CONTRACT.md "Media"): `<url>/<variant>`, where the
 * width and height come from a fixed ladder. Clients build these URLs; the server renders each
 * variant once and serves it as immutable.
 */

import { ladderSize } from "@openodeon/schema";

/** The smallest size of the ladder (`VARIANT_SIZES`) at least `px`, or the largest. */
export const ladder = ladderSize;

/** `w<w>[-h<h>][-cover].webp`, the only spelling the server accepts for those options. */
export function variantName(width: number, height?: number, cover = false): string {
  return `w${ladder(width)}${height ? `-h${ladder(height)}` : ""}${height && cover ? "-cover" : ""}.webp`;
}

/** A media item as the API returns it (`contentType`, `url`, `fileId` are read). */
export type MediaLike = Readonly<Record<string, unknown>>;

export const isImage = (m: MediaLike) =>
  typeof m.contentType === "string" && m.contentType.startsWith("image/");

/**
 * A media item's public URL as the admin reads it: its path, on the admin's own origin. `url` names
 * the server's public origin (`ODEON_BASE_URL`), which is not always the address the admin
 * is open at (a demo on `localhost` whose links name the machine's network address), and the
 * admin's policy allows images and connections from its own origin only. The server that
 * serves the admin serves the files.
 */
export function ownUrl(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname + u.search;
  } catch {
    return url;
  }
}

/**
 * `src` and `srcSet` of an image shown in a `size` CSS pixel square (cropped to fill it), at 1x
 * and 2x. Without a public URL (a server with no public origin), the stored file itself.
 */
export function thumbSources(m: MediaLike, size: number): { src: string; srcSet?: string } | null {
  if (!isImage(m)) return null;
  if (typeof m.url === "string" && m.url) {
    const base = ownUrl(m.url);
    const at = (px: number) => `${base}/${variantName(px, px, true)}`;
    return { src: at(size), srcSet: `${at(size)} 1x, ${at(size * 2)} 2x` };
  }
  return typeof m.fileId === "string" ? { src: `/v1/files/${m.fileId}` } : null;
}

/** A preview that keeps the image's proportions, `width` CSS pixels wide at most. */
export function previewSource(m: MediaLike, width: number): string | null {
  if (!isImage(m)) return null;
  if (typeof m.url === "string" && m.url) return `${ownUrl(m.url)}/${variantName(width * 2)}`;
  return typeof m.fileId === "string" ? `/v1/files/${m.fileId}` : null;
}
