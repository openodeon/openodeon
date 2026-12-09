// Banners in the admin's content: create one end to end (its image of the recommended
// size, its link, where it shows in the edition), learn that publishing needs the image's alt text
// and where to write it, publish it, and find it in the edition's list; then what a viewer, who
// can neither write nor publish nor read insights, sees of it. The site editor's canvas and the app
// editor's phone draw the published banner where a page or a screen holds a Banner block, each with
// its surface's label.
import { expect, test, type Browser, type Page } from "@playwright/test";
import { base, ownerEmail, signIn, toast, turnOn, url } from "./helpers.ts";
import { createSite, openOrg, previewFrame, type SiteFixture } from "./site.ts";

const org = () => process.env.ADMIN_E2E_ORG ?? "e2e-fest";

/** A creative of the recommended 1200 × 360 pixels. */
const CREATIVE = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="360" viewBox="0 0 1200 360"><rect width="1200" height="360" fill="#c2410c"/><text x="120" y="200" font-size="72" fill="#fff">Brasserie</text></svg>`,
);

let owner: Page;
let fx: SiteFixture;
let promoId: string;

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser }) => {
  owner = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  await signIn(owner, ownerEmail(), "?lang=en");
  await openOrg(owner);
  fx = await createSite(owner, { slug: `promos-${Date.now().toString(36)}`, heading: "Hi" });
});

const edition = () => fx.editorPath.replace(/\/site\/pages\/.*/, "");

test("create a banner, publish it once its image has alt text, and find it in the list", async () => {
  const page = owner;
  await page.goto(url(`${edition()}/promos`));
  await expect(page.getByRole("heading", { name: "Banners", level: 1 })).toBeVisible();
  await expect(page.getByText(/This edition runs no banner yet/)).toBeVisible();
  await page.getByRole("link", { name: "Add a banner" }).click();
  await expect(page).toHaveURL(/\/promos\/new$/);

  await page.getByRole("textbox", { name: /^Name/ }).fill("Brasserie, all weekend");
  await page.getByRole("button", { name: /Image/ }).click();
  await page
    .getByRole("dialog", { name: "Media library" })
    .locator("input[type=file]")
    .setInputFiles({ name: "brasserie.svg", mimeType: "image/svg+xml", buffer: CREATIVE });
  await expect(page.getByTestId("promo-creative")).toContainText("The recommended size.");
  await page.getByRole("button", { name: /Choose a link/ }).click();
  const link = page.getByRole("dialog", { name: "Choose a link" });
  await link.getByRole("tab", { name: "Web address" }).click();
  await link.getByRole("textbox", { name: "Web address" }).fill("https://brasserie.example");
  await link.getByRole("button", { name: "Use this link" }).click();
  await expect(page.getByRole("checkbox", { name: "Where a block is placed" })).toBeChecked();
  await page.getByRole("checkbox", { name: "In the lineup" }).check();
  // The preview shows the image alone, no words with it.
  await expect(page.getByTestId("promo-preview-figure").locator("img")).toBeVisible();
  await expect(page.getByTestId("promo-preview-figure")).toHaveText("");
  await page.getByRole("button", { name: "Create" }).click();
  await toast(page, "Created.");
  await expect(page).toHaveURL(/\/promos\/[0-9a-f-]{36}$/);
  promoId = page.url().split("/").at(-1)!;

  const promo = await (await page.request.get(`${base()}/v1/promos/${promoId}`)).json();
  expect(promo.link).toEqual({ en: { kind: "url", url: "https://brasserie.example" } });
  const entries = await (
    await page.request.get(`${base()}/v1/promo-entries?edition=${fx.editionId}`)
  ).json();
  expect(entries.items).toHaveLength(1);
  expect(entries.items[0].placements).toEqual([
    { slot: "block", weight: 1 },
    { slot: "lineup", weight: 1 },
  ]);

  // The image has no alt text yet: the editor says so and where to write it.
  const alert = page.getByTestId("promo-alt-missing");
  await expect(alert).toBeVisible();
  const imageId = promo.imageId.en as string;
  await expect(alert.getByRole("link", { name: "Write it on the image's page" })).toHaveAttribute(
    "href",
    new RegExp(`/media/${imageId}$`),
  );
  const media = await (await page.request.get(`${base()}/v1/media/${imageId}`)).json();
  const alt = await page.request.patch(`${base()}/v1/media/${imageId}`, {
    data: { alt: { en: "Brasserie du Coin, on the lake shore" } },
    headers: { "if-match": media.updatedAt },
  });
  expect(alt.ok(), await alt.text()).toBe(true);
  await page.reload();
  await expect(page.getByTestId("promo-alt-missing")).toHaveCount(0);
  await page.locator("main form").getByRole("button", { name: "Publish" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Publish" }).click();
  await toast(page, "Published.");
  await expect(page.getByText(/This banner is published in this edition/)).toBeVisible();

  await page.getByRole("link", { name: "Banners" }).first().click();
  const row = page.getByRole("row").filter({ hasText: "Brasserie, all weekend" });
  await expect(row).toBeVisible();
  await expect(row.getByText("Published", { exact: true })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Views" })).toBeVisible();
});

test("the site editor's canvas and the phone preview draw the banner", async () => {
  const page = owner;
  const home = await (await page.request.get(`${base()}/v1/pages/${fx.homeId}`)).json();
  const patched = await page.request.patch(`${base()}/v1/pages/${fx.homeId}`, {
    data: { blocks: [...home.blocks, { id: "promo1", type: "promo@1", props: {} }] },
  });
  expect(patched.ok(), await patched.text()).toBe(true);

  // The website's look: the image alone, its link a sponsored one.
  await page.goto(url(fx.editorPath));
  const frame = previewFrame(page);
  const promo = frame.locator(`.promo[data-odeon-promo="${promoId}"]`);
  await expect(promo).toHaveAttribute("data-odeon-promo-slot", "block", { timeout: 30_000 });
  await expect(promo.locator("img")).toHaveAttribute("alt", "Brasserie du Coin, on the lake shore");
  await expect(promo.locator("a")).toHaveAttribute("rel", "sponsored noopener");
  await expect(promo).toHaveText("");

  // The apps' look: the image alone, from the promo's top edge.
  await turnOn(page, fx.eventId, ["app"]);
  const app = await (await page.request.get(`${base()}/v1/app?event=${fx.eventId}`)).json();
  const added = await page.request.post(
    `${base()}/v1/app-blocks/${app.homeScreenId}?event=${fx.eventId}`,
    { data: { block: { id: "promo1", type: "promo@1", props: {} } } },
  );
  expect(added.ok(), await added.text()).toBe(true);
  await page.goto(url(`${edition()}/app/screens`));
  const phone = page.frameLocator('[data-testid="app-preview-frame"]');
  const drawn = phone.locator(`[data-odeon-promo="${promoId}"]`);
  await expect(drawn).toHaveAttribute("data-odeon-promo-slot", "block", { timeout: 30_000 });
  await expect(drawn).toHaveText("");
  const box = await drawn.boundingBox();
  const picture = await drawn.locator(".oa-promo-frame").boundingBox();
  expect(picture!.y).toBe(box!.y);
});

async function member(browser: Browser, email: string, role: string): Promise<Page> {
  await owner.goto(url(`/o/${org()}/members`));
  await owner.getByLabel("Email address").fill(email);
  await owner.getByLabel("Role", { exact: true }).selectOption({ label: role });
  await owner.getByRole("button", { name: "Invite", exact: true }).click();
  await toast(owner, `Invitation created for ${email}.`);
  const page = await (
    await browser.newContext({ viewport: { width: 1280, height: 900 } })
  ).newPage();
  await signIn(page, email, "?lang=en");
  await page.getByRole("button", { name: "Accept" }).first().click();
  await expect(page).toHaveURL(new RegExp(`/o/${org()}`));
  return page;
}

test("a viewer reads the banner, without publishing, writing or numbers", async ({ browser }) => {
  const page = await member(browser, "promo-viewer@e2e.test", "Viewer");
  await page.goto(url(`${edition()}/promos`));
  await expect(page.getByRole("link", { name: "Brasserie, all weekend" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add a banner" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Add a banner" })).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: "Views" })).toHaveCount(0);
  await page.getByRole("link", { name: "Brasserie, all weekend" }).click();
  await expect(page.getByText("Your role can view this item but not change it.")).toBeVisible();
  await expect(page.getByRole("textbox", { name: /^Name/ })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Unpublish" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Remove from this edition" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Delete the banner" })).toHaveCount(0);
  // The API agrees.
  const res = await page.request.post(`${base()}/v1/promo-entries?edition=${fx.editionId}`, {
    data: { editionId: fx.editionId, promoId, placements: [] },
  });
  expect(res.status()).toBe(403);
  await page.context().close();
});

test("a save of the banner and of where it runs together, then publishing, without reloading", async () => {
  const page = owner;
  await page.goto(url(`${edition()}/promos/${promoId}`));
  const form = page.locator("main form");
  const name = page.getByRole("textbox", { name: /^Name/ });
  const entryOf = async () =>
    (
      await (await page.request.get(`${base()}/v1/promo-entries?edition=${fx.editionId}`)).json()
    ).items.find((e: { promoId: string }) => e.promoId === promoId);
  const unpublishThenPublish = async () => {
    await form.getByRole("button", { name: "Unpublish" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Unpublish" }).click();
    await toast(page, "Back to draft.");
    await form.getByRole("button", { name: "Publish" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Publish" }).click();
    await toast(page, "Published.");
  };

  // The promo's name and the entry's slots in one save: the promo's write touches the entry.
  await name.fill("Brasserie, Saturday");
  await page.getByRole("checkbox", { name: "In the schedule" }).check();
  await form.getByRole("button", { name: "Save" }).click();
  await toast(page, "Saved.");
  const promo = await (await page.request.get(`${base()}/v1/promos/${promoId}`)).json();
  expect(promo.name).toBe("Brasserie, Saturday");
  expect((await entryOf()).placements.map((p: { slot: string }) => p.slot)).toEqual([
    "block",
    "lineup",
    "schedule",
  ]);
  await unpublishThenPublish();

  // The promo alone, then its image's alt text written elsewhere: both touch the entry.
  await name.fill("Brasserie, all weekend");
  await form.getByRole("button", { name: "Save" }).click();
  await toast(page, "Saved.");
  const imageId = promo.imageId.en as string;
  const media = await (await page.request.get(`${base()}/v1/media/${imageId}`)).json();
  const alt = await page.request.patch(`${base()}/v1/media/${imageId}`, {
    data: { alt: { en: "Brasserie du Coin, on the lake shore at dusk" } },
    headers: { "if-match": media.updatedAt },
  });
  expect(alt.ok(), await alt.text()).toBe(true);
  await unpublishThenPublish();
  await page.getByRole("checkbox", { name: "In the schedule" }).uncheck();
  await form.getByRole("button", { name: "Save" }).click();
  await expect.poll(async () => (await entryOf()).placements.length).toBe(2);

  // Someone else changes where it runs: that is changed elsewhere, not a touch.
  const theirs = await entryOf();
  const changed = await page.request.patch(`${base()}/v1/promo-entries/${theirs.id}`, {
    data: { placements: [...theirs.placements, { slot: "places", weight: 2 }] },
    headers: { "if-match": theirs.updatedAt },
  });
  expect(changed.ok(), await changed.text()).toBe(true);
  await page.getByRole("checkbox", { name: "In the schedule" }).check();
  await form.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("dialog", { name: "Changed elsewhere" })).toBeVisible();
  await page.getByRole("button", { name: "Reload their version" }).click();
  await expect(page.getByRole("checkbox", { name: "In the list of places" })).toBeChecked();
});
