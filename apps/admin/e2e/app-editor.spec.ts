// The app editor: add a screen, add a block to it, put it in the tab bar, see both in
// the phone preview, publish, and read the server's app snapshot carrying them. Then an operation:
// maintenance mode turned on shows in the snapshot without a publish.
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { base, ownerEmail, signIn, turnOn, url } from "./helpers.ts";
import { openOrg } from "./site.ts";

async function ok<T = Record<string, unknown>>(
  res: Awaited<ReturnType<APIRequestContext["get"]>>,
): Promise<T> {
  expect(res.ok(), `${res.url()}: ${res.status()} ${await res.text()}`).toBe(true);
  return (await res.json()) as T;
}

/** An event with an edition, written through the API; returns where its app screens are. */
async function createEvent(page: Page, slug: string) {
  const api = base();
  const org = process.env.ADMIN_E2E_ORG ?? "e2e-fest";
  const event = await ok<{ id: string }>(
    await page.request.post(`${api}/v1/events`, {
      data: {
        name: { en: "Fest" },
        slug,
        perpetual: false,
        locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
      },
    }),
  );
  const edition = await ok<{ id: string }>(
    await page.request.post(`${api}/v1/editions?event=${event.id}`, {
      data: {
        timeZone: "Europe/Paris",
        name: { en: "2027" },
        startsOn: "2027-07-09",
        endsOn: "2027-07-11",
      },
    }),
  );
  await turnOn(page, event.id, ["app"]);
  return { eventId: event.id, path: `/o/${org}/e/${slug}/ed/${edition.id}/app` };
}

interface AppSnapshot {
  maintenance?: { message: string };
  screens: {
    id: string;
    title: string;
    blocks: { type: string; props: Record<string, unknown> }[];
  }[];
  app: { version?: number; navigation: { tabs: { screenId: string; label: string }[] } };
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
  await signIn(page, ownerEmail(), "?lang=en");
  await openOrg(page);
  const slug = `app-${Date.now().toString(36)}`;
  const fx = await createEvent(page, slug);

  await page.goto(url(`${fx.path}/screens`));
  await expect(page.getByRole("heading", { name: "Screens", level: 2 })).toBeVisible();
  const phone = page.getByTestId("app-phone-preview");
  // The first preview of a cold install loads the engine chunk and the wasm module.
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
  await page.goto(url(`${fx.path}/navigation`));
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
  await dialog.getByTestId("app-publish-note").fill("Tickets tab");
  await dialog.getByTestId("app-publish-confirm").click();
  await expect(dialog.getByTestId("app-publish-done")).toBeVisible();
  await dialog.getByTestId("app-publish-done").getByRole("button", { name: "Close" }).click();
  await expect(page.getByTestId("publish-status")).toContainText(/Version \d/);

  await expect
    .poll(async () => (await snapshot(page, slug)).screens.map((s) => s.title), { timeout: 20_000 })
    .toContain("Tickets");
  const snap = await snapshot(page, slug);
  const screen = snap.screens.find((s) => s.title === "Tickets")!;
  expect(JSON.stringify(screen.blocks)).toContain("Ticket desk opens at nine");
  expect(snap.app.navigation.tabs.some((t) => t.screenId === screen.id)).toBe(true);
  expect(snap.app.version).toBeGreaterThanOrEqual(1);
});

test("maintenance mode applies to phones without a publish", async ({ page }) => {
  await signIn(page, ownerEmail(), "?lang=en");
  await openOrg(page);
  const slug = `ops-${Date.now().toString(36)}`;
  const fx = await createEvent(page, slug);
  expect((await snapshot(page, slug)).maintenance).toBeUndefined();

  await page.goto(url(`${fx.path}/operations`));
  const card = page.getByTestId("app-maintenance");
  await card.getByTestId("app-maintenance-switch").click();
  await card.getByRole("textbox", { name: "Message" }).fill("Back in ten minutes");
  await card.getByTestId("app-maintenance-apply").click();
  const confirm = page
    .getByRole("alertdialog")
    .or(page.getByRole("dialog", { name: "Apply to phones now?" }));
  await expect(confirm).toContainText("without a publish");
  await confirm.getByRole("button", { name: "Apply now" }).click();
  await expect(card.getByText("Applied. Phones get it within seconds.")).toBeVisible();
  await expect(page.getByTestId("app-controls-changed")).toContainText("Last changed");

  await expect
    .poll(async () => (await snapshot(page, slug)).maintenance?.message, { timeout: 20_000 })
    .toBe("Back in ten minutes");
});

test("Open in openodeon Go makes a link, as a QR code and as text, that the server's page accepts", async ({
  page,
}) => {
  await signIn(page, ownerEmail(), "?lang=en");
  await openOrg(page);
  const slug = `go-${Date.now().toString(36)}`;
  const fx = await createEvent(page, slug);

  await page.goto(url(`${fx.path}/screens`));
  // The screens editor has it in its toolbar, beside Publish.
  await page.getByRole("button", { name: "Open in openodeon Go" }).click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog", { name: "Open in openodeon Go" });
  await dialog.getByRole("combobox", { name: "Works for" }).selectOption({ label: "1 hour" });
  await dialog.getByRole("button", { name: "Create the link" }).click();

  await expect(
    dialog.getByRole("img", { name: "QR code of the link for openodeon Go" }),
  ).toBeVisible();
  const link = await dialog.getByTestId("go-link").inputValue();
  expect(link).toMatch(new RegExp(`^${base()}/go/[^/]+$`));
  // The page a phone without the app lands on: it checks the token and hands it to the app.
  const res = await page.request.get(link);
  expect(res.status()).toBe(200);
  expect(await res.text()).toContain("openodeon-go://open?link=");
});
