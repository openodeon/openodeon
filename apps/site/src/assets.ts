/**
 * `/_/assets/*`: the renderer's build of what a
 * browser loads (`dist/client/`, see `loadClientAssets()`): the client runtime, the stylesheet and
 * the bundled fonts, under names that hold a hash of their content, so they are immutable, and the
 * map's module, worker, stylesheet, sprite and glyphs (the sprite and glyphs under the
 * version of their content). Every file is read once at start and served from memory.
 *
 * The editor's preview script (`preview.{hash}.js`) is left out: only the admin's frame loads it,
 * and the admin serves its own copy. The manifest and the fonts' licence files are not served.
 */
import { readdirSync, readFileSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";
import type { RenderAssets } from "@openodeon/renderer-web";
import { loadClientAssets, type ClientAssets } from "@openodeon/renderer-web/client-assets";
import { missingGlyphRange } from "./map.ts";

const TYPES: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
  // The map's sprite and glyphs, under `map/<version>/`.
  ".json": "application/json",
  ".png": "image/png",
  ".pbf": "application/x-protobuf",
};

/** A path with its escapes undone (a fontstack has spaces), or as it is when it has bad ones. */
function decoded(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

export interface AssetFile {
  body: Buffer;
  contentType: string;
}

export interface Assets {
  /** What the renderer is told: the names of the script, the stylesheet and each font. */
  render: RenderAssets;
  /** A file by its path under `/_/assets/`. */
  get(path: string): AssetFile | undefined;
}

/**
 * The renderer's client build, or the one given. Throws when the renderer has not been built:
 * the image always holds the build, and `pnpm build` writes it.
 */
export function loadAssets(client: ClientAssets = loadClientAssets()): Assets {
  const { dir, manifest } = client;
  const served = new Map<string, AssetFile>();
  const skip = new Set(["manifest.json", manifest.preview]);
  for (const entry of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    const path = relative(dir, join(entry.parentPath, entry.name)).split(sep).join("/");
    const contentType = TYPES[extname(path)];
    if (contentType && !skip.has(path)) {
      served.set(path, { body: readFileSync(join(dir, path)), contentType });
    }
  }
  for (const name of [
    manifest.js,
    manifest.trackers,
    manifest.insights,
    manifest.checkout,
    manifest.tickets,
    manifest.css,
    manifest.map,
    manifest.mapWorker,
    manifest.mapCss,
    ...Object.values(manifest.fonts),
  ]) {
    if (!served.has(name)) throw new Error(`client build: ${name} is missing from ${dir}`);
  }
  return {
    render: {
      js: manifest.js,
      trackers: manifest.trackers,
      insights: manifest.insights,
      checkout: manifest.checkout,
      tickets: manifest.tickets,
      css: manifest.css,
      fonts: manifest.fonts,
      map: manifest.map,
    },
    get: (path) => {
      const file = served.get(path) ?? served.get(decoded(path));
      if (file) return file;
      // A glyph range the font has no file for: empty, so the map never meets a 404.
      const empty = missingGlyphRange(path);
      return empty ? { body: Buffer.from(empty), contentType: TYPES[".pbf"]! } : undefined;
    },
  };
}
