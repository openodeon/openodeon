// The app editor: add a screen, add a block to it, put it in the tab bar, see both in the phone
// preview (which the wasm engine draws), publish, and read the server's app snapshot carrying them.
import { expect, test, type Page } from "@playwright/test";
import { base, createEvent, ok, url } from "./helpers.ts";

interface AppSnapshot {
  screens: { id: string; title: string; blocks: unknown[] }[];
  app: { version?: number; navigation: { tabs: { screenId: string }[] } };
}

/** The app snapshot the server serves now, in English. */
async function snapshot(page: Page, slug: string): Promise<AppSnapshot> {
  const pointer = await ok<{ name: string }>(
    await page.request.get(`${base()}/v1/snapshots/current?slug=${slug}&surface=app&locale=en`),
  );
  return ok<AppSnapshot>(await page.request.get(`${base()}/v1/snapshots/${pointer.name}`));
}

test("a screen with a block in the tab bar shows in the phone and, once published, on phones", async ({
  page,
}) => {
  const event = await createEvent(page, "app");
  // The first write of the app document turns the app on, as choosing a starting point does.
  await ok(await page.request.patch(`${base()}/v1/app?event=${event.eventId}`, { data: {} }));

  await page.goto(url(`${event.path}/app/screens`));
  await expect(page.getByRole("heading", { name: "Screens", level: 2 })).toBeVisible();
  const phone = page.getByTestId("app-phone-preview");
  // The first preview loads the engine chunk and the wasm module.
  await expect(phone.getByRole("button", { name: "Home" })).toBeVisible({ timeout: 30_000 });

  // A new screen, in no tab yet.
  await page.getByRole("button", { name: "Add a screen" }).click();
  const add = page.getByRole("dialog", { name: "New screen" });
  await add.getByTestId("app-new-screen-title").fill("Tickets");
  await add.getByRole("button", { name: "Add the screen" }).click();
  await expect(phone.getByTestId("app-phone-title")).toHaveText("Tickets");

  // A hero on it, its heading typed in the inspector.
  await page
    .getByRole("region", { name: "Blocks of the page" })
    .getByRole("button", { name: "Add a block" })
    .first()
    .click();
  const picker = page.getByRole("dialog", { name: "Add a block" });
  await picker.getByText("Hero", { exact: true }).click();
  await picker.getByRole("button", { name: "Add", exact: true }).click();
  const heading = page
    .getByRole("region", { name: "Selected block or screen" })
    .getByRole("textbox", { name: "Heading" });
  const saved = page.waitForResponse(
    (r) => r.request().method() === "PATCH" && r.url().includes("/v1/app-blocks/") && r.ok(),
  );
  await heading.fill("Ticket desk opens at nine");
  const frame = page.frameLocator('[data-testid="app-preview-frame"]');
  await expect(frame.getByText("Ticket desk opens at nine")).toBeVisible();
  // Leaving the field sends the edit; loading another page before it is sent would drop it.
  await heading.blur();
  await saved;

  // In the tab bar.
  await page.goto(url(`${event.path}/app/navigation`));
  await page.getByTestId("app-add-tabs-screen").selectOption({ label: "Tickets" });
  await page.getByTestId("app-add-tabs").click();
  await expect(
    page
      .getByTestId("app-phone-preview")
      .getByRole("navigation", { name: "Tab bar" })
      .getByRole("button", { name: "Tickets" }),
  ).toBeVisible();

  // Published: the snapshot carries the screen, its block and its tab.
  await page.getByTestId("app-publish").click();
  const dialog = page.getByRole("dialog", { name: "Publish the app" });
  await expect(dialog.getByTestId("diff-screens")).toContainText("Tickets");
  await dialog.getByTestId("app-publish-confirm").click();
  await expect(dialog.getByTestId("app-publish-done")).toBeVisible();

  await expect
    .poll(async () => (await snapshot(page, event.slug)).screens.map((s) => s.title), {
      timeout: 20_000,
    })
    .toContain("Tickets");
  const snap = await snapshot(page, event.slug);
  const screen = snap.screens.find((s) => s.title === "Tickets")!;
  expect(JSON.stringify(screen.blocks)).toContain("Ticket desk opens at nine");
  expect(snap.app.navigation.tabs.some((t) => t.screenId === screen.id)).toBe(true);
  expect(snap.app.version).toBeGreaterThanOrEqual(1);
});
