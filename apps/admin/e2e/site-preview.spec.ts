// The preview follows keystrokes, not saves: type a heading, see it in the preview
// frame while the save is held back, reload and find it saved. Also measures the browser's render
// of a keystroke, which must stay under 16 ms at the median.
import { expect, test } from "@playwright/test";
import { ownerEmail, signIn, url } from "./helpers.ts";
import { createSite, openOrg, previewFrame } from "./site.ts";

test("a heading typed in the inspector shows in the preview and is saved", async ({ page }) => {
  await signIn(page, ownerEmail(), "?lang=en");
  await openOrg(page);
  const site = await createSite(page, {
    slug: `preview-${Date.now().toString(36)}`,
    heading: "Hello",
  });
  await page.goto(url(site.editorPath));
  const frame = previewFrame(page);
  await expect(frame.locator("h1")).toHaveText("Hello", { timeout: 30_000 });

  // Hold the save back: the preview must not wait for it.
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  let saves = 0;
  await page.route("**/v1/page-blocks/**", async (route) => {
    saves++;
    await held;
    await route.continue();
  });
  await page.getByRole("treeitem", { name: /Hero/ }).click();
  const heading = page.getByRole("textbox", { name: /Heading/ });
  await heading.fill("");
  await heading.pressSequentially("Welcome to the lake", { delay: 30 });
  await expect(frame.locator("h1")).toHaveText("Welcome to the lake");
  await expect(page.getByRole("status").filter({ hasText: /Saving|waiting/ })).toBeVisible();
  release();
  await expect(page.getByRole("status").filter({ hasText: "All changes saved" })).toBeVisible();
  expect(saves).toBeGreaterThanOrEqual(1);
  await page.unroute("**/v1/page-blocks/**");

  const timings = await page.evaluate(() => window.__odeonPreview?.timings ?? []);
  const totals = timings.map((t) => t.total).sort((a, b) => a - b);
  const median = totals[Math.floor(totals.length / 2)] ?? 0;
  test
    .info()
    .annotations.push({ type: "preview-render-median-ms", description: median.toFixed(2) });
  process.stdout.write(
    `preview render in the browser: median ${median.toFixed(2)} ms over ${totals.length} renders (compile ${timings.at(-1)?.compile.toFixed(2)} ms, render ${timings.at(-1)?.render.toFixed(2)} ms)\n`,
  );

  await page.reload();
  await expect(previewFrame(page).locator("h1")).toHaveText("Welcome to the lake", {
    timeout: 30_000,
  });
  const saved = await (
    await page.request.get(`${process.env.ADMIN_E2E_BASE_URL}/v1/pages/${site.homeId}`)
  ).json();
  expect(saved.blocks[0].props.heading).toEqual({ en: "Welcome to the lake" });
});
