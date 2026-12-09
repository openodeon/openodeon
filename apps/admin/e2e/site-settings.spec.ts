// The site's settings screens against the real stack: a theme colour and a font change
// the preview frame, and a page added to the menu shows in the frame's header.
import { expect, test, type Page } from "@playwright/test";
import { base, ownerEmail, signIn, url } from "./helpers.ts";
import { createSite, openOrg, previewFrame, type SiteFixture } from "./site.ts";

async function setUp(page: Page, prefix: string): Promise<SiteFixture & { lineupId: string }> {
  await signIn(page, ownerEmail(), "?lang=en");
  await openOrg(page);
  const site = await createSite(page, {
    slug: `${prefix}-${Date.now().toString(36)}`,
    heading: "Lake Fest",
  });
  const res = await page.request.post(`${base()}/v1/pages?event=${site.eventId}`, {
    data: {
      slug: { en: "lineup" },
      title: { en: "Line-up" },
      status: "published",
    },
  });
  expect(res.ok()).toBe(true);
  return { ...site, lineupId: ((await res.json()) as { id: string }).id };
}

const sitePath = (site: SiteFixture, screen: string) =>
  site.editorPath.replace(/\/site\/pages\/.*$/, `/site/${screen}`);

const savedSite = async (page: Page, site: SiteFixture) =>
  (await (await page.request.get(`${base()}/v1/site?event=${site.eventId}`)).json()) as Record<
    string,
    unknown
  >;

test("a theme colour and a font change the preview", async ({ page }) => {
  const site = await setUp(page, "theme");
  await page.goto(url(sitePath(site, "theme")));
  const h1 = previewFrame(page).locator("h1");
  await expect(h1).toHaveText("Lake Fest", { timeout: 30_000 });
  // The page's text colour, and the headings' font.
  const style = async () => ({
    color: await previewFrame(page)
      .locator("body")
      .evaluate((el) => getComputedStyle(el).color),
    font: await h1.evaluate((el) => getComputedStyle(el).fontFamily),
  });
  const before = await style();

  await page.getByRole("textbox", { name: "Text, hex value", exact: true }).fill("#2a2a2a");
  await expect.poll(async () => (await style()).color).toBe("rgb(42, 42, 42)");
  // Three text pairs now fail; the warning is text with the ratio, and nothing blocks the save.
  await expect(page.getByTestId("contrast-summary")).toContainText(
    "3 text colors are hard to read",
  );

  await page
    .getByRole("group", { name: "Headings" })
    .locator("label")
    .filter({ hasText: "Fraunces" })
    .click();
  await expect.poll(async () => (await style()).font).toContain("Fraunces");
  expect(before.font).not.toContain("Fraunces");

  await expect(page.getByRole("status").filter({ hasText: "All changes saved" })).toBeVisible();
  const saved = await savedSite(page, site);
  expect(saved.theme).toMatchObject({
    colors: { text: "#2a2a2a" },
    fonts: { display: "fraunces" },
  });
});

test("a page added to the menu shows in the preview's header", async ({ page }) => {
  const site = await setUp(page, "nav");
  await page.goto(url(sitePath(site, "navigation")));
  const header = previewFrame(page).locator('[data-odeon-region="header"]');
  await expect(previewFrame(page).locator("h1")).toHaveText("Lake Fest", { timeout: 30_000 });
  // Beside the form at 1280 px the preview fits the tablet frame, whose header folds its links
  // into a menu: the desktop frame shows them.
  await page.getByRole("radio", { name: "Desktop" }).click();
  await expect(page.getByRole("radio", { name: "Desktop" })).toBeChecked();
  await expect(header.getByRole("link", { name: "Line-up" })).toHaveCount(0);

  await page.getByRole("button", { name: "Add a link" }).click();
  await page
    .getByRole("dialog", { name: "Add a link" })
    .getByRole("option", { name: /Line-up/ })
    .click();
  await expect(header.getByRole("link", { name: "Line-up" })).toBeVisible();

  await expect(page.getByRole("status").filter({ hasText: "All changes saved" })).toBeVisible();
  const saved = await savedSite(page, site);
  expect(saved.navigation).toEqual([
    { id: expect.any(String), link: { kind: "page", pageId: site.lineupId }, children: [] },
  ]);
});
