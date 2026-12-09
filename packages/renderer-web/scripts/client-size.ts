/**
 * Fails when the client runtime is over its budget: 20 KB gzipped for `site.js`, 6 KB for
 * `trackers.js`, 2 KB for `insights.js`, 20 KB for `checkout.js` (the checkout page only: the
 * basket, holding, paying, the proof of work and the form rules) and 20 KB for `tickets.js` (the
 * order and ticket pages only: the order, the QR encoder and a pass's bookings). `preview.js` is reported against its 30 KiB budget and
 * does not fail the check here; the admin's `pnpm admin:size` enforces it.
 *
 * The map module is loaded only by a page with a map, when the map comes into view. MapLibre GL JS
 * 6.18 alone is 289 KiB gzipped, and with the PMTiles protocol and the module's own code `map.js`
 * is 302 KiB, so its budget is 310 KiB, just above what it weighs: a MapLibre upgrade that grows it
 * fails here, and the budget is raised on purpose or the upgrade waits. MapLibre's worker, which
 * the module starts, has 150 KiB.
 *
 * Measured as the wasm check does: gzip -9 of the built file.
 *
 *   pnpm --filter @openodeon/renderer-web build && pnpm client:size
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import type { ClientManifest } from "../src/client-assets.ts";

const SITE_BUDGET = 20 * 1024;
const PREVIEW_BUDGET = 30 * 1024;
/** Only sites with trackers load it, and it is small beside what it loads. */
const TRACKERS_BUDGET = 6 * 1024;
/** Every page of a site that measures loads it, beside the runtime. */
const INSIGHTS_BUDGET = 2 * 1024;
/** Only the checkout loads it, without the runtime. */
const CHECKOUT_BUDGET = 20 * 1024;
/** Only the order and ticket pages load it, without the runtime. */
const TICKETS_BUDGET = 20 * 1024;
/** Only pages with a map load it, when the map comes near the viewport. */
const MAP_BUDGET = 310 * 1024;
const MAP_WORKER_BUDGET = 150 * 1024;

const dir = resolve(fileURLToPath(import.meta.url), "../../dist/client");
const manifestPath = join(dir, "manifest.json");
if (!existsSync(manifestPath)) {
  process.stderr.write(
    `client-size: ${manifestPath} not found: run pnpm --filter @openodeon/renderer-web build first\n`,
  );
  process.exit(1);
}
const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as ClientManifest;

function measure(file: string, budget: number): boolean {
  const raw = readFileSync(join(dir, file));
  const gz = gzipSync(raw, { level: 9 }).byteLength;
  const kib = (n: number) => (n / 1024).toFixed(1);
  process.stdout.write(
    `client-size: ${file} ${kib(raw.byteLength)} KiB raw, ${kib(gz)} KiB gzipped (${gz} bytes), budget ${kib(budget)} KiB\n`,
  );
  return gz <= budget;
}

const over: string[] = [];
if (!measure(manifest.js, SITE_BUDGET)) over.push("site.js");
if (!measure(manifest.preview, PREVIEW_BUDGET))
  process.stderr.write("client-size: preview.js is over its budget\n");
if (!measure(manifest.trackers, TRACKERS_BUDGET)) over.push("trackers.js");
if (!measure(manifest.insights, INSIGHTS_BUDGET)) over.push("insights.js");
if (!measure(manifest.checkout, CHECKOUT_BUDGET)) over.push("checkout.js");
if (!measure(manifest.tickets, TICKETS_BUDGET)) over.push("tickets.js");
if (!measure(manifest.map, MAP_BUDGET)) over.push("map.js");
if (!measure(manifest.mapWorker, MAP_WORKER_BUDGET)) over.push("map-worker.js");
if (over.length) {
  process.stderr.write(`client-size: ${over.join(", ")} over budget\n`);
  process.exit(1);
}
