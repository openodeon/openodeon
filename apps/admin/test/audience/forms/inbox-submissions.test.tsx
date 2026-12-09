/**
 * Working through the inbox's list (inbox.test.tsx has what is across forms and the sidebar): the
 * list and its filters, the open submission and the keyboard, the note and the tags, several at
 * once with one that fails, a submission the address names that the list does not hold, the
 * trash, the role that only reads, and what the list works out without the server.
 */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FormsInboxScreen } from "../../../src/audience/forms/inbox.tsx";
import { listLines, runEach, tagProblem } from "../../../src/audience/forms/submissions-model.ts";
import { address, renderInApp } from "../../render.tsx";
import { serve, type Served } from "../../site/publish/serve.ts";

const form = {
  id: "f1",
  eventId: "e",
  key: "contact",
  name: "Contact",
  status: "published",
  schemaVersion: 1,
  updatedAt: "2027-01-01T00:00:00Z",
  createdAt: "2027-01-01T00:00:00Z",
  fields: [
    { key: "about", type: "info", label: { en: "About you" } },
    { key: "name", type: "text", label: { en: "Your name" }, required: true },
    { key: "email", type: "email", label: { en: "Email" } },
    {
      key: "topic",
      type: "select",
      label: { en: "Topic" },
      options: [
        { value: "press", label: { en: "Press" } },
        { value: "other", label: { en: "Something else" } },
      ],
    },
    { key: "more", type: "step", label: { en: "More" } },
    {
      key: "days",
      type: "multiselect",
      label: { en: "Days" },
      options: [
        { value: "fri", label: { en: "Friday" } },
        { value: "sat", label: { en: "Saturday" } },
      ],
    },
    { key: "hours", type: "number", label: { en: "Hours" } },
    { key: "news", type: "checkbox", label: { en: "Newsletter" } },
    { key: "message", type: "textarea", label: { en: "Message" } },
  ],
};

type Row = Record<string, unknown> & { id: string; updatedAt: string };
const submission = (id: string, over: Record<string, unknown> = {}): Row => ({
  id,
  formId: "f1",
  eventId: "e",
  data: {
    name: `Person ${id}`,
    email: `${id}@example.org`,
    topic: "press",
    days: ["fri", "sat"],
    news: true,
    message: `A long message from ${id}`,
    old_key: "kept",
  },
  emails: [`${id}@example.org`],
  locale: "fr",
  schemaVersion: 1,
  createdAt: "2027-01-02T10:00:00Z",
  updatedAt: "2027-01-02T10:00:00Z",
  source: "link",
  ...over,
});

let api: Served;
let rows: Row[];
let fields: unknown[];

beforeEach(() => {
  api = serve();
  rows = [
    submission("a"),
    submission("b", { handledAt: "2027-01-03T10:00:00Z", tags: ["press"], note: "Called back" }),
    submission("c", { tags: ["vip"] }),
  ];
  fields = form.fields;
  api.handle("GET", "/v1/forms", ({ url }) => ({
    items: url.searchParams.get("deleted") === "true" ? [] : [{ ...form, fields }],
    nextCursor: null,
  }));
  api.handle("GET", "/v1/form-submissions/counts", () => ({
    items: [
      {
        formId: "f1",
        total: rows.length,
        open: rows.filter((r) => !r.handledAt).length,
        last7Days: 1,
        lastAt: null,
      },
    ],
  }));
  api.handle("GET", "/v1/form-submissions", ({ url }) => {
    const handled = url.searchParams.get("handled");
    return {
      items: rows.filter((r) =>
        handled === null ? true : handled === "true" ? r.handledAt : !r.handledAt,
      ),
      nextCursor: null,
    };
  });
  api.handle("GET", /\/v1\/form-submissions\/[abc]$/, ({ url }) =>
    rows.find((r) => r.id === url.pathname.split("/").at(-1)),
  );
  // A write answers the row with the change and a new version, as the server does.
  api.handle("PATCH", /\/v1\/form-submissions\/[abc]$/, ({ url, body }) => {
    const id = url.pathname.split("/").at(-1)!;
    const at = rows.findIndex((r) => r.id === id);
    const next: Row = { ...rows[at]!, updatedAt: "2027-01-09T00:00:00Z" };
    for (const [k, v] of Object.entries(body as object)) {
      if (v === null) delete next[k];
      else next[k] = v;
    }
    rows[at] = next;
    return next;
  });
});

afterEach(() => vi.restoreAllMocks());

/** A window wide enough for the open submission to sit beside the list. */
function wide() {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (q: string) =>
      ({
        matches: q.includes("min-width"),
        media: q,
        addEventListener() {},
        removeEventListener() {},
      }) as unknown as MediaQueryList,
  );
}

/** The inbox on every submission, whatever its state, unless the address says otherwise. */
const render = (at = "/?status=all", role = "editor") =>
  renderInApp(<FormsInboxScreen />, { role, router: at });

const patches = () => api.calls.filter((c) => c.method === "PATCH");

describe("the inbox's list", () => {
  it("lists who sent what, filters, and searches the answers", async () => {
    render();
    const list = await screen.findByRole("list", { name: "Submissions" });
    const items = within(list).getAllByTestId("submission");
    expect(items).toHaveLength(3);
    // The name, the longest text, where it came from, its tags; waiting or handled in words.
    expect(within(items[0]!).getByText("Person a")).toBeTruthy();
    expect(within(items[0]!).getByText("A long message from a")).toBeTruthy();
    expect(within(items[0]!).getByText("The form's own page")).toBeTruthy();
    expect(within(items[0]!).getByText("To handle")).toBeTruthy();
    expect(within(items[1]!).getByText("Handled")).toBeTruthy();
    expect(within(items[1]!).getByText("press")).toBeTruthy();

    await userEvent.click(screen.getByRole("radio", { name: "Handled" }));
    await waitFor(() => expect(screen.getAllByTestId("submission")).toHaveLength(1));
    expect(api.calls.at(-1)!.search.get("handled")).toBe("true");
    await userEvent.click(screen.getByRole("radio", { name: "All" }));

    // The search waits for the typing to pause, then asks once.
    await userEvent.type(
      screen.getByRole("searchbox", { name: "Search the answers and the notes" }),
      "umbrella",
    );
    await waitFor(() => expect(api.calls.at(-1)!.search.get("q")).toBe("umbrella"));
    expect(api.calls.filter((c) => c.search.get("q")?.startsWith("umb")).length).toBe(1);

    // The other filters are behind their button.
    const toggle = screen.getByRole("button", { name: /Filters/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await userEvent.click(toggle);
    const filters = screen.getByRole("group", { name: "Filters" });
    await userEvent.selectOptions(
      within(filters).getByRole("combobox", { name: "Sent from" }),
      "app",
    );
    await waitFor(() => expect(api.calls.at(-1)!.search.get("source")).toBe("app"));
    await userEvent.type(within(filters).getByRole("combobox", { name: "Tag" }), "vip");
    await waitFor(() => expect(api.calls.at(-1)!.search.get("tag")).toBe("vip"));
    await userEvent.type(
      within(filters).getByRole("textbox", { name: "Email address" }),
      "a@example.org",
    );
    await waitFor(() => expect(api.calls.at(-1)!.search.get("email")).toBe("a@example.org"));
    fireEvent.change(within(filters).getByLabelText("Sent since"), {
      target: { value: "2027-01-02" },
    });
    // The day starts in the edition's time zone.
    await waitFor(() => expect(api.calls.at(-1)!.search.get("from")).toBe("2027-01-01T23:00:00Z"));
    expect(within(filters).getByText(/matches the exact address/)).toBeTruthy();
    await userEvent.click(within(filters).getByRole("button", { name: "Clear the filters" }));
    await waitFor(() => expect(api.calls.at(-1)!.search.get("source")).toBeNull());
  });

  it("opens a submission beside the list, moves with the keyboard and marks it", async () => {
    wide();
    render();
    const list = await screen.findByRole("list", { name: "Submissions" });
    expect(screen.getByText("Choose a submission to read it.")).toBeTruthy();
    const opener = (name: string) => within(list).getByRole("button", { name: new RegExp(name) });
    opener("Person a").focus();
    // J and the arrows move down, K up; nothing opens yet.
    await userEvent.keyboard("j");
    expect(document.activeElement).toBe(opener("Person b"));
    await userEvent.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(opener("Person c"));
    await userEvent.keyboard("j");
    expect(document.activeElement).toBe(opener("Person c"));
    await userEvent.keyboard("k");
    expect(document.activeElement).toBe(opener("Person b"));
    expect(screen.queryByTestId("submission-detail")).toBeNull();
    // Enter opens it, and the address names it.
    await userEvent.keyboard("{Enter}");
    const detail = await screen.findByTestId("submission-detail");
    await waitFor(() => expect(address.href).toContain("submission=b"));
    expect(within(detail).getByRole("heading", { name: "Person b" })).toBeTruthy();
    expect(opener("Person b").getAttribute("aria-current")).toBe("true");
    // Every answer in the form's order: a choice by its label, several as a list, yes or no,
    // what was not answered, and last what the form no longer asks.
    const answers = within(detail).getByTestId("submission-answers");
    expect([...answers.querySelectorAll("dt")].map((dt) => dt.textContent)).toEqual([
      "Your name",
      "Email",
      "Topic",
      "Days",
      "Hours",
      "Newsletter",
      "Message",
      "old_key (no longer in the form)",
    ]);
    expect(within(answers).getByText("Press")).toBeTruthy();
    expect(
      within(answers)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["Friday", "Saturday"]);
    expect(within(answers).getByText("Yes")).toBeTruthy();
    expect(within(answers).getByText("Not answered")).toBeTruthy();
    expect(within(answers).getByText("kept")).toBeTruthy();
    expect(within(detail).getByText("French")).toBeTruthy();
    expect(within(detail).getByRole("link", { name: "Reply by email" }).getAttribute("href")).toBe(
      "mailto:b@example.org",
    );

    // Next and previous step through the list; they stop at its ends.
    await userEvent.click(within(detail).getByRole("button", { name: "Next submission" }));
    expect(await within(detail).findByRole("heading", { name: "Person c" })).toBeTruthy();
    expect(
      (within(detail).getByRole("button", { name: "Next submission" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    await userEvent.click(within(detail).getByRole("button", { name: "Previous submission" }));
    await userEvent.click(within(detail).getByRole("button", { name: "Previous submission" }));
    expect(await within(detail).findByRole("heading", { name: "Person a" })).toBeTruthy();

    // Marked handled: the server gets the time, the row and the panel say so.
    await userEvent.click(within(detail).getByRole("button", { name: "Mark as handled" }));
    await waitFor(() =>
      expect((patches()[0]!.body as { handledAt: string }).handledAt).toMatch(/^\d{4}-/),
    );
    expect(await within(detail).findByRole("button", { name: "Mark as not handled" })).toBeTruthy();
    await waitFor(() =>
      expect(within(list).getAllByTestId("submission")[0]!.hasAttribute("data-handled")).toBe(true),
    );

    // Everything this address sent: the exact-address filter, over handled and not.
    await userEvent.click(
      within(detail).getByRole("button", { name: "Everything from this address" }),
    );
    await waitFor(() => expect(api.calls.at(-1)!.search.get("email")).toBe("a@example.org"));
    expect(api.calls.at(-1)!.search.get("handled")).toBeNull();

    // Close: the address forgets it.
    await userEvent.click(within(detail).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(address.href).not.toContain("submission="));
  });

  it("leaves the keys alone while someone types", async () => {
    wide();
    render("/?status=all&submission=a");
    const detail = await screen.findByTestId("submission-detail");
    const note = within(detail).getByRole("textbox", { name: "Team note" });
    await userEvent.type(note, "jk");
    expect((note as HTMLTextAreaElement).value).toBe("jk");
    expect(document.activeElement).toBe(note);
    const search = screen.getByRole("searchbox");
    await userEvent.type(search, "kj");
    expect(document.activeElement).toBe(search);
    expect(within(detail).getByRole("heading", { name: "Person a" })).toBeTruthy();
  });

  it("saves the team's note, and says when the submission changed meanwhile", async () => {
    wide();
    render("/?status=all&submission=a");
    const detail = await screen.findByTestId("submission-detail");
    const note = within(detail).getByRole("textbox", { name: "Team note" });
    const save = within(detail).getByRole("button", { name: "Save the note" });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    await userEvent.type(note, "Called on Monday");
    await userEvent.click(save);
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(patches()[0]!.body).toEqual({ note: "Called on Monday" });
    expect(await within(detail).findByText("Saved.")).toBeTruthy();

    // Leaving the field saves too, with the version the last write answered.
    await userEvent.type(note, " at ten");
    await userEvent.tab();
    await waitFor(() => expect(patches()).toHaveLength(2));
    expect(patches()[1]!.body).toEqual({ note: "Called on Monday at ten" });

    // Emptied: the note is removed.
    await userEvent.clear(note);
    await userEvent.tab();
    await waitFor(() => expect(patches()[2]?.body).toEqual({ note: null }));

    // Someone else wrote in between: it is read again, the text typed stays.
    api.on("PATCH", "/v1/form-submissions/a", { status: 412, code: "version_mismatch" });
    rows[0] = { ...rows[0]!, tags: ["theirs"], updatedAt: "2027-02-01T00:00:00Z" };
    await userEvent.type(note, "Mine");
    await userEvent.click(save);
    expect(
      await within(detail).findByText(/Someone changed this submission meanwhile/),
    ).toBeTruthy();
    expect(within(detail).getByText("The note was not saved.")).toBeTruthy();
    expect(await within(detail).findByText("theirs")).toBeTruthy();
    expect((note as HTMLTextAreaElement).value).toBe("Mine");
  });

  it("adds and removes tags, within the rules, and offers the ones in use", async () => {
    wide();
    render("/?status=all&submission=a");
    const detail = await screen.findByTestId("submission-detail");
    const tags = within(detail).getByTestId("submission-tags");
    // The tags of the other submissions listed.
    await userEvent.click(await within(tags).findByRole("button", { name: "Add the tag vip" }));
    await waitFor(() => expect(patches()[0]?.body).toEqual({ tags: ["vip"] }));
    await within(tags).findByRole("button", { name: "Remove the tag vip" });
    expect(within(tags).queryByRole("button", { name: "Add the tag vip" })).toBeNull();

    const field = within(tags).getByRole("textbox", { name: "New tag" });
    await userEvent.type(field, "  urgent {Enter}");
    await waitFor(() => expect(patches()[1]?.body).toEqual({ tags: ["vip", "urgent"] }));
    await waitFor(() => expect((field as HTMLInputElement).value).toBe(""));

    await userEvent.type(field, "vip{Enter}");
    expect(await within(tags).findByText("This tag is on it already.")).toBeTruthy();
    await userEvent.clear(field);
    await userEvent.type(field, `${"x".repeat(41)}{Enter}`);
    expect(await within(tags).findByText("A tag has at most 40 characters.")).toBeTruthy();
    expect(patches()).toHaveLength(2);

    await userEvent.click(within(tags).getByRole("button", { name: "Remove the tag vip" }));
    await waitFor(() => expect(patches()[2]?.body).toEqual({ tags: ["urgent"] }));
  });

  it("marks several at once and says which it could not", async () => {
    api.on("PATCH", "/v1/form-submissions/c", { status: 412, code: "version_mismatch" });
    render();
    const list = await screen.findByRole("list", { name: "Submissions" });
    const bar = screen.getByTestId("submissions-bar");
    expect(within(bar).getByText("3 submissions shown")).toBeTruthy();
    await userEvent.click(within(bar).getByRole("checkbox", { name: /Select every submission/ }));
    expect(within(bar).getByText("3 selected")).toBeTruthy();
    expect(
      within(list)
        .getAllByRole("checkbox")
        .every((c) => (c as HTMLInputElement).checked),
    ).toBe(true);
    await userEvent.click(within(bar).getByRole("button", { name: "Mark as handled" }));
    // One call each for the two that wait; the handled one is left alone.
    await waitFor(() =>
      expect(
        patches()
          .map((c) => c.path.at(-1))
          .sort(),
      ).toEqual(["a", "c"]),
    );
    const toast = await screen.findByRole("alert");
    expect(within(toast).getByText("1 submission of 2 could not be changed.")).toBeTruthy();
    expect(
      within(toast).getByText(/^It worked for the others\. Those that failed stay selected/),
    ).toBeTruthy();
    // What failed stays ticked.
    await waitFor(() => expect(within(bar).getByText("1 selected")).toBeTruthy());
    expect(
      (within(list).getByRole("checkbox", { name: "Select: Person c" }) as HTMLInputElement)
        .checked,
    ).toBe(true);
  });

  it("deletes several after asking, with their number", async () => {
    api.on("DELETE", /\/v1\/form-submissions\/[ab]$/, undefined);
    render();
    const list = await screen.findByRole("list", { name: "Submissions" });
    await userEvent.click(within(list).getByRole("checkbox", { name: "Select: Person a" }));
    await userEvent.click(within(list).getByRole("checkbox", { name: "Select: Person b" }));
    await userEvent.click(
      within(screen.getByTestId("submissions-bar")).getByRole("button", { name: "Delete" }),
    );
    const ask = await screen.findByRole("alertdialog", { name: "Delete 2 submissions?" });
    expect(api.calls.some((c) => c.method === "DELETE")).toBe(false);
    await userEvent.click(within(ask).getByRole("button", { name: "Delete" }));
    await waitFor(() =>
      expect(
        api.calls
          .filter((c) => c.method === "DELETE")
          .map((c) => c.path.at(-1))
          .sort(),
      ).toEqual(["a", "b"]),
    );
    // The toast leads to what was deleted.
    const told = (await screen.findByText("2 submissions deleted.")).closest("li")!;
    await userEvent.click(within(told).getByRole("button", { name: "View deleted" }));
    await waitFor(() => expect(api.calls.at(-1)!.search.get("deleted")).toBe("true"));
    expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("true");
  });

  it("names the days a deleted submission can be restored for", async () => {
    render();
    const list = await screen.findByRole("list", { name: "Submissions" });
    await userEvent.click(within(list).getByRole("checkbox", { name: "Select: Person a" }));
    const bar = screen.getByTestId("submissions-bar");
    // With a selection, the bar that acts on it stays in view.
    expect(bar.dataset.stuck).toBe("true");
    expect(bar.className).toContain("sticky");
    await userEvent.click(within(bar).getByRole("button", { name: "Delete" }));
    const ask = await screen.findByRole("alertdialog", { name: "Delete 1 submission?" });
    expect(ask.textContent).toMatch(/where it can be restored for 30 days/);
  });

  it("says so when the days are the wrong way round, and narrows nothing by them", async () => {
    render();
    await screen.findByRole("list", { name: "Submissions" });
    await userEvent.click(screen.getByRole("button", { name: /Filters/ }));
    const since = screen.getByLabelText("Sent since");
    const until = screen.getByLabelText("Sent until");
    fireEvent.change(since, { target: { value: "2027-01-10" } });
    fireEvent.change(until, { target: { value: "2027-01-02" } });
    expect(
      await screen.findByText("“Sent since” is after “Sent until”: no submission can match."),
    ).toBeTruthy();
    expect(since.getAttribute("aria-invalid")).toBe("true");
    expect(until.getAttribute("aria-invalid")).toBe("true");
    const lists = () => api.calls.filter((c) => c.path === "/v1/form-submissions");
    expect(lists().at(-1)!.search.get("to")).toBeNull();
    // Put right, both narrow the list.
    fireEvent.change(until, { target: { value: "2027-01-12" } });
    await waitFor(() => expect(lists().at(-1)!.search.get("to")).toBeTruthy());
    expect(lists().at(-1)!.search.get("from")).toBeTruthy();
    expect(since.getAttribute("aria-invalid")).toBeNull();
  });

  it("closes the open submission with the browser's Back", async () => {
    wide();
    render();
    const list = await screen.findByRole("list", { name: "Submissions" });
    await userEvent.click(within(list).getByRole("button", { name: /Person a/ }));
    await waitFor(() => expect(address.href).toContain("submission=a"));
    // On to the next one: the same step of the history.
    await userEvent.click(within(list).getByRole("button", { name: /Person b/ }));
    await waitFor(() => expect(address.href).toContain("submission=b"));
    address.back();
    await waitFor(() => expect(address.href).not.toContain("submission="));
    expect(address.href).toContain("status=all");
    expect(await screen.findByTestId("submission-none")).toBeTruthy();
  });

  it("says why a submission cannot be restored when its place or its address is taken", async () => {
    wide();
    for (const [code, said] of [
      ["form_full", /the form already holds as many submissions as its limit allows/],
      ["duplicate", /another submission holds this one's address/],
    ] as const) {
      api.on("POST", "/v1/form-submissions/a/restore", { status: 409, code });
      const { unmount } = render();
      await screen.findByRole("list", { name: "Submissions" });
      await userEvent.click(screen.getByRole("button", { name: /Filters/ }));
      await userEvent.click(screen.getByRole("switch"));
      await waitFor(() => expect(api.calls.at(-1)!.search.get("deleted")).toBe("true"));
      const list = await screen.findByRole("list", { name: "Submissions" });
      await userEvent.click(within(list).getByRole("button", { name: /Person a/ }));
      const detail = await screen.findByTestId("submission-detail");
      await userEvent.click(within(detail).getByRole("button", { name: "Restore" }));
      expect((await screen.findByTestId("submissions-failure")).textContent).toMatch(said);
      unmount();
    }
  });

  it("opens the submission the address names in a dialog on a narrow screen, and deletes it", async () => {
    api.on("DELETE", "/v1/form-submissions/b", undefined);
    render("/?status=all&form=f1&submission=b");
    const dialog = await screen.findByRole("dialog", { name: "Person b" });
    expect(within(dialog).getByText(/Submission of Jan 2, 2027/)).toBeTruthy();
    expect(within(dialog).getAllByText("b@example.org").length).toBeGreaterThan(0);
    expect(
      (within(dialog).getByRole("textbox", { name: "Team note" }) as HTMLTextAreaElement).value,
    ).toBe("Called back");
    expect(
      screen.getByRole("radio", { name: "All", hidden: true }).getAttribute("aria-checked"),
    ).toBe("true");
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await userEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete" }),
    );
    await waitFor(() => expect(api.calls.some((c) => c.method === "DELETE")).toBe(true));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(address.href).not.toContain("submission=");
  });

  it("opens a named submission the list does not hold, and leaves the list as it is", async () => {
    wide();
    // Handled, so not among what waits; and one of a page the list has not read.
    api.on("GET", "/v1/form-submissions/z", submission("z"));
    for (const [at, listed] of [
      ["/?submission=b", ["Person a", "Person c"]],
      ["/?status=done&submission=z", ["Person b"]],
    ] as const) {
      const shown = render(at);
      const detail = await screen.findByTestId("submission-detail");
      expect(
        await within(detail).findByRole("heading", { name: `Person ${at.at(-1)}` }),
      ).toBeTruthy();
      const list = screen.getByRole("list", { name: "Submissions" });
      expect(
        within(list)
          .getAllByTestId("submission")
          .map((li) => li.querySelector("[data-row-open] bdi")!.textContent),
      ).toEqual(listed);
      // No row is the open one, and there is none before or after it to step to.
      expect(list.querySelector("[aria-current]")).toBeNull();
      for (const name of ["Previous submission", "Next submission"])
        expect((within(detail).getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(
          true,
        );
      expect(address.href).toContain(at.slice(2));
      shown.unmount();
    }
  });

  it("opens a named submission in a dialog on a narrow screen when the list does not hold it", async () => {
    render("/?submission=b");
    expect(await screen.findByRole("dialog", { name: "Person b" })).toBeTruthy();
  });

  it("can mark a submission opened by its id", async () => {
    wide();
    render("/?submission=b");
    const detail = await screen.findByTestId("submission-detail");
    await userEvent.click(within(detail).getByRole("button", { name: "Mark as not handled" }));
    await waitFor(() => expect(patches()[0]?.body).toEqual({ handledAt: null }));
    expect(await within(detail).findByRole("button", { name: "Mark as handled" })).toBeTruthy();
  });

  it("says when the submission the address names is gone", async () => {
    wide();
    api.on("GET", "/v1/form-submissions/z", { status: 404, code: "not_found" });
    render("/?status=all&submission=z");
    expect(await screen.findByText("This submission no longer exists.")).toBeTruthy();
    expect(screen.getAllByTestId("submission")).toHaveLength(3);
  });

  it("restores from the trash, where nothing is marked or ticked", async () => {
    wide();
    api.on("POST", "/v1/form-submissions/a/restore", submission("a"));
    render();
    await screen.findByRole("list", { name: "Submissions" });
    await userEvent.click(screen.getByRole("button", { name: /Filters/ }));
    await userEvent.click(screen.getByRole("switch"));
    await waitFor(() => expect(api.calls.at(-1)!.search.get("deleted")).toBe("true"));
    const list = await screen.findByRole("list", { name: "Submissions" });
    await waitFor(() => expect(within(list).queryAllByRole("checkbox")).toHaveLength(0));
    await userEvent.click(within(list).getByRole("button", { name: /Person a/ }));
    const detail = await screen.findByTestId("submission-detail");
    expect(within(detail).queryByRole("button", { name: "Mark as handled" })).toBeNull();
    expect(within(detail).queryByRole("textbox", { name: "Team note" })).toBeNull();
    await userEvent.click(within(detail).getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(api.calls.some((c) => c.path.endsWith("/a/restore"))).toBe(true));
    expect(await screen.findByText("Submission restored.")).toBeTruthy();
  });

  it("lets a role without forms:write read, and nothing else", async () => {
    wide();
    renderInApp(<FormsInboxScreen />, {
      role: "viewer",
      permissions: ["content:read", "forms:read"],
      router: "/?status=all&submission=b",
    });
    expect(await screen.findByText(/can read submissions but not mark/)).toBeTruthy();
    const detail = await screen.findByTestId("submission-detail");
    expect(within(detail).getByText("Called back")).toBeTruthy();
    expect(within(detail).getByText("press")).toBeTruthy();
    expect(within(detail).queryByRole("textbox")).toBeNull();
    expect(within(detail).queryByRole("button", { name: /Mark as/ })).toBeNull();
    expect(within(detail).queryByRole("button", { name: "Delete" })).toBeNull();
    expect(within(detail).getByRole("link", { name: "Reply by email" })).toBeTruthy();
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
  });

  it("works for a form without fields and without submissions", async () => {
    rows = [];
    fields = [];
    const first = render();
    expect(await screen.findByText("No submissions yet.")).toBeTruthy();
    first.unmount();
    // Submissions of a form that lost every field: named by their address, their keys kept.
    rows = [submission("a")];
    wide();
    render("/?status=all&submission=a");
    const detail = await screen.findByTestId("submission-detail");
    expect(within(detail).getByRole("heading", { name: "a@example.org" })).toBeTruthy();
    expect(within(detail).getByText("name (no longer in the form)")).toBeTruthy();
  });
});

describe("what the inbox works out", () => {
  const fields = form.fields as never;
  const say = (_: unknown, v: unknown) => (Array.isArray(v) ? v.join(", ") : v ? String(v) : "");
  const of = (data: Record<string, unknown>, emails: string[] = []) =>
    listLines(fields, { ...submission("x"), data, emails } as never, say);

  it("names a submission by a name, else an address, else its first answer", () => {
    expect(of({ name: " Ada  Lovelace ", message: "Hi" }, ["ada@example.org"])).toEqual({
      title: "Ada Lovelace",
      snippet: "Hi",
    });
    expect(of({ email: "ada@example.org", topic: "press" }, ["ada@example.org"])).toEqual({
      title: "ada@example.org",
      snippet: "press",
    });
    expect(of({ topic: "press", days: ["fri"] })).toEqual({ title: "press", snippet: "fri" });
    expect(of({ old: "kept" })).toEqual({ title: "kept", snippet: "" });
    expect(of({})).toEqual({ title: "", snippet: "" });
  });

  it("checks a tag against the ones a submission has", () => {
    expect(tagProblem("new", ["a"])).toBeNull();
    expect(tagProblem("a", ["a"])).toBe("duplicate");
    expect(tagProblem("x".repeat(41), [])).toBe("long");
    expect(
      tagProblem(
        "k",
        Array.from({ length: 10 }, (_, i) => `t${i}`),
      ),
    ).toBe("full");
  });

  it("runs calls a few at a time and keeps going past a failure", async () => {
    let running = 0;
    let most = 0;
    const result = await runEach([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
      most = Math.max(most, ++running);
      await new Promise((r) => setTimeout(r, 1));
      running--;
      if (n % 3 === 0) throw new Error("no");
    });
    expect(most).toBe(3);
    expect(result.failed).toEqual([3, 6]);
    expect([...result.done].sort()).toEqual([1, 2, 4, 5, 7]);
  });
});
