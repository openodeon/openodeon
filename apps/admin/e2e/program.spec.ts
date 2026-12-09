// The program against a real server, after admin.spec.ts (its event, edition and participants):
// a type of activity with a field and a role, an activity of that type with a participant in a
// role, two sessions added from the activity's screen, a session of two activities, a session of
// participants with a headliner and a support act, a session that is a label alone, and a
// session duplicated.
import { expect, test, type Page } from "@playwright/test";
import { orgActive, ownerEmail, signIn, toast, url } from "./helpers.ts";

test.describe.configure({ mode: "serial" });

const api = () => process.env.ADMIN_E2E_BASE_URL!;
const org = () => process.env.ADMIN_E2E_ORG ?? "e2e-fest";
let page: Page;
let ed = "";
let editionId = "";
const settings = () => `/o/${org()}/e/summer-fest/settings`;

interface Session {
  id: string;
  activityIds?: string[];
  participants?: { participantId: string; billing: string }[];
  label?: { en?: string };
  status: string;
}

const sessions = async (): Promise<Session[]> =>
  (await (await page.request.get(`${api()}/v1/sessions?edition=${editionId}`)).json()).items;

test.beforeAll(async ({ browser }) => {
  page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  await signIn(page, ownerEmail());
  await expect(page.locator("h1").first()).toBeVisible();
  await orgActive(page);
  const event = (await (await page.request.get(`${api()}/v1/events`)).json()).items.find(
    (e: { slug: string }) => e.slug === "summer-fest",
  );
  editionId = (await (await page.request.get(`${api()}/v1/editions?event=${event.id}`)).json())
    .items[0].id;
  ed = `/o/${org()}/e/summer-fest/ed/${editionId}`;
});

test.afterAll(async () => {
  await page.context().close();
});

test("creates a type of activity with a field and a role", async () => {
  await page.goto(url(`${settings()}/activities`));
  await expect(page.getByRole("heading", { name: "Types" })).toBeVisible();
  await page.getByRole("link", { name: "Add a type" }).click();
  await page.getByRole("textbox", { name: /^Name/ }).fill("Workshop");
  await page.getByLabel("Plural").fill("Workshops");
  await page.getByRole("button", { name: "Add a field" }).click();
  const field = page.getByRole("listitem", { name: "Field 1" });
  await field.getByLabel("Property name").fill("level");
  const named = page.getByRole("listitem", { name: "level" });
  await named.getByLabel("Label").fill("Level");
  await named.getByLabel("Type").selectOption({ label: "Several choices" });
  await named.getByLabel("Choices (one per line)").fill("Beginner\nAdvanced");
  await page.getByRole("button", { name: "Add a role" }).click();
  await page.getByRole("listitem", { name: "Role 1" }).getByLabel("Name").fill("Teacher");
  await expect(page.getByRole("listitem", { name: "Teacher" }).getByLabel("Key")).toHaveValue(
    "teacher",
  );
  await page.getByRole("button", { name: "Create" }).click();
  await toast(page, "Created.");
  await expect(page.getByRole("heading", { level: 1, name: "Workshop" })).toBeVisible();
  await page.goto(url(`${settings()}/activities`));
  await expect(page.getByRole("link", { name: "Workshop", exact: true })).toBeVisible();
});

test("creates an activity with its details and a participant in a role", async () => {
  await page.goto(url(`${ed}/activities`));
  await page.getByRole("link", { name: "New activity" }).click();
  await page.getByLabel("Title").fill("Drum workshop");
  await page.getByLabel("Type").click();
  await page.getByRole("option", { name: "Workshop" }).click();
  await page.getByLabel("Length").fill("40");
  // The type's fields.
  // A chip whose box is hidden: its label is what a person clicks.
  await page
    .locator("label")
    .filter({ hasText: /^Beginner$/ })
    .click();
  await expect(page.getByRole("checkbox", { name: "Beginner" })).toBeChecked();
  await page.getByRole("button", { name: "Add a participant" }).click();
  await page.getByRole("option", { name: /Alice Band/ }).click();
  await page.getByLabel("Role of Alice Band").selectOption({ label: "Teacher" });
  await page.getByRole("button", { name: "Create" }).click();
  await toast(page, "Created.");
  await expect(page.getByRole("heading", { level: 1, name: "Drum workshop" })).toBeVisible();
  const id = page.url().split("/").at(-1)!;
  const activity = await (await page.request.get(`${api()}/v1/activities/${id}`)).json();
  expect(activity.data).toEqual({ level: ["Beginner"] });
  expect(activity.participants).toEqual([{ participantId: expect.any(String), role: "teacher" }]);
  // Made from the edition's screen: it is in the edition, as a draft.
  await expect(page.getByTestId("activity-entry")).toBeVisible();
  await page.goto(url(`${ed}/activities`));
  await expect(page.getByRole("row", { name: /Drum workshop/ })).toContainText("Workshop");
  await expect(page.getByRole("row", { name: /Drum workshop/ })).toContainText("Alice Band");
});

test("adds two sessions from the activity's screen", async () => {
  await page.getByRole("link", { name: "Drum workshop" }).click();
  const add = page.getByRole("form", { name: "Add a session" });
  await add.getByLabel("Starts").fill("11:00");
  await expect(add).toContainText(/Ends 11:40( AM)?, from the activity's length/);
  await add.getByRole("button", { name: "Add" }).click();
  await toast(page, "Session added as a draft.");
  await add.getByLabel("Day").selectOption({ index: 1 });
  await add.getByLabel("Starts").fill("15:00");
  await add.getByRole("button", { name: "Add" }).click();
  await toast(page, "Session added as a draft.");
  await expect(page.getByTestId("activity-sessions").getByRole("listitem")).toHaveCount(2);
  const mine = (await sessions()).filter((s) => s.activityIds?.length === 1);
  expect(mine).toHaveLength(2);
  expect(mine.every((s) => s.status === "draft")).toBe(true);
  await page.goto(url(`${ed}/activities`));
  await expect(page.getByRole("row", { name: /Drum workshop/ })).toContainText("2 sessions");
});

test("publishes the activity in the edition", async () => {
  await page.getByRole("link", { name: "Drum workshop" }).click();
  const entry = page.getByTestId("activity-entry");
  await entry.getByRole("button", { name: "Publish" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Publish" }).click();
  await toast(page, "Published.");
});

test("builds a session of two activities, in order", async () => {
  const res = await page.request.post(`${api()}/v1/activities?event=${await eventId()}`, {
    data: { title: { en: "Short film" } },
  });
  expect(res.status()).toBe(201);
  await page.goto(url(`${ed}/c/sessions/new`));
  await expect(page.getByRole("group", { name: "What is on" })).toBeVisible();
  for (const name of ["Short film", "Drum workshop"]) {
    await page.getByRole("button", { name: "Add an activity" }).click();
    await page.getByRole("option", { name: new RegExp(name) }).click();
  }
  // The second goes first.
  await page.getByRole("button", { name: "Move up: Drum workshop" }).click();
  const preview = page.getByTestId("session-preview");
  await expect(preview).toContainText("Drum workshop");
  await expect(preview).toContainText("Short film");
  await page.getByRole("button", { name: "Create" }).click();
  await toast(page, "Created.");
  const two = (await sessions()).find((s) => s.activityIds?.length === 2)!;
  const titles = await Promise.all(
    two.activityIds!.map(
      async (id) =>
        (await (await page.request.get(`${api()}/v1/activities/${id}`)).json()).title.en,
    ),
  );
  expect(titles).toEqual(["Drum workshop", "Short film"]);
});

test("a session needs something on, and takes participants with a billing", async () => {
  await page.goto(url(`${ed}/c/sessions/new`));
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.getByTestId("what-is-on-error")).toHaveText(
    "Name what is on: an activity, a participant or a label.",
  );
  for (const name of ["Bob Trio", "Alice Band"]) {
    await page.getByRole("button", { name: "Add a participant" }).click();
    await page.getByRole("option", { name: new RegExp(name) }).click();
  }
  await expect(page.getByLabel("Billing of Bob Trio")).toHaveValue("headliner");
  await expect(page.getByLabel("Billing of Alice Band")).toHaveValue("support");
  await expect(page.getByTestId("session-preview")).toContainText("with Alice Band");
  await page.getByRole("button", { name: "Create" }).click();
  await toast(page, "Created.");
  await expect(page.getByRole("heading", { level: 1, name: "Bob Trio" })).toBeVisible();
  const id = page.url().split("/").at(-1)!;
  const made = (await sessions()).find((s) => s.id === id)!;
  expect(made.participants!.map((p) => p.billing)).toEqual(["headliner", "support"]);
});

test("a session can be a label alone", async () => {
  await page.goto(url(`${ed}/c/sessions/new`));
  await page.getByLabel("Label").fill("Gates open");
  await expect(page.getByTestId("session-preview")).toContainText("Gates open");
  await page.getByRole("button", { name: "Create" }).click();
  await toast(page, "Created.");
  await expect(page.getByRole("heading", { level: 1, name: "Gates open" })).toBeVisible();
  await page.goto(url(`${ed}/c/sessions?view=list`));
  await expect(page.getByRole("row", { name: /Gates open/ })).toContainText("Label only");
});

test("duplicates a session as a draft and opens the copy", async () => {
  const before = (await sessions()).length;
  await page.goto(url(`${ed}/c/sessions?view=list`));
  await page
    .getByRole("row", { name: /Gates open/ })
    .getByRole("link")
    .first()
    .click();
  const from = page.url();
  await page.getByRole("button", { name: "Duplicate" }).click();
  await toast(page, "Copied as a draft. Set its time and place.");
  await expect.poll(() => page.url()).not.toBe(from);
  await expect(page.getByRole("heading", { level: 1, name: "Gates open" })).toBeVisible();
  expect((await sessions()).length).toBe(before + 1);
});

async function eventId(): Promise<string> {
  return (await (await page.request.get(`${api()}/v1/events`)).json()).items.find(
    (e: { slug: string }) => e.slug === "summer-fest",
  ).id;
}
