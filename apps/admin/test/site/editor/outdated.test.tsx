/**
 * "Outdated" marks: a translatable field whose source changed since it
 * was translated, as the translation view's units say, in the page editor's inspector and on the
 * site settings screen; one request per document and locale, read again after a save.
 */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { PageEditorScreen } from "../../../src/site/editor/page-editor.tsx";
import { SiteSettingsScreen } from "../../../src/site/settings/settings.tsx";
import { act, block, FakeDraftApi, fakeDraft, renderSiteScreen } from "../fakes.tsx";

const SITE_ID = "51e00000-0000-4000-8000-000000000001";
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Answers the translation view's units: `outdated` for each document, by its id. */
function serveUnits(outdated: Record<string, string[]>) {
  const calls: URL[] = [];
  globalThis.fetch = (async (input: string | URL) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/translations/units")) calls.push(url);
    const entity = url.searchParams.get("entity") ?? "";
    const items = (outdated[entity] ?? []).map((field, i) => ({
      id: `u${i}`,
      entityType: url.searchParams.get("entityType"),
      entityId: entity,
      field,
      locale: url.searchParams.get("locale"),
      state: "outdated",
    }));
    return new Response(JSON.stringify({ items, nextCursor: null }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return calls;
}

describe("outdated translations", () => {
  it("marks an outdated field of a block in the inspector, with a link to the translation view", async () => {
    const calls = serveUnits({ home: ["blocks:hero:heading", "blocks:other:heading"] });
    const { store } = await fakeDraft(
      new FakeDraftApi({
        pages: [
          {
            id: "home",
            blocks: [
              block("hero", {
                heading: { en: "Hello", fr: "Bonjour" },
                eyebrow: { en: "New", fr: "Nouveau" },
              }),
            ],
          },
        ],
      }),
    );
    renderSiteScreen(<PageEditorScreen pageId="home" />, { store });
    await userEvent.click(await screen.findByRole("treeitem", { name: /Hero/ }));
    // Nothing is outdated in the source language, and nothing is asked for.
    expect(document.querySelector("[data-outdated]")).toBeNull();
    await userEvent.selectOptions(await screen.findByRole("combobox", { name: "Language" }), "fr");

    const mark = await screen.findByRole("link", { name: /^Outdated\./ });
    expect(mark.getAttribute("data-outdated")).toBe("heading");
    expect(mark.getAttribute("href")).toMatch(/\/translations\?entity=home&locale=fr$/);
    const heading = document.querySelector('[data-field="heading"]') as HTMLElement;
    expect(within(heading).getByRole("link", { name: /^Outdated\./ })).toBe(mark);
    expect(document.querySelectorAll("[data-outdated]")).toHaveLength(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.searchParams.get("state")).toBe("outdated");
    expect(calls[0]!.searchParams.get("entityType")).toBe("page");

    // The other block of the same page uses the request already made.
    await userEvent.click(screen.getByRole("button", { name: /Page settings/ }));
    await screen.findByRole("textbox", { name: /Title/ });
    expect(calls).toHaveLength(1);
  });

  it("reads the marks again after a save", async () => {
    const outdated: Record<string, string[]> = { home: ["blocks:hero:heading"] };
    const calls = serveUnits(outdated);
    const { store } = await fakeDraft(
      new FakeDraftApi({
        pages: [{ id: "home", blocks: [block("hero", { heading: { en: "Hello", fr: "Salut" } })] }],
      }),
    );
    renderSiteScreen(<PageEditorScreen pageId="home" />, { store });
    await userEvent.click(await screen.findByRole("treeitem", { name: /Hero/ }));
    await userEvent.selectOptions(await screen.findByRole("combobox", { name: "Language" }), "fr");
    await screen.findByRole("link", { name: /^Outdated\./ });

    // The translator rewrites it; the server now counts it current.
    outdated.home = [];
    const input = screen.getByRole("textbox", { name: /Heading/ });
    await userEvent.type(input, "!");
    await act(() => store.flush());
    await waitFor(() => expect(calls.length).toBeGreaterThan(1));
    await waitFor(() => expect(screen.queryByRole("link", { name: /^Outdated\./ })).toBeNull());
  });

  it("marks the site's outdated texts on the settings screen", async () => {
    serveUnits({ [SITE_ID]: ["seoTitle"] });
    const { store } = await fakeDraft(
      new FakeDraftApi({
        site: {
          id: SITE_ID,
          title: { en: "Fest", fr: "Fest" },
          seoTitle: { en: "The fest", fr: "Le fest" },
        },
        pages: [{ id: "home" }],
      }),
    );
    renderSiteScreen(<SiteSettingsScreen />, { store });
    await userEvent.click(await screen.findByRole("radio", { name: /French/ }));
    const mark = await screen.findByRole("link", { name: /^Outdated\./ });
    expect(mark.getAttribute("data-outdated")).toBe("seoTitle");
    expect(mark.getAttribute("href")).toContain(`entity=${SITE_ID}`);
  });
});
