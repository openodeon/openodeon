// An organizer's website against the real server and the site process: turn the website on, make
// a page from a starting point, type its heading and see it in the preview frame (which the wasm
// engine draws), publish, and read the page on the public site.
import { expect, test } from "@playwright/test";
import { base, createEvent, previewFrame, url } from "./helpers.ts";
import { startSite } from "./stack.ts";

let starting: ReturnType<typeof startSite> | null = null;
test.afterAll(async () => {
  await (await starting?.catch(() => null))?.stop();
});

test("a page is made, previewed, published and served by the site", async ({ page }) => {
  const event = await createEvent(page, "site");
  // The site process needs no published site to start: it starts while the page is made.
  starting = startSite({ apiUrl: base(), event: event.slug });
  starting.catch(() => {});

  await page.goto(url(`${event.path}/site/settings`));
  await page.getByRole("radio", { name: /Empty website/ }).check();
  await page.getByRole("button", { name: "Turn on the website" }).click();
  await expect(page.getByTestId("publish-status")).toHaveText("Not published yet");

  await page.goto(url(`${event.path}/site/pages`));
  await page.getByRole("button", { name: "New page" }).first().click();
  const newPage = page.getByRole("dialog");
  await newPage.getByLabel("Title").fill("Welcome");
  await newPage.getByText("Program", { exact: true }).click();
  await newPage.getByRole("button", { name: "Create" }).click();
  await expect(page).toHaveURL(/\/site\/pages\/[0-9a-f-]{36}/);
  const frame = previewFrame(page);
  // The first preview loads the engine chunk and the wasm module.
  await expect(frame.locator("h1")).toHaveText(/Heading/i, { timeout: 30_000 });

  await page.locator("[data-block-row]").first().click();
  await page
    .getByRole("textbox", { name: /^Heading/ })
    .first()
    .fill("Lake Days");
  await expect(frame.locator("h1")).toHaveText(/Lake Days/i);
  await expect(page.getByRole("status").filter({ hasText: "All changes saved" })).toBeVisible();

  const site = await starting;
  expect((await fetch(`${site.url}/`)).status).toBe(404);
  await page.getByTestId("site-publish").click();
  const dialog = page.getByRole("dialog", { name: "Publish the website" });
  await dialog.getByTestId("publish-confirm").click();
  await expect(dialog.getByText("Version 1 is live.")).toBeVisible();

  // A publish reaches the site within seconds.
  await expect
    .poll(
      async () => {
        const res = await fetch(`${site.url}/`, { headers: { accept: "text/html" } });
        return res.ok ? await res.text() : `${res.status}`;
      },
      { timeout: 30_000, intervals: [250, 500, 1000] },
    )
    .toContain("Lake Days");
});
