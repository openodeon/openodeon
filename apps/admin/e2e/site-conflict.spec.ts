// Two people on one page: two browser contexts edit the same page. Edits to
// different blocks merge without a word; edits to the same block stop at the conflict alert, where
// "Keep mine" sends this side's text over the other and "Reload theirs" takes the other side's.
//
// The second editor's save is held at the network until the first one has saved, so it always
// arrives with the version both started from and meets the `412` the alert is about.
import { expect, test, type Browser, type Page, type Route } from "@playwright/test";
import { base, ownerEmail, signIn, url } from "./helpers.ts";
import { createSite, openOrg, previewFrame, type SiteFixture } from "./site.ts";

interface Block {
  id: string;
  props: Record<string, unknown>;
}

async function blocksOf(page: Page, id: string): Promise<Block[]> {
  return (
    (await (await page.request.get(`${base()}/v1/pages/${id}`)).json()) as { blocks: Block[] }
  ).blocks;
}

const headingOf = async (page: Page, fx: SiteFixture, blockId: string) =>
  (
    (await blocksOf(page, fx.homeId)).find((b) => b.id === blockId)?.props.heading as
      | Record<string, string>
      | undefined
  )?.en;

async function saved(page: Page) {
  await expect(
    page.locator("header").getByRole("status").filter({ hasText: "All changes saved" }),
  ).toBeVisible();
}

/** Opens the page editor at a block. */
async function openAt(page: Page, fx: SiteFixture, blockId: string) {
  await page.goto(url(`${fx.editorPath}?block=${blockId}`));
  await expect(previewFrame(page).locator(`[data-block-id="${blockId}"]`)).toBeVisible({
    timeout: 30_000,
  });
  return page.getByRole("region", { name: "Selected block" });
}

/**
 * Holds this page's next block save until `release()`: resolves `held` once the request left.
 * Later requests (the retry after a `412`) go through.
 */
function holdNextSave(page: Page) {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let held!: () => void;
  const sent = new Promise<void>((r) => (held = r));
  let answered!: (status: number) => void;
  const done = new Promise<number>((r) => (answered = r));
  let first = true;
  const handler = async (route: Route) => {
    if (route.request().method() !== "PATCH" || !first) return route.continue();
    first = false;
    held();
    await gate;
    const response = await route.fetch();
    await route.fulfill({ response });
    answered(response.status());
  };
  void page.route("**/v1/page-blocks/**", handler);
  return {
    sent,
    /** Lets the held save go; resolves to the status the server answered it with. */
    release: async () => {
      release();
      const status = await done;
      await page.unroute("**/v1/page-blocks/**", handler);
      return status;
    },
  };
}

async function second(browser: Browser): Promise<Page> {
  const page = await (
    await browser.newContext({ viewport: { width: 1280, height: 860 } })
  ).newPage();
  await signIn(page, ownerEmail(), "?lang=en");
  await openOrg(page);
  return page;
}

test("two people on one page: other blocks merge, the same block asks", async ({
  page: one,
  browser,
}) => {
  await signIn(one, ownerEmail(), "?lang=en");
  await openOrg(one);
  const fx = await createSite(one, { slug: `conflict-${Date.now().toString(36)}`, heading: "Hi" });
  // A second hero to edit beside the first.
  const added = await one.request.post(`${base()}/v1/page-blocks/${fx.homeId}`, {
    data: {
      block: { id: "hero2", type: "hero@1", variant: "minimal", props: { heading: { en: "Two" } } },
      parentId: null,
    },
  });
  expect(added.ok(), await added.text()).toBe(true);
  const two = await second(browser);

  // Different blocks: the second save meets a 412, is sent again over the new version, no alert.
  const oneHero = await openAt(one, fx, "hero1");
  const twoHero2 = await openAt(two, fx, "hero2");
  let hold = holdNextSave(two);
  await twoHero2.getByRole("textbox", { name: /^Heading/ }).fill("Two, by the second");
  await hold.sent;
  await oneHero.getByRole("textbox", { name: /^Heading/ }).fill("One, by the first");
  await saved(one);
  expect(await hold.release()).toBe(412);
  await saved(two);
  await expect(
    two.getByRole("alert").filter({ hasText: "Someone else changed this too" }),
  ).toHaveCount(0);
  expect(await headingOf(one, fx, "hero1")).toBe("One, by the first");
  expect(await headingOf(one, fx, "hero2")).toBe("Two, by the second");

  // The same block, "Keep mine": the second side's text wins.
  await openAt(one, fx, "hero1");
  const twoHero1 = await openAt(two, fx, "hero1");
  hold = holdNextSave(two);
  await twoHero1.getByRole("textbox", { name: /^Heading/ }).fill("Mine, kept");
  await hold.sent;
  await oneHero.getByRole("textbox", { name: /^Heading/ }).fill("Theirs, overwritten");
  await saved(one);
  expect(await hold.release()).toBe(412);
  const conflict = two.getByRole("alert").filter({ hasText: "Someone else changed this too" });
  await expect(conflict).toBeVisible();
  await expect(conflict).toContainText(
    "A block you edited was changed or removed by someone else.",
  );
  await conflict.getByRole("button", { name: "Keep mine" }).click();
  await saved(two);
  await expect(conflict).toHaveCount(0);
  await expect.poll(() => headingOf(one, fx, "hero1")).toBe("Mine, kept");

  // The same block, "Reload theirs": the other side's text replaces this side's.
  await openAt(one, fx, "hero1");
  await openAt(two, fx, "hero1");
  hold = holdNextSave(two);
  await twoHero1.getByRole("textbox", { name: /^Heading/ }).fill("Mine, dropped");
  await hold.sent;
  await oneHero.getByRole("textbox", { name: /^Heading/ }).fill("Theirs, kept");
  await saved(one);
  expect(await hold.release()).toBe(412);
  await expect(conflict).toBeVisible();
  await conflict.getByRole("button", { name: "Reload theirs" }).click();
  await expect(conflict).toHaveCount(0);
  await expect(twoHero1.getByRole("textbox", { name: /^Heading/ })).toHaveValue("Theirs, kept");
  await expect(previewFrame(two).locator('[data-block-id="hero1"]')).toContainText("Theirs, kept");
  expect(await headingOf(one, fx, "hero1")).toBe("Theirs, kept");

  await two.context().close();
});
