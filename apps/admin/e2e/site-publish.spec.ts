// Publishing the website through the admin: publish through the diff, read the page from
// the site process, check that the editor's frame shows the same text as the site, change it and
// publish again, roll back in the versions screen and read the first version again. Starts the
// site process (`startSite()`), as the journey spec does.
import { expect, test, type Page } from "@playwright/test";
import { base, ownerEmail, signIn, url } from "./helpers.ts";
import { createSite, openOrg, previewFrame, type SiteFixture } from "./site.ts";
import { startSite, type SiteProcess } from "./stack.ts";

let site: SiteProcess | null = null;
test.afterAll(async () => {
  await site?.stop();
});

async function setHeading(page: Page, fx: SiteFixture, heading: string) {
  const res = await page.request.patch(`${base()}/v1/pages/${fx.homeId}`, {
    data: {
      blocks: [
        { id: "hero1", type: "hero@1", variant: "minimal", props: { heading: { en: heading } } },
      ],
    },
  });
  expect(res.ok(), await res.text()).toBe(true);
}

/** The home page as the site process serves it, until it shows `text`. */
async function expectServed(text: string) {
  await expect
    .poll(
      async () => {
        const res = await fetch(`${site!.url}/`, { headers: { accept: "text/html" } });
        return res.ok ? await res.text() : `${res.status}`;
      },
      { timeout: 30_000, intervals: [250, 500, 1000] },
    )
    .toContain(text);
}

async function publishInDialog(page: Page, note: string, version: number) {
  await page.getByTestId("site-publish").click();
  const dialog = page.getByRole("dialog", { name: "Publish the website" });
  await expect(dialog.getByText(`This publish makes version ${version}`)).toBeVisible();
  await dialog.getByTestId("publish-note").fill(note);
  await dialog.getByTestId("publish-confirm").click();
  await expect(dialog.getByText(`Version ${version} is live.`)).toBeVisible();
  await dialog.getByTestId("publish-done").getByRole("button", { name: "Close" }).click();
  await expect(page.getByTestId("publish-status")).toContainText(`Version ${version}`);
}

test("publish, publish again and roll back: the site serves each version", async ({ page }) => {
  await signIn(page, ownerEmail(), "?lang=en");
  await openOrg(page);
  const fx = await createSite(page, {
    slug: `pub-${Date.now().toString(36)}`,
    heading: "First heading",
  });
  // A page is part of the next publish once its status says so.
  const published = await page.request.post(`${base()}/v1/pages/${fx.homeId}/publish`);
  expect(published.ok(), await published.text()).toBe(true);
  site = await startSite({ apiUrl: base(), event: fx.slug });

  // Nothing is live yet: the site says so.
  const before = await fetch(`${site.url}/`);
  expect(before.status).toBe(404);

  await page.goto(url(fx.editorPath.replace(/\/pages\/.*/, "/pages")));
  await expect(page.getByTestId("publish-status")).toHaveText("Not published yet");
  await page.getByTestId("site-publish").click();
  const dialog = page.getByRole("dialog", { name: "Publish the website" });
  await expect(dialog.getByText("This is the first version of the website")).toBeVisible();
  await expect(dialog.getByTestId("diff-pages").getByRole("link", { name: "Home" })).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await publishInDialog(page, "Opening", 1);
  await expectServed("First heading");

  // The editor's frame shows the text the site serves for the same page, at the
  // same width. Dates come from each runtime's ICU, which disagree on space characters: whitespace
  // is compared normalized.
  const norm = (text: string) => text.replace(/[\s\u00a0\u202f\u2009]+/g, " ").trim();
  await page.goto(url(fx.editorPath));
  const frame = previewFrame(page);
  await expect(frame.locator('[data-block-id="hero1"]')).toContainText("First heading", {
    timeout: 30_000,
  });
  await page.getByRole("radio", { name: "Desktop" }).click();
  await expect(page.getByRole("radio", { name: "Desktop" })).toBeChecked();
  const visitor = await page.context().newPage();
  await visitor.setViewportSize({ width: 1280, height: 860 });
  await visitor.goto(`${site.url}/`);
  const served = norm(await visitor.locator("body").innerText());
  expect(served).toContain("First heading");
  await expect.poll(async () => norm(await frame.locator("body").innerText())).toBe(served);
  await visitor.close();
  await page.goto(url(fx.editorPath.replace(/\/pages\/.*/, "/pages")));

  await setHeading(page, fx, "Second heading");
  await page.getByTestId("site-publish").click();
  const again = page.getByRole("dialog", { name: "Publish the website" });
  await expect(again.getByText("Blocks changed: Hero")).toBeVisible();
  await again.getByRole("button", { name: "Cancel" }).click();
  await publishInDialog(page, "New heading", 2);
  await expectServed("Second heading");

  await page.getByRole("link", { name: "Versions" }).first().click();
  const v1 = page.getByTestId("version-1");
  await expect(page.getByTestId("version-2").getByText("Live")).toBeVisible();
  await expect(v1.getByText("Opening")).toBeVisible();
  await v1.getByRole("button", { name: "Roll back to this version" }).click();
  const confirm = page.getByRole("dialog", { name: "Roll back to version 1?" });
  await expect(confirm.getByText("Blocks changed: Hero")).toBeVisible();
  await confirm.getByTestId("rollback-confirm").click();
  await expect(page.getByText("Version 1 is live again.", { exact: false }).first()).toBeVisible();
  await expect(v1.getByText("Live")).toBeVisible();
  await expectServed("First heading");

  // The draft still holds what was rolled back: the next publish brings it back.
  const draft = await (await page.request.get(`${base()}/v1/pages/${fx.homeId}`)).json();
  expect(draft.blocks[0].props.heading).toEqual({ en: "Second heading" });
  await expect(page.getByTestId("publish-status")).toContainText("changes not published");
});
