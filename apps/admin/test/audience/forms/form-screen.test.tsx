/**
 * A form's screen: where it is shown, where it stands, the tabs each role sees, Build as the
 * one it opens on, the one draft and the one save under Build and Settings, the card of notifications
 * with its own save, the share dialog (its link and QR code, what a draft or an
 * install without an address says), the audit log as a tab of its own, and the tab kept in the
 * address and in the browser's history. The Results tab has its own tests (results.test.tsx).
 */
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FormScreen } from "../../../src/audience/forms/form.tsx";
import { address, renderInApp } from "../../render.tsx";
import { serve, type Served } from "../../site/publish/serve.ts";

const ID = "00000000-0000-4000-8000-0000000000f1";
const form = {
  id: ID,
  eventId: "e",
  key: "contact",
  name: "Contact",
  status: "published",
  schemaVersion: 1,
  updatedAt: "2027-01-01T00:00:00Z",
  createdAt: "2027-01-01T00:00:00Z",
  fields: [
    { key: "name", type: "text", label: { en: "Your name" }, required: true },
    {
      key: "topic",
      type: "select",
      label: { en: "Topic" },
      options: [{ value: "press", label: { en: "Press" } }],
    },
    { key: "news", type: "checkbox", label: { en: "Newsletter" } },
  ],
};
let api: Served;
beforeEach(() => {
  api = serve();
  api.on("GET", `/v1/forms/${ID}`, form);
  api.on("GET", `/v1/forms/${ID}/usage`, {
    items: [
      {
        kind: "block",
        in: "page",
        id: "home",
        blockId: "fb",
        part: null,
        label: "Home",
        locales: [],
        draft: false,
      },
      {
        kind: "link",
        in: "promo",
        id: "p1",
        blockId: null,
        part: null,
        label: "Brasserie contest",
        locales: ["en"],
        draft: true,
      },
    ],
  });
  api.on("GET", `/v1/forms/${ID}/link`, { url: "https://fest.example.org/form/contact" });
  api.handle("PATCH", `/v1/forms/${ID}`, ({ body }) => ({
    ...form,
    ...(body as object),
    updatedAt: "2027-01-02T00:00:00Z",
  }));
  api.on("GET", `/v1/form-settings/${ID}`, {
    id: ID,
    formId: ID,
    eventId: "e",
    notifyEmails: ["team@fest.example"],
    mailLocale: "en",
    schemaVersion: 1,
    updatedAt: "2027-01-01T00:00:00Z",
    createdAt: "2027-01-01T00:00:00Z",
  });
});

async function render(role = "owner", tab?: string) {
  const r = renderInApp(<FormScreen formId={ID} />, { role, router: true });
  if (tab) await userEvent.click(await screen.findByRole("tab", { name: tab }));
  return r;
}
const tabNamed = (name: RegExp) => screen.getByRole("tab", { name });
const selected = (name: RegExp) => tabNamed(name).getAttribute("aria-selected") === "true";
const patches = (path: string) => api.calls.filter((c) => c.method === "PATCH" && c.path === path);
/** The summary an empty Results tab reads. */
const emptySummary = () =>
  api.on("GET", `/v1/forms/${ID}/summary`, {
    from: "2027-01-01",
    to: "2027-01-14",
    timeZone: "Europe/Paris",
    total: 0,
    open: 0,
    perDay: [],
    bySource: [],
    byLocale: [],
    fields: [],
  });
const waiting = (open: number) => ({
  items: [{ formId: ID, total: 24, open, last7Days: 2, lastAt: null }],
});
const later = <T,>(value: T, ms = 30) =>
  new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));

describe("a form's screen", () => {
  it("names where the form shows and links to each place", async () => {
    await render();
    await userEvent.click(await screen.findByRole("button", { name: /^Shown in \d+ places$/ }));
    const shown = await screen.findByTestId("form-shown-on-places");
    expect(within(shown).getByRole("link", { name: "Home" })).toBeTruthy();
    expect(within(shown).getByRole("link", { name: "Home" }).getAttribute("href")).toMatch(
      /\/site\/pages\/home\?block=fb$/,
    );
    expect(
      within(shown).getByRole("link", { name: "Brasserie contest" }).getAttribute("href"),
    ).toMatch(/\/promos\/p1$/);
    expect(screen.getByText(/live at once/)).toBeTruthy();
  });

  it("has three tabs, and keeps the fields beside nothing but what the visitor sees", async () => {
    await render("editor");
    await screen.findByTestId("form-fields");
    expect(screen.getAllByRole("tab").map((x) => x.textContent)).toEqual([
      "Build",
      "Settings",
      "Results",
    ]);
    // Build: the fields, then the send button and what shows after sending.
    expect(
      screen.getByRole("textbox", { name: /^Name/, hidden: true }).closest("[hidden]"),
    ).not.toBeNull();
    const end = screen.getByTestId("form-end");
    expect(within(end).getByRole("button", { name: /Send button/ })).toBeTruthy();
    expect(within(end).getByRole("button", { name: /Thank-you message/ })).toBeTruthy();
    // Settings: the groups in their order, then the card that is saved apart.
    await userEvent.click(tabNamed(/^Settings/));
    expect(
      [...document.querySelectorAll("section:not([hidden] *) h2")].map((h) => h.textContent),
    ).toEqual([
      "About this form",
      "Its own page and the app",
      "Closing",
      "Consent",
      "Notifications",
    ]);
    expect(screen.queryByTestId("form-preview-pane")).toBeNull();
  });

  it("puts the title and the introduction in a group of the settings", async () => {
    await render("owner", "Settings");
    const section = await screen.findByRole("region", { name: /Its own page and the app/ });
    expect(within(section).getByRole("textbox", { name: /Title/ })).toBeTruthy();
    expect(within(section).getByRole("textbox", { name: /Introduction/ })).toBeTruthy();
    expect(section.textContent).toMatch(/The apps open that page too/);
  });

  it("keeps the key under Advanced, with what changing it breaks", async () => {
    await render("editor", "Settings");
    const about = await screen.findByRole("region", { name: "About this form" });
    expect(within(about).queryByRole("textbox", { name: /^Key/ })).toBeNull();
    await userEvent.click(within(about).getByRole("button", { name: "Advanced" }));
    expect((within(about).getByRole("textbox", { name: /^Key/ }) as HTMLInputElement).value).toBe(
      "contact",
    );
    expect(within(about).getByTestId("form-key-warning").textContent).toMatch(
      /links and QR codes already shared stop working/,
    );
  });

  it("says once where the form stands, and how many places are left", async () => {
    api.on("GET", `/v1/forms/${ID}`, { ...form, maxSubmissions: 200 });
    api.on("GET", "/v1/form-submissions/counts", waiting(0));
    await render("editor", "Settings");
    expect((await screen.findByTestId("form-standing")).textContent).toBe(
      "176 places left of 200.",
    );
    expect(screen.getAllByText(/live at once/)).toHaveLength(1);
  });

  it("says a published form is live at once when publishing one", async () => {
    api.on("GET", `/v1/forms/${ID}`, { ...form, status: "draft" });
    await render("owner");
    await userEvent.click(await screen.findByRole("button", { name: "Publish" }));
    const ask = await screen.findByRole("alertdialog", { name: "Publish “Contact”?" });
    expect(ask.textContent).toMatch(/It is live at once, wherever it shows/);
    expect(ask.textContent).not.toMatch(/next update/);
  });

  it("saves what was changed in Build and in Settings with the one Save, in one request", async () => {
    await render("editor");
    await screen.findByTestId("form-fields");
    expect(screen.queryByTestId("form-tab-unsaved")).toBeNull();
    await userEvent.click(
      screen.getAllByRole("button", { name: /Your name/ }).find((b) => b.id.endsWith("-head"))!,
    );
    await userEvent.type(screen.getByRole("textbox", { name: "Question" }), " please");
    // The tab that holds the edit is the one marked.
    expect(within(tabNamed(/^Build/)).getByTestId("form-tab-unsaved")).toBeTruthy();
    expect(within(tabNamed(/^Settings/)).queryByTestId("form-tab-unsaved")).toBeNull();

    await userEvent.click(tabNamed(/^Settings/));
    await userEvent.type(screen.getByRole("textbox", { name: /^Name/ }), " us");
    expect(
      within(tabNamed(/^Settings/))
        .getByTestId("form-tab-unsaved")
        .getAttribute("aria-label"),
    ).toBe("Unsaved changes");
    expect(screen.getAllByTestId("form-tab-unsaved")).toHaveLength(2);
    // One save bar, whatever the tab.
    expect(screen.getAllByText("You have unsaved changes.")).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Save" })).toHaveLength(1);

    // Back in Build the card is as it was left, and Settings keeps its edit too.
    await userEvent.click(tabNamed(/^Build/));
    expect((screen.getByRole("textbox", { name: "Question" }) as HTMLInputElement).value).toBe(
      "Your name please",
    );
    await userEvent.click(tabNamed(/^Settings/));
    expect((screen.getByRole("textbox", { name: /^Name/ }) as HTMLInputElement).value).toBe(
      "Contact us",
    );

    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(patches(`/v1/forms/${ID}`)).toHaveLength(1));
    expect(patches(`/v1/forms/${ID}`)[0]!.body).toEqual({
      name: "Contact us",
      fields: [{ ...form.fields[0], label: { en: "Your name please" } }, ...form.fields.slice(1)],
    });
    await waitFor(() => expect(screen.queryByTestId("form-tab-unsaved")).toBeNull());
    expect(patches(`/v1/form-settings/${ID}`)).toHaveLength(0);
  });

  it("drops the edits of both tabs with the one Discard", async () => {
    await render("editor", "Settings");
    await userEvent.type(await screen.findByRole("textbox", { name: /^Name/ }), " us");
    await userEvent.click(tabNamed(/^Build/));
    await userEvent.click(
      within(screen.getByTestId("form-end-send")).getByRole("button", { name: /Send button/ }),
    );
    await userEvent.type(screen.getByRole("textbox", { name: /Button label/ }), "Go");
    expect(screen.getAllByTestId("form-tab-unsaved")).toHaveLength(2);
    await userEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    await waitFor(() => expect(screen.queryByTestId("form-tab-unsaved")).toBeNull());
    expect(
      (screen.getByRole("textbox", { name: /^Name/, hidden: true }) as HTMLInputElement).value,
    ).toBe("Contact");
  });

  it("goes to Settings when a save is stopped by what is wrong there, on the field", async () => {
    await render("editor", "Settings");
    await userEvent.clear(await screen.findByRole("textbox", { name: /^Name/ }));
    await userEvent.click(tabNamed(/^Build/));
    expect(selected(/^Build/)).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(selected(/^Settings/)).toBe(true));
    expect(await screen.findByText("Some fields need attention before saving.")).toBeTruthy();
    const name = screen.getByRole("textbox", { name: /^Name/ });
    expect(name.getAttribute("aria-invalid")).toBe("true");
    await waitFor(() => expect(document.activeElement).toBe(name));
    expect(patches(`/v1/forms/${ID}`)).toHaveLength(0);
  });

  it("puts the preview's button in the bar that stays in view on a narrow screen, in Build only", async () => {
    await render("editor");
    await screen.findByTestId("form-fields");
    const bar = document.querySelector<HTMLElement>("[data-form-bar]")!;
    await userEvent.click(tabNamed(/^Settings/));
    expect(within(bar).queryByRole("button", { name: "Preview" })).toBeNull();
    await userEvent.click(tabNamed(/^Build/));
    await userEvent.click(within(bar).getByRole("button", { name: "Preview" }));
    expect(await screen.findByRole("dialog", { name: "Preview" })).toBeTruthy();
  });

  it("shows Build and the form's own settings to a role that writes content but reads no submissions", async () => {
    renderInApp(<FormScreen formId={ID} />, {
      role: "viewer",
      permissions: ["content:read", "content:write"],
      router: true,
    });
    await screen.findByTestId("form-fields");
    expect(screen.getByRole("button", { name: "Add" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Share" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Results" })).toBeNull();
    await userEvent.click(tabNamed(/^Settings/));
    expect(screen.getByRole("region", { name: "Closing" })).toBeTruthy();
    expect(screen.queryByTestId("form-private")).toBeNull();
    expect(screen.queryByTestId("form-standing")).toBeNull();
    expect(api.calls.some((c) => c.path.startsWith("/v1/form-submissions"))).toBe(false);
    expect(api.calls.some((c) => c.path.startsWith("/v1/form-settings"))).toBe(false);
  });

  it("hides the submissions and the private settings from roles without forms:read", async () => {
    for (const role of ["viewer", "translator"]) {
      const { unmount } = await render(role);
      await screen.findByRole("heading", { name: "Contact" });
      expect(screen.queryByRole("tab", { name: "Results" })).toBeNull();
      await userEvent.click(await screen.findByRole("tab", { name: "Settings" }));
      expect(screen.getByRole("region", { name: "Consent" })).toBeTruthy();
      expect(screen.queryByTestId("form-private")).toBeNull();
      unmount();
    }
  });

  it("lets a translator change the texts of the settings outside the default language, and nothing else", async () => {
    await render("translator", "Settings");
    const box = (name: RegExp) =>
      screen.getByRole("textbox", { name }) as HTMLInputElement | HTMLTextAreaElement;
    // A translator starts in the first language besides the default one.
    await screen.findByRole("region", { name: "Closing" });
    expect(box(/^Name/).disabled).toBe(true);
    expect(box(/^Title/).disabled).toBe(false);
    expect(box(/^Message when closed/).disabled).toBe(false);
    expect(
      (screen.getByRole("spinbutton", { name: /^Submission limit/ }) as HTMLInputElement).disabled,
    ).toBe(true);
    expect(
      (
        screen.getByRole("switch", {
          name: /One submission per email address/,
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Advanced" }));
    expect(box(/^Key/).disabled).toBe(true);
    await userEvent.type(box(/^Title/), "Contactez-nous");
    // In the default language nothing is theirs to change.
    await userEvent.click(screen.getByRole("radio", { name: /English/ }));
    expect(box(/^Title/).disabled).toBe(true);
    expect(box(/^Message when closed/).disabled).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(patches(`/v1/forms/${ID}`)).toHaveLength(1));
    expect(patches(`/v1/forms/${ID}`)[0]!.body).toEqual({ title: { fr: "Contactez-nous" } });
  });

  it("shares the form's link from the header, with a QR code to download", async () => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => {}) } });
    await render("viewer");
    expect(screen.queryByRole("tab", { name: "Share" })).toBeNull();
    const share = await screen.findByRole("button", { name: "Share" });
    await userEvent.click(share);
    const dialog = await screen.findByRole("dialog", { name: "Share this form" });
    const panel = within(dialog).getByTestId("form-share");
    const link = await within(panel).findByTestId("form-share-link");
    expect((link as HTMLInputElement).value).toBe("https://fest.example.org/form/contact");
    await userEvent.click(within(panel).getByRole("button", { name: "Copy the link" }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      "https://fest.example.org/form/contact",
    );
    expect(
      await within(panel).findByRole("img", { name: "QR code of the form's link" }),
    ).toBeTruthy();
    expect(within(panel).getByRole("button", { name: "Download SVG" })).toBeTruthy();
    expect(within(panel).queryByText(/not published yet/)).toBeNull();
    // Closing gives the focus back to the button that opened it.
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(share);
  });

  it("says a draft's link does not work yet, and when the install has no address", async () => {
    api.on("GET", `/v1/forms/${ID}`, { ...form, status: "draft" });
    const first = await render("editor");
    await userEvent.click(await screen.findByRole("button", { name: "Share" }));
    expect(await screen.findByText(/not published yet/)).toBeTruthy();
    first.unmount();
    api.on("GET", `/v1/forms/${ID}/link`, { url: null });
    await render("editor");
    await userEvent.click(await screen.findByRole("button", { name: "Share" }));
    expect(await screen.findByTestId("form-share-no-link")).toBeTruthy();
    expect(screen.queryByTestId("form-share-link")).toBeNull();
  });

  it("shows its audit log as a tab, in the address, for roles that read the audit log", async () => {
    const first = await render("editor");
    await screen.findByTestId("form-fields");
    expect(screen.queryByRole("tab", { name: "Audit log" })).toBeNull();
    first.unmount();
    await render("owner", "Audit log");
    await waitFor(() => expect(address.href).toContain("tab=audit"));
    expect(selected(/^Audit log/)).toBe(true);
    await waitFor(() =>
      expect(api.calls.some((c) => c.path === "/v1/audit" && c.search.get("entityId") === ID)).toBe(
        true,
      ),
    );
    // The editor stays on the page, out of sight, with what it holds.
    expect(screen.getByTestId("form-fields").closest("[hidden]")).not.toBeNull();
    // What changes the form is not in the top bar: no menu beside Share.
    expect(screen.queryByRole("button", { name: "More actions" })).toBeNull();
  });

  it("saves notifications from their own card, apart from the form", async () => {
    api.handle("PATCH", `/v1/form-settings/${ID}`, ({ body }) => ({
      id: ID,
      formId: ID,
      eventId: "e",
      schemaVersion: 1,
      createdAt: "2027-01-01T00:00:00Z",
      updatedAt: "2027-01-05T00:00:00Z",
      mailLocale: "en",
      ...(body as object),
    }));
    await render("editor", "Settings");
    const card = await screen.findByRole("region", { name: "Notifications" });
    expect(card.textContent).toMatch(/Saved separately\. Only your team sees these\./);
    expect(await within(card).findByText("team@fest.example")).toBeTruthy();
    expect(within(card).getByText(/Where it cannot, no email is sent/)).toBeTruthy();
    const add = within(card).getByRole("textbox", { name: "New address" });
    await userEvent.type(add, "not-an-address{Enter}");
    expect(within(card).getByText("This does not look like an email address.")).toBeTruthy();
    await userEvent.clear(add);
    await userEvent.type(add, "Press@Fest.example{Enter}");
    // The card says it holds edits, the tab is marked, and the form's save bar is not concerned.
    expect(within(card).getByTestId("form-private-unsaved").textContent).toBe("Unsaved changes");
    expect(within(tabNamed(/^Settings/)).getByTestId("form-tab-unsaved")).toBeTruthy();
    expect(screen.queryByText("You have unsaved changes.")).toBeNull();
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.selectOptions(
      within(card).getByRole("combobox", { name: "Language of the email" }),
      "fr",
    );
    await userEvent.click(within(card).getByRole("button", { name: "Save notifications" }));
    await waitFor(() => expect(patches(`/v1/form-settings/${ID}`)).toHaveLength(1));
    expect(patches(`/v1/form-settings/${ID}`)[0]!.body).toEqual({
      notifyEmails: ["team@fest.example", "press@fest.example"],
      mailLocale: "fr",
    });
    expect(patches(`/v1/forms/${ID}`)).toHaveLength(0);
    await waitFor(() => expect(screen.queryByTestId("form-tab-unsaved")).toBeNull());
  });

  it("asks before leaving with unsaved notifications, on whichever tab, and once with the form's too", async () => {
    await render("editor", "Settings");
    const card = await screen.findByRole("region", { name: "Notifications" });
    await userEvent.type(
      await within(card).findByRole("textbox", { name: "New address" }),
      "press@fest.example{Enter}",
    );
    // The card stays, with its edit, while another tab shows.
    await userEvent.click(tabNamed(/^Build/));
    expect(within(tabNamed(/^Settings/)).getByTestId("form-tab-unsaved")).toBeTruthy();
    await userEvent.click(screen.getByRole("link", { name: "Forms" }));
    const ask = await screen.findByRole("alertdialog", { name: "Leave without saving?" });
    await userEvent.click(within(ask).getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await userEvent.click(tabNamed(/^Settings/));
    expect(within(card).getByText("press@fest.example")).toBeTruthy();
    // With an edit of the form as well, the question comes once.
    await userEvent.type(screen.getByRole("textbox", { name: /^Name/ }), " us");
    await userEvent.click(screen.getByRole("link", { name: "Forms" }));
    await screen.findByRole("alertdialog", { name: "Leave without saving?" });
    expect(screen.getAllByRole("alertdialog")).toHaveLength(1);
  });
});

describe("the tab a form's screen opens on", () => {
  beforeEach(() => emptySummary());

  it("keeps the tab in the address, and opens the one it names", async () => {
    api.on("GET", "/v1/form-submissions/counts", { items: [] });
    await render("editor", "Results");
    expect(await screen.findByTestId("form-summary")).toBeTruthy();
    await waitFor(() => expect(address.href).toContain("tab=results"));
    await userEvent.click(tabNamed(/^Build/));
    await waitFor(() => expect(address.href).toContain("tab=build"));
    // Each tab is a step of the history: Back shows the one before.
    address.back();
    await waitFor(() => expect(address.href).toContain("tab=results"));
    expect(selected(/^Results/)).toBe(true);
    cleanup();
    api.handle("GET", `/v1/forms/${ID}`, () => later(form));
    renderInApp(<FormScreen formId={ID} />, { role: "editor", router: "/?tab=settings" });
    expect(await screen.findByRole("button", { name: "Save notifications" })).toBeTruthy();
    expect(selected(/^Settings/)).toBe(true);
    cleanup();
    renderInApp(<FormScreen formId={ID} />, { role: "editor", router: "/?tab=results" });
    await screen.findByRole("tablist");
    expect(selected(/^Results/)).toBe(true);
  });

  it("opens on Build even when submissions wait to be handled", async () => {
    // The counts are there when the form shows, as they are coming from the list.
    api.handle("GET", `/v1/forms/${ID}`, () => later(form));
    api.on("GET", "/v1/form-submissions/counts", waiting(3));
    renderInApp(<FormScreen formId={ID} />, { role: "editor", router: true });
    await screen.findByRole("tablist");
    expect(selected(/^Build/)).toBe(true);
    expect(screen.getByTestId("form-fields")).toBeTruthy();
    await new Promise((r) => setTimeout(r, 80));
    expect(selected(/^Build/)).toBe(true);
    expect(address.href).not.toContain("tab=");
    // What waits is one press away: the Results tab says it and leads to the inbox.
    await userEvent.click(tabNamed(/^Results/));
    expect(
      (await screen.findByRole("link", { name: "3 to handle in the Inbox" })).getAttribute("href"),
    ).toMatch(new RegExp(`/forms/inbox\\?form=${ID}$`));
  });

  it("holds no inbox of its own: a submission or a view named in the address opens nothing", async () => {
    api.on("GET", "/v1/form-submissions/counts", waiting(3));
    renderInApp(<FormScreen formId={ID} />, {
      role: "editor",
      router: "/?tab=results&view=inbox&submission=s1",
    });
    expect(await screen.findByTestId("form-summary")).toBeTruthy();
    expect(screen.queryByTestId("form-inbox")).toBeNull();
    expect(screen.queryByRole("radiogroup", { name: "View" })).toBeNull();
    expect(api.calls.some((c) => c.path === "/v1/form-submissions")).toBe(false);
  });

  it("opens on Build for a role that reads no submissions, whatever the address says", async () => {
    renderInApp(<FormScreen formId={ID} />, { role: "viewer", router: "/?tab=results" });
    await screen.findByRole("tablist");
    expect(selected(/^Build/)).toBe(true);
  });
});
