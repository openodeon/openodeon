// When the wasm module does not load: no preview, the pane says why, and
// editing and saving still work.
import { expect, test } from "@playwright/test";
import { ownerEmail, signIn, url } from "./helpers.ts";
import { openOrg, createSite } from "./site.ts";

test("a blocked .wasm leaves the editor working without a preview", async ({ page }) => {
  await signIn(page, ownerEmail(), "?lang=en");
  await openOrg(page);
  const site = await createSite(page, { slug: `nowasm-${Date.now().toString(36)}`, heading: "Hi" });
  await page.route("**/*.wasm", (route) => route.abort());
  await page.goto(url(site.editorPath));
  await expect(page.getByText("The preview could not start")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("preview-failure")).toHaveAttribute("data-reason", "wasm");
  await expect(page.locator("iframe[sandbox]")).toHaveCount(0);

  await page.getByRole("treeitem", { name: /Hero/ }).click();
  const heading = page.getByRole("textbox", { name: /Heading/ });
  await heading.fill("Still saved");
  await expect(page.getByRole("status").filter({ hasText: "All changes saved" })).toBeVisible();
  const saved = await (
    await page.request.get(`${process.env.ADMIN_E2E_BASE_URL}/v1/pages/${site.homeId}`)
  ).json();
  expect(saved.blocks[0].props.heading).toEqual({ en: "Still saved" });
});
