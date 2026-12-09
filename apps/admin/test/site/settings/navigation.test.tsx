/**
 * The navigation screen: a page added to the menu reaches the draft and the preview, items reorder
 * by the move buttons and by keyboard on the handle, sub-menus hold links, a link to a draft page
 * says so, and a translator edits labels outside the default locale only.
 */
import type { NavItem } from "@openodeon/schema";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { NavigationScreen } from "../../../src/site/settings/navigation.tsx";
import { frameReady } from "./helpers.tsx";
import { act, FakeDraftApi, fakeDraft, fakeEngine, renderSiteScreen } from "../fakes.tsx";

const page = (id: string, title: string, status = "published") => ({
  id,
  title: { en: title },
  slug: { en: id },
  status,
});

function siteWith(navigation: NavItem[] = []) {
  return new FakeDraftApi({
    site: {
      homePageId: "home",
      theme: { colors: {}, fonts: {}, motion: "full" },
      design: { id: "default", settings: {} },
      navigation,
      footer: { links: [] },
      redirects: [],
      detailPages: {},
    },
    pages: [page("home", "Home"), page(LINEUP, "Line-up"), page(INFOS, "Infos", "draft")],
  });
}

const LINEUP = "10000000-0000-4000-8000-000000000001";
const INFOS = "10000000-0000-4000-8000-000000000002";

const nav = (store: { site(): unknown }) => (store.site() as { navigation: NavItem[] }).navigation;

describe("the navigation screen", () => {
  it("adds a page to the menu: the draft, the preview and the save follow", async () => {
    const { api, store } = await fakeDraft(siteWith());
    const engine = fakeEngine();
    renderSiteScreen(<NavigationScreen />, { store, engine });
    await frameReady();
    await userEvent.click(await screen.findByRole("button", { name: "Add a link" }));
    // The picker opens on the pages, the draft one marked.
    const dialog = await screen.findByRole("dialog", { name: "Add a link" });
    expect(within(dialog).getByRole("option", { name: /Infos/ }).textContent).toContain(
      "Not in the next publish",
    );
    await userEvent.click(within(dialog).getByRole("option", { name: /Line-up/ }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(nav(store)).toEqual([
      { id: expect.any(String), link: { kind: "page", pageId: LINEUP }, children: [] },
    ]);
    await waitFor(() =>
      expect(
        (engine.renders.at(-1)?.docs.site.navigation as NavItem[] | undefined)?.length ?? 0,
      ).toBe(1),
    );
    await act(() => store.flush());
    await waitFor(() => expect((api.site!.navigation as NavItem[]).length).toBe(1));
    expect(screen.getByRole("button", { name: "Edit Line-up" })).toBeTruthy();
  });

  it("notes a link to a draft page and reorders items", async () => {
    const { store } = await fakeDraft(
      siteWith([
        { id: "a", link: { kind: "page", pageId: LINEUP }, children: [] },
        { id: "b", link: { kind: "page", pageId: INFOS }, children: [] },
      ]),
    );
    renderSiteScreen(<NavigationScreen />, { store });
    expect(
      await screen.findByText(
        "This page is not in the next publish: the link shows on the site once the page is published.",
      ),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Move up: Infos" }));
    expect(nav(store).map((i) => i.id)).toEqual(["b", "a"]);
    // dnd-kit's keyboard drag: Space picks the item up, an arrow moves it, Space drops it.
    const handle = screen.getByRole("button", { name: /Drag to reorder: Infos/ });
    handle.focus();
    await userEvent.keyboard("[Space]");
    await userEvent.keyboard("[ArrowDown]");
    await userEvent.keyboard("[Space]");
    await waitFor(() => expect(nav(store).map((i) => i.id)).toEqual(["a", "b"]));
  });

  it("builds a sub-menu: a label and links inside it", async () => {
    const { store } = await fakeDraft(siteWith());
    renderSiteScreen(<NavigationScreen />, { store });
    await userEvent.click(await screen.findByRole("button", { name: "Add a sub-menu" }));
    expect(
      screen.getByText("Empty sub-menu: it is hidden on the site until one of its links shows."),
    ).toBeTruthy();
    await userEvent.type(screen.getByRole("textbox", { name: "Label" }), "Festival");
    await userEvent.click(screen.getByRole("button", { name: "Add a link to the sub-menu" }));
    await userEvent.click(await screen.findByRole("option", { name: /Line-up/ }));
    const [group] = nav(store);
    expect(group!.label).toEqual({ en: "Festival" });
    expect(group!.link).toBeUndefined();
    expect(group!.children).toEqual([
      { id: expect.any(String), link: { kind: "page", pageId: LINEUP } },
    ]);
    expect(screen.queryByText(/Empty sub-menu/)).toBeNull();
  });

  it("lets a translator edit labels in another locale, and nothing else", async () => {
    const { store } = await fakeDraft(
      siteWith([
        {
          id: "a",
          label: { en: "Programme" },
          link: { kind: "page", pageId: LINEUP },
          children: [],
        },
      ]),
    );
    renderSiteScreen(<NavigationScreen />, { store, role: "translator" });
    expect(
      (await screen.findByRole("button", { name: "Add a link" })).hasAttribute("disabled"),
    ).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Edit Programme" }));
    // The item's label, then the link's own label (the link widget's).
    const label = () => screen.getAllByRole("textbox", { name: "Label" })[0]!;
    const linkLabel = () => screen.getAllByRole("textbox", { name: "Label" })[1]!;
    // A translator arrives in French; English, the source, is read-only.
    const switcher = screen.getByRole("radiogroup", { name: "Edit in" });
    expect(
      within(switcher)
        .getByRole("radio", { name: /French/ })
        .getAttribute("aria-checked"),
    ).toBe("true");
    await userEvent.click(within(switcher).getByRole("radio", { name: /English/ }));
    expect(label()).toHaveProperty("disabled", true);
    expect(linkLabel()).toHaveProperty("disabled", true);
    await userEvent.click(within(switcher).getByRole("radio", { name: /French/ }));
    expect(label()).toHaveProperty("disabled", false);
    expect(screen.getAllByText("Programme").length).toBeGreaterThan(1);
    await userEvent.type(label(), "Programmation");
    expect(nav(store)[0]!.label).toEqual({ en: "Programme", fr: "Programmation" });
    // The link's label too, and not where it leads.
    expect(linkLabel()).toHaveProperty("disabled", false);
    await userEvent.type(linkLabel(), "Voir");
    expect(nav(store)[0]!.link).toEqual({ kind: "page", pageId: LINEUP, label: { fr: "Voir" } });
    expect(screen.getByRole("button", { name: /Line-up.*Page/ })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: /Remove/ })).toHaveProperty("disabled", true);
  });
});
