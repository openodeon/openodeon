// The page editor against the real stack: a page created from a starting point, blocks
// added from the picker, text edited and seen in the frame, a reorder, a block nested into a
// section, undo and redo, and everything found again after a reload. Then the same with the
// keyboard alone: add, edit, move, delete.
import { expect, test, type Page } from "@playwright/test";
import { base, ownerEmail, signIn, url } from "./helpers.ts";
import { createSite, openOrg, previewFrame } from "./site.ts";

const org = () => process.env.ADMIN_E2E_ORG ?? "e2e-fest";

async function savedPage(page: Page, id: string) {
  return (await (await page.request.get(`${base()}/v1/pages/${id}`)).json()) as {
    blocks: {
      id: string;
      type: string;
      props: Record<string, unknown>;
      children?: { type: string }[];
    }[];
  };
}

const types = (blocks: { type: string; children?: { type: string }[] }[]) =>
  blocks.map((b) =>
    b.children?.length ? `${b.type}[${b.children.map((c) => c.type).join(",")}]` : b.type,
  );

async function saved(page: Page) {
  await expect(page.getByRole("status").filter({ hasText: "All changes saved" })).toBeVisible();
}

test("a page from a starting point, blocks added, edited, moved, nested, undone, kept", async ({
  page,
}) => {
  await signIn(page, ownerEmail(), "?lang=en");
  await openOrg(page);
  const site = await createSite(page, { slug: `editor-${Date.now().toString(36)}`, heading: "Hi" });
  await page.goto(url(`/o/${org()}/e/${site.slug}/ed/${site.editionId}/site/pages`));

  // A new page, from the "Program" starting point.
  await page.getByRole("button", { name: "New page" }).first().click();
  const dialog = page.getByRole("dialog", { name: "New page" });
  await dialog.getByRole("textbox", { name: "Title" }).fill("Lineup and times");
  await expect(dialog.getByRole("textbox", { name: /Address/ })).toHaveValue("lineup-and-times");
  await dialog.getByText("Program", { exact: true }).click();
  await dialog.getByRole("button", { name: "Create the page" }).click();
  await expect(page).toHaveURL(/\/site\/pages\/[0-9a-f-]{36}/);
  const pageId = /\/site\/pages\/([0-9a-f-]{36})/.exec(page.url())![1]!;
  const outline = page.getByRole("tree", { name: "Blocks" });
  await expect(outline.getByRole("treeitem")).toHaveCount(3);
  const frame = previewFrame(page);
  await expect(frame.locator("[data-block-id]").first()).toBeVisible({ timeout: 30_000 });

  // A hero at the end, and a lineup after it.
  const addAfterLast = async (name: RegExp) => {
    await outline.getByRole("treeitem").last().click();
    await page.getByRole("button", { name: "Add a block", exact: true }).click();
    const picker = page.getByRole("dialog", { name: "Add a block" });
    // The radio is visually hidden: its card is what a person clicks.
    await picker
      .locator("label")
      .filter({ has: page.getByRole("radio", { name }) })
      .click();
    await picker.getByRole("button", { name: "Add" }).click();
    await expect(picker).toBeHidden();
  };
  await addAfterLast(/^Hero/);
  await addAfterLast(/^Lineup/);
  await expect(outline.getByRole("treeitem")).toHaveCount(5);

  // Edit the new hero's heading: the frame shows it before the save.
  const hero = outline.getByRole("treeitem").nth(3);
  await hero.click();
  const heading = page.getByRole("textbox", { name: /^Heading/ });
  await heading.fill("");
  await heading.pressSequentially("See you by the lake", { delay: 20 });
  await expect(frame.getByText("See you by the lake")).toBeVisible();
  await saved(page);

  // Reorder: the hero to the top, by keyboard.
  await hero.focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press("Alt+ArrowUp");
  await expect(outline.getByRole("treeitem").first()).toHaveAccessibleName(/^Hero\. See you/);
  await saved(page);

  // A section, then the lineup moved into it.
  await outline.getByRole("treeitem").last().click();
  await page.getByRole("button", { name: "Add a block", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Add a block" });
  await picker.getByRole("searchbox").fill("section");
  await picker
    .locator("label")
    .filter({ has: page.getByRole("radio", { name: /^Section/ }) })
    .click();
  await picker.getByRole("button", { name: "Add" }).click();
  await expect(picker).toBeHidden();
  // The new section has the focus: up above the last lineup, then the lineup into it.
  await expect(outline.getByRole("treeitem").last()).toBeFocused();
  await page.keyboard.press("Alt+ArrowUp");
  const lastLineup = outline.getByRole("treeitem").last();
  await expect(lastLineup).toHaveAccessibleName(/^Lineup/);
  await lastLineup.click();
  await page
    .getByRole("toolbar", { name: "Block commands" })
    .getByRole("button", { name: "Move into section" })
    .click();
  await expect(outline.locator('[role=treeitem][aria-level="2"]')).toHaveCount(1);
  await saved(page);
  let doc = await savedPage(page, pageId);
  expect(types(doc.blocks)).toEqual([
    "hero@1",
    "hero@1",
    "lineup@1",
    "schedule@1",
    "section@1[lineup@1]",
  ]);

  // Undo the nesting, redo it.
  await outline.getByRole("treeitem").first().focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(outline.locator('[role=treeitem][aria-level="2"]')).toHaveCount(0);
  await outline.getByRole("treeitem").first().focus();
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(outline.locator('[role=treeitem][aria-level="2"]')).toHaveCount(1);
  await saved(page);

  // Reload: everything is there.
  await page.reload();
  await expect(page.getByRole("tree", { name: "Blocks" }).getByRole("treeitem")).toHaveCount(6);
  await expect(previewFrame(page).getByText("See you by the lake")).toBeVisible({
    timeout: 30_000,
  });
  doc = await savedPage(page, pageId);
  expect(types(doc.blocks)).toEqual([
    "hero@1",
    "hero@1",
    "lineup@1",
    "schedule@1",
    "section@1[lineup@1]",
  ]);
  expect(doc.blocks[0]!.props.heading).toMatchObject({ en: "See you by the lake" });
});

test("the keyboard alone adds, edits, moves and deletes a block", async ({ page }) => {
  await signIn(page, ownerEmail(), "?lang=en");
  await openOrg(page);
  const site = await createSite(page, {
    slug: `keys-${Date.now().toString(36)}`,
    heading: "Hello",
  });
  await page.goto(url(site.editorPath));
  const outline = page.getByRole("tree", { name: "Blocks" });
  await expect(outline.getByRole("treeitem")).toHaveCount(1);

  // Into the tree with Tab, to its one stop.
  const tree = outline.getByRole("treeitem").first();
  for (let i = 0; i < 40 && !(await tree.evaluate((el) => el === document.activeElement)); i++)
    await page.keyboard.press("Tab");
  await expect(tree).toBeFocused();

  // Add: the toolbar's button, the picker's search, Enter.
  await page.keyboard.press("Shift+Tab");
  for (let i = 0; i < 10; i++) {
    const name = await page.evaluate(() => document.activeElement?.textContent ?? "");
    if (name.includes("Add a block")) break;
    await page.keyboard.press("Shift+Tab");
  }
  await page.keyboard.press("Enter");
  const picker = page.getByRole("dialog", { name: "Add a block" });
  await expect(picker.getByRole("searchbox")).toBeFocused();
  await page.keyboard.type("paragraphs");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Enter");
  await expect(picker).toBeHidden();
  const added = outline.getByRole("treeitem").nth(1);
  await expect(added).toBeFocused();
  await expect(page.getByRole("status").filter({ hasText: "Text added." })).toHaveCount(1);

  // Edit: Enter goes to the inspector, Tab to the heading.
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Text", level: 2 })).toBeFocused();
  const heading = page.getByRole("textbox", { name: /^Heading/ });
  for (let i = 0; i < 5 && !(await heading.evaluate((el) => el === document.activeElement)); i++)
    await page.keyboard.press("Tab");
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("Typed by keys");
  await expect(previewFrame(page).getByText("Typed by keys")).toBeVisible({ timeout: 30_000 });

  // Back to the row with Escape; move it up with Alt+ArrowUp.
  await page.keyboard.press("Escape");
  await expect(added).toBeFocused();
  await page.keyboard.press("Alt+ArrowUp");
  await expect(outline.getByRole("treeitem").first()).toHaveAccessibleName(/^Text\. Typed by keys/);
  await expect(outline.getByRole("treeitem").first()).toBeFocused();

  // Delete it.
  await page.keyboard.press("Delete");
  await expect(outline.getByRole("treeitem")).toHaveCount(1);
  await expect(outline.getByRole("treeitem").first()).toBeFocused();
  await saved(page);
  const doc = await savedPage(page, site.homeId);
  expect(types(doc.blocks)).toEqual(["hero@1"]);
});
