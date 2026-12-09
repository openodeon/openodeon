/**
 * The Results tab of a form: the line that leads to its submissions in the inbox, with and
 * without some waiting, the CSV download, and the summary of a period per type of question, its
 * links to the inbox and its empty state.
 */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ResultsTab } from "../../../src/audience/forms/results.tsx";
import { renderInApp } from "../../render.tsx";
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

const summary = (over: Record<string, unknown> = {}) => ({
  from: "2027-01-01",
  to: "2027-01-14",
  timeZone: "Europe/Paris",
  total: 4,
  open: 3,
  perDay: [
    { day: "2027-01-01", count: 0 },
    { day: "2027-01-02", count: 3 },
    { day: "2027-01-03", count: 1 },
  ],
  bySource: [
    { source: "web", count: 3 },
    { source: "app", count: 1 },
  ],
  byLocale: [
    { locale: "fr", count: 3 },
    { locale: "en", count: 1 },
  ],
  fields: [
    { key: "name", type: "text", answered: 4, latest: ["Ada", "Grace"] },
    { key: "email", type: "email", answered: 0, latest: [] },
    {
      key: "topic",
      type: "select",
      answered: 4,
      choices: [
        { value: "press", count: 3 },
        { value: "gone", count: 1 },
      ],
    },
    {
      key: "days",
      type: "multiselect",
      answered: 2,
      choices: [
        { value: "fri", count: 2 },
        { value: "sat", count: 1 },
      ],
    },
    { key: "hours", type: "number", answered: 3, number: { min: 2, max: 8, avg: 4.5 } },
    { key: "news", type: "checkbox", answered: 1, checked: { yes: 1, no: 3 } },
    { key: "message", type: "textarea", answered: 1, latest: ["Hello there"] },
  ],
  ...over,
});

let api: Served;
const counts = (open: number, total = 3) =>
  api.on("GET", "/v1/form-submissions/counts", {
    items: [{ formId: "f1", total, open, last7Days: 1, lastAt: null }],
  });

beforeEach(() => {
  api = serve();
  counts(0);
  api.on("GET", "/v1/forms/f1/summary", summary());
});

afterEach(() => vi.restoreAllMocks());

const render = (role = "editor", permissions?: Parameters<typeof renderInApp>[1]) =>
  renderInApp(<ResultsTab form={form} />, { role, router: "/?tab=results", ...permissions });

const INBOX = /\/forms\/inbox\?/;
/** What a link to the inbox asks of it. */
const asked = (a: HTMLElement) => {
  const href = a.getAttribute("href")!;
  expect(href).toMatch(INBOX);
  return Object.fromEntries(new URLSearchParams(href.split("?")[1]));
};

describe("the Results tab", () => {
  it("leads to what waits of this form in the inbox, with the number", async () => {
    counts(12, 40);
    render();
    const link = await screen.findByRole("link", { name: "12 to handle in the Inbox" });
    // The inbox opens on what waits: no status in the address.
    expect(asked(link)).toEqual({ form: "f1" });
    // The number alone is marked.
    expect(link.querySelector("[data-slot=badge]")!.textContent).toBe("12");
    // The summary, and nothing to choose a view with.
    expect(await screen.findByTestId("form-summary")).toBeTruthy();
    expect(screen.queryByRole("radiogroup", { name: "View" })).toBeNull();
    expect(screen.queryByTestId("form-inbox")).toBeNull();
    expect(api.calls.some((c) => c.path === "/v1/form-submissions")).toBe(false);
  });

  it("leads to the form's submissions in the inbox when none waits", async () => {
    render();
    const link = await screen.findByRole("link", {
      name: "See this form's submissions in the Inbox",
    });
    await waitFor(() =>
      expect(api.calls.some((c) => c.path === "/v1/form-submissions/counts")).toBe(true),
    );
    expect(asked(link)).toEqual({ form: "f1", status: "all" });
    expect(screen.queryByText(/to handle in the Inbox/)).toBeNull();
  });

  it("shows the same to a role that reads submissions and cannot mark them", async () => {
    counts(2);
    render("viewer", { permissions: ["content:read", "forms:read"] });
    expect(await screen.findByRole("link", { name: "2 to handle in the Inbox" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Download CSV" })).toBeTruthy();
  });

  it("downloads the CSV", async () => {
    api.on(
      "GET",
      "/v1/form-submissions/export",
      new Response("createdAt,locale,name\n", { headers: { "content-type": "text/csv" } }),
    );
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    render();
    expect(
      await screen.findByText(
        "Every submission of the form that is not deleted, whatever the period.",
      ),
    ).toBeTruthy();
    await userEvent.click(await screen.findByRole("button", { name: "Download CSV" }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(
      api.calls.find((c) => c.path === "/v1/form-submissions/export")!.search.get("form"),
    ).toBe("f1");
  });
});

describe("the summary", () => {
  it("shows the period's totals, the days and every question by its type", async () => {
    render();
    const view = await screen.findByTestId("form-summary");
    expect((await within(view).findByTestId("insight-form-total")).textContent).toBe("4");
    expect(within(view).getByTestId("insight-form-open").textContent).toBe("3");
    // The days in the edition's time zone; the last 14 by default.
    const call = api.calls.find((c) => c.path === "/v1/forms/f1/summary")!;
    expect(call.search.get("timeZone")).toBe("Europe/Paris");
    const days = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000;
    expect(days(call.search.get("to")!) - days(call.search.get("from")!)).toBe(13);
    // The chart, and its numbers as a table for who cannot see it.
    expect(within(view).getByRole("img", { name: /Submissions per day/ })).toBeTruthy();
    const table = within(view).getByTestId("form-summary-days");
    expect(within(table).getAllByRole("row")).toHaveLength(4);
    expect(within(table).getByRole("row", { name: /Jan 2, 2027 3/ })).toBeTruthy();

    const card = (key: string) => within(view).getByTestId(`form-summary-field-${key}`);
    // Questions in the form's order, by their label; a heading and a step are none.
    expect(
      within(view)
        .getAllByRole("heading", { level: 3 })
        .map((h) => h.textContent),
    ).toEqual([
      "Your name",
      "Topic",
      "Days",
      "Hours",
      "Newsletter",
      "Message",
      "Contact details",
      "Where they were sent from",
      "Languages",
    ]);
    // Text: the latest answers.
    expect(within(card("name")).getByText("4 of 4 answered")).toBeTruthy();
    expect(within(card("name")).getByText("Grace")).toBeTruthy();
    // An email address is counted in a card of its own kind, and none is listed.
    expect(within(view).queryByTestId("form-summary-field-email")).toBeNull();
    expect(within(view).getByTestId("form-summary-contact").textContent).toBe(
      "Contact detailsEmail0 of 4 answered",
    );
    // Choices: the option's label, its count and its share of who answered; a value the form no
    // longer offers as it was stored.
    expect(within(card("topic")).getByText("Press")).toBeTruthy();
    expect(within(card("topic")).getByText("3 (75%)")).toBeTruthy();
    expect(within(card("topic")).getByText("gone")).toBeTruthy();
    expect(within(card("days")).getByText("2 of 4 answered")).toBeTruthy();
    expect(within(card("days")).getByText("Friday")).toBeTruthy();
    expect(within(card("days")).getByText("2 (100%)")).toBeTruthy();
    expect(within(card("days")).getByText("1 (50%)")).toBeTruthy();
    // A number: lowest, average, highest.
    expect(within(card("hours")).getByText("Lowest").nextElementSibling!.textContent).toBe("2");
    expect(within(card("hours")).getByText("Average").nextElementSibling!.textContent).toBe("4.5");
    expect(within(card("hours")).getByText("Highest").nextElementSibling!.textContent).toBe("8");
    // A checkbox: yes and no.
    expect(within(card("news")).getByText("Yes")).toBeTruthy();
    expect(within(card("news")).getByText("1 (25%)")).toBeTruthy();
    expect(within(card("news")).getByText("3 (75%)")).toBeTruthy();
    // Sources and languages.
    expect(
      within(within(view).getByTestId("form-summary-sources")).getByText("The app"),
    ).toBeTruthy();
    expect(
      within(within(view).getByTestId("form-summary-languages")).getByText("French"),
    ).toBeTruthy();

    // Another period asks again.
    await userEvent.click(within(view).getByRole("radio", { name: "Last 30 days" }));
    await waitFor(() => {
      const last = api.calls.filter((c) => c.path === "/v1/forms/f1/summary").at(-1)!;
      expect(days(last.search.get("to")!) - days(last.search.get("from")!)).toBe(29);
    });
    // The text answers lead to the inbox: every submission of this form.
    for (const key of ["name", "message"])
      expect(asked(within(card(key)).getByRole("link", { name: "Read all in the Inbox" }))).toEqual(
        { form: "f1", status: "all" },
      );
  });

  it("says when the period has no submissions, and when the form has no question", async () => {
    api.on(
      "GET",
      "/v1/forms/f1/summary",
      summary({ total: 0, open: 0, bySource: [], byLocale: [], fields: [] }),
    );
    const first = render();
    expect(await screen.findByText("No submissions in this period.")).toBeTruthy();
    expect(asked(screen.getByRole("link", { name: "Open the Inbox" }))).toEqual({
      form: "f1",
      status: "all",
    });
    expect(screen.queryByText("Answers by question")).toBeNull();
    first.unmount();
    api.on("GET", "/v1/forms/f1/summary", summary({ fields: [] }));
    renderInApp(<ResultsTab form={{ ...form, fields: [] }} />, {
      role: "editor",
      router: "/?tab=results",
    });
    expect(await screen.findByText("The form has no question that takes an answer.")).toBeTruthy();
  });

  it("says when the summary cannot be read", async () => {
    api.on("GET", "/v1/forms/f1/summary", { status: 500, code: "internal" });
    render();
    expect(await screen.findByRole("button", { name: /Try again|Retry/ })).toBeTruthy();
  });
});
