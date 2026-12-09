/**
 * Redirects: rules checked with the renderer's helpers before they reach the draft, the box that
 * tests a path, and a pasted list.
 */
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { answerFor, mergePasted, parsePasted } from "../../../src/site/settings/redirect-rules.ts";
import { RedirectsScreen } from "../../../src/site/settings/redirects.tsx";
import { FakeDraftApi, fakeDraft, renderSiteScreen } from "../fakes.tsx";

const api = (redirects: { from: string; to: string }[] = []) =>
  new FakeDraftApi({
    site: {
      theme: { colors: {}, fonts: {}, motion: "full" },
      design: { id: "default", settings: {} },
      navigation: [],
      footer: { links: [] },
      redirects,
      detailPages: {},
    },
    pages: [{ id: "p1", title: { en: "Tickets" }, slug: { en: "tickets", fr: "billets" } }],
  });

const rules = (store: { site(): unknown }) =>
  (store.site() as { redirects: { from: string; to: string }[] }).redirects;

describe("the redirects tab", () => {
  it("adds a rule as the site reads it, and refuses a duplicate with the reason", async () => {
    const { store } = await fakeDraft(api());
    renderSiteScreen(<RedirectsScreen />, { store });
    const from = await screen.findByRole("textbox", { name: "Old path" });
    const to = screen.getByRole("textbox", { name: "New address" });
    await userEvent.type(from, "https://old.example.org/blog*");
    await userEvent.type(to, "/news/*");
    await userEvent.click(screen.getByRole("button", { name: "Add the rule" }));
    expect(rules(store)).toEqual([{ from: "/blog/*", to: "/news/*" }]);
    expect((from as HTMLInputElement).value).toBe("");

    await userEvent.type(from, "/BLOG/*");
    await userEvent.type(to, "/elsewhere");
    await userEvent.click(screen.getByRole("button", { name: "Add the rule" }));
    expect(screen.getByRole("alert").textContent).toBe(
      "Another rule already starts from this path.",
    );
    expect(rules(store)).toHaveLength(1);
  });

  it("tests a path: a page wins, then the rules", async () => {
    const { store } = await fakeDraft(api([{ from: "/blog/*", to: "/news/*" }]));
    renderSiteScreen(<RedirectsScreen />, { store });
    const box = await screen.findByRole("textbox", { name: "Path" });
    const result = screen.getByTestId("redirect-test-result");
    await userEvent.type(box, "/fr/blog/2019/hello");
    expect(result.textContent).toBe("The rule for /blog/* sends visitors to /news/2019/hello");
    await userEvent.clear(box);
    await userEvent.type(box, "/fr/billets");
    expect(result.textContent).toBe("The page “Tickets” answers this path, so no rule applies.");
    await userEvent.clear(box);
    await userEvent.type(box, "/nowhere");
    expect(result.textContent).toBe("No page and no rule: visitors get “page not found”.");
  });

  it("edits and removes a rule", async () => {
    const { store } = await fakeDraft(api([{ from: "/a", to: "/b" }]));
    renderSiteScreen(<RedirectsScreen />, { store });
    await userEvent.click(await screen.findByRole("button", { name: "Edit the rule for /a" }));
    const row = screen.getByRole("button", { name: "Save" }).closest("form")!;
    const to = within(row).getByRole("textbox", { name: "New address" });
    await userEvent.clear(to);
    await userEvent.type(to, "/a");
    await userEvent.click(within(row).getByRole("button", { name: "Save" }));
    expect(within(row).getByRole("alert").textContent).toBe(
      "The rule sends visitors to the address they came from.",
    );
    await userEvent.clear(to);
    await userEvent.type(to, "/c");
    await userEvent.click(within(row).getByRole("button", { name: "Save" }));
    expect(rules(store)).toEqual([{ from: "/a", to: "/c" }]);
    await userEvent.click(screen.getByRole("button", { name: "Remove the rule for /a" }));
    expect(rules(store)).toEqual([]);
  });

  it("adds a pasted list, leaving out the lines it cannot use", async () => {
    const { store } = await fakeDraft(api([{ from: "/old", to: "/new" }]));
    renderSiteScreen(<RedirectsScreen />, { store });
    await userEvent.click(await screen.findByRole("button", { name: "Paste a list" }));
    await userEvent.type(
      screen.getByRole("textbox", { name: "Rules" }),
      "/one /two{Enter}nonsense{Enter}/old /x{Enter}/three -> https://example.org",
    );
    expect(screen.getByText("2 rules to add.")).toBeTruthy();
    expect(screen.getByText(/Line 2: Not an old path and a new address/)).toBeTruthy();
    expect(screen.getByText(/Line 3: Another rule already starts from this path/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Add 2 rules" }));
    expect(rules(store)).toEqual([
      { from: "/old", to: "/new" },
      { from: "/one", to: "/two" },
      { from: "/three", to: "https://example.org" },
    ]);
  });

  it("is read-only for a viewer", async () => {
    const { store } = await fakeDraft(api([{ from: "/a", to: "/b" }]));
    renderSiteScreen(<RedirectsScreen />, { store, role: "viewer" });
    expect(await screen.findByRole("button", { name: "Remove the rule for /a" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(screen.queryByRole("textbox", { name: "Old path" })).toBeNull();
  });
});

describe("redirect rules", () => {
  it("read pasted lines from spreadsheets and old servers", () => {
    expect(parsePasted("Redirect 301 /a /b\n/c\t/d\n# note\n\n/e, /f").map((l) => l.rule)).toEqual([
      { from: "/a", to: "/b" },
      { from: "/c", to: "/d" },
      { from: "/e", to: "/f" },
    ]);
  });

  it("drop a pasted rule that loops and keep the others", () => {
    const merged = mergePasted([{ from: "/a", to: "/b" }], parsePasted("/b /a\n/c /d"));
    expect(merged.next).toEqual([
      { from: "/a", to: "/b" },
      { from: "/c", to: "/d" },
    ]);
    expect(merged.skipped.map((s) => s.line)).toEqual([1]);
  });

  it("never redirect the home page", () => {
    expect(answerFor("/fr/", [], [], ["en", "fr"]).kind).toBe("home");
  });
});
