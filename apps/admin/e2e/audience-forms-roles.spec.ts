// What a viewer and a translator see of publishing and forms: versions and their changes
// read-only, no Publish, Share preview, rollback or unpublish; a form's definition read-only (the
// translator edits its labels outside the default language); no notifications,
// results or inbox without `forms:read`.
import { expect, test, type Browser, type Page } from "@playwright/test";
import { base, ownerEmail, signIn, toast, url } from "./helpers.ts";
import { createSite, openOrg, type SiteFixture } from "./site.ts";

const org = () => process.env.ADMIN_E2E_ORG ?? "e2e-fest";

let owner: Page;
let fx: SiteFixture;
let formId: string;

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser }) => {
  owner = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
  await signIn(owner, ownerEmail(), "?lang=en");
  await openOrg(owner);
  fx = await createSite(owner, { slug: `roles-${Date.now().toString(36)}`, heading: "Hi" });
  const api = base();
  expect((await owner.request.post(`${api}/v1/pages/${fx.homeId}/publish`)).ok()).toBe(true);
  const pub = await owner.request.post(`${api}/v1/site/publish?event=${fx.eventId}`, { data: {} });
  expect(pub.ok(), await pub.text()).toBe(true);
  const form = await owner.request.post(`${api}/v1/forms?event=${fx.eventId}`, {
    data: {
      key: "contact",
      name: "Contact",
      fields: [{ key: "name", type: "text", label: { en: "Your name" }, required: true }],
    },
  });
  expect(form.ok(), await form.text()).toBe(true);
  formId = (await form.json()).id;
});

async function member(browser: Browser, email: string, role: string): Promise<Page> {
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

const site = (path: string) => url(fx.editorPath.replace(/\/pages\/.*/, path));

for (const [role, email] of [
  ["Viewer", "site-viewer@e2e.test"],
  ["Translator", "site-translator@e2e.test"],
] as const) {
  test(`a ${role.toLowerCase()} reads versions and forms but cannot publish or see submissions`, async ({
    browser,
  }) => {
    const page = await member(browser, email, role);
    await page.goto(site("/versions"));
    await expect(page.getByTestId("version-1").getByText("Live")).toBeVisible();
    await expect(page.getByTestId("publish-status")).toContainText("Version 1");
    await expect(page.getByRole("button", { name: "Publish" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Share preview/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Roll back/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Take the website offline" })).toHaveCount(0);
    await page.getByTestId("version-1").getByRole("button", { name: "Changes" }).click();
    await expect(
      page.getByTestId("version-1").getByText("This is the first version"),
    ).toBeVisible();

    await page.goto(url(fx.editorPath.replace(/\/site\/pages\/.*/, "/forms")));
    await expect(page.getByRole("link", { name: "New" })).toHaveCount(0);
    // No inbox in the section, and none at its address.
    const nav = page.getByRole("navigation", { name: "Main navigation" });
    await expect(nav.getByRole("link", { name: "Forms" })).toBeVisible();
    await expect(nav.getByRole("link", { name: /Inbox/ })).toHaveCount(0);
    await expect(page.getByRole("columnheader", { name: "Submissions" })).toHaveCount(0);
    await expect(page.getByRole("columnheader", { name: "Last submission" })).toHaveCount(0);
    await page.getByRole("link", { name: "Contact" }).click();
    await expect(page.getByRole("heading", { name: "Contact", level: 1 })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Results" })).toHaveCount(0);
    // The form's own settings show; who is told does not.
    await page.getByRole("tab", { name: "Settings" }).click();
    await expect(page.getByRole("region", { name: "Closing" })).toBeVisible();
    await expect(page.getByRole("textbox", { name: /^Name/ })).toBeDisabled();
    await expect(page.getByRole("region", { name: "Notifications" })).toHaveCount(0);
    await expect(page.getByRole("tab", { name: "Audit log" })).toHaveCount(0);
    await page.getByRole("tab", { name: "Build" }).click();
    await expect(page.getByRole("button", { name: "Add", exact: true })).toHaveCount(0);
    await page
      .getByTestId("form-field")
      .getByRole("button", { name: /Your name/ })
      .click();
    await expect(page.getByRole("combobox", { name: "Type" })).toBeDisabled();
    const label = page.getByRole("textbox", { name: "Question" });
    if (role === "Viewer") {
      await expect(page.getByText("Your role can view this item but not change it.")).toBeVisible();
      await expect(label).toBeDisabled();
    } else {
      // A translator starts in the first language besides the default one, and translates labels.
      await expect(label).toBeEnabled();
      await expect(page.getByText("English: Your name")).toBeVisible();
      await label.fill("Votre nom");
      await page.getByRole("button", { name: "Save" }).click();
      await toast(page, "Saved.");
      const saved = await (await page.request.get(`${base()}/v1/forms/${formId}`)).json();
      expect(saved.fields[0].label).toEqual({ en: "Your name", fr: "Votre nom" });
    }
    await page.goto(url(fx.editorPath.replace(/\/site\/pages\/.*/, "/forms/inbox")));
    await expect(page.getByText("Your role cannot read submissions.")).toBeVisible();
    // The API agrees: no submissions without forms:read.
    const res = await page.request.get(`${base()}/v1/form-submissions?form=${formId}`);
    expect(res.status()).toBe(403);
    await page.context().close();
  });
}
