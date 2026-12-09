// The organizer's main flows against a real server: sign in, an event and an edition, a session
// with participants published, reorder, a translation, a custom collection with an item, the
// "changed elsewhere" flow, and a viewer who cannot edit.
import { expect, test, type Page } from "@playwright/test";
import { ownerEmail, signIn, toast, url } from "./helpers.ts";

test.describe.configure({ mode: "serial" });

let page: Page;
let editionBase = "";
const org = () => process.env.ADMIN_E2E_ORG ?? "e2e-fest";

test.beforeAll(async ({ browser }) => {
  page = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
});

test.afterAll(async () => {
  await page.context().close();
});

const sidebar = () => page.getByRole("navigation", { name: "Main navigation" });
/** Opens a screen from the sidebar: its section in the rail, then its entry. */
const open = async (section: string, name: string) => {
  await page
    .getByRole("navigation", { name: "Sections" })
    .getByRole("link", { name: section, exact: true })
    .click();
  await sidebar().getByRole("link", { name, exact: true }).click();
};

test("signs in with the code from the log", async () => {
  await signIn(page, ownerEmail());
  await expect(page).toHaveURL(new RegExp(`/admin/o/${org()}$`));
  await expect(page.getByRole("heading", { level: 1, name: "Events" })).toBeVisible();
});

test("creates an event and its first edition", async () => {
  await page.getByRole("link", { name: "New event" }).click();
  await page.getByLabel("Name").fill("Summer Fest");
  await page.getByLabel("Slug").fill("summer-fest");
  await page.getByRole("button", { name: "Add a language" }).click();
  await page.getByRole("button", { name: /^Language 2\b/ }).click();
  await page.getByRole("combobox", { name: "Search by name or code…" }).fill("french");
  await page
    .getByRole("option", { name: /^French/ })
    .first()
    .click();
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page).toHaveURL(/\/e\/summer-fest\/editions\/new$/);

  await page.getByLabel("Name").fill("Summer Fest 2027");
  await page.getByLabel("First day").fill("2027-07-09");
  await page.getByLabel("Last day").fill("2027-07-11");
  await page.getByLabel("Day starts at").fill("06:00");
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Summer Fest 2027" })).toBeVisible();
  editionBase = new URL(page.url()).pathname.replace(/^\/admin/, "");
  expect(editionBase).toMatch(/\/o\/.+\/e\/summer-fest\/ed\/[0-9a-f-]{36}$/);
});

async function createParticipant(name: string) {
  await page.goto(url(`${editionBase}/c/participants/new`));
  await page.getByLabel("Kind").selectOption({ label: "Group" });
  await page.getByLabel("Name").fill(name);
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
}

test("creates and publishes a session with participants", async () => {
  await createParticipant("Alice Band");
  await createParticipant("Bob Trio");

  await open("Content", "Sessions");
  await page.getByRole("banner").getByRole("link", { name: "New" }).click();
  for (const name of ["Alice Band", "Bob Trio"]) {
    await page.getByRole("button", { name: "Add a participant" }).click();
    await page.getByRole("option", { name: new RegExp(name) }).click();
  }
  // The second is a support act until it is billed as a headliner too.
  await expect(page.getByLabel("Billing of Bob Trio")).toHaveValue("support");
  await page.getByLabel("Billing of Bob Trio").selectOption("headliner");
  await page.getByRole("radio", { name: /With a time/ }).check();
  await page.getByLabel("Starts").fill("2027-07-10T21:00");
  await page.getByRole("button", { name: "Create" }).click();
  await toast(page, "Created.");
  await expect(
    page.getByRole("heading", { level: 1, name: "Alice Band and Bob Trio" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Publish" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("Publish “Alice Band and Bob Trio”?");
  await dialog.getByRole("button", { name: "Publish" }).click();
  await toast(page, "Published.");
  // The status badge sits after the title, in the top bar.
  await expect(
    page.getByRole("banner").getByText("Published", { exact: true }).first(),
  ).toBeVisible();

  await open("Content", "Sessions");
  const row = page.getByRole("row", { name: /Alice Band and Bob Trio/ });
  await expect(row).toContainText("Published");
  await expect(row).toContainText("Jul 10, 2027");
});

test("a day-only session shows its day in the list", async () => {
  await page.goto(url(`${editionBase}/c/sessions/new`));
  await page.getByLabel("Label").fill("Secret set");
  await page.getByRole("radio", { name: /Day only/ }).check();
  await page.getByLabel("Day", { exact: true }).fill("2027-07-11");
  await page.getByRole("button", { name: "Create" }).click();
  await toast(page, "Created.");
  await open("Content", "Sessions");
  await expect(page.getByRole("row", { name: /Secret set/ })).toContainText("time to be announced");
  await page.getByRole("button", { name: "Timing" }).click();
  await page.getByRole("menuitemradio", { name: "Day only" }).click();
  await expect(page.getByRole("row", { name: /Alice Band/ })).toHaveCount(0);
});

test("reorders the lineup", async () => {
  await open("Content", "Lineup");
  const names = () => page.locator("main li a[href*='/c/participants/']").allTextContents();
  await expect.poll(names).toEqual(["Alice Band", "Bob Trio"]);
  await page.getByRole("button", { name: "Move down: Alice Band" }).click();
  await expect.poll(names).toEqual(["Bob Trio", "Alice Band"]);
  await page.getByRole("button", { name: "Save the order" }).click();
  await toast(page, "Order saved.");
  await page.reload();
  await expect.poll(names).toEqual(["Bob Trio", "Alice Band"]);

  // Keyboard: pick up the second item with Space, move it up, drop it.
  await page.getByRole("button", { name: "Drag to reorder: Alice Band" }).focus();
  for (const key of ["Space", "ArrowUp", "Space"]) {
    await page.keyboard.press(key);
    // dnd-kit moves on animation frames.
    await page.waitForTimeout(300);
  }
  await expect.poll(names).toEqual(["Alice Band", "Bob Trio"]);
  await page.getByRole("button", { name: "Save the order" }).click();
  await toast(page, "Order saved.");

  await page.getByLabel("Billing rank of Alice Band").fill("1");
  await page.getByLabel("Billing rank of Alice Band").blur();
  await toast(page, "Rank saved.");
  await expect(page.getByText("Headliner", { exact: true })).toBeVisible();
});

test("edits a translation in the second locale", async () => {
  await open("Content", "Sessions");
  await page.getByRole("link", { name: "Alice Band and Bob Trio", exact: true }).click();
  await page.getByRole("radio", { name: /^French/ }).click();
  await page.getByLabel("Label").fill("Concert du soir");
  await page.getByRole("button", { name: "Save" }).click();
  await toast(page, "Saved.");
  await page.reload();
  await expect(page.getByLabel("Label")).toBeVisible();
  await page.getByRole("radio", { name: /^French/ }).click();
  await expect(page.getByLabel("Label")).toHaveValue("Concert du soir");
  await page.getByRole("radio", { name: /^English/ }).click();
  await expect(page.getByLabel("Label")).toHaveValue("");
  await expect(page.getByText("Filled in: French")).toBeAttached();
});

test("changed elsewhere: overwrite with mine", async () => {
  const id = page.url().split("/").at(-1)!;
  // Another client changes the session after the page read it.
  const res = await page.request.patch(`${process.env.ADMIN_E2E_BASE_URL}/v1/sessions/${id}`, {
    data: { priceMin: 5, currency: "EUR" },
  });
  expect(res.status()).toBe(200);
  await page.getByLabel("Price", { exact: true }).fill("12");
  await page.getByLabel("Currency").fill("EUR");
  await page.getByRole("button", { name: "Save" }).click();
  const dialog = page.getByRole("dialog", { name: "Changed elsewhere" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Overwrite with mine" }).click();
  await toast(page, "Saved.");
  const now = await (
    await page.request.get(`${process.env.ADMIN_E2E_BASE_URL}/v1/sessions/${id}`)
  ).json();
  expect(now.priceMin).toBe(12);

  // And the other way: reload their version.
  await page.request.patch(`${process.env.ADMIN_E2E_BASE_URL}/v1/sessions/${id}`, {
    data: { priceMin: 7 },
  });
  await page.getByLabel("Price", { exact: true }).fill("9");
  await page.getByRole("button", { name: "Save" }).click();
  await page
    .getByRole("dialog", { name: "Changed elsewhere" })
    .getByRole("button", { name: "Reload their version" })
    .click();
  await expect(page.getByLabel("Price", { exact: true })).toHaveValue("7");
});

test("creates a custom collection with an item", async () => {
  await open("Content", "Custom collections");
  await page.getByRole("link", { name: "New collection" }).click();
  await page.getByLabel("Key").fill("exhibitors");
  await page.getByLabel("Name").fill("Exhibitors");
  await page.getByRole("button", { name: "Add a field" }).click();
  const field = page.getByRole("listitem", { name: "Field 1" });
  await field.getByLabel("Property name").fill("company");
  const named = page.getByRole("listitem", { name: "company" });
  await named.getByLabel("Label").fill("Company");
  await named.getByLabel("Required").check();
  await named.getByLabel("Translatable").check();
  await page.getByRole("button", { name: "Add a field" }).click();
  const booth = page.getByRole("listitem", { name: "Field 2" });
  await booth.getByLabel("Property name").fill("booth");
  await page
    .getByRole("listitem", { name: "booth" })
    .getByLabel("Type")
    .selectOption({ label: "Whole number" });
  await page.getByRole("tab", { name: "JSON Schema" }).click();
  await expect(page.locator("textarea").last()).toHaveValue(/"x-odeon-translatable": true/);
  await page.getByRole("button", { name: "Create" }).click();
  await toast(page, "Created.");

  await page.getByRole("link", { name: "Items" }).click();
  await page.getByRole("banner").getByRole("link", { name: "New" }).click();
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.getByText("Fill in at least one language.")).toBeVisible();
  await page.getByLabel("Company").fill("Acme Stands");
  await page.getByLabel("booth").fill("12");
  await page.getByRole("button", { name: "Create" }).click();
  await toast(page, "Created.");
  await page.getByRole("button", { name: "Publish" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Publish" }).click();
  await toast(page, "Published.");
  await page.getByRole("link", { name: "Exhibitors" }).first().click();
  await expect(page.getByRole("row", { name: /Acme Stands/ })).toContainText("Published");
});

test("a schema change that breaks items lists them", async () => {
  await page.getByRole("link", { name: "Fields and settings" }).click();
  await page
    .getByRole("listitem", { name: "booth" })
    .getByLabel("Type")
    .selectOption({ label: "Yes or no" });
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("These items do not fit the new fields")).toBeVisible();
  await expect(page.locator("main a[href*='/items/']").first()).toBeVisible();
});

test("a viewer can read but not edit", async () => {
  await page.goto(url(`/o/${org()}/members`));
  await page.getByLabel("Email address").fill("viewer@e2e.test");
  await page.getByLabel("Role", { exact: true }).selectOption({ label: "Viewer" });
  await page.getByRole("button", { name: "Invite", exact: true }).click();
  await toast(page, "Invitation created for viewer@e2e.test.");

  const viewer = await (
    await page
      .context()
      .browser()!
      .newContext({ viewport: { width: 1280, height: 860 } })
  ).newPage();
  await signIn(viewer, "viewer@e2e.test");
  await expect(viewer.getByRole("heading", { name: "Invitations" })).toBeVisible();
  await viewer.getByRole("button", { name: "Accept" }).click();
  // Its only organization now: the list opens it.
  await expect(viewer).toHaveURL(new RegExp(`/o/${org()}$`));
  await viewer.goto(url(`${editionBase}/c/sessions`));
  // Its only label is French now, which the list shows for want of an English one.
  await expect(viewer.getByRole("row", { name: /Concert du soir/ })).toBeVisible();
  await expect(viewer.getByRole("link", { name: "New" })).toHaveCount(0);
  await expect(viewer.getByRole("checkbox")).toHaveCount(0);
  await viewer
    .getByRole("row", { name: /Concert du soir/ })
    .getByRole("link")
    .first()
    .click();
  await expect(viewer.getByText("Your role can view this item but not change it.")).toBeVisible();
  await expect(viewer.getByRole("button", { name: "Save" })).toHaveCount(0);
  await expect(viewer.getByRole("button", { name: "Publish" })).toHaveCount(0);
  await expect(viewer.getByLabel("Label")).toBeDisabled();
  // Members are read-only too.
  await viewer.goto(url(`/o/${org()}/members`));
  await expect(viewer.getByText("Only owners and admins manage members.")).toBeVisible();
  await expect(viewer.getByRole("button", { name: "Invite", exact: true })).toHaveCount(0);
  await viewer.context().close();
});
