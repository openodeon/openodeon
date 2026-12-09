/**
 * The `app` style's placeholder URLs (CONTRACT.md, "The map"): what an app rewrites before it hands
 * a stored style to MapLibre, and which files it downloads to draw it offline. The stored style
 * never changes; it is kept by its name. The apps run the Rust core's port (`crates/core`,
 * `map::app_style`); both are held to the `appStyles` cases of `packages/schema/vectors/map.json`.
 *
 * - `odeon://map/` is the sprite and glyphs the app bundles (a copy of `assets/`): always the
 *   bundled directory.
 * - `odeon://map-tiles/<org>/<name>.pmtiles`, inside `pmtiles://`, is the map's tile file:
 *   `<API base>/v1/map-tiles/…` online, `<files>/map-tiles/…` offline.
 * - `odeon://media/<org>/<media>/<signature>/<variant>` is an overlay image:
 *   `<API base>/v1/media-files/…` online, `<files>/media/…` offline.
 *
 * URLs are read where a style holds them: `sprite` (a string, or a list of `{ id, url }`), `glyphs`,
 * and each source's `url`, `tiles` and `urls`. Nothing else in the style is touched.
 */

/** The placeholder of the bundled sprite and glyphs. */
export const MAP_APP_ASSETS_PREFIX = "odeon://map/";
/** The placeholder of tile files. */
export const MAP_APP_TILES_PREFIX = "odeon://map-tiles/";
/** The placeholder of media variants (overlay images). */
export const MAP_APP_MEDIA_PREFIX = "odeon://media/";
const PMTILES = "pmtiles://";

/** Where an app's map files are. */
export interface MapAppLocations {
  /** The URL of the app's copy of `assets/`: replaces `odeon://map/`. */
  assets: string;
  /** The API's base URL, everything before `/v1/`. */
  apiBase: string;
  /** The `file://` URL of the offline store's file directory; absent to draw from the API. */
  files?: string | null;
}

/** A file a style needs offline. */
export interface MapAppStyleFile {
  /** Below the store's file directory: `map-tiles/<org>/<name>.pmtiles` or `media/<org>/…`. */
  path: string;
  /** Where to download it, on the API. */
  url: string;
}

const dir = (base: string) => `${base.replace(/\/+$/, "")}/`;

/**
 * A path below a placeholder that can be a file of the store: relative, with no empty, `.` or `..`
 * segment, no query, fragment or backslash. Anything else is drawn from the API only.
 */
export function isMapFilePath(path: string): boolean {
  return (
    path !== "" &&
    !/[?#\\]/.test(path) &&
    path.split("/").every((s) => s !== "" && s !== "." && s !== "..")
  );
}

function rewriteUrl(url: string, at: MapAppLocations): string {
  if (url.startsWith(PMTILES)) return PMTILES + rewriteUrl(url.slice(PMTILES.length), at);
  if (url.startsWith(MAP_APP_ASSETS_PREFIX)) {
    return dir(at.assets) + url.slice(MAP_APP_ASSETS_PREFIX.length);
  }
  const place = (prefix: string, sub: string, api: string) => {
    const rest = url.slice(prefix.length);
    return at.files && isMapFilePath(rest)
      ? `${dir(at.files)}${sub}/${rest}`
      : `${dir(at.apiBase)}v1/${api}/${rest}`;
  };
  if (url.startsWith(MAP_APP_TILES_PREFIX))
    return place(MAP_APP_TILES_PREFIX, "map-tiles", "map-tiles");
  if (url.startsWith(MAP_APP_MEDIA_PREFIX))
    return place(MAP_APP_MEDIA_PREFIX, "media", "media-files");
  return url;
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);

/** Calls `f` on each URL of a style and stores what it returns. */
function eachUrl(style: Json, f: (url: string) => string): void {
  if (typeof style.sprite === "string") style.sprite = f(style.sprite);
  else if (Array.isArray(style.sprite)) {
    for (const e of style.sprite) if (isObject(e) && typeof e.url === "string") e.url = f(e.url);
  }
  if (typeof style.glyphs === "string") style.glyphs = f(style.glyphs);
  if (isObject(style.sources)) {
    for (const source of Object.values(style.sources)) {
      if (!isObject(source)) continue;
      if (typeof source.url === "string") source.url = f(source.url);
      for (const key of ["tiles", "urls"]) {
        const list = source[key];
        if (Array.isArray(list)) {
          list.forEach((u, i) => {
            if (typeof u === "string") list[i] = f(u);
          });
        }
      }
    }
  }
}

/** The style with its placeholders rewritten for `at`: online without `files`, offline with. */
export function mapAppStyle<T extends object>(style: T, at: MapAppLocations): T {
  const copy = structuredClone(style) as Json;
  eachUrl(copy, (url) => rewriteUrl(url, at));
  return copy as T;
}

/**
 * The files a style needs offline: each tile file and overlay image it names, by path, sorted and
 * without repeats. The sprite and glyphs are the app's own and not listed.
 */
export function mapAppStyleFiles(style: object, apiBase: string): MapAppStyleFile[] {
  const files = new Map<string, string>();
  eachUrl(structuredClone(style) as Json, (u) => {
    const url = u.startsWith(PMTILES) ? u.slice(PMTILES.length) : u;
    for (const [prefix, sub] of [
      [MAP_APP_TILES_PREFIX, "map-tiles"],
      [MAP_APP_MEDIA_PREFIX, "media"],
    ] as const) {
      const rest = url.slice(prefix.length);
      if (url.startsWith(prefix) && isMapFilePath(rest)) {
        files.set(`${sub}/${rest}`, rewriteUrl(url, { assets: "", apiBase }));
      }
    }
    return u;
  });
  return [...files.keys()].sort().map((path) => ({ path, url: files.get(path)! }));
}
