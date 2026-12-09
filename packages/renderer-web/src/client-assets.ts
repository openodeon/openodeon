/**
 * The built browser assets of the package (`dist/client/`, written by `scripts/build-client.ts`):
 * where they are and what they are called. For the site, which serves them under `/_/assets/`,
 * and for the admin's build, which copies them. Node only: the renderer itself never imports it.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** `dist/client/manifest.json`. Every value is a file name relative to the directory. */
export interface ClientManifest {
  /** The client runtime, an ES module: `RenderInput.assets.js`. */
  js: string;
  /** The script of the editor's preview frame: the runtime and the morph bridge. */
  preview: string;
  /** Consent and the vendors' loaders, an ES module: `RenderInput.assets.trackers`. */
  trackers: string;
  /** The site's own page counters, an ES module: `RenderInput.assets.insights`. */
  insights: string;
  /** The whole stylesheet as a file: `RenderInput.assets.css`. */
  css: string;
  /** Each font file by its plain name: `RenderInput.assets.fonts`. */
  fonts: Record<string, string>;
  /** The map module, an ES module the runtime imports: `RenderInput.assets.map`. */
  map: string;
  /** MapLibre's worker, which the map module starts from its own directory. */
  mapWorker: string;
  /** MapLibre's stylesheet, which the map module links. */
  mapCss: string;
  /** The checkout's module: `RenderAssets.checkout`. */
  checkout: string;
  /** The order and ticket pages' module: `RenderAssets.tickets`. */
  tickets: string;
}

export interface ClientAssets {
  /** The absolute path of the directory that holds the files. */
  dir: string;
  manifest: ClientManifest;
}

/** Reads the manifest of the built assets. Throws when the package has not been built. */
export function loadClientAssets(): ClientAssets {
  const dir = join(import.meta.dirname, "client");
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as ClientManifest;
  return { dir, manifest };
}
