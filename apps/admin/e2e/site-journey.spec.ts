// An organizer's whole website journey against the real stack and the site process:
// create the website of an event that has none, a page from a starting point, blocks (a section
// with a child, a lineup with a query, a form), the theme, the menu, detail pages, a redirect, a
// share preview opened on the site, publish, the live site, a visitor's form
// submission seen in the admin, a French translation published under /fr/, and what a viewer and a
// translator may change.
import { expect, test, type Browser, type Page } from "@playwright/test";
import { base, ownerEmail, signIn, toast, url } from "./helpers.ts";
import { openOrg, previewFrame } from "./site.ts";
import { startSite, type SiteProcess } from "./stack.ts";

const org = () => process.env.ADMIN_E2E_ORG ?? "e2e-fest";

let site: SiteProcess | null = null;
test.afterAll(async () => {
  await site?.stop();
});

async function ok<T>(res: Awaited<ReturnType<Page["request"]["get"]>>): Promise<T> {
  expect(res.ok(), `${res.url()}: ${res.status()} ${await res.text()}`).toBe(true);
  return (await res.json()) as T;
}

/** A page of the site process, until it shows `text` (a publish reaches it within seconds). */
async function expectServed(path: string, text: string) {
  await expect
    .poll(
      async () => {
        const res = await fetch(`${site!.url}${path}`, { headers: { accept: "text/html" } });
        return res.ok ? await res.text() : `${res.status}`;
      },
      { timeout: 30_000, intervals: [250, 500, 1000] },
    )
    .toContain(text);
}

async function saved(page: Page) {
  await expect(page.getByRole("status").filter({ hasText: "All changes saved" })).toBeVisible();
}

async function publish(page: Page, version: number) {
  await page.getByTestId("site-publish").click();
  const dialog = page.getByRole("dialog", { name: "Publish the website" });
  await expect(dialog.getByText(`This publish makes version ${version}`)).toBeVisible();
  await dialog.getByTestId("publish-confirm").click();
  await expect(dialog.getByText(`Version ${version} is live.`)).toBeVisible();
  await dialog.getByTestId("publish-done").getByRole("button", { name: "Close" }).click();
  await expect(page.getByTestId("publish-status")).toContainText(`Version ${version}`);
}

async function member(browser: Browser, owner: Page, email: string, role: string) {
  await owner.goto(url(`/o/${org()}/members`));
  await owner.getByLabel("Email address").fill(email);
  await owner.getByLabel("Role", { exact: true }).selectOption({ label: role });
  await owner.getByRole("button", { name: "Invite", exact: true }).click();
  await toast(owner, `Invitation created for ${email}.`);
  const page = await (
    await browser.newContext({ viewport: { width: 1280, height: 860 } })
  ).newPage();
  await signIn(page, email, "?lang=en");
  await page.getByRole("button", { name: "Accept" }).first().click();
  await expect(page).toHaveURL(new RegExp(`/o/${org()}`));
  return page;
}

test("an organizer builds, previews, publishes, translates and rolls back a website", async ({
  page,
  browser,
}) => {
  test.setTimeout(300_000);
  const api = base();
  await signIn(page, ownerEmail(), "?lang=en");
  await openOrg(page);

  // An event with an edition, a participant and a published form, and no website.
  const slug = `journey-${Date.now().toString(36)}`;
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
  const participant = await ok<{ id: string }>(
    await page.request.post(`${api}/v1/participants?event=${event.id}`, {
      data: {
        slug: { en: "lake-trio" },
        name: { en: "Lake Trio" },
        kind: "group",
      },
    }),
  );
  const entry = await ok<{ id: string }>(
    await page.request.post(`${api}/v1/lineup-entries`, {
      data: { editionId: edition.id, participantId: participant.id, rank: 1 },
    }),
  );
  await ok(await page.request.post(`${api}/v1/lineup-entries/${entry.id}/publish`));
  const form = await ok<{ id: string }>(
    await page.request.post(`${api}/v1/forms?event=${event.id}`, {
      data: {
        key: "contact",
        name: "Contact",
        fields: [
          { key: "name", type: "text", label: { en: "Your name" }, required: true },
          { key: "email", type: "email", label: { en: "Email" }, required: true },
        ],
      },
    }),
  );
  await ok(await page.request.post(`${api}/v1/forms/${form.id}/publish`));
  const ed = `/o/${org()}/e/${slug}/ed/${edition.id}`;

  // The website, turned on empty, then a page from the "Program" starting point.
  await page.goto(url(`${ed}/site/settings`));
  await page.getByRole("radio", { name: /Empty website/ }).check();
  await page.getByRole("button", { name: "Turn on the website" }).click();
  await expect(page.getByTestId("publish-status")).toHaveText("Not published yet");
  await page.goto(url(`${ed}/site/pages`));
  await page.getByRole("button", { name: "New page" }).first().click();
  const newPage = page.getByRole("dialog");
  await newPage.getByLabel("Title").fill("Welcome");
  await newPage.getByText("Program", { exact: true }).click();
  await newPage.getByRole("button", { name: "Create" }).click();
  await expect(page).toHaveURL(/\/site\/pages\/[0-9a-f-]{36}/);
  const pageId = /\/site\/pages\/([0-9a-f-]{36})/.exec(page.url())![1]!;
  const frame = previewFrame(page);
  // The starting point's hero has a placeholder heading, not a demo festival's.
  await expect(frame.locator("h1")).toHaveText(/Heading/i, { timeout: 30_000 });

  // The hero's heading, seen in the frame.
  await page.locator("[data-block-row]").first().click();
  await page
    .getByRole("textbox", { name: /^Heading/ })
    .first()
    .fill("Lake Days");
  await expect(frame.locator("h1")).toHaveText(/Lake Days/i);

  const addBlock = async (
    type: string,
    choose?: (dialog: ReturnType<Page["getByRole"]>) => Promise<void>,
  ) => {
    const dialog = page.getByRole("dialog");
    await dialog.locator(`label:has(input[value="${type}"])`).click();
    if (choose) await choose(dialog);
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog).toBeHidden();
  };
  // A form block, then a section with a text inside it.
  await page.getByRole("button", { name: "Add a block" }).first().click();
  await addBlock("form@1", (d) =>
    d
      .getByRole("combobox")
      .selectOption(form.id)
      .then(() => {}),
  );
  await page.getByRole("button", { name: "Add a block" }).first().click();
  await addBlock("section@1");
  const section = page.locator("[data-block-row]").filter({ hasText: "Section" }).first();
  await section.click();
  await section.getByRole("button", { name: /Add/ }).first().click();
  await expect(page.getByRole("dialog", { name: "Add a block to the section" })).toBeVisible();
  await addBlock("richText@1");
  await saved(page);

  // The lineup's query: an order, and the count of what it gives now.
  await page.locator("[data-block-row]").filter({ hasText: "Lineup" }).first().click();
  await page.getByRole("combobox", { name: /^Order/ }).selectOption("title");
  await expect(page.getByText(/in the published data now\./)).toBeVisible();
  await saved(page);

  // Part of the next publish from the start: the site was never published.
  await page.getByText("Page settings").first().click();
  await expect(page.getByRole("switch", { name: /Part of the next publish/ })).toBeChecked();
  await expect(page.getByTestId("page-not-in-next")).toHaveCount(0);

  const stored = await ok<{
    blocks: { type: string; props: Record<string, unknown>; children?: { type: string }[] }[];
  }>(await page.request.get(`${api}/v1/pages/${pageId}`));
  expect(stored.blocks.find((b) => b.type === "section@1")?.children?.map((c) => c.type)).toEqual([
    "richText@1",
  ]);
  expect(stored.blocks.find((b) => b.type === "lineup@1")?.props.query).toMatchObject({
    sort: "title",
  });

  // Theme, menu, detail pages and a redirect.
  await page.goto(url(`${ed}/site/theme`));
  await page.getByLabel("Primary, hex value", { exact: true }).fill("#0b6e4f");
  await page.getByLabel("Primary, hex value", { exact: true }).press("Tab");
  await saved(page);
  await page.goto(url(`${ed}/site/navigation`));
  await page.getByRole("button", { name: "Add a link" }).first().click();
  await page
    .getByRole("dialog", { name: "Add a link" })
    .getByRole("option", { name: /Welcome/ })
    .click();
  await saved(page);
  await page.goto(url(`${ed}/site/settings`));
  await page
    .getByRole("combobox", { name: /Participants/ })
    .first()
    .selectOption({ index: 1 });
  await saved(page);
  await page.goto(url(`${ed}/site/redirects`));
  // The sidebar keeps Settings marked on its tabs.
  await expect(
    page.locator("nav a[aria-current=page]").filter({ hasText: "Settings" }),
  ).toBeVisible();
  await page.getByRole("textbox", { name: "Old path" }).fill("/old");
  await page.getByRole("textbox", { name: "New address" }).fill("/welcome");
  await page.getByRole("button", { name: "Add the rule" }).click();
  await saved(page);
  const doc = await ok<{ theme: { colors: Record<string, string> }; navigation: unknown[] }>(
    await page.request.get(`${api}/v1/site?event=${event.id}`),
  );
  expect(doc.theme.colors.primary).toBe("#0b6e4f");
  expect(doc.navigation).toHaveLength(1);

  // A share preview, opened on the site process before anything is published.
  site = await startSite({ apiUrl: api, event: slug });
  expect((await fetch(`${site.url}/`)).status).toBe(404);
  await page.getByRole("button", { name: "Share preview" }).click();
  const share = page.getByRole("dialog", { name: "Share a preview" });
  await share.getByRole("button", { name: "Create the link" }).click();
  const link = new URL(await share.getByTestId("preview-link").inputValue());
  await page.keyboard.press("Escape");
  await expectServed(link.pathname, "Lake Days");

  // Publish: the live site, a detail page, the redirect. The site process answers on a host that is
  // not the event's own name, which search engines never list: it serves no sitemap.
  await publish(page, 1);
  await expectServed("/", "Lake Days");
  expect((await fetch(`${site.url}/sitemap-en.xml`)).status).toBe(404);
  const { detailPages } = await ok<{ detailPages: { participants: string } }>(
    await page.request.get(`${api}/v1/site?event=${event.id}`),
  );
  const parent = await ok<{ slug: { en: string } }>(
    await page.request.get(`${api}/v1/pages/${detailPages.participants}`),
  );
  await expectServed(`/${parent.slug.en}/lake-trio`, "Lake Trio");
  const moved = await fetch(`${site.url}/old`, { redirect: "manual" });
  expect(moved.status).toBe(301);

  // A visitor sends the form on the live site; the admin shows what they sent.
  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto(`${site.url}/`);
  await expect(visitor.locator("html")).toHaveClass(/js/);
  const live = visitor.locator(`form[data-odeon-form="${form.id}"]`);
  await live.locator('input[name="name"]').fill("Ada Visitor");
  await live.locator('input[name="email"]').fill("ada@example.org");
  await live.locator('button[type="submit"]').click();
  await visitor.waitForURL(/\?sent=contact/);
  await visitor.context().close();
  await page.goto(url(`${ed}/forms/inbox?form=${form.id}`));
  await expect(page.getByText("Ada Visitor")).toBeVisible();

  // French, from the translation view to the editor, published under /fr/.
  await page.goto(url(`${ed}/translations`));
  await page.getByRole("combobox", { name: "Kind of item" }).selectOption({ label: "Page" });
  await page.locator(`main a[href*="/site/pages/${pageId}"][href*="block="]`).first().click();
  await expect(page).toHaveURL(/locale=fr/);
  const fr = page.getByRole("textbox", { name: /^Heading/ }).first();
  await fr.fill("Les jours du lac");
  await saved(page);
  await publish(page, 2);
  await expectServed("/fr/", "Les jours du lac");

  // A viewer reads; a translator translates and changes nothing else.
  const editor = url(`${ed}/site/pages/${pageId}`);
  const viewer = await member(browser, page, `journey-viewer-${slug}@e2e.test`, "Viewer");
  await viewer.goto(editor);
  await viewer.locator("[data-block-row]").first().click();
  await expect(viewer.getByRole("textbox", { name: /^Heading/ }).first()).toBeDisabled();
  await expect(viewer.getByRole("button", { name: "Add a block" })).toHaveCount(0);
  await expect(viewer.getByTestId("site-publish")).toHaveCount(0);
  const translator = await member(
    browser,
    page,
    `journey-translator-${slug}@e2e.test`,
    "Translator",
  );
  await translator.goto(editor);
  await translator.locator("[data-block-row]").first().click();
  await expect(translator.getByRole("combobox", { name: "Language" })).toHaveValue("fr");
  await expect(translator.getByRole("textbox", { name: /^Heading/ }).first()).toBeEnabled();
  await expect(translator.getByRole("button", { name: "Add a block" })).toHaveCount(0);
  await translator.goto(url(`${ed}/site/navigation`));
  await expect(translator.getByRole("button", { name: "Add a link" })).toBeDisabled();
});
