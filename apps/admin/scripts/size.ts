/**
 * `pnpm admin:size`: the budgets of the site editor in the admin's build, measured as
 * `pnpm wasm:size` does (gzip -9). Reads `dist/.vite/chunks.json`, which `site-assets.ts` writes.
 *
 * - The engine chunk (the renderer, `compileSite`, the wasm glue, the site strings' translator):
 *   every chunk `import("./engine-entry.ts")` loads that the admin's entry does not already hold.
 *   The app screen renderer and the apps' strings are not in it: the engine loads them with
 *   `import()` when it first draws an app screen (`editor/preview/app-render.ts`).
 * - `core_bg.wasm`.
 * - `preview.js`, the script of the preview frame.
 * - The admin's entry and what it imports statically hold no module of `@openodeon/core`,
 *   `@openodeon/core-wasm`, `@openodeon/renderer-web` or `hono`: sign-in never loads the engine.
 * - The map editor's canvas: every chunk `import("./canvas/index.tsx")` loads that the
 *   entry does not hold (MapLibre GL JS, terra-draw, PMTiles), and MapLibre's worker file. The
 *   entry holds none of them either.
 *
 *   pnpm --filter @openodeon/admin build && pnpm admin:size
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const KIB = 1024;
export const BUDGETS = {
  engine: 120 * KIB,
  wasm: 300 * KIB,
  preview: 30 * KIB,
  mapCanvas: 380 * KIB,
  mapWorker: 170 * KIB,
};

interface Chunk {
  isEntry: boolean;
  isDynamicEntry: boolean;
  facadeModuleId: string | null;
  imports: string[];
  dynamicImports: string[];
  modules: string[];
}

/** Module paths the entry must not hold. */
const FORBIDDEN = [
  /\/packages\/core\//,
  /\/crates\/bindings-wasm\//,
  /\/packages\/renderer-web\//,
  /\/node_modules\/(\.pnpm\/[^/]+\/node_modules\/)?hono\//,
  /\/node_modules\/(\.pnpm\/[^/]+\/node_modules\/)?(maplibre-gl|terra-draw|terra-draw-maplibre-gl-adapter|pmtiles)\//,
];

const dist = resolve(fileURLToPath(import.meta.url), "../../dist");
const gz = (file: string) => gzipSync(readFileSync(join(dist, file)), { level: 9 }).byteLength;
const kib = (n: number) => `${(n / KIB).toFixed(1)} KiB`;

function closure(chunks: Record<string, Chunk>, from: string): Set<string> {
  const seen = new Set<string>();
  const walk = (f: string) => {
    if (seen.has(f)) return;
    seen.add(f);
    for (const i of chunks[f]?.imports ?? []) walk(i);
  };
  walk(from);
  return seen;
}

export function measure(): { ok: boolean; lines: string[] } {
  const lines: string[] = [];
  let ok = true;
  const map = join(dist, ".vite/chunks.json");
  if (!existsSync(map)) {
    return { ok: false, lines: [`admin-size: ${map} not found: build the admin first`] };
  }
  const chunks = JSON.parse(readFileSync(map, "utf8")) as Record<string, Chunk>;
  const entries = Object.entries(chunks).filter(([, c]) => c.isEntry);
  const engine = Object.entries(chunks).find(([, c]) =>
    c.facadeModuleId?.endsWith("/editor/preview/engine-entry.ts"),
  );
  const mapCanvas = Object.entries(chunks).find(([, c]) =>
    c.facadeModuleId?.endsWith("/map/canvas/index.tsx"),
  );
  if (!entries.length || !engine)
    return { ok: false, lines: ["admin-size: no entry or no engine chunk"] };

  const atStart = new Set(entries.flatMap(([f]) => [...closure(chunks, f)]));
  const forbidden = [...atStart].flatMap((f) =>
    chunks[f]!.modules.filter((m) => FORBIDDEN.some((re) => re.test(m))).map((m) => `${f}: ${m}`),
  );
  if (forbidden.length) {
    ok = false;
    lines.push(
      "admin-size: the entry loads modules of the site engine or the map canvas:",
      ...forbidden.map((l) => `  ${l}`),
    );
  } else {
    lines.push(
      `admin-size: entry: ${atStart.size} chunks, none of the site engine or the map canvas`,
    );
  }

  const engineFiles = [...closure(chunks, engine[0])].filter((f) => !atStart.has(f));
  const engineSize = engineFiles.reduce((n, f) => n + gz(f), 0);
  lines.push(
    `admin-size: engine chunk ${kib(engineSize)} gzipped over ${engineFiles.length} files (${engineFiles.map((f) => `${f.replace(/^assets\//, "")} ${kib(gz(f))}`).join(", ")}), budget ${kib(BUDGETS.engine)}`,
  );
  if (engineSize > BUDGETS.engine) ok = false;

  if (!mapCanvas) {
    ok = false;
    lines.push("admin-size: no map canvas chunk");
  } else {
    const files = [...closure(chunks, mapCanvas[0])].filter((f) => !atStart.has(f));
    const size = files.reduce((n, f) => n + gz(f), 0);
    lines.push(
      `admin-size: map canvas chunk ${kib(size)} gzipped over ${files.length} files (${files.map((f) => `${f.replace(/^assets\//, "")} ${kib(gz(f))}`).join(", ")}), budget ${kib(BUDGETS.mapCanvas)}`,
    );
    if (size > BUDGETS.mapCanvas) ok = false;
  }

  const assets = readdirSync(join(dist, "assets"));
  const worker = assets.find((f) => /^maplibre-gl-worker-.*\.mjs$/.test(f));
  if (!worker) {
    ok = false;
    lines.push("admin-size: no MapLibre worker in the build");
  } else {
    const n = gz(`assets/${worker}`);
    lines.push(`admin-size: ${worker} ${kib(n)} gzipped, budget ${kib(BUDGETS.mapWorker)}`);
    if (n > BUDGETS.mapWorker) ok = false;
  }
  const wasm = assets.find((f) => /^core_bg-.*\.wasm$/.test(f));
  if (!wasm) {
    ok = false;
    lines.push("admin-size: no core_bg.wasm in the build");
  } else {
    const n = gz(`assets/${wasm}`);
    lines.push(`admin-size: ${wasm} ${kib(n)} gzipped, budget ${kib(BUDGETS.wasm)}`);
    if (n > BUDGETS.wasm) ok = false;
  }

  const preview = readdirSync(join(dist, "assets/site")).find((f) => /^preview\..*\.js$/.test(f));
  if (!preview) {
    ok = false;
    lines.push("admin-size: no preview.js in assets/site");
  } else {
    const n = gz(`assets/site/${preview}`);
    lines.push(`admin-size: ${preview} ${kib(n)} gzipped, budget ${kib(BUDGETS.preview)}`);
    if (n > BUDGETS.preview) ok = false;
  }
  return { ok, lines };
}

if (import.meta.main) {
  const { ok, lines } = measure();
  for (const l of lines) process.stdout.write(`${l}\n`);
  if (!ok) {
    process.stderr.write("admin-size: over budget\n");
    process.exit(1);
  }
}
