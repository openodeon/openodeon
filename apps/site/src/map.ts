/**
 * The map's files on the site's host, so a page's `connect-src 'self'` holds:
 *
 *   /_/map/styles/{name}.json             a map's `web` style, read from the server's
 *                                         `/v1/map-styles/{name}`, immutable
 *   /_/assets/map/{version}/glyphs/...    a glyph range the build has no file for answers an
 *                                         empty range (`emptyGlyphRange`), so MapLibre never
 *                                         meets a 404 (the rest of `/_/assets/map/` are files of
 *                                         the renderer's build, see `assets.ts`)
 *
 * Styles are named by their content, so the few a site's pages name are kept in memory.
 */
import { emptyGlyphRange, MAP_ASSETS_VERSION } from "@openodeon/map-style";
import type { ApiClient } from "./api.ts";
import { CACHE_IMMUTABLE, NO_STORE } from "./cache.ts";

const STYLE_FILE = /^([0-9a-f]{64})\.json$/;
const GLYPH_RANGE = /^map\/([0-9a-f]+)\/glyphs\/([^/]+)\/([0-9]+)-([0-9]+)\.pbf$/;
/** Styles kept in memory, the least recently used dropped first. */
export const MAP_STYLES_MAX = 64;

const json = "application/json; charset=utf-8";

/** An empty glyph range for a path of `/_/assets/` that names one this build has no file for. */
export function missingGlyphRange(path: string): Uint8Array | null {
  const m = GLYPH_RANGE.exec(path);
  if (!m || m[1] !== MAP_ASSETS_VERSION) return null;
  const [start, end] = [Number(m[3]), Number(m[4])];
  if (start % 256 !== 0 || end !== start + 255 || start > 65280) return null;
  let fontstack: string;
  try {
    fontstack = decodeURIComponent(m[2]!);
  } catch {
    return null;
  }
  return emptyGlyphRange(fontstack, `${start}-${end}`);
}

export function mapStyles(api: ApiClient) {
  const kept = new Map<string, string>();
  return async function serveMapStyle(file: string): Promise<Response> {
    const name = STYLE_FILE.exec(file)?.[1];
    if (!name) return new Response(null, { status: 404, headers: { "cache-control": NO_STORE } });
    let body = kept.get(name);
    if (body === undefined) {
      let res: Response;
      try {
        res = await api.mapStyle(name);
      } catch {
        return new Response(null, { status: 502, headers: { "cache-control": NO_STORE } });
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        const status = res.status === 404 ? 404 : 502;
        return new Response(null, { status, headers: { "cache-control": NO_STORE } });
      }
      body = await res.text();
      if (kept.size >= MAP_STYLES_MAX) kept.delete(kept.keys().next().value!);
    } else {
      kept.delete(name);
    }
    kept.set(name, body);
    return new Response(body, {
      status: 200,
      headers: { "content-type": json, "cache-control": CACHE_IMMUTABLE, etag: `"${name}"` },
    });
  };
}
