// The map editor: a new map opens on the edition's places; a place dragged from the
// library onto the canvas becomes its point; an area and a path are drawn with the tools; the
// inspector names and colours a shape; undo and redo take edits back and forth; the drafts and
// the map are published; after a reload everything is there, and the public `map-features` feed
// serves it. The canvas is WebGL: Chromium draws it with SwiftShader.
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { base, ownerEmail, signIn, url } from "./helpers.ts";
import { openOrg } from "./site.ts";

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

/** An event with an edition and two published places with coordinates. */
async function createEvent(page: Page, slug: string) {
  const org = process.env.ADMIN_E2E_ORG ?? "e2e-fest";
  const event = await ok<{ id: string }>(
    await page.request.post(`${base()}/v1/events`, {
      data: {
        name: { en: "Fest" },
        slug,
        perpetual: false,
        locales: { defaultLocale: "en", enabledLocales: ["en"] },
      },
    }),
  );
  const edition = await ok<{ id: string }>(
    await page.request.post(`${base()}/v1/editions?event=${event.id}`, {
      data: {
        timeZone: "Europe/Paris",
        name: { en: "2027" },
        startsOn: "2027-07-09",
        endsOn: "2027-07-11",
      },
    }),
  );
  for (const [name, lat, lng] of [
    ["Lake Stage", 45.902, 6.1356],
    ["Forest Stage", 45.9008, 6.1342],
  ] as const) {
    // A place is the event's; its entry puts it in the edition, published.
    const place = await ok<{ id: string }>(
      await page.request.post(`${base()}/v1/places?event=${event.id}`, {
        data: {
          name: { en: name },
          slug: { en: name.toLowerCase().replace(" ", "-") },
          kind: "stage",
          latitude: lat,
          longitude: lng,
        },
      }),
    );
    await ok(
      await page.request.post(`${base()}/v1/place-entries`, {
        data: { editionId: edition.id, placeId: place.id, status: "published" },
      }),
    );
  }
  return { editionId: edition.id, path: `/o/${org}/e/${slug}/ed/${edition.id}` };
}

/** Waits until the canvas has drawn its style; returns how many features its source holds. */
async function canvasFeatures(page: Page): Promise<number> {
  return page.evaluate(() => {
    const m = (document.querySelector("[data-map-canvas]") as unknown as { odeonMap?: any } | null)
      ?.odeonMap;
    if (!m?.isStyleLoaded()) return -1;
    return m.querySourceFeatures("features").length as number;
  });
}

const onMap = (page: Page) => page.locator("[data-feature-row]");

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 960 });
  await signIn(page, ownerEmail(), "?lang=en");
  await openOrg(page);
});

test("a map is made, drawn, edited, undone, published and served by the feed", async ({ page }) => {
  const ev = await createEvent(page, `map-${Date.now().toString(36)}`);
  await page.goto(url(`${ev.path}/maps`));
  await page.getByRole("button", { name: "New map" }).click();
  await page.getByRole("dialog").locator("input").first().fill("Festival grounds");
  await page.getByRole("dialog").getByRole("button", { name: "Create" }).click();
  await expect(page).toHaveURL(/\/maps\/[0-9a-f-]{36}$/);
  // Framed on the two places, drawn from their coordinates before any shape exists.
  await expect.poll(() => canvasFeatures(page), { timeout: 30_000 }).toBeGreaterThanOrEqual(2);

  const canvas = page.locator("[data-map-canvas] canvas");
  const box = (await canvas.boundingBox())!;
  const at = (dx: number, dy: number) => ({
    x: box.x + box.width / 2 + dx,
    y: box.y + box.height / 2 + dy,
  });

  // A place dragged from the library onto the map becomes its point, and the row says so.
  const row = page.locator("[data-map-item^='place:']").filter({ hasText: "Lake Stage" });
  await row.dragTo(canvas, { targetPosition: { x: box.width / 2 - 100, y: box.height / 2 - 60 } });
  await expect(page.getByRole("heading", { name: "Lake Stage" })).toBeVisible();
  await page.getByRole("tab", { name: /On the map/ }).click();
  await expect(onMap(page)).toHaveCount(1);

  // An area: four corners, closed on the first.
  await page.getByRole("button", { name: "Draw an area" }).click();
  const corners = [at(40, -60), at(160, -60), at(170, 40), at(50, 50)];
  for (const p of corners) await page.mouse.click(p.x, p.y);
  await page.mouse.click(corners[0]!.x, corners[0]!.y);
  await expect(page.getByText("Area · 4 corners")).toBeVisible();
  await expect(onMap(page)).toHaveCount(2);

  // A path, finished with Enter on the canvas.
  await page.getByRole("button", { name: "Draw a path" }).click();
  for (const p of [at(-150, 120), at(-40, 140), at(60, 110)]) await page.mouse.click(p.x, p.y);
  await page.keyboard.press("Enter");
  await expect(page.getByText("Path · 3 points")).toBeVisible();
  await expect(onMap(page)).toHaveCount(3);

  // The inspector names the path and colours it.
  const name = page.locator("[data-field=name] input");
  await name.fill("Lake path");
  await page.getByLabel("Hex value").fill("#3A7CA5");
  await expect(page.getByRole("heading", { name: "Lake path" })).toBeVisible();
  await page.locator("[data-map-canvas] canvas").focus();
  await expect(page.locator("[data-save-state]")).toHaveAttribute("data-save-state", "saved", {
    timeout: 15_000,
  });

  // Undo takes the colour back, then the name; redo brings both again.
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByRole("heading", { name: "Path without a name" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(page.getByRole("heading", { name: "Lake path" })).toBeVisible();
  await expect(page.locator("[data-save-state]")).toHaveAttribute("data-save-state", "saved", {
    timeout: 15_000,
  });

  // The three drafts, then the map.
  await page.getByRole("button", { name: "Publish 3 drafts" }).click();
  await expect(onMap(page).getByText("Published")).toHaveCount(3);
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Publish" }).click();
  await expect(page.getByText("Published.").first()).toBeVisible();

  // Found again after a reload.
  await page.reload();
  await expect.poll(() => canvasFeatures(page), { timeout: 30_000 }).toBeGreaterThanOrEqual(3);
  await page.getByRole("tab", { name: /On the map/ }).click();
  await expect(onMap(page)).toHaveCount(3);
  await expect(onMap(page).filter({ hasText: "Lake path" })).toBeVisible();

  // The public feed serves the three shapes.
  const feed = await ok<{
    upserts: { geometry: { type: string }; name?: string; color?: string }[];
  }>(await page.request.get(`${base()}/v1/feeds/map-features?edition=${ev.editionId}&locale=en`));
  expect(feed.upserts.map((f) => f.geometry.type).sort()).toEqual([
    "LineString",
    "Point",
    "Polygon",
  ]);
  expect(feed.upserts.find((f) => f.geometry.type === "LineString")).toMatchObject({
    name: "Lake path",
    color: "#3A7CA5",
  });
});

test("the keyboard alone puts a place on the map and moves it", async ({ page }) => {
  const ev = await createEvent(page, `mapk-${Date.now().toString(36)}`);
  const map = await ok<{ id: string }>(
    await page.request.post(`${base()}/v1/maps`, {
      data: { editionId: ev.editionId, name: { en: "Keys" }, basemap: "none" },
    }),
  );
  await page.goto(url(`${ev.path}/maps/${map.id}`));
  await expect.poll(() => canvasFeatures(page), { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
  await page.getByRole("button", { name: "Place “Forest Stage” at the map's centre" }).click();
  await expect(page.getByRole("heading", { name: "Forest Stage" })).toBeVisible();
  const saved = () =>
    expect(page.locator("[data-save-state]")).toHaveAttribute("data-save-state", "saved", {
      timeout: 15_000,
    });
  await saved();
  const before = await page.request.get(`${base()}/v1/map-features?map=${map.id}`);
  await page.locator("[data-map-canvas] canvas").focus();
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowRight");
  await page.waitForTimeout(700);
  await saved();
  const after = await ok<{ items: { geometry: { coordinates: number[] } }[] }>(
    await page.request.get(`${base()}/v1/map-features?map=${map.id}`),
  );
  const was = ((await before.json()) as { items: { geometry: { coordinates: number[] } }[] }).items;
  expect(after.items[0]!.geometry.coordinates[0]).toBeGreaterThan(was[0]!.geometry.coordinates[0]!);
  // Delete removes it, Mod+Z brings it back with its id.
  await page.keyboard.press("Delete");
  await page.getByRole("tab", { name: /On the map/ }).click();
  await expect(onMap(page)).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(onMap(page)).toHaveCount(1);
});
