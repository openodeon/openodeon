import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { loadClientAssets, type ClientManifest } from "@openodeon/renderer-web/client-assets";
import type { Plugin } from "vite";

/**
 * The website's browser assets in the admin, for the site editor's preview.
 *
 * - The renderer's client build (`packages/renderer-web/dist/client/`: the runtime, the preview
 *   script, the stylesheet and the fonts) is copied byte for byte to `assets/site/`, where the
 *   server sends it as immutable and to any origin.
 * - `preview.html`, the document of the preview frame, is written from the client manifest: the
 *   stylesheet, the one script `preview.js`, an empty body. The server sends it with a policy of
 *   its own (`apps/server/src/admin-static.ts`).
 * - `app-preview.html`, the document of the app's phone frame: the same script and no stylesheet,
 *   since an app screen's document carries its own (`@openodeon/renderer-web/app`).
 * - `virtual:odeon-site-assets`: where the files are and what they are called, for the engine.
 * - `virtual:odeon-site-catalogs`: `{ <locale>: () => import(...) }` of the compiled `site`
 *   catalog, so the engine loads the locales a preview shows.
 * - `.vite/chunks.json`: every chunk of the build with its modules and imports, which
 *   `scripts/size.ts` (`pnpm admin:size`) checks.
 *
 * In development the same paths are served from the renderer's directory.
 */
const ASSETS = "virtual:odeon-site-assets";
const CATALOGS = "virtual:odeon-site-catalogs";
const CATALOG = "virtual:odeon-site-catalog/";
const SITE_CATALOG = fileURLToPath(
  new URL("../../packages/i18n/src/generated/site.json", import.meta.url),
);

/** The admin's path of the site assets, under the app's base. */
const SITE_DIR = "assets/site/";

/** The frame's document: the stylesheet, the preview script, nothing else. */
export function previewHtml(base: string, manifest: ClientManifest): string {
  const at = `${base}${SITE_DIR}`;
  return [
    "<!doctype html>",
    // The frame scrolls by itself: no rubber band at its edges, nothing handed to the admin's page.
    '<html style="overscroll-behavior:none"><head><meta charset="utf-8">',
    `<link rel="stylesheet" href="${at}${manifest.css}">`,
    `<script type="module" src="${at}${manifest.preview}"></script>`,
    "</head><body></body></html>",
    "",
  ].join("\n");
}

/** The phone frame's document: the preview script alone. An app screen brings its own styles. */
export function appPreviewHtml(base: string, manifest: ClientManifest): string {
  return [
    "<!doctype html>",
    '<html style="overscroll-behavior:none"><head><meta charset="utf-8">',
    `<script type="module" src="${base}${SITE_DIR}${manifest.preview}"></script>`,
    "</head><body></body></html>",
    "",
  ].join("\n");
}

/** Every file under `dir`, at any depth. */
export function filesOf(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesOf(path) : [path];
  });
}

const TYPES: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".pbf": "application/x-protobuf",
};

export function siteAssets(): Plugin {
  let base = "/";
  const client = () => loadClientAssets();
  return {
    name: "odeon-site-assets",
    configResolved(config) {
      base = config.base;
    },
    resolveId(id) {
      if (id === ASSETS || id === CATALOGS || id.startsWith(CATALOG)) return `\0${id}`;
      return undefined;
    },
    load(id) {
      if (id === `\0${ASSETS}`) {
        const { manifest } = client();
        return `export default ${JSON.stringify({ base: `${base}${SITE_DIR}`, ...manifest })};`;
      }
      if (id === `\0${CATALOGS}` || id.startsWith(`\0${CATALOG}`)) {
        this.addWatchFile(SITE_CATALOG);
        const catalogs = JSON.parse(readFileSync(SITE_CATALOG, "utf8")) as Record<string, unknown>;
        if (id === `\0${CATALOGS}`) {
          const entries = Object.keys(catalogs).map(
            (l) => `${JSON.stringify(l)}: () => import(${JSON.stringify(CATALOG + l)})`,
          );
          return `export default {${entries.join(",")}};`;
        }
        const locale = id.slice(`\0${CATALOG}`.length);
        return `export default ${JSON.stringify(catalogs[locale] ?? {})};`;
      }
      return undefined;
    },
    generateBundle(_options, bundle) {
      const { dir, manifest } = client();
      for (const file of filesOf(dir)) {
        const name = relative(dir, file).split(sep).join("/");
        if (name === "manifest.json") continue;
        this.emitFile({
          type: "asset",
          fileName: `${SITE_DIR}${name}`,
          source: readFileSync(file),
        });
      }
      this.emitFile({
        type: "asset",
        fileName: "preview.html",
        source: previewHtml(base, manifest),
      });
      this.emitFile({
        type: "asset",
        fileName: "app-preview.html",
        source: appPreviewHtml(base, manifest),
      });
      const chunks: Record<string, unknown> = {};
      for (const [fileName, out] of Object.entries(bundle)) {
        if (out.type !== "chunk") continue;
        chunks[fileName] = {
          isEntry: out.isEntry,
          isDynamicEntry: out.isDynamicEntry,
          facadeModuleId: out.facadeModuleId,
          imports: out.imports,
          dynamicImports: out.dynamicImports,
          modules: Object.keys(out.modules),
          assets: [...(out.viteMetadata?.importedAssets ?? [])],
        };
      }
      this.emitFile({
        type: "asset",
        fileName: ".vite/chunks.json",
        source: `${JSON.stringify(chunks, null, 1)}\n`,
      });
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? "").split("?")[0]!;
        const { dir, manifest } = client();
        if (path === `${base}preview.html`) {
          res.setHeader("content-type", "text/html; charset=utf-8");
          res.end(previewHtml(base, manifest));
          return;
        }
        if (path === `${base}app-preview.html`) {
          res.setHeader("content-type", "text/html; charset=utf-8");
          res.end(appPreviewHtml(base, manifest));
          return;
        }
        if (!path.startsWith(`${base}${SITE_DIR}`)) return next();
        const name = decodeURIComponent(path.slice(`${base}${SITE_DIR}`.length));
        const file = join(dir, name);
        if (name.includes("..") || !filesOf(dir).includes(file)) return next();
        const ext = name.slice(name.lastIndexOf("."));
        res.setHeader("content-type", TYPES[ext] ?? "application/octet-stream");
        res.setHeader("access-control-allow-origin", "*");
        res.end(readFileSync(file));
      });
    },
  };
}
