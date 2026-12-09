// The map in a real browser: the API server on a port (Postgres in Docker, or
// ODEON_TEST_PG_URL), the site as its own process with its real security headers, and Chromium
// through Playwright with a software WebGL. The fixture edition's map is drawn without streets
// (`basemap: none`): its features on the theme's background, from the server's style. Needs
// `pnpm --filter @openodeon/site exec playwright install chromium` once.
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { createInterface } from "node:readline";
import { serve, type ServerType } from "@hono/node-server";
import { chromium, type Browser } from "@playwright/test";
import { FIXTURE_MAP_FEATURES, FIXTURE_MAPS } from "@openodeon/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { feedSettled } from "../../server/test/v1/helpers.ts";
import { BASE_DOMAIN, server, type TestServer } from "./helpers.ts";

// Page functions run in the browser; the few globals they use are declared for this module.
declare const document: {
  querySelector(s: string): {
    getAttribute(n: string): string | null;
    hasAttribute(n: string): boolean;
    width?: number;
  } | null;
  addEventListener(
    type: "securitypolicyviolation",
    listener: (e: { violatedDirective: string; blockedURI: string }) => void,
  ): void;
};
declare const location: { search: string };

const HOST = `festival-demo.${BASE_DOMAIN}`;
const WAIT = { timeout: 20_000 };

let s: TestServer;
let api: ServerType;
let site: ChildProcess;
let browser: Browser;
let origin: string;

async function startSite(apiUrl: string): Promise<number> {
  site = spawn(process.execPath, ["src/main.ts"], {
    cwd: new URL("..", import.meta.url),
    env: { PATH: process.env.PATH, ODEON_API_URL: apiUrl, ODEON_SITE_PORT: "0" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const lines = createInterface({ input: site.stdout! });
  return new Promise((resolve, reject) => {
    lines.on("line", (line) => {
      const entry = JSON.parse(line) as { event: string; port?: number };
      if (entry.event === "site.listening") resolve(entry.port!);
      if (entry.event === "site.config_invalid") reject(new Error(line));
    });
    site.once("exit", (code) => reject(new Error(`the site exited with ${code}`)));
  });
}

beforeAll(async () => {
  s = await server("map-browser-org");
  // No tile file and no plan: the features alone, every file from the site's own host.
  await s.api("PATCH", `/v1/maps/${FIXTURE_MAPS.ground}`, { basemap: "none", overlays: [] });
  await s.api("POST", `/v1/pages?event=${s.seed.eventId}`, {
    slug: { en: "plan", fr: "plan" },
    title: { en: "Plan", fr: "Plan" },
    status: "published",
    blocks: [
      { id: "plan-map", type: "map@1", variant: "full", props: { heading: { en: "Plan" } } },
    ],
  });
  await s.api("POST", `/v1/pages?event=${s.seed.eventId}`, {
    slug: { en: "around", fr: "autour" },
    title: { en: "Around", fr: "Autour" },
    status: "published",
    blocks: [{ id: "around-map", type: "map@1", variant: "inline", props: {} }],
  });
  await s.api("POST", `/v1/site/publish?event=${s.seed.eventId}`, {});
  await feedSettled(s.pool);
  api = serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (req, env) =>
      (new URL(req.url).pathname === "/v1/live" ? s.liveApp : s.app).fetch(req, env),
  });
  await once(api, "listening");
  const port = await startSite(`http://127.0.0.1:${(api.address() as AddressInfo).port}`);
  origin = `http://${HOST}:${port}`;
  browser = await chromium.launch({
    args: [
      `--host-resolver-rules=MAP *.odeon.test 127.0.0.1`,
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
    ],
  });
}, 180_000);

afterAll(async () => {
  await browser?.close();
  site?.kill("SIGTERM");
  api?.close();
  await s?.close();
});

describe("the map in a browser", () => {
  it("draws the map, selects a feature from its row and on the canvas, writes it into the address, and asks only its own host", async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const requests: string[] = [];
    context.on("request", (r) => requests.push(r.url()));
    const page = await context.newPage();
    const problems: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") problems.push(`console: ${m.text()}`);
    });
    page.on("pageerror", (err) => problems.push(`error: ${err.message}`));
    await page.addInitScript(() => {
      document.addEventListener("securitypolicyviolation", (e) =>
        // oxlint-disable-next-line no-console -- the page's console is the channel to the test
        console.error(`csp: ${e.violatedDirective} ${e.blockedURI}`),
      );
    });
    try {
      const res = await page.goto(`${origin}/plan`);
      expect(res!.status()).toBe(200);
      expect(res!.headers()["content-security-policy"]).toContain("connect-src 'self'");
      // Drawn: the module, its worker and the style loaded, the canvas sized.
      await page.waitForSelector("[data-odeon-map-ready]", WAIT);
      const width = await page.evaluate(
        () => document.querySelector("[data-odeon-map] canvas")?.width ?? 0,
      );
      expect(width).toBeGreaterThan(0);
      const shot = await page.locator("[data-odeon-map]").screenshot();
      expect(shot.byteLength).toBeGreaterThan(5_000);

      // A row's "Show on map" selects its feature and writes it into the address.
      const row = page.locator(`[data-odeon-map-feature="${FIXTURE_MAP_FEATURES.main}"]`);
      await row.locator("button[data-odeon-map-show]").click();
      await expect
        .poll(() => page.evaluate(() => location.search), WAIT)
        .toBe(`?feature=${FIXTURE_MAP_FEATURES.main}`);
      await expect.poll(() => row.getAttribute("data-odeon-map-selected"), WAIT).toBe("");

      // The map flew to it: a click at the canvas's centre hits it. It has no detail page here,
      // so its name shows in a popup.
      await page.waitForTimeout(1500);
      const canvas = page.locator("[data-odeon-map] canvas");
      const box = (await canvas.boundingBox())!;
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await expect
        .poll(
          () =>
            page
              .locator(".maplibregl-popup")
              .textContent()
              .catch(() => ""),
          WAIT,
        )
        .toContain("Main stage");
      expect(await page.evaluate(() => location.search)).toBe(
        `?feature=${FIXTURE_MAP_FEATURES.main}`,
      );

      // A shared link opens the map on its feature.
      await page.goto(`${origin}/plan?feature=${FIXTURE_MAP_FEATURES.gate}`);
      await page.waitForSelector("[data-odeon-map-ready]", WAIT);
      const gate = page.locator(`[data-odeon-map-feature="${FIXTURE_MAP_FEATURES.gate}"]`);
      await expect.poll(() => gate.getAttribute("data-odeon-map-selected"), WAIT).toBe("");

      expect(problems).toEqual([]);
      expect(requests.filter((u) => !u.startsWith(origin) && !u.startsWith("data:"))).toEqual([]);
      // The module and its worker were loaded from the site's assets.
      expect(requests.some((u) => /\/_\/assets\/map\.[0-9a-f]+\.js$/.test(u))).toBe(true);
      expect(requests.some((u) => /\/_\/assets\/map-worker\.[0-9a-f]+\.js/.test(u))).toBe(true);
      expect(requests.some((u) => /\/_\/map\/styles\/[0-9a-f]{64}\.json$/.test(u))).toBe(true);
    } finally {
      await context.close();
    }
  });

  // The fixture's map has a camera of its own (zoom 16.5, turned 15°, tilted 30°) and no view:
  // it opens on every feature, on a phone as on a desktop, inline or full.
  it.each([
    ["a phone", 390, 844, "/plan"],
    ["a phone", 390, 844, "/around"],
    ["a desktop", 1440, 900, "/plan"],
    ["a desktop", 1440, 900, "/around"],
  ])("opens on every feature on %s (%i px), at %s", async (_, width, height, path) => {
    const context = await browser.newContext({ viewport: { width, height } });
    const page = await context.newPage();
    try {
      await page.goto(`${origin}${path}`);
      await page.waitForSelector("[data-odeon-map-ready]", WAIT);
      const seen = await page.evaluate(() => {
        // oxlint-disable-next-line typescript/no-explicit-any -- the browser's objects
        const frame = document.querySelector("[data-odeon-map]") as any;
        const config = JSON.parse(frame.querySelector("[data-odeon-map-config]").textContent);
        const map = frame.odeonMap;
        const box = map.getContainer();
        const points: number[][] = [];
        const add = (c: unknown): void => {
          if (Array.isArray(c) && typeof c[0] === "number") points.push(c as number[]);
          else if (Array.isArray(c)) c.forEach(add);
        };
        for (const f of config.features.features) add(f.geometry.coordinates);
        return {
          size: [box.clientWidth, box.clientHeight],
          bearing: map.getBearing(),
          pitch: map.getPitch(),
          points: points.map((p) => {
            const at = map.project(p);
            return [at.x, at.y];
          }),
        };
      });
      const [w, h] = seen.size as [number, number];
      expect(w).toBeGreaterThan(0);
      // The map's own bearing and pitch are kept.
      expect(seen.bearing).toBeCloseTo(15, 3);
      expect(seen.pitch).toBeCloseTo(30, 3);
      for (const [x, y] of seen.points as [number, number][]) {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(w);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(h);
      }
      // And they fill it, padding, turn and tilt allowed for.
      const xs = seen.points.map((p) => p[0]!);
      const ys = seen.points.map((p) => p[1]!);
      const span = Math.max(
        (Math.max(...xs) - Math.min(...xs)) / w,
        (Math.max(...ys) - Math.min(...ys)) / h,
      );
      expect(span).toBeGreaterThan(0.4);
    } finally {
      await context.close();
    }
  });

  it("says so when the visitor's position cannot be read", async () => {
    // No permission, and a host that is not a secure context: the browser refuses the position.
    // (A position off the map says "You are not on this map" the same way.)
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    try {
      const page = await context.newPage();
      await page.goto(`${origin}/plan`);
      await page.waitForSelector("[data-odeon-map-ready]", WAIT);
      await page.locator(".maplibregl-ctrl-geolocate").click();
      const note = page.locator("[data-odeon-map] .map-note");
      await expect
        .poll(() => note.textContent().catch(() => ""), WAIT)
        .toBe("Your position is not available");
      expect(await note.getAttribute("role")).toBe("status");
    } finally {
      await context.close();
    }
  });
});
