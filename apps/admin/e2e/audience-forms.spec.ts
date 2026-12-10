// Forms in the admin's Forms section: build a form (its fields and its ending in Build, its name
// and key in Settings, saved together), publish it, name who is told, receive a
// submission through the public API with its proof of work solved, follow the Results tab's line
// to it in the Inbox with where it came from, search it, tag it, note it, mark it handled, read
// the summary on the Results tab and the list's counts, download the CSV, and land in the Inbox
// from the notification mail's address; work through the Inbox with the keyboard, several at once
// and on a phone; read every form's submissions there, whose sidebar entry counts what waits,
// reach it from the list's count of what waits, and open by its id a submission the list does not
// hold; share its link and QR code; and do all of it for an event whose website is off, since a
// form belongs to no product.
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { base, ownerEmail, signIn, toast, url } from "./helpers.ts";
import { createSite, openOrg } from "./site.ts";

/** A `{challenge}:{n}` whose sha256 starts with `bits` zero bits, as the site's client finds. */
export function solve(challenge: string, bits: number): string {
  for (let n = 0; ; n++) {
    const h = createHash("sha256").update(`${challenge}:${n}`).digest();
    let zeros = 0;
    for (const b of h) {
      if (b === 0) zeros += 8;
      else {
        zeros += Math.clz32(b) - 24;
        break;
      }
    }
    if (zeros >= bits) return `${challenge}:${n}`;
  }
}

/** Sends a visitor's answers to a public form, as the site forwards them. */
export async function submit(
  page: Page,
  formId: string,
  data: Record<string, string>,
  source: "web" | "link" | "app" = "link",
) {
  const ch = await (await page.request.get(`${base()}/v1/forms/${formId}/challenge`)).json();
  const res = await page.request.post(`${base()}/v1/forms/${formId}/submissions`, {
    data: { data, pow: solve(ch.challenge, ch.bits), locale: "fr", source },
  });
  expect(res.status(), await res.text()).toBe(204);
}

test("build a form, receive a submission, handle it and export it", async ({ page }) => {
  await signIn(page, ownerEmail(), "?lang=en");
  await openOrg(page);
  const fx = await createSite(page, { slug: `forms-${Date.now().toString(36)}`, heading: "Hi" });
  const forms = url(fx.editorPath.replace(/\/site\/pages\/.*/, "/forms"));
  await page.goto(forms);
  await expect(page.getByRole("heading", { name: "Forms", level: 1 })).toBeVisible();
  // Forms are a section of their own: banners are in the content.
  await expect(page.getByRole("navigation", { name: "Main navigation" })).not.toContainText(
    "Banners",
  );
  await page.getByRole("banner").getByRole("link", { name: "New" }).click();

  // A new form starts from a template; nothing exists until it is saved.
  await expect(page.getByTestId("form-templates").getByRole("button")).toHaveCount(7);
  await page.getByTestId("form-template-blank").click();
  // A new form opens on Build; what the team calls it is in Settings, its key under Advanced.
  await expect(page.getByRole("tab", { name: "Build" })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: "Settings" }).click();
  await page.getByRole("textbox", { name: /^Name/ }).fill("Contact");
  await page.getByRole("button", { name: "Advanced" }).click();
  await page.getByRole("textbox", { name: /^Key/ }).fill("contact");
  await page.getByRole("tab", { name: "Build" }).click();
  await expect(
    page.getByRole("tab", { name: "Settings" }).getByTestId("form-tab-unsaved"),
  ).toBeVisible();
  const add = async (type: RegExp) => {
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await page.getByRole("menuitem", { name: type }).click();
  };
  const question = page.getByRole("textbox", { name: "Question" });
  await add(/^Short text/);
  // The new card is open, on its question.
  await expect(question).toBeFocused();
  await question.fill("Your name");
  await page.getByRole("button", { name: "Advanced" }).click();
  await expect(page.getByRole("textbox", { name: "Name in exports" })).toHaveValue("your_name");
  await page.getByRole("checkbox", { name: /^Required/ }).check();
  await add(/^Email address/);
  await question.fill("Email");
  await add(/^One choice/);
  await question.fill("Topic");
  await page.getByRole("textbox", { name: "Label of choice 1" }).fill("Press");
  await page.getByRole("button", { name: "Add a choice" }).click();
  await page.getByRole("textbox", { name: "Label of choice 2" }).fill("Other");
  // A question shown only to the press, and a copy of it that is deleted again.
  await add(/^Short text/);
  await question.fill("Which outlet?");
  await page.getByRole("combobox", { name: "Show only when" }).selectOption({ label: "Topic" });
  await expect(page.getByTestId("show-if").getByRole("checkbox", { name: "Press" })).toBeChecked();
  await page.getByRole("button", { name: "Duplicate" }).click();
  await expect(page.getByTestId("form-field")).toHaveCount(5);
  await page.getByTestId("form-field").nth(4).getByRole("button", { name: "Delete" }).click();
  await expect(page.getByTestId("form-field")).toHaveCount(4);
  // Topic moves above Email with its button: the rule that reads it still has it above.
  await page.getByRole("button", { name: "Move up: Topic" }).click();
  await expect(page.getByTestId("form-field").nth(1)).toContainText("Topic");
  await expect(page.getByTestId("form-field-conditional")).toHaveCount(1);
  // The preview draws the draft, with the question whose card is open.
  await page.getByRole("button", { name: /^Which outlet/ }).click();
  const frame = page.frameLocator('[data-testid="form-preview-frame"]');
  await expect(frame.getByLabel("Your name")).toBeVisible();
  await expect(frame.locator('[data-odeon-field="which_outlet"]')).toBeHidden();
  // The frame has drawn the form as it is now: the open question is the one outlined.
  await expect(frame.locator('[data-odeon-field="which_outlet"]')).toHaveCSS(
    "outline-style",
    "solid",
  );
  await frame.getByLabel("Topic").selectOption("press");
  await expect(frame.getByLabel("Which outlet?")).toBeVisible();
  // The send button is a card that ends the list.
  await page
    .getByTestId("form-end-send")
    .getByRole("button", { name: /Send button/ })
    .click();
  // What was answered in the preview stays through a change of the form: the frame draws another
  // label, then the first one again.
  await page.getByLabel("Button label").fill("Send it");
  await expect(frame.getByRole("button", { name: "Send it" })).toBeVisible();
  await expect(frame.getByLabel("Topic")).toHaveValue("press");
  await expect(frame.getByLabel("Which outlet?")).toBeVisible();
  await page.getByLabel("Button label").fill("Send");
  await expect(frame.getByRole("button", { name: "Send", exact: true })).toBeVisible();
  await expect(frame.getByLabel("Topic")).toHaveValue("press");
  // So is what shows after sending: while it is open the preview shows the sent state.
  const ending = page.getByTestId("form-end-after").getByRole("button", { name: /Thank-you/ });
  await ending.click();
  await expect(page.getByRole("radio", { name: "Sent" })).toBeChecked();
  await page.getByRole("textbox", { name: "Message after sending" }).fill("Thanks, see you soon.");
  await expect(frame.getByText("Thanks, see you soon.")).toBeVisible();
  await ending.click();
  await expect(page.getByRole("radio", { name: "Filling in" })).toBeChecked();
  await expect(ending).toContainText("Thanks, see you soon.");
  // One save for both tabs.
  await page.getByRole("button", { name: "Create" }).click();
  await toast(page, "Created.");
  await expect(page).toHaveURL(/\/ed\/[0-9a-f-]{36}\/forms\/[0-9a-f-]{36}$/);
  const formId = page.url().split("/").at(-1)!;
  const stored = await (await page.request.get(`${base()}/v1/forms/${formId}`)).json();
  expect(stored.fields.map((f: { key: string }) => f.key)).toEqual([
    "your_name",
    "topic",
    "email",
    "which_outlet",
  ]);
  expect(stored.fields[1].options).toEqual([
    { value: "press", label: { en: "Press" } },
    { value: "other", label: { en: "Other" } },
  ]);
  expect(stored.fields[3].showIf).toEqual({ field: "topic", in: ["press"] });
  expect(stored).toMatchObject({
    name: "Contact",
    key: "contact",
    submitLabel: { en: "Send" },
    successMessage: { en: "Thanks, see you soon." },
  });

  await page.locator("main form").getByRole("button", { name: "Publish" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Publish" }).click();
  await expect(page.getByText(/changes you save here are live at once/)).toBeVisible();

  await page.getByRole("tab", { name: "Settings" }).click();
  await expect(page.getByText(/Where it cannot, no email is sent/)).toBeVisible();
  await page.getByRole("textbox", { name: "New address" }).fill("team@forms.test");
  await page.getByRole("button", { name: "Add an address" }).click();
  await page.getByRole("button", { name: "Save notifications" }).click();
  await toast(page, "Notifications saved.");
  const settings = await (await page.request.get(`${base()}/v1/form-settings/${formId}`)).json();
  expect(settings.notifyEmails).toEqual(["team@forms.test"]);

  await submit(page, formId, {
    your_name: "Ada Lovelace",
    email: "ada@example.org",
    topic: "press",
  });

  // Something waits: the Results tab says so, and leads to it in the inbox, narrowed to the form.
  await page.getByRole("tab", { name: "Results" }).click();
  await expect(page).toHaveURL(/tab=results/);
  await expect(page.getByTestId("form-inbox")).toHaveCount(0);
  await page.getByRole("link", { name: "1 to handle in the Inbox" }).click();
  await expect(page).toHaveURL(new RegExp(`/forms/inbox\\?form=${formId}$`));
  await expect(page.getByRole("radio", { name: "To handle" })).toBeChecked();
  await expect(page.getByRole("combobox", { name: "Form" })).toHaveValue(formId);
  const row = page.getByTestId("submission").filter({ hasText: "Ada Lovelace" });
  await expect(row).toBeVisible();
  await expect(row.getByText("The form's own page")).toBeVisible();
  await page.getByRole("button", { name: "Filters" }).click();
  const filters = page.getByRole("group", { name: "Filters" });
  await filters.getByRole("combobox", { name: "Sent from" }).selectOption("app");
  await expect(page.getByText("No submission matches.")).toBeVisible();
  await filters.getByRole("combobox", { name: "Sent from" }).selectOption("");
  await expect(row).toBeVisible();
  // The search reads the answers, whatever the case.
  const search = page.getByRole("searchbox", { name: "Search the answers and the notes" });
  await search.fill("nobody of that name");
  await expect(page.getByText("No submission matches.")).toBeVisible();
  await search.fill("lovelace");
  await expect(row).toBeVisible();
  await search.fill("");

  // Open it beside the list: its answers, a tag, the team's note, then handled.
  await row.getByRole("button", { name: /Ada Lovelace/ }).click();
  await expect(page).toHaveURL(/[?&]submission=[0-9a-f-]{36}/);
  const detail = page.getByTestId("submission-detail");
  await expect(detail.getByRole("heading", { name: "Ada Lovelace" })).toBeVisible();
  await expect(detail.getByTestId("submission-answers").getByText("Press")).toBeVisible();
  await expect(detail.getByRole("link", { name: "Reply by email" })).toHaveAttribute(
    "href",
    "mailto:ada@example.org",
  );
  await detail.getByRole("textbox", { name: "New tag" }).fill("press");
  await detail.getByRole("textbox", { name: "New tag" }).press("Enter");
  await expect(detail.getByRole("button", { name: "Remove the tag press" })).toBeVisible();
  await expect(row.getByText("press", { exact: true })).toBeVisible();
  await detail.getByRole("textbox", { name: "Team note" }).fill("Called her back");
  await detail.getByRole("button", { name: "Save the note" }).click();
  await expect(detail.getByText("Saved.")).toBeVisible();
  await detail.getByRole("button", { name: "Mark as handled" }).click();
  await expect(detail.getByRole("button", { name: "Mark as not handled" })).toBeVisible();
  await expect
    .poll(async () => {
      const list = await (
        await page.request.get(`${base()}/v1/form-submissions?form=${formId}&handled=true`)
      ).json();
      return list.items.map((s: { note?: string; tags?: string[] }) => [s.note, s.tags]);
    })
    .toEqual([["Called her back", ["press"]]]);
  await detail.getByRole("button", { name: "Close" }).click();
  await expect(page).not.toHaveURL(/submission=/);
  // Nothing waits any more; the note is searched too.
  await page.getByRole("radio", { name: "Handled" }).click();
  await expect(row).toBeVisible();
  await page.getByRole("radio", { name: "To handle" }).click();
  await expect(page.getByText("All handled.")).toBeVisible();
  await page.getByRole("radio", { name: "All" }).click();
  await search.fill("called her");
  await expect(row).toBeVisible();

  // The open submission's form leads to its results: the summary counts it, by day and by answer.
  await row.getByRole("button", { name: /Ada Lovelace/ }).click();
  await detail.getByRole("link", { name: "Form: Contact" }).click();
  await expect(page).toHaveURL(new RegExp(`/forms/${formId}\\?tab=results$`));
  await expect(page.getByRole("tab", { name: "Results" })).toHaveAttribute("aria-selected", "true");
  // Nothing waits: the line leads to every submission of the form.
  await expect(
    page.getByRole("link", { name: "See this form's submissions in the Inbox" }),
  ).toHaveAttribute("href", new RegExp(`/forms/inbox\\?form=${formId}&status=all$`));
  const summary = page.getByTestId("form-summary");
  await expect(summary.getByTestId("insight-form-total")).toHaveText("1");
  await expect(summary.getByTestId("insight-form-open")).toHaveText("0");
  await expect(summary.getByRole("img", { name: /Submissions per day/ })).toBeVisible();
  const topic = summary.getByTestId("form-summary-field-topic");
  await expect(topic.getByText("1 of 1 answered")).toBeVisible();
  await expect(topic.getByText("Press")).toBeVisible();
  await expect(topic.getByText("1 (100%)")).toBeVisible();
  await expect(
    summary.getByTestId("form-summary-field-your_name").getByText("Ada Lovelace"),
  ).toBeVisible();
  // A text question's answers lead to the inbox: this form's, whatever their state.
  await summary
    .getByTestId("form-summary-field-your_name")
    .getByRole("link", { name: "Read all in the Inbox" })
    .click();
  await expect(page).toHaveURL(new RegExp(`/forms/inbox\\?form=${formId}&status=all$`));
  await expect(page.getByRole("radio", { name: "All" })).toBeChecked();
  await expect(page.getByRole("combobox", { name: "Form" })).toHaveValue(formId);
  await expect(row).toBeVisible();

  // The forms list counts it too.
  await page.goto(forms);
  const listed = page.getByRole("row").filter({ hasText: "Contact" });
  // The number, as its column shows it and as a phone's line names it, then the week's.
  await expect(listed.getByTestId("form-counts").first()).toHaveText(
    "11 submission+1 in the last 7 days",
  );
  await listed.getByRole("link", { name: "Contact" }).click();
  await page.getByRole("tab", { name: "Results" }).click();

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download CSV" }).click();
  const file = await (await download).path();
  const csv = await readFile(file, "utf8");
  expect(csv.split("\n")[0]).toContain("your_name");
  expect(csv).toContain("Ada Lovelace");
  expect((await download).suggestedFilename()).toMatch(/^contact-\d{4}-\d{2}-\d{2}\.csv$/);

  // The submission opens from the address the notification mail links to.
  const sub = (
    await (await page.request.get(`${base()}/v1/form-submissions?form=${formId}`)).json()
  ).items[0];
  await page.goto(
    url(`/o/${process.env.ADMIN_E2E_ORG ?? "e2e-fest"}/go/form_submission/${sub.id}`),
  );
  // In the inbox, narrowed to its form, whatever its state, and open.
  await expect(page).toHaveURL(
    new RegExp(`/forms/inbox\\?status=all&form=${formId}&submission=${sub.id}$`),
  );
  await expect(page.getByRole("radio", { name: "All" })).toBeChecked();
  await expect(page.getByRole("combobox", { name: "Form" })).toHaveValue(formId);
  const linked = page.getByTestId("submission-detail");
  await expect(linked.getByRole("heading", { name: "Ada Lovelace" })).toBeVisible();
  await expect(linked.getByText("ada@example.org").first()).toBeVisible();
  await expect(linked.getByRole("textbox", { name: "Team note" })).toHaveValue("Called her back");
});

test("a narrow screen reads a submission in a dialog, and several are handled at once", async ({
  page,
}) => {
  await signIn(page, ownerEmail(), "?lang=en");
  await openOrg(page);
  const fx = await createSite(page, { slug: `inbox-${Date.now().toString(36)}`, heading: "Hi" });
  const made = await page.request.post(`${base()}/v1/forms?event=${fx.eventId}`, {
    data: {
      key: "lost",
      name: "Lost property",
      fields: [{ key: "what", type: "text", label: { en: "What did you lose?" } }],
    },
  });
  expect(made.ok(), await made.text()).toBe(true);
  const form = await made.json();
  expect((await page.request.post(`${base()}/v1/forms/${form.id}/publish`)).ok()).toBe(true);
  for (const what of ["A blue umbrella", "A red scarf", "A set of keys"])
    await submit(page, form.id, { what });
  await page.goto(url(fx.editorPath.replace(/\/site\/pages\/.*/, `/forms/inbox?form=${form.id}`)));
  const rows = page.getByTestId("submission");
  await expect(rows).toHaveCount(3);

  // The keyboard walks the list from the row that has the focus, and Enter opens.
  await rows.nth(0).locator("[data-row-open]").focus();
  await page.keyboard.press("j");
  await expect(rows.nth(1).locator("[data-row-open]")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("k");
  await expect(rows.nth(1).locator("[data-row-open]")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("submission-detail")).toBeVisible();
  await page.getByTestId("submission-detail").getByRole("button", { name: "Close" }).click();

  // Two of the three, marked in one go.
  await page.getByRole("checkbox", { name: "Select: A blue umbrella" }).check();
  await page.getByRole("checkbox", { name: "Select: A set of keys" }).check();
  const bar = page.getByTestId("submissions-bar");
  await expect(bar.getByText("2 selected")).toBeVisible();
  await bar.getByRole("button", { name: "Mark as handled" }).click();
  await toast(page, "2 submissions marked as handled.");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("A red scarf");
  // The last one, deleted after the question with its number.
  await bar.getByRole("checkbox", { name: "Select every submission shown" }).check();
  await bar.getByRole("button", { name: "Delete" }).click();
  const ask = page.getByRole("alertdialog", { name: "Delete 1 submission?" });
  await ask.getByRole("button", { name: "Delete" }).click();
  await toast(page, "1 submission deleted.");
  // Nothing waits any more, and the two handled ones are one click away.
  await expect(page.getByText("All handled.")).toBeVisible();
  // It is in the trash, behind the filters.
  await page.getByRole("button", { name: "Filters" }).click();
  await page.getByRole("group", { name: "Filters" }).getByRole("switch").click();
  await expect(rows).toHaveCount(1);

  // On a phone the list is the page, and a submission opens over it; closing gives the focus back.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("group", { name: "Filters" }).getByRole("switch").click();
  await page.getByRole("radio", { name: "Handled" }).click();
  await expect(rows).toHaveCount(2);
  const opener = rows.filter({ hasText: "A blue umbrella" }).locator("[data-row-open]");
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "A blue umbrella" });
  await expect(dialog.getByRole("button", { name: "Mark as not handled" })).toBeVisible();
  await expect(page).toHaveURL(/submission=/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test("the inbox lists every form's submissions, and the sidebar counts what waits", async ({
  page,
}) => {
  await signIn(page, ownerEmail(), "?lang=en");
  await openOrg(page);
  const fx = await createSite(page, { slug: `all-${Date.now().toString(36)}`, heading: "Hi" });
  const ids: Record<string, string> = {};
  for (const [key, name, field, label] of [
    ["contact", "Contact", "message", "Your message"],
    ["lost", "Lost property", "what", "What did you lose?"],
  ] as const) {
    const made = await page.request.post(`${base()}/v1/forms?event=${fx.eventId}`, {
      data: {
        key,
        name,
        fields: [
          { key: field, type: "text", label: { en: label } },
          { key: "email", type: "email", label: { en: "Email" } },
        ],
      },
    });
    expect(made.ok(), await made.text()).toBe(true);
    ids[key] = (await made.json()).id;
    expect((await page.request.post(`${base()}/v1/forms/${ids[key]}/publish`)).ok()).toBe(true);
  }
  await submit(page, ids.contact!, { message: "Is there parking?", email: "ada@example.org" });
  await submit(page, ids.lost!, { what: "A blue umbrella", email: "ada@example.org" });
  await submit(page, ids.lost!, { what: "A red scarf", email: "grace@example.org" });

  // From the forms list: the entry above it counts what waits across the forms.
  await page.goto(url(fx.editorPath.replace(/\/site\/pages\/.*/, "/forms")));
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  const entry = nav.getByRole("link", { name: /^Inbox/ });
  await expect(entry).toHaveAccessibleName("Inbox 3 submissions to handle");
  // While something waits, the section opens on the inbox.
  await page
    .getByRole("navigation", { name: "Sections" })
    .getByRole("link", { name: "Forms" })
    .click();
  await expect(page).toHaveURL(/\/forms\/inbox$/);
  await expect(page.getByRole("heading", { name: "Inbox", level: 1 })).toBeVisible();
  const rows = page.getByTestId("submission");
  await expect(rows).toHaveCount(3);
  await expect(rows.filter({ hasText: "Is there parking?" })).toContainText("Contact");
  await expect(rows.filter({ hasText: "A red scarf" })).toContainText("Lost property");

  // One form's, by the filter; the address keeps it.
  const filter = page.getByRole("combobox", { name: "Form" });
  await filter.selectOption({ label: "Lost property (2 to handle)" });
  await expect(page).toHaveURL(/form=/);
  await expect(rows).toHaveCount(2);

  // A submission reads with its own form's question, and links to its form's results.
  await rows.filter({ hasText: "A blue umbrella" }).locator("[data-row-open]").click();
  const detail = page.getByTestId("submission-detail");
  await expect(detail.getByText("What did you lose?")).toBeVisible();
  await expect(detail.getByRole("link", { name: "Form: Lost property" })).toHaveAttribute(
    "href",
    new RegExp(`/forms/${ids.lost}\\?tab=results$`),
  );
  await detail.getByRole("button", { name: "Mark as handled" }).click();
  await expect(entry).toHaveAccessibleName("Inbox 2 submissions to handle");
  await expect(filter.getByRole("option", { name: "Lost property (1 to handle)" })).toBeAttached();

  // Everything an address sent, in both forms.
  await detail.getByRole("button", { name: "Everything from this address" }).click();
  await expect(rows).toHaveCount(2);
  await expect(filter).toHaveValue("");
  await expect(page.getByRole("radio", { name: "All" })).toBeChecked();
  await expect(rows.filter({ hasText: "Is there parking?" })).toHaveCount(1);
  await expect(rows.filter({ hasText: "A blue umbrella" })).toHaveCount(1);

  // The forms list counts the same.
  await nav.getByRole("link", { name: "Forms", exact: true }).click();
  await expect(page.getByRole("row", { name: /Lost property/ })).toContainText("1 to handle");
  await expect(page.getByRole("row", { name: /Contact/ })).toContainText("1 to handle");
  // What waits of a form is a link of its row, to the inbox narrowed to it; the Tab key reaches
  // it after the form's own link.
  const lostRow = page.getByRole("row", { name: /Lost property/ });
  const badge = lostRow.getByRole("link", { name: "1 to handle" });
  await lostRow.getByRole("link", { name: "Lost property" }).focus();
  await page.keyboard.press("Tab");
  await expect(badge).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/forms/inbox\\?form=${ids.lost}$`));
  await expect(page.getByRole("radio", { name: "To handle" })).toBeChecked();
  await expect(filter).toHaveValue(ids.lost!);
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("A red scarf");

  // A submission the list does not hold opens by its id, and the list stays as it is: a handled
  // one among what waits, and one of another form than the list is narrowed to.
  const handled = (
    await (
      await page.request.get(`${base()}/v1/form-submissions?form=${ids.lost}&handled=true`)
    ).json()
  ).items[0];
  const inbox = fx.editorPath.replace(/\/site\/pages\/.*/, "/forms/inbox");
  for (const query of [
    `?submission=${handled.id}`,
    `?form=${ids.contact}&submission=${handled.id}`,
  ]) {
    await page.goto(url(`${inbox}${query}`));
    await expect(detail.getByText("A blue umbrella")).toBeVisible();
    await expect(detail.getByRole("link", { name: "Form: Lost property" })).toBeVisible();
    await expect(rows.filter({ hasText: "A blue umbrella" })).toHaveCount(0);
    await expect(rows.filter({ hasText: "Is there parking?" })).toHaveCount(1);
  }

  // A form opens on Build even while some of its submissions wait.
  await page.goto(url(fx.editorPath.replace(/\/site\/pages\/.*/, `/forms/${ids.lost}`)));
  await expect(page.getByRole("tab", { name: "Build" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("form-fields")).toBeVisible();
  await expect(page).not.toHaveURL(/tab=/);
});

test("share a form's link and its QR code", async ({ page }) => {
  await signIn(page, ownerEmail(), "?lang=en");
  await openOrg(page);
  const fx = await createSite(page, { slug: `share-${Date.now().toString(36)}`, heading: "Hi" });
  const made = await page.request.post(`${base()}/v1/forms?event=${fx.eventId}`, {
    data: { key: "contest", name: "Contest", fields: [] },
  });
  expect(made.ok(), await made.text()).toBe(true);
  const form = await made.json();
  await page.goto(url(fx.editorPath.replace(/\/site\/pages\/.*/, `/forms/${form.id}`)));
  // Sharing is a button of the header, not a tab.
  await expect(page.getByRole("tab", { name: "Share" })).toHaveCount(0);
  const share = page.getByRole("button", { name: "Share", exact: true });
  await share.click();
  const panel = page.getByRole("dialog", { name: "Share this form" }).getByTestId("form-share");
  // The install has no base domain: the link is on the site's address, under the event's id.
  const link = `http://site.e2e.test/form/${fx.eventId}/contest`;
  await expect(panel.getByTestId("form-share-link")).toHaveValue(link);
  await expect(panel.getByText(/not published yet/)).toBeVisible();
  await expect(panel.getByRole("img", { name: "QR code of the form's link" })).toBeVisible();
  const download = page.waitForEvent("download");
  await panel.getByRole("button", { name: "Download SVG" }).click();
  expect((await download).suggestedFilename()).toBe("form-contest.svg");
  const svg = await readFile(await (await download).path(), "utf8");
  expect(svg).toMatch(/^<svg /);

  await page.keyboard.press("Escape");
  await expect(share).toBeFocused();
  await page.locator("main form").getByRole("button", { name: "Publish" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Publish" }).click();
  await toast(page, "Published.");
  await share.click();
  await expect(page.getByTestId("form-share-link")).toHaveValue(link);
  await expect(page.getByTestId("form-share").getByText(/not published yet/)).toHaveCount(0);
  await page.keyboard.press("Escape");
  // Who changed the form is its "Audit log" tab, in the address like the others.
  await page.getByRole("tab", { name: "Audit log" }).click();
  await expect(page).toHaveURL(/[?&]tab=audit/);
  await expect(page.getByRole("tabpanel", { name: "Audit log" })).toContainText("published");
});

test("a form is built and receives answers for an event whose website is off", async ({ page }) => {
  await signIn(page, ownerEmail(), "?lang=en");
  await openOrg(page);
  const fx = await createSite(page, { slug: `off-${Date.now().toString(36)}`, heading: "Hi" });
  const event = await (await page.request.get(`${base()}/v1/events/${fx.eventId}`)).json();
  // The operator turns the website off (the owner of the e2e install is an instance admin).
  const off = await page.request.put(
    `${base()}/v1/instance/organizations/${event.orgId}/events/${fx.eventId}/products`,
    { data: { site: false } },
  );
  expect(off.ok(), await off.text()).toBe(true);
  const ed = fx.editorPath.replace(/\/site\/pages\/.*/, "");
  // The site's screens are locked; the forms are not.
  await page.goto(url(`${ed}/site/pages`));
  await expect(page.getByText("This event does not include the website")).toBeVisible();
  await page.goto(url(`${ed}/forms`));
  await expect(page.getByRole("heading", { name: "Forms", level: 1 })).toBeVisible();
  await page.getByRole("banner").getByRole("link", { name: "New" }).click();
  await page.getByTestId("form-template-blank").click();
  await page.getByRole("tab", { name: "Settings" }).click();
  await page.getByRole("textbox", { name: /^Name/ }).fill("Lost property");
  await page.getByRole("tab", { name: "Build" }).click();
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Short text/ }).click();
  await page.getByRole("textbox", { name: "Question" }).fill("What did you lose?");
  await page.getByRole("button", { name: "Create" }).click();
  await toast(page, "Created.");
  await page.locator("main form").getByRole("button", { name: "Publish" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Publish" }).click();
  await toast(page, "Published.");
  const formId = page.url().split("/").at(-1)!.split("?")[0]!;
  const stored = await (await page.request.get(`${base()}/v1/forms/${formId}`)).json();
  await submit(page, formId, { [stored.fields[0].key]: "A blue umbrella" }, "app");
  await page.getByRole("tab", { name: "Results" }).click();
  await page.getByRole("link", { name: "1 to handle in the Inbox" }).click();
  const row = page.getByTestId("submission").filter({ hasText: "A blue umbrella" });
  await expect(row.getByText("The app")).toBeVisible();
});
