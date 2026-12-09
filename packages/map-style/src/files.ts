/**
 * The files a server serves for maps: the sprite (`sprite/sprite[@2x].{json,png}`) and the glyph
 * ranges (`glyphs/<fontstack>/<range>.pbf`), by their path under `assets/`. Node only.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const ASSETS_DIR = fileURLToPath(new URL("../assets/", import.meta.url));

const SERVED = /^(sprite\/sprite(@2x)?\.(json|png)|glyphs\/[^/]+\/[0-9]+-[0-9]+\.pbf)$/;

/** Every served file's path under `assets/`, sorted. */
export function assetFiles(dir: string = ASSETS_DIR): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath, e.name)).split(sep).join("/"))
    .filter((p) => SERVED.test(p))
    .sort();
}

/** The first 10 hex digits of the sha256 of the served files' paths and bytes. */
export function assetsVersion(dir: string = ASSETS_DIR): string {
  const hash = createHash("sha256");
  for (const path of assetFiles(dir)) {
    hash.update(`${path}\n`);
    hash.update(readFileSync(join(dir, path)));
  }
  return hash.digest("hex").slice(0, 10);
}
