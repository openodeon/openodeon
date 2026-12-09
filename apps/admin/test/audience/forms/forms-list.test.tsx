/**
 * The forms list: per form, how many submissions it holds, how many wait (a link to them in the
 * inbox, apart from the row's own link), how many came in the last 7 days and when the last one did, from the server's counts; nothing of it without
 * `forms:read`.
 */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { FormsScreen } from "../../../src/audience/forms/forms.tsx";
import { address, renderInApp } from "../../render.tsx";
import { serve, type Served } from "../../site/publish/serve.ts";

const form = (id: string, name: string) => ({
  id,
  eventId: "e",
  key: name.toLowerCase(),
  name,
  status: "published",
  schemaVersion: 1,
  fields: [],
  updatedAt: "2027-01-01T00:00:00Z",
  createdAt: "2027-01-01T00:00:00Z",
});

let api: Served;
beforeEach(() => {
  api = serve();
  api.on("GET", "/v1/forms", {
    items: [form("f1", "Contact"), form("f2", "Contest")],
    nextCursor: null,
  });
  api.on("GET", "/v1/form-submissions/counts", {
    items: [
      {
        formId: "f1",
        total: 1234,
        open: 3,
        last7Days: 12,
        lastAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
      },
      { formId: "f2", total: 0, open: 0, last7Days: 0, lastAt: null },
    ],
  });
});

describe("the forms list", () => {
  it("shows no counts to a role that writes content but reads no submissions", async () => {
    renderInApp(<FormsScreen />, {
      role: "viewer",
      permissions: ["content:read", "content:write"],
      router: true,
    });
    await screen.findByRole("link", { name: "Contact" });
    expect(screen.getByRole("link", { name: "New" })).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "Submissions" })).toBeNull();
    expect(screen.queryByRole("columnheader", { name: "Last submission" })).toBeNull();
    expect(screen.queryByTestId("form-counts")).toBeNull();
    expect(api.calls.some((c) => c.path === "/v1/form-submissions/counts")).toBe(false);
  });

  it("shows the server's counts of each form", async () => {
    renderInApp(<FormsScreen />, { role: "editor", router: true });
    const row = (await screen.findByRole("link", { name: "Contact" })).closest("tr")!;
    await waitFor(() => expect(within(row).getAllByText("1,234").length).toBeGreaterThan(0));
    expect(within(row).getAllByText("3 to handle").length).toBeGreaterThan(0);
    expect(within(row).getAllByText("+12 in the last 7 days").length).toBeGreaterThan(0);
    expect(within(row).getAllByText("2 days ago").length).toBeGreaterThan(0);
    // A form nothing was sent to: a zero, and nothing else.
    const empty = screen.getByRole("link", { name: "Contest" }).closest("tr")!;
    // The number in its column, and the same with its name for the line a phone shows.
    expect(within(empty).getAllByTestId("form-counts")[0]!.textContent).toBe("00 submissions");
    expect(within(row).getAllByText("1,234 submissions").length).toBeGreaterThan(0);
    expect(within(empty).queryByText(/to handle/)).toBeNull();
    expect(within(empty).queryByTestId("form-waiting")).toBeNull();
    // One call for the event, and no paging through the submissions themselves.
    const counts = api.calls.filter((c) => c.path === "/v1/form-submissions/counts");
    expect(counts).toHaveLength(1);
    expect(counts[0]!.search.get("event")).toBeTruthy();
    expect(api.calls.some((c) => c.path === "/v1/form-submissions")).toBe(false);
  });

  it("links what waits of a form to the inbox narrowed to it, beside the row's own link", async () => {
    renderInApp(<FormsScreen />, { role: "editor", router: true });
    const row = (await screen.findByRole("link", { name: "Contact" })).closest("tr")!;
    const badges = await within(row).findAllByRole("link", { name: "3 to handle" });
    // In its column, and on the line a phone shows instead of the columns.
    expect(badges).toHaveLength(2);
    for (const badge of badges) {
      // "To handle" is what the inbox shows without a status.
      expect(badge.getAttribute("href")).toMatch(/\/forms\/inbox\?form=f1$/);
      // A link of its own: inside no other link and no button, and reached by the Tab key.
      expect(badge.parentElement!.closest("a, button")).toBeNull();
      expect(badge.querySelector("a, button")).toBeNull();
      expect(badge.tabIndex).toBe(0);
    }
    // The row's own link still opens the form, and the total is text.
    expect(within(row).getByRole("link", { name: "Contact" }).getAttribute("href")).toMatch(
      /\/forms\/f1$/,
    );
    expect(within(row).getAllByText("1,234")[0]!.closest("a")).toBeNull();
    // A click on the badge is the link's, not the row's: the row opens nothing on its own.
    fireEvent.click(badges[0]!);
    await waitFor(() => expect(address.href).toMatch(/\/forms\/inbox\?form=f1$/));
  });

  it("asks for no counts and shows no column without forms:read", async () => {
    renderInApp(<FormsScreen />, { role: "viewer", router: true });
    await screen.findByRole("link", { name: "Contact" });
    expect(screen.queryByRole("columnheader", { name: "Submissions" })).toBeNull();
    expect(screen.queryByRole("columnheader", { name: "Last submission" })).toBeNull();
    expect(api.calls.some((c) => c.path.startsWith("/v1/form-submissions"))).toBe(false);
  });
});
