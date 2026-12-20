/**
 * The inbox of every form of the event (inbox-submissions.test.tsx has the work on one list):
 * rows of several forms, each read with its own form's
 * fields, the filter by form and what the address keeps, everything an address sent across the
 * forms, a submission whose form is deleted or unknown, several at once across forms, the empty
 * states, and the sidebar: the count of what waits on the inbox's entry, where the section opens,
 * and nothing of it without `forms:read`.
 */
import { Toaster, TooltipProvider } from "@openodeon/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FormsInboxScreen } from "../../../src/audience/forms/inbox.tsx";
import { OrgProvider } from "../../../src/auth/session.tsx";
import { EventProvider } from "../../../src/content/context.tsx";
import { I18nProvider } from "../../../src/i18n/i18n.tsx";
import { TranslatedUiStrings } from "../../../src/i18n/ui-strings.tsx";
import "../../../src/shell/areas.ts";
import { Shell } from "../../../src/shell/layout.tsx";
import { setSidebarCollapsed } from "../../../src/shell/sidebar.ts";
import { address, edition, event, eventCtx, meFor, org, renderInApp } from "../../render.tsx";
import { serve, type Served } from "../../site/publish/serve.ts";

const form = (id: string, name: string, fields: unknown[]) => ({
  id,
  eventId: event.id,
  key: name.toLowerCase().replaceAll(" ", "-"),
  name,
  status: "published",
  schemaVersion: 1,
  updatedAt: "2027-01-01T00:00:00Z",
  createdAt: "2027-01-01T00:00:00Z",
  fields,
});
const contact = form("f1", "Contact", [
  { key: "name", type: "text", label: { en: "Your name" } },
  { key: "email", type: "email", label: { en: "Email" } },
  {
    key: "topic",
    type: "select",
    label: { en: "Topic" },
    options: [{ value: "press", label: { en: "Press" } }],
  },
  { key: "message", type: "textarea", label: { en: "Message" } },
]);
const lost = form("f2", "Lost and found", [
  { key: "email", type: "email", label: { en: "Where to reach you" } },
  {
    key: "topic",
    type: "select",
    label: { en: "What you lost" },
    options: [{ value: "press", label: { en: "A press pass" } }],
  },
  { key: "where", type: "textarea", label: { en: "Where you last had it" } },
]);
const quiet = form("f3", "Volunteers", []);
const trashed = form("f4", "Old contest", [
  { key: "answer", type: "text", label: { en: "Guess" } },
]);

type Row = Record<string, unknown> & { id: string; formId: string; updatedAt: string };
const submission = (id: string, formId: string, over: Record<string, unknown> = {}): Row => ({
  id,
  formId,
  eventId: event.id,
  data:
    formId === "f1"
      ? { name: `Person ${id}`, email: `${id}@example.org`, topic: "press", message: `From ${id}` }
      : formId === "f2"
        ? { email: `${id}@example.org`, topic: "press", where: `Near the stage, ${id}` }
        : { answer: "42", extra: "kept" },
  emails: formId === "f4" || formId === "gone" ? [] : [`${id}@example.org`],
  locale: "en",
  schemaVersion: 1,
  createdAt: "2027-01-02T10:00:00Z",
  updatedAt: "2027-01-02T10:00:00Z",
  source: "web",
  ...over,
});

let api: Served;
let rows: Row[];
let forms: ReturnType<typeof form>[];
let inTrash: ReturnType<typeof form>[];

beforeEach(() => {
  localStorage.clear();
  api = serve();
  forms = [contact, lost, quiet];
  inTrash = [trashed];
  rows = [
    submission("a", "f1"),
    submission("b", "f2"),
    submission("c", "f1", { handledAt: "2027-01-03T10:00:00Z" }),
    submission("d", "f2", { emails: ["a@example.org"] }),
  ];
  api.handle("GET", "/v1/forms", ({ url }) => ({
    items: url.searchParams.get("deleted") === "true" ? inTrash : forms,
    nextCursor: null,
  }));
  // As the server counts: per form that is not deleted, of the submissions that are not.
  api.handle("GET", "/v1/form-submissions/counts", () => ({
    items: forms.map((x) => {
      const own = rows.filter((r) => r.formId === x.id);
      return {
        formId: x.id,
        total: own.length,
        open: own.filter((r) => !r.handledAt).length,
        last7Days: 0,
        lastAt: null,
      };
    }),
  }));
  api.handle("GET", "/v1/form-submissions", ({ url }) => {
    const q = url.searchParams;
    return {
      items: rows.filter(
        (r) =>
          (q.get("handled") === null || (q.get("handled") === "true") === Boolean(r.handledAt)) &&
          (q.get("form") === null || q.get("form") === r.formId) &&
          (q.get("email") === null || (r.emails as string[]).includes(q.get("email")!)),
      ),
      nextCursor: null,
    };
  });
  api.handle("GET", /\/v1\/form-submissions\/[a-z]$/, ({ url }) =>
    rows.find((r) => r.id === url.pathname.split("/").at(-1)),
  );
  api.handle("PATCH", /\/v1\/form-submissions\/[a-z]$/, ({ url, body }) => {
    const at = rows.findIndex((r) => r.id === url.pathname.split("/").at(-1));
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
function wide(yes = true) {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (q: string) =>
      ({
        matches: yes && q.includes("min-width"),
        media: q,
        addEventListener() {},
        removeEventListener() {},
      }) as unknown as MediaQueryList,
  );
}

const open = (at = "/", role = "editor") => renderInApp(<FormsInboxScreen />, { role, router: at });
const lists = () =>
  api.calls.filter((c) => c.method === "GET" && c.path === "/v1/form-submissions");
const names = () =>
  screen
    .getAllByTestId("submission")
    .map((li) => li.querySelector("[data-row-open] bdi")!.textContent);

describe("the inbox of every form", () => {
  it("lists what waits in every form with one request, each row under its form's name", async () => {
    open();
    const list = await screen.findByRole("list", { name: "Submissions" });
    const items = within(list).getAllByTestId("submission");
    expect(items).toHaveLength(3);
    expect(within(items[0]!).getByText("Form: Contact")).toBeTruthy();
    expect(within(items[0]!).getByText("Person a")).toBeTruthy();
    expect(within(items[1]!).getByText("Form: Lost and found")).toBeTruthy();
    // The other form's own fields name the row and give its second line.
    expect(within(items[1]!).getByText("b@example.org")).toBeTruthy();
    expect(within(items[1]!).getByText("Near the stage, b")).toBeTruthy();
    // One request for the whole event, for what waits; the forms once, with those in the trash.
    expect(lists()).toHaveLength(1);
    expect(lists()[0]!.search.get("event")).toBe(event.id);
    expect(lists()[0]!.search.get("form")).toBeNull();
    expect(lists()[0]!.search.get("handled")).toBe("false");
    expect(api.calls.filter((c) => c.path === "/v1/forms")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Download CSV" })).toBeNull();
  });

  it("reads each submission with its own form's labels and links to its form's results", async () => {
    wide();
    open();
    await userEvent.click(await screen.findByRole("button", { name: /Person a/ }));
    let detail = await screen.findByTestId("submission-detail");
    expect(within(detail).getByText("Your name")).toBeTruthy();
    expect(within(detail).getByText("Topic")).toBeTruthy();
    expect(within(detail).getByText("Press")).toBeTruthy();
    const link = within(detail).getByRole("link", { name: "Form: Contact" });
    expect(link.getAttribute("href")).toMatch(/\/forms\/f1\?tab=results$/);

    await userEvent.click(within(detail).getByRole("button", { name: "Next submission" }));
    await waitFor(() => expect(address.href).toContain("submission=b"));
    detail = screen.getByTestId("submission-detail");
    expect(within(detail).getByRole("link", { name: "Form: Lost and found" })).toBeTruthy();
    expect(within(detail).getByText("What you lost")).toBeTruthy();
    expect(within(detail).getByText("A press pass")).toBeTruthy();
    expect(within(detail).getByText("Where you last had it")).toBeTruthy();
    expect(within(detail).queryByText("Your name")).toBeNull();
    // Back closes it.
    address.back();
    await waitFor(() => expect(screen.queryByTestId("submission-detail")).toBeNull());
  });

  it("narrows to a form and a status, and keeps both in the address", async () => {
    open();
    const filter = await screen.findByRole("combobox", { name: "Form" });
    // The forms that hold submissions, with what waits in each.
    expect(
      within(filter)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["All forms", "Contact (1 to handle)", "Lost and found (2 to handle)"]);
    await userEvent.selectOptions(filter, "f2");
    await waitFor(() => expect(lists().at(-1)!.search.get("form")).toBe("f2"));
    await waitFor(() => expect(address.href).toContain("form=f2"));
    await waitFor(() => expect(names()).toEqual(["b@example.org", "a@example.org"]));
    await userEvent.click(screen.getByRole("radio", { name: "Handled" }));
    await waitFor(() => expect(address.href).toContain("status=done"));
    expect(await screen.findByText("No submission matches.")).toBeTruthy();
    // "To handle" is what the address means without a status.
    await userEvent.click(screen.getByRole("radio", { name: "To handle" }));
    await waitFor(() => expect(address.href).not.toContain("status="));
  });

  it("opens on what the address names", async () => {
    open("/?status=all&form=f1");
    await waitFor(() => expect(names()).toEqual(["Person a", "Person c"]));
    expect(screen.getByRole("radio", { name: "All" }).getAttribute("aria-checked")).toBe("true");
    expect((screen.getByRole("combobox", { name: "Form" }) as HTMLSelectElement).value).toBe("f1");
    expect(lists().at(-1)!.search.get("handled")).toBeNull();
  });

  it("opens a submission of another form than the one the list is narrowed to, by its id", async () => {
    wide();
    open("/?form=f1&submission=b");
    const detail = await screen.findByTestId("submission-detail");
    expect(within(detail).getByRole("link", { name: "Form: Lost and found" })).toBeTruthy();
    expect(within(detail).getByText("What you lost")).toBeTruthy();
    // The list stays the one the address asks for.
    expect(names()).toEqual(["Person a"]);
    expect((screen.getByRole("combobox", { name: "Form" }) as HTMLSelectElement).value).toBe("f1");
  });

  it("does not narrow to a form in the trash or to one it knows nothing of", async () => {
    wide();
    rows = [submission("t", "f4"), submission("a", "f1")];
    for (const id of ["f4", "nope"]) {
      const shown = open(`/?status=all&form=${id}&submission=t`);
      await waitFor(() => expect(names()).toEqual(["42", "Person a"]));
      expect(lists().at(-1)!.search.get("form")).toBeNull();
      expect((screen.getByRole("combobox", { name: "Form" }) as HTMLSelectElement).value).toBe("");
      expect(
        within(await screen.findByTestId("submission-detail")).getByTestId("submission-origin")
          .textContent,
      ).toBe("Old contestForm deleted");
      shown.unmount();
    }
  });

  it("finds everything an address sent, in every form", async () => {
    wide();
    open("/?form=f1&submission=a");
    const detail = await screen.findByTestId("submission-detail");
    await userEvent.click(
      within(detail).getByRole("button", { name: "Everything from this address" }),
    );
    await waitFor(() => expect(lists().at(-1)!.search.get("email")).toBe("a@example.org"));
    const asked = lists().at(-1)!.search;
    expect(asked.get("form")).toBeNull();
    expect(asked.get("handled")).toBeNull();
    expect(asked.get("event")).toBe(event.id);
    await waitFor(() => expect(names()).toEqual(["Person a", "a@example.org"]));
    await waitFor(() => expect(address.href).toContain("status=all"));
    expect(address.href).not.toContain("form=");
    expect((screen.getByRole("combobox", { name: "Form" }) as HTMLSelectElement).value).toBe("");
  });

  it("closes the dialog of a narrow screen for everything an address sent", async () => {
    wide(false);
    open("/?form=f1&submission=a");
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Everything from this address" }),
    );
    await waitFor(() => expect(names()).toEqual(["Person a", "a@example.org"]));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(address.href).toContain("status=all");
    expect(address.href).not.toContain("form=");
    expect(address.href).not.toContain("submission=");
  });

  it("lists the submissions of a form in the trash, and of one it knows nothing of", async () => {
    wide();
    rows = [submission("t", "f4"), submission("u", "gone")];
    open("/?submission=u");
    const list = await screen.findByRole("list", { name: "Submissions" });
    const items = within(list).getAllByTestId("submission");
    // The form in the trash keeps its name and its labels; the counts know nothing of it.
    expect(within(items[0]!).getByText("Form: Old contest")).toBeTruthy();
    expect(within(items[0]!).getByText("Form deleted")).toBeTruthy();
    expect(within(items[1]!).getByTestId("submission-form").textContent).toBe("Form deleted");
    expect(screen.queryByRole("option", { name: /Old contest/ })).toBeNull();
    // Nothing is known of the other form: its answers read by their keys.
    let detail = await screen.findByTestId("submission-detail");
    expect(within(detail).getByTestId("submission-origin").textContent).toBe("Form deleted");
    expect(within(detail).queryByRole("link", { name: /^Form:/ })).toBeNull();
    expect(within(detail).getByText("answer")).toBeTruthy();
    expect(within(detail).getByText("extra")).toBeTruthy();
    expect(within(detail).queryByText(/no longer in the form/)).toBeNull();
    await userEvent.click(within(detail).getByRole("button", { name: "Previous submission" }));
    await waitFor(() => expect(address.href).toContain("submission=t"));
    detail = screen.getByTestId("submission-detail");
    expect(within(detail).getByTestId("submission-origin").textContent).toBe(
      "Old contestForm deleted",
    );
    expect(within(detail).getByText("Guess")).toBeTruthy();
    expect(within(detail).getByText("extra (no longer in the form)")).toBeTruthy();
  });

  it("marks several of different forms at once, and says which it could not", async () => {
    api.on("PATCH", "/v1/form-submissions/b", { status: 412, code: "version_mismatch" });
    open();
    await screen.findByRole("list", { name: "Submissions" });
    const bar = screen.getByTestId("submissions-bar");
    await userEvent.click(within(bar).getByRole("checkbox", { name: /Select every submission/ }));
    expect(within(bar).getByText("3 selected")).toBeTruthy();
    await userEvent.click(within(bar).getByRole("button", { name: "Mark as handled" }));
    await waitFor(() =>
      expect(
        api.calls
          .filter((c) => c.method === "PATCH")
          .map((c) => c.path.at(-1))
          .sort(),
      ).toEqual(["a", "b", "d"]),
    );
    const toast = await screen.findByRole("alert");
    expect(within(toast).getByText("1 submission of 3 could not be changed.")).toBeTruthy();
    await waitFor(() => expect(within(bar).getByText("1 selected")).toBeTruthy());
    // The filter's counts follow.
    await waitFor(() =>
      expect(screen.getByRole("option", { name: "Lost and found (1 to handle)" })).toBeTruthy(),
    );
    expect(screen.getByRole("option", { name: "Contact" })).toBeTruthy();
  });

  it("says so when there is no form, no submission, or nothing left to handle", async () => {
    forms = [];
    inTrash = [];
    rows = [];
    const none = open();
    expect(await screen.findByText("No forms yet.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "New form" }).getAttribute("href")).toMatch(
      /\/forms\/new$/,
    );
    expect(lists()).toHaveLength(0);
    none.unmount();

    forms = [contact];
    const empty = open();
    expect(await screen.findByText("No submissions yet.")).toBeTruthy();
    empty.unmount();

    rows = [submission("c", "f1", { handledAt: "2027-01-03T10:00:00Z" })];
    open();
    expect(await screen.findByText("All handled.")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "See the handled ones" }));
    await waitFor(() => expect(names()).toEqual(["Person c"]));
    expect(address.href).toContain("status=done");
  });

  it("lets a role without forms:write read, and refuses one without forms:read", async () => {
    const reader = renderInApp(<FormsInboxScreen />, {
      role: "viewer",
      permissions: ["content:read", "forms:read"],
      router: true,
    });
    expect(await screen.findByText(/can read submissions but not mark/)).toBeTruthy();
    await screen.findByRole("list", { name: "Submissions" });
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    reader.unmount();
    api.calls.length = 0;
    renderInApp(<FormsInboxScreen />, { role: "viewer", router: true });
    expect(await screen.findByText("Your role cannot read submissions.")).toBeTruthy();
    expect(api.calls).toHaveLength(0);
  });
});

const ED = `/o/${org.slug}/e/${event.slug}/ed/${edition.id}`;

/** The inbox in the shell, at its address or at another of the edition. */
function inShell(path: string, role = "owner") {
  api.on("GET", "/api/auth/organization/list", [org]);
  api.on("GET", "/api/auth/organization/list-user-invitations", []);
  api.on("GET", "/v1/events", { items: [event], nextCursor: null });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRootRoute();
  const any = createRoute({
    getParentRoute: () => root,
    path: "$",
    component: function Page() {
      const at = any.useParams()._splat ?? "";
      return <Shell>{at.endsWith("/forms/inbox") ? <FormsInboxScreen /> : null}</Shell>;
    },
  });
  const router = createRouter({
    routeTree: root.addChildren([any]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  const member = {
    id: "m1",
    organizationId: org.id,
    userId: "u1",
    role,
    createdAt: "2027-01-01T00:00:00Z",
    user: { id: "u1", email: "a@b.test", name: "a" },
  };
  render(
    <I18nProvider locale="en">
      <TranslatedUiStrings>
        <QueryClientProvider client={qc}>
          <Toaster>
            <TooltipProvider>
              <OrgProvider
                org={org}
                member={member}
                me={meFor(role)}
                session={{
                  user: member.user,
                  session: { id: "s", activeOrganizationId: org.id, expiresAt: "" },
                }}
              >
                <EventProvider value={eventCtx}>
                  <RouterProvider router={router} />
                </EventProvider>
              </OrgProvider>
            </TooltipProvider>
          </Toaster>
        </QueryClientProvider>
      </TranslatedUiStrings>
    </I18nProvider>,
  );
  return router;
}

const countsCalls = () => api.calls.filter((c) => c.path === "/v1/form-submissions/counts");

describe("the forms' section of the sidebar", () => {
  beforeEach(() => {
    wide();
    setSidebarCollapsed(false, { remember: false });
  });

  it("counts what waits on the inbox's entry, and follows what is marked", async () => {
    inShell(`${ED}/forms/inbox`);
    const nav = await screen.findByRole("navigation", { name: "Main navigation" });
    await waitFor(() => expect(screen.getByTestId("nav-waiting")).toBeTruthy());
    expect(screen.getByTestId("rail-waiting").textContent).toBe("3");
    const entry = await within(nav).findByRole("link", { name: "Inbox 3 submissions to handle" });
    expect(entry.getAttribute("aria-current")).toBe("page");
    expect(within(entry).getByTestId("nav-waiting").textContent).toContain("3");
    // Inbox comes first, above the forms.
    expect(
      within(nav)
        .getAllByRole("link")
        .map((a) => a.textContent),
    ).toEqual([expect.stringMatching(/^Inbox/), "Forms"]);
    // While something waits the section opens on the inbox.
    const sections = screen.getByRole("navigation", { name: "Sections" });
    expect(within(sections).getByRole("link", { name: "Forms" }).getAttribute("href")).toBe(
      `${ED}/forms/inbox`,
    );

    await userEvent.click(await screen.findByRole("button", { name: /Person a/ }));
    const detail = await screen.findByTestId("submission-detail");
    await userEvent.click(within(detail).getByRole("button", { name: "Mark as handled" }));
    await within(nav).findByRole("link", { name: "Inbox 2 submissions to handle" });

    // Nothing left: no number, and the section opens on the forms.
    const bar = screen.getByTestId("submissions-bar");
    await userEvent.click(within(bar).getByRole("checkbox", { name: /Select every submission/ }));
    await userEvent.click(within(bar).getByRole("button", { name: "Mark as handled" }));
    await within(nav).findByRole("link", { name: "Inbox" });
    expect(screen.queryByTestId("nav-waiting")).toBeNull();
    expect(screen.queryByTestId("rail-waiting")).toBeNull();
    expect(within(sections).getByRole("link", { name: "Forms" }).getAttribute("href")).toBe(
      `${ED}/forms`,
    );
  });

  it("marks the forms' section from another one while submissions wait", async () => {
    inShell(`${ED}/collections`);
    const sections = await screen.findByRole("navigation", { name: "Sections" });
    await screen.findByRole("link", { name: "Custom collections" });
    const forms = within(sections).getByRole("link", { name: "Forms" });
    await waitFor(() => expect(within(forms).getByTestId("rail-waiting")).toBeTruthy());
    expect(forms.getAttribute("href")).toBe(`${ED}/forms/inbox`);
    expect(document.getElementById(forms.getAttribute("aria-describedby") ?? "")?.textContent).toBe(
      "3 submissions to handle",
    );
  });

  it("shows no inbox and asks nothing for a role that reads no submissions", async () => {
    inShell(`${ED}/forms`, "viewer");
    const nav = await screen.findByRole("navigation", { name: "Main navigation" });
    expect(await within(nav).findByRole("link", { name: "Forms" })).toBeTruthy();
    expect(within(nav).queryByRole("link", { name: /Inbox/ })).toBeNull();
    expect(countsCalls()).toHaveLength(0);
  });
});
