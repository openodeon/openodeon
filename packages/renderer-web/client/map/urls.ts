/**
 * The map module's pure helpers: where a style's files are read from here, and the selection in
 * the address. No MapLibre, so they run in tests.
 */
import type { StyleSpecification } from "maplibre-gl";
import { FEATURE_PARAM } from "../../src/map-config.ts";

export { FEATURE_PARAM };

const PMTILES = "pmtiles://";

/**
 * A root-relative path as an absolute URL on `base`'s origin, its `{placeholders}` kept as they
 * are (`new URL` would escape them). Anything else is returned as it is.
 */
export function absolute(url: string, base: string): string {
  if (!url.startsWith("/") || url.startsWith("//")) return url;
  return `${new URL(base).origin}${url}`;
}

/** `url` with its first matching prefix replaced. */
export function rewritten(url: string, rewrite: readonly [string, string][]): string {
  for (const [from, to] of rewrite) if (url.startsWith(from)) return to + url.slice(from.length);
  return url;
}

/**
 * The style with every URL it names readable from this page: rewritten by prefix (the admin's
 * preview reads the site's paths elsewhere), made absolute (MapLibre's sprite and worker requests
 * need it), and the glyphs passed through `glyphs`.
 */
export function readStyleUrls(
  style: StyleSpecification,
  at: { base: string; rewrite: readonly [string, string][]; glyphs: (url: string) => string },
): StyleSpecification {
  const read = (url: string) => absolute(rewritten(url, at.rewrite), at.base);
  const out: StyleSpecification = { ...style, sources: { ...style.sources } };
  if (typeof style.sprite === "string") out.sprite = read(style.sprite);
  if (style.glyphs) out.glyphs = at.glyphs(read(style.glyphs));
  for (const [id, source] of Object.entries(style.sources)) {
    const s = { ...source } as Record<string, unknown>;
    if (typeof s.url === "string") {
      s.url = s.url.startsWith(PMTILES) ? PMTILES + read(s.url.slice(PMTILES.length)) : read(s.url);
    }
    if (Array.isArray(s.tiles)) s.tiles = (s.tiles as string[]).map(read);
    out.sources[id] = s as never;
  }
  return out;
}

/** `href` with `?feature=<id>`, or without it for none. Other parameters and the hash are kept. */
export function withFeature(href: string, id: string | null): string {
  const url = new URL(href);
  if (id) url.searchParams.set(FEATURE_PARAM, id);
  else url.searchParams.delete(FEATURE_PARAM);
  return url.href;
}
