// An organizer's first content, through the screens: an event and its edition, two participants,
// a session with both, published, and found in the list.
import { expect, test } from "@playwright/test";
import { org, toast, url } from "./helpers.ts";

test("an event, an edition and a published session with participants", async ({ page }) => {
  const slug = `summer-${Date.now().toString(36)}`;
  await page.goto(url(`/o/${org()}`));
  await page.getByRole("link", { name: "New event" }).click();
  await page.getByLabel("Name").fill("Summer Fest");
  await page.getByLabel("Slug").fill(slug);
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page).toHaveURL(new RegExp(`/e/${slug}/editions/new$`));

  await page.getByLabel("Name").fill("Summer Fest 2027");
  await page.getByLabel("First day").fill("2027-07-09");
  await page.getByLabel("Last day").fill("2027-07-11");
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Summer Fest 2027" })).toBeVisible();
  const edition = new URL(page.url()).pathname.replace(/^\/admin/, "");

  for (const name of ["Alice Band", "Bob Trio"]) {
    await page.goto(url(`${edition}/c/participants/new`));
    await page.getByLabel("Kind").selectOption({ label: "Group" });
    await page.getByLabel("Name").fill(name);
    await page.getByRole("button", { name: "Create" }).click();
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  }

  const sessions = async () => {
    await page
      .getByRole("navigation", { name: "Sections" })
      .getByRole("link", { name: "Content", exact: true })
      .click();
    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "Sessions", exact: true })
      .click();
  };
  await sessions();
  await page.getByRole("banner").getByRole("link", { name: "New" }).click();
  for (const name of ["Alice Band", "Bob Trio"]) {
    await page.getByRole("button", { name: "Add a participant" }).click();
    await page.getByRole("option", { name: new RegExp(name) }).click();
  }
  // The second is a support act until it is billed as a headliner too, which names the session.
  await page.getByLabel("Billing of Bob Trio").selectOption("headliner");
  await page.getByRole("radio", { name: /With a time/ }).check();
  await page.getByLabel("Starts").fill("2027-07-10T21:00");
  await page.getByRole("button", { name: "Create" }).click();
  await toast(page, "Created.");
  await expect(
    page.getByRole("heading", { level: 1, name: "Alice Band and Bob Trio" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Publish" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Publish" }).click();
  await toast(page, "Published.");

  await sessions();
  const row = page.getByRole("row", { name: /Alice Band and Bob Trio/ });
  await expect(row).toContainText("Published");
  await expect(row).toContainText("Jul 10, 2027");
});
