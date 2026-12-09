/**
 * Builds what a browser loads into `dist/client/`:
 *
 *   site.{hash}.js       the client runtime, `client/index.ts`
 *   preview.{hash}.js    the runtime and the editor's morph bridge, `client/preview-entry.ts`
 *   trackers.{hash}.js   consent and the vendors' loaders, `client/trackers-entry.ts`
 *   insights.{hash}.js   the site's own page counters, `client/insights-entry.ts`
 *   checkout.{hash}.js   the checkout page, `client/tickets/checkout-entry.ts`
 *   tickets.{hash}.js    the order and ticket pages, `client/tickets/entry.ts`
 *   map.{hash}.js        the map module, `client/map/index.ts`: MapLibre GL JS, the
 *                        PMTiles protocol and the style builder, imported by the runtime
 *   map-worker.{hash}.js MapLibre's worker, as it ships, started by the map module
 *   map.{hash}.css       MapLibre's stylesheet, linked by the map module
 *   map/<version>/       the map's sprite and glyphs (`@openodeon/map-style`'s assets, under
 *                        `MAP_ASSETS_VERSION`), which the styles name
 *   site.{hash}.css      `stylesheet()`: the design and every block
 *   fonts/{name}.{hash}.woff2 and each font's licence
 *   manifest.json        the names above, see `ClientManifest` in `src/client-assets.ts`
 *
 * Names carry a hash of the content, so a file can be cached for good. Runs after `tsc` in the
 * package's `build`: the stylesheet comes from the built renderer.
 *
 *   node scripts/build-client.ts
 */
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { MAP_ASSETS_VERSION } from "@openodeon/map-style";
import { ASSETS_DIR as MAP_ASSETS, assetFiles } from "@openodeon/map-style/files";
import type { ClientManifest } from "../src/client-assets.ts";

const root = resolve(fileURLToPath(import.meta.url), "../..");
const OUT = join(root, "dist/client");
const FONTS = join(root, "assets/fonts");
const MAPLIBRE = join(root, "node_modules/maplibre-gl/dist");

const hashOf = (content: Uint8Array | string): string =>
  createHash("sha256").update(content).digest("hex").slice(0, 10);

function emit(name: string, extension: string, content: Uint8Array | string, dir = ""): string {
  const file = `${dir}${name}.${hashOf(content)}.${extension}`;
  writeFileSync(join(OUT, file), content);
  return file;
}

async function bundle(
  entry: string,
  define: Record<string, string> = {},
  legalComments: "none" | "eof" = "none",
): Promise<Uint8Array> {
  const result = await build({
    entryPoints: [join(root, entry)],
    define,
    legalComments,
    bundle: true,
    minify: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    write: false,
    logLevel: "warning",
  });
  const out = result.outputFiles[0];
  if (!out) throw new Error(`esbuild produced no output for ${entry}`);
  return out.contents;
}

export async function buildClient(): Promise<ClientManifest> {
  // One build at a time: a stale hashed file would otherwise ship beside the current one.
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(join(OUT, "fonts"), { recursive: true });

  // The map: its worker and stylesheet first, so the module names them.
  const mapWorker = emit(
    "map-worker",
    "js",
    readFileSync(join(MAPLIBRE, "maplibre-gl-worker.mjs")),
  );
  const mapCss = emit("map", "css", readFileSync(join(MAPLIBRE, "maplibre-gl.css")));
  const map = emit(
    "map",
    "js",
    await bundle(
      "client/map/index.ts",
      {
        __ODEON_MAP_WORKER__: JSON.stringify(`./${mapWorker}`),
        __ODEON_MAP_CSS__: JSON.stringify(`./${mapCss}`),
      },
      "eof",
    ), // MapLibre's and PMTiles' licences stay with them
  );
  for (const file of assetFiles()) {
    const to = join(OUT, "map", MAP_ASSETS_VERSION, file);
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(join(MAP_ASSETS, file), to);
  }

  const js = emit("site", "js", await bundle("client/index.ts"));
  const preview = emit("preview", "js", await bundle("client/preview-entry.ts"));
  const trackers = emit("trackers", "js", await bundle("client/trackers-entry.ts"));
  const insights = emit("insights", "js", await bundle("client/insights-entry.ts"));
  const checkout = emit("checkout", "js", await bundle("client/tickets/checkout-entry.ts"));
  // lean-qr's licence stays with it.
  const tickets = emit("tickets", "js", await bundle("client/tickets/entry.ts", {}, "eof"));

  const renderer = (await import(pathToFileURL(join(root, "dist/index.js")).href)) as {
    stylesheet(): string;
  };
  const css = emit("site", "css", renderer.stylesheet());

  const fonts: Record<string, string> = {};
  for (const file of readdirSync(FONTS).sort()) {
    if (file.endsWith(".woff2"))
      fonts[file] = emit(
        file.slice(0, -".woff2".length),
        "woff2",
        readFileSync(join(FONTS, file)),
        "fonts/",
      );
    else copyFileSync(join(FONTS, file), join(OUT, "fonts", file));
  }

  const manifest: ClientManifest = {
    js,
    preview,
    trackers,
    insights,
    css,
    fonts,
    map,
    mapWorker,
    mapCss,
    checkout,
    tickets,
  };
  writeFileSync(join(OUT, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const manifest = await buildClient();
  process.stdout.write(
    `client: ${manifest.js}, ${manifest.preview}, ${manifest.trackers}, ${manifest.insights}, ${manifest.checkout}, ${manifest.tickets}, ${manifest.map}, ${manifest.css}, ${Object.keys(manifest.fonts).length} fonts\n`,
  );
}
