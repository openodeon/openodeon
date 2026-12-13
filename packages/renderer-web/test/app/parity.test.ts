/**
 * The parity check of the app screen against the iPhone app: every app block fixture drawn on
 * the stage of the app's golden images (`harness.ts`), in WebKit, next to the golden image of the
 * same fixture and configuration (`apps/ios/OpenodeonSnapshotTests/__Snapshots__`).
 *
 *   APP_PARITY=1 pnpm vitest run test/app/parity.test.ts            every fixture
 *   APP_PARITY=schedule,lineup pnpm vitest run test/app/parity...   the fixtures of those blocks
 *
 * It writes `.parity/<name>-<config>.png` (this renderer), `.parity/index.html` (each pair side by
 * side with its figures) and `.parity/report.json`; a run of some blocks names the two
 * `index-<blocks>.html` and `report-<blocks>.json`. Two engines never draw the same pixels, so
 * the figures are for a person to read, and the one thing asserted is a block's height: within
 * `HEIGHT_TOLERANCE` of the app's, which catches a row, a line or a spacing that differs.
 * `KNOWN` lists the fixtures that are not held to it, each with its reason.
 *
 * Skipped without `APP_PARITY`: it needs Playwright's WebKit (`pnpm exec playwright install
 * webkit`) and the system's fonts, so it runs on a Mac.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { appFixtures, configName, STAGE_CONFIGS, STAGE_WIDTH, stageDocument } from "./harness.ts";

const here = dirname(fileURLToPath(import.meta.url));
const GOLDEN = join(
  here,
  "../../../../apps/ios/OpenodeonSnapshotTests/__Snapshots__/BlockGoldenTests",
);
const OUT = join(here, "../../.parity");
const asked = process.env.APP_PARITY ?? "";
const only = asked && asked !== "1" ? asked.split(",") : null;

/** A block's height may differ from the app's by this many points, or this share of it. */
export const HEIGHT_TOLERANCE = { points: 12, share: 0.04 };

/** Fixtures not held to the height: `<name>` or `<name>-<config>`, with the reason. */
export const KNOWN: Record<string, string> = {
  "tickets-1-sale":
    "the app draws each type's state of the moment (few left, sold out, all in checkouts), which the server answers and the preview does not have: three cards are shorter here",
};

/**
 * Run in the page: the height of the first image and the mean absolute difference per channel of
 * the two over the area both cover.
 */
const COMPARE = `async ([a, b]) => {
  const load = (src) => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("image"));
    img.src = src;
  });
  const [ga, gb] = await Promise.all([load(a), load(b)]);
  const w = Math.min(ga.width, gb.width);
  const h = Math.min(ga.height, gb.height);
  const data = (img) => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    return g.getImageData(0, 0, w, h).data;
  };
  const [da, db] = [data(ga), data(gb)];
  let sum = 0;
  for (let i = 0; i < da.length; i += 4)
    sum += Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]);
  return { height: ga.height, difference: sum / ((da.length / 4) * 3 || 1) };
}`;

interface Row {
  name: string;
  config: string;
  /** Heights in points: the app's golden image and this renderer's. Null without a golden. */
  golden: number | null;
  ours: number;
  /** Mean absolute difference per channel over the area both cover, 0 to 255. */
  difference: number | null;
}

describe.skipIf(!asked)("app screen parity with the iPhone app's golden images", () => {
  it("every fixture is as tall as in the app", async () => {
    const { webkit } = await import("@playwright/test");
    mkdirSync(OUT, { recursive: true });
    const browser = await webkit.launch();
    const page = await browser.newPage({
      viewport: { width: STAGE_WIDTH, height: 900 },
      deviceScaleFactor: 1,
    });
    const rows: Row[] = [];
    try {
      for (const { name, type, fixture } of appFixtures()) {
        if (only && !only.includes(type.split("@")[0]!)) continue;
        for (const config of STAGE_CONFIGS) {
          const id = `${name}-${configName(config)}`;
          await page.setContent(stageDocument(fixture.block, { ...config, venue: fixture.venue }), {
            waitUntil: "load",
          });
          const stage = page.locator("[data-stage]");
          const box = (await stage.boundingBox())!;
          const ours = join(OUT, `${id}.png`);
          // A block that draws nothing is 32 points of padding, as on the app's stage.
          await page.screenshot({
            path: ours,
            fullPage: true,
            clip: { x: 0, y: 0, width: STAGE_WIDTH, height: Math.max(1, Math.ceil(box.height)) },
          });
          const goldenFile = join(GOLDEN, `block.${id}.png`);
          let golden: number | null = null;
          let difference: number | null = null;
          if (existsSync(goldenFile)) {
            const figures = (await page.evaluate(
              `(${COMPARE})(${JSON.stringify([
                `data:image/png;base64,${readFileSync(goldenFile).toString("base64")}`,
                `data:image/png;base64,${readFileSync(ours).toString("base64")}`,
              ])})`,
            )) as { height: number; difference: number };
            golden = figures.height;
            difference = Math.round(figures.difference * 10) / 10;
          }
          rows.push({
            name,
            config: configName(config),
            golden,
            ours: Math.round(box.height),
            difference,
          });
        }
      }
    } finally {
      await browser.close();
    }
    // A run of some blocks writes files of its own, so runs side by side do not overwrite.
    const suffix = only ? `-${only.join("-")}` : "";
    writeFileSync(join(OUT, `report${suffix}.json`), `${JSON.stringify(rows, null, 1)}\n`);
    writeFileSync(join(OUT, `index${suffix}.html`), gallery(rows));

    const off = rows.filter((r) => {
      if (r.golden === null) return false;
      if (KNOWN[r.name] || KNOWN[`${r.name}-${r.config}`]) return false;
      const allowed = Math.max(HEIGHT_TOLERANCE.points, r.golden * HEIGHT_TOLERANCE.share);
      return Math.abs(r.ours - r.golden) > allowed;
    });
    expect(off.map((r) => `${r.name}-${r.config}: ${r.ours} here, ${r.golden} in the app`)).toEqual(
      [],
    );
  }, 600_000);
});

function gallery(rows: Row[]): string {
  const cell = (r: Row) => {
    const id = `${r.name}-${r.config}`;
    const delta = r.golden === null ? "no golden" : `${r.ours - r.golden} pt`;
    return `<section><h2>${id}</h2><p>height ${r.ours} / ${r.golden ?? "?"} (${delta}), difference ${r.difference ?? "?"}</p><div><figure><img src="${GOLDEN}/block.${id}.png"><figcaption>app</figcaption></figure><figure><img src="${id}.png"><figcaption>frame</figcaption></figure></div></section>`;
  };
  return `<!doctype html><meta charset="utf-8"><title>App screen parity</title><style>body{font:14px system-ui;margin:24px;background:#ddd}section{margin-block-end:32px}h2{font-size:15px;margin:0}p{margin:2px 0 8px;color:#444}div{display:flex;gap:16px;align-items:flex-start}figure{margin:0}img{display:block;inline-size:${STAGE_WIDTH}px;box-shadow:0 0 0 1px #999}figcaption{color:#444}</style><h1>App screen parity</h1>${rows.map(cell).join("")}`;
}
