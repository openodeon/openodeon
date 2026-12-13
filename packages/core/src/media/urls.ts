/**
 * Public addresses of media.
 *
 *   <base>/v1/media-files/<org id>/<media id>/<signature>              the original file
 *   <base>/v1/media-files/<org id>/<media id>/<signature>/<variant>    a resized image
 *
 * The signature is the signing key's id and an HMAC of the organization, the media id and its file
 * id, so a URL names one version of one item: it changes when the file does, which is what lets
 * every response be cached as immutable. Nobody can address a media item without being handed its
 * URL, or another organization's file with a valid signature of their own. The organization id is
 * in the path because the public route has no session to find it from. It is not a secret.
 *
 * Clients build variant URLs themselves from `url`, so the signature cannot cover the size. What
 * bounds the variants an image can have is the grammar below: widths and heights from a fixed
 * ladder (`VARIANT_SIZES`, in @openodeon/schema), two fits, four qualities and four formats. A
 * width off the ladder is parsed as the next ladder width (above the largest: the largest), and the
 * route redirects it there, so an app built with another ladder still gets its pictures and each
 * render has one URL; a height off the ladder and anything else outside the grammar is refused.
 * A URL cannot make the server render an arbitrary size: at most 38 x (1 + 38 x 2) x 4 x 4 renders
 * of one image, fewer in practice since no variant is larger than its original. The website adds
 * a few boxes off the ladder (`SITE_VARIANTS`), each accepted under one spelling only.
 *
 * A variant's URL names its bytes: the format is part of it, and nothing about the request changes
 * the answer. That is what lets a rendered variant be stored once, under a key made from its URL's
 * path (`variantStorageKey`), and served from there by the server or by a CDN that reads the file
 * store itself.
 *
 * Variant: `w<width>[-h<height>][-cover][-q<quality>].<format>`
 *
 * - `width`: at least 1, rounded up to the ladder. `height`: from `VARIANT_SIZES`. Without a
 *   height the image keeps its proportions.
 * - `cover`: fill the whole box, cropping the centre (needs a height). The default fits the image
 *   inside the box.
 * - `quality`: from `VARIANT_QUALITIES` except the default, 80, which is never written.
 * - `format`: `avif`, `webp`, `jpeg` or `png`.
 *
 * An image is never enlarged: a box larger than the image gives the image at its own size (with
 * `cover`, the largest centred crop of the box's proportions).
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { ladderSize, VARIANT_SIZES } from "@openodeon/schema";
import { deriveKeys, type DerivedKey, type Keyring } from "../keyring.ts";

export { VARIANT_SIZES };
/**
 * The variants the website asks for besides responsive images: the 1200 by 630 JPEG of a
 * social card, and the site icon as a square PNG at 32, 180, 192 and 512. The sizes 630, 32 and
 * 180 are not on the ladder: they exist in these variants only, written exactly this way.
 */
export const SITE_VARIANTS = [
  "w1200-h630-cover.jpeg",
  "w32-h32-cover.png",
  "w180-h180-cover.png",
  "w192-h192-cover.png",
  "w512-h512-cover.png",
] as const;
export const VARIANT_QUALITIES = [50, 65, 80, 95] as const;
export const VARIANT_QUALITY_DEFAULT = 80;
export const VARIANT_FORMATS = ["avif", "webp", "jpeg", "png"] as const;
export type VariantFormat = (typeof VARIANT_FORMATS)[number];

export interface Variant {
  width: number;
  height?: number;
  fit: "contain" | "cover";
  quality: number;
  format: VariantFormat;
}

const SPEC = /^w([0-9]+)(?:-h([0-9]+))?(-cover)?(?:-q([0-9]+))?\.([a-z]+)$/;
const sizes = new Set<number>(VARIANT_SIZES);
const qualities = new Set<number>(VARIANT_QUALITIES);
const siteVariants = new Set<string>(SITE_VARIANTS);

/**
 * The variant a path segment names, its width rounded up to the ladder, or null when it is not
 * one, or not written canonically.
 */
export function parseVariant(spec: string): Variant | null {
  const m = SPEC.exec(spec);
  if (!m) return null;
  if (!(VARIANT_FORMATS as readonly string[]).includes(m[5]!)) return null;
  const v: Variant = {
    width: Number(m[1]),
    fit: m[3] ? "cover" : "contain",
    quality: m[4] === undefined ? VARIANT_QUALITY_DEFAULT : Number(m[4]),
    format: m[5] as VariantFormat,
  };
  if (m[2] !== undefined) v.height = Number(m[2]);
  if (v.fit === "cover" && v.height === undefined) return null;
  if (!qualities.has(v.quality)) return null;
  // One spelling per variant: leading zeros and an explicit default quality are refused.
  if (formatVariant(v) !== spec) return null;
  if (siteVariants.has(spec)) return v;
  if (v.width < 1 || (v.height !== undefined && !sizes.has(v.height))) return null;
  return { ...v, width: ladderSize(v.width) };
}

/** The canonical path segment of a variant. */
export function formatVariant(v: Variant): string {
  return (
    `w${v.width}` +
    (v.height !== undefined ? `-h${v.height}` : "") +
    (v.fit === "cover" ? "-cover" : "") +
    (v.quality !== VARIANT_QUALITY_DEFAULT ? `-q${v.quality}` : "") +
    `.${v.format}`
  );
}

/**
 * The output size of a variant of a `width` x `height` image (after EXIF orientation), never
 * larger than the image. Both engines are asked for exactly this size, so they agree.
 */
export function variantSize(
  width: number,
  height: number,
  v: Pick<Variant, "width" | "height" | "fit">,
): { width: number; height: number } {
  const round = (n: number) => Math.max(1, Math.round(n));
  if (v.fit === "cover" && v.height !== undefined) {
    // Scale that makes the image cover the box; above 1 it would enlarge, so shrink the box.
    const k = Math.max(v.width / width, v.height / height);
    return k <= 1
      ? { width: v.width, height: v.height }
      : { width: round(v.width / k), height: round(v.height / k) };
  }
  const k = Math.min(1, v.width / width, v.height !== undefined ? v.height / height : 1);
  return { width: round(width * k), height: round(height * k) };
}

export const VARIANT_CONTENT_TYPES: Record<VariantFormat, string> = {
  avif: "image/avif",
  webp: "image/webp",
  jpeg: "image/jpeg",
  png: "image/png",
};

export interface MediaAddress {
  orgId: string;
  id: string;
  fileId: string;
}

/** Where rendered variants are kept in the file store: outside every organization's own prefix. */
export const MEDIA_VARIANTS_PREFIX = "media-variants";

/**
 * The file store's key of a rendered variant: `media-variants` and the path of its URL,
 * `media-variants/v1/media-files/<org id>/<media id>/<signature>/<variant>`. A CDN whose origin is
 * the file store under `media-variants` finds a stored variant at the URL's own path. `signature`
 * is the one the URL carries, which the caller has verified, and `spec` a canonical variant.
 */
export function variantStorageKey(
  m: Pick<MediaAddress, "orgId" | "id">,
  signature: string,
  spec: string,
): string {
  return `${mediaVariantsPrefix(m.orgId)}${m.id}/${signature}/${spec}`;
}

/** The prefix of every stored variant of an organization's media, ending with `/`. */
export function mediaVariantsPrefix(orgId: string): string {
  return `${MEDIA_VARIANTS_PREFIX}/v1/media-files/${encodeURIComponent(orgId)}/`;
}

export interface MediaUrls {
  /** The public URL of a media item's original, and the base of its variants. */
  url(m: MediaAddress): string;
  /** Path below the server's origin (`/v1/media-files/...`). */
  path(m: MediaAddress): string;
  /** The signature of the item's URLs made now: the last segment of `path`. */
  signature(m: MediaAddress): string;
  /** Whether `signature` is the one `m` has. Constant time. */
  verify(m: MediaAddress, signature: string): boolean;
}

/** HKDF label of the signing keys; a signature starts with its key's id. */
const LABEL = "openodeon media urls v1";
const KEY_ID_LENGTH = 4;
const MAC_LENGTH = 22;

/**
 * The signing keys, derived from the install's secrets keyring (`ODEON_SECRETS_KEY`, then each of
 * `ODEON_SECRETS_KEY_PREVIOUS`), the current one first.
 */
export function mediaUrlKeys(ring: Keyring): DerivedKey[] {
  return deriveKeys(ring, LABEL, KEY_ID_LENGTH);
}

/**
 * Signs media addresses. `baseUrl` is the public address media is served at (ODEON_MEDIA_BASE_URL,
 * else ODEON_BASE_URL); `keys` come from `mediaUrlKeys`. A signature is the signing key's id (4
 * characters) and 22 characters of the HMAC: URLs are made with the current key, and a URL made
 * with an older key verifies while that key is in the keyring. Rotating the secrets key changes every media URL made after it, which
 * costs clients one download of each image; URLs already handed out (app bundles, cached pages)
 * keep working until their key leaves `ODEON_SECRETS_KEY_PREVIOUS`.
 */
export function mediaUrls(baseUrl: string, keys: readonly DerivedKey[]): MediaUrls {
  const base = baseUrl.replace(/\/+$/, "");
  const current = keys[0];
  if (!current) throw new Error("mediaUrls needs a key");
  const mac = (key: Buffer, m: MediaAddress) =>
    createHmac("sha256", key)
      .update(`${m.orgId}\n${m.id}\n${m.fileId}`)
      .digest("base64url")
      .slice(0, MAC_LENGTH);
  const sign = (m: MediaAddress) => current.id + mac(current.key, m);
  const path = (m: MediaAddress) =>
    `/v1/media-files/${encodeURIComponent(m.orgId)}/${m.id}/${sign(m)}`;
  return {
    path,
    signature: sign,
    url: (m) => base + path(m),
    verify(m, signature) {
      if (signature.length !== KEY_ID_LENGTH + MAC_LENGTH) return false;
      const id = signature.slice(0, KEY_ID_LENGTH);
      const got = Buffer.from(signature.slice(KEY_ID_LENGTH));
      // Two keys of a ring may share an id: each is tried.
      let ok = false;
      for (const k of keys) {
        if (k.id !== id) continue;
        const want = Buffer.from(mac(k.key, m));
        if (want.length === got.length && timingSafeEqual(want, got)) ok = true;
      }
      return ok;
    },
  };
}
