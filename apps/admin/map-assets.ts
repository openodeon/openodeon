import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

/**
 * The map's files in the admin, for the map editor: the icon sprite and the glyph
 * ranges of `packages/map-style/assets`, which the style names by URL.
 *
 * - They are copied to `assets/map-<hash>/`, the hash of their bytes, so the server sends them as
 *   immutable and a new sprite or font gets a new address.
 * - `virtual:odeon-map-assets`: their URL templates under the admin's base, as `buildMapStyle`
 *   takes them (`glyphs` with `{fontstack}` and `{range}`, `sprite` without its extension).
 *
 * In development the same paths are served from the package's directory.
 */
const ASSETS = "virtual:odeon-map-assets";
const DIR = fileURLToPath(new URL("../../packages/map-style/assets", import.meta.url));

function filesOf(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesOf(path) : [path];
  });
}

const relName = (file: string) => relative(DIR, file).split(sep).join("/");

/** The directory the files go to: `assets/map-<first 10 hex of their sha256>/`. */
function folder(): string {
  const h = createHash("sha256");
  for (const file of filesOf(DIR).sort()) {
    h.update(relName(file));
    h.update(readFileSync(file));
  }
  return `assets/map-${h.digest("hex").slice(0, 10)}/`;
}

const TYPES: Record<string, string> = {
  ".json": "application/json",
  ".png": "image/png",
  ".pbf": "application/x-protobuf",
  ".txt": "text/plain; charset=utf-8",
};

export function mapAssets(): Plugin {
  let base = "/";
  let dir = "";
  return {
    name: "odeon-map-assets",
    configResolved(config) {
      base = config.base;
      dir = folder();
    },
    resolveId(id) {
      return id === ASSETS ? `\0${id}` : undefined;
    },
    load(id) {
      if (id !== `\0${ASSETS}`) return undefined;
      const at = `${base}${dir}`;
      return `export default ${JSON.stringify({
        glyphs: `${at}glyphs/{fontstack}/{range}.pbf`,
        sprite: `${at}sprite/sprite`,
      })};`;
    },
    generateBundle() {
      for (const file of filesOf(DIR)) {
        this.emitFile({
          type: "asset",
          fileName: `${dir}${relName(file)}`,
          source: readFileSync(file),
        });
      }
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? "").split("?")[0]!;
        if (!path.startsWith(`${base}${dir}`)) return next();
        const name = decodeURIComponent(path.slice(`${base}${dir}`.length));
        const file = join(DIR, name);
        if (name.includes("..") || !filesOf(DIR).includes(file)) return next();
        res.setHeader(
          "content-type",
          TYPES[name.slice(name.lastIndexOf("."))] ?? "application/octet-stream",
        );
        res.end(readFileSync(file));
      });
    },
  };
}
