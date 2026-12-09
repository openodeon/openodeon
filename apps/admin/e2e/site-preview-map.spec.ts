// The site editor's preview draws maps: preview.html, in its sandboxed frame
// with an opaque origin, imports the map module, starts MapLibre's worker, reads the sprite and
// glyphs from the admin's assets and the features from the page, and draws the canvas, with no
// Content Security Policy refusal. Its style is built in the page from the draft theme, so a
// colour changed in the theme shows on the map before it is published. WebGL: SwiftShader.
import { expect, test, type APIRequestContext } from "@playwright/test";
import { base, ownerEmail, signIn, url } from "./helpers.ts";
import { createSite, openOrg, previewFrame } from "./site.ts";

test.use({
  launchOptions: {
    args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
  },
});

async function ok<T = Record<string, unknown>>(
  res: Awaited<ReturnType<APIRequestContext["get"]>>,
): Promise<T> {
  expect(res.ok(), `${res.url()}: ${res.status()} ${await res.text()}`).toBe(true);
  return (await res.json()) as T;
}

test("a page with a map shows a drawn map in the preview, in the draft theme", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 960 });
  await signIn(page, ownerEmail(), "?lang=en");
  await openOrg(page);
  const site = await createSite(page, {
    slug: `preview-map-${Date.now().toString(36)}`,
    heading: "Map check",
  });
  const api = base();
  // A published map with a raised area and a point, on the theme's background.
  const map = await ok<{ id: string }>(
    await page.request.post(`${api}/v1/maps`, {
      data: {
        editionId: site.editionId,
        name: { en: "Grounds" },
        basemap: "none",
        bounds: { west: 6.13, south: 45.898, east: 6.14, north: 45.905 },
        status: "published",
      },
    }),
  );
  for (const [geometry, name] of [
    [
      {
        type: "Polygon",
        coordinates: [
          [
            [6.1345, 45.9015],
            [6.1355, 45.9015],
            [6.1355, 45.9008],
            [6.1345, 45.9008],
          ],
        ],
      },
      "Big top",
    ],
    [{ type: "Point", coordinates: [6.1335, 45.9012] }, "Gate"],
  ] as const) {
    await ok(
      await page.request.post(`${api}/v1/map-features`, {
        data: {
          editionId: site.editionId,
          mapId: map.id,
          geometry,
          name: { en: name },
          status: "published",
        },
      }),
    );
  }
  const home = await ok<{ blocks: unknown[] }>(
    await page.request.get(`${api}/v1/pages/${site.homeId}`),
  );
  await ok(
    await page.request.patch(`${api}/v1/pages/${site.homeId}`, {
      data: {
        blocks: [
          ...home.blocks,
          { id: "map1", type: "map@1", variant: "inline", props: { heading: { en: "Map" } } },
        ],
      },
    }),
  );

  // A draft theme with a background of its own: nothing is published, so the server's styles
  // know only the default design's colours.
  const siteDoc = await ok<{ theme?: { colors?: Record<string, string> } }>(
    await page.request.get(`${api}/v1/site?event=${site.eventId}`),
  );
  const theme = siteDoc.theme ?? {};
  await ok(
    await page.request.patch(`${api}/v1/site?event=${site.eventId}`, {
      data: { theme: { ...theme, colors: { ...theme.colors, background: "#f1e7d0" } } },
    }),
  );

  // From the editor on: the organization's first screen asks for the site of an event that has
  // none, which answers 404.
  const violations: string[] = [];
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    // zod probes `new Function` once; the admin's policy refuses it, as it should.
    if (/eval/i.test(m.text())) return;
    if (/Content[- ]Security[- ]Policy|CSP/i.test(m.text())) violations.push(m.text());
    else errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(url(site.editorPath));
  const frame = previewFrame(page);
  await expect(frame.locator("h1")).toHaveText("Map check", { timeout: 30_000 });
  await expect(frame.locator("[data-odeon-map][data-odeon-map-ready]")).toHaveCount(1, {
    timeout: 30_000,
  });
  const doc = page.frames().find((f) => f.url().endsWith("/admin/preview.html"))!;
  // The source fills once the map has laid out its first tiles, a moment after it is ready.
  await expect
    .poll(() =>
      doc.evaluate(
        () =>
          (
            document.querySelector("[data-odeon-map]") as HTMLElement & {
              // oxlint-disable-next-line typescript/no-explicit-any -- MapLibre's map, set by the module
              odeonMap?: any;
            }
          ).odeonMap?.querySourceFeatures("features").length ?? 0,
      ),
    )
    .toBeGreaterThan(0);
  const drawn = await doc.evaluate(() => {
    const f = document.querySelector("[data-odeon-map]") as HTMLElement & {
      // oxlint-disable-next-line typescript/no-explicit-any -- MapLibre's map, set by the module
      odeonMap?: any;
    };
    const config = JSON.parse(f.querySelector("[data-odeon-map-config]")!.textContent!);
    const canvas = f.querySelector("canvas");
    return {
      hidden: f.hidden,
      canvas: canvas ? canvas.width * canvas.height : 0,
      features: f.odeonMap?.querySourceFeatures("features").length ?? 0,
      // Built in the page, not named from the server.
      style: config.style ?? null,
      background: config.fallback?.layers[0].paint["background-color"],
    };
  });
  expect(drawn.hidden).toBe(false);
  expect(drawn.canvas).toBeGreaterThan(0);
  expect(drawn.features).toBeGreaterThan(0);
  expect(drawn.style).toBeNull();
  expect(drawn.background).toBe("#f1e7d0");
  // The picture is more than its background: the area and the point are painted on it.
  const shot = await frame.locator("[data-odeon-map]").screenshot();
  const painted = await page.evaluate(async (png) => {
    const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
    context.drawImage(image, 0, 0);
    const pixels = new Uint32Array(
      context.getImageData(0, 0, image.width, image.height).data.buffer,
    );
    const counts = new Map<number, number>();
    for (const pixel of pixels) counts.set(pixel, (counts.get(pixel) ?? 0) + 1);
    return 1 - Math.max(...counts.values()) / pixels.length;
  }, shot.toString("base64"));
  expect(painted).toBeGreaterThan(0.03);
  expect(violations).toEqual([]);
  expect(errors).toEqual([]);
});
