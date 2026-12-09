/**
 * What the site's top bar says and offers on every editing screen: the published state in one
 * mark, undo and redo of the document the screen edits (and none on a screen that edits no
 * document), and beside a page's title only what is true of that page.
 */
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { PageEditorScreen } from "../../../src/site/editor/page-editor.tsx";
import { PagesScreen } from "../../../src/site/editor/pages.tsx";
import { NavigationScreen } from "../../../src/site/settings/navigation.tsx";
import { PublishStatus, SiteHistory } from "../../../src/site/shell/header.tsx";
import { renderInApp } from "../../render.tsx";
import { block, FakeDraftApi, fakeDraft, renderSiteScreen } from "../fakes.tsx";

describe("the published state", () => {
  const text = () => screen.getByTestId("publish-status").textContent;

  it("is one mark: never published, or the version and whether the draft differs", () => {
    const { unmount } = renderInApp(<PublishStatus live={null} unchanged={false} />);
    expect(text()).toBe("Not published yet");
    unmount();
    const changed = renderInApp(<PublishStatus live={3} unchanged={false} />);
    expect(text()).toBe("Version 3 · changes not published");
    changed.unmount();
    const same = renderInApp(<PublishStatus live={3} unchanged />);
    expect(text()).toBe("Version 3 · up to date");
    same.unmount();
    // Before the comparison with the live version is known, only the version.
    renderInApp(<PublishStatus live={3} unchanged={undefined} />);
    expect(text()).toBe("Version 3");
  });
});

describe("undo and redo in the site header", () => {
  it("work on the page being edited, disabled when there is nothing to undo", async () => {
    const { store } = await fakeDraft(
      new FakeDraftApi({ pages: [{ id: "home", blocks: [block("a"), block("b")] }] }),
    );
    renderSiteScreen(
      <>
        <SiteHistory />
        <PageEditorScreen pageId="home" />
      </>,
      { store },
    );
    const undo = await screen.findByRole("button", { name: "Undo" });
    const redo = screen.getByRole("button", { name: "Redo" });
    expect(undo).toHaveProperty("disabled", true);
    expect(redo).toHaveProperty("disabled", true);
    const ids = () => store.page("home")!.blocks!.map((b) => b.id);
    (await screen.findAllByRole("treeitem"))[0]!.focus();
    await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");
    expect(ids()).toEqual(["b", "a"]);
    expect(undo).toHaveProperty("disabled", false);
    await userEvent.click(undo);
    expect(ids()).toEqual(["a", "b"]);
    expect(redo).toHaveProperty("disabled", false);
    await userEvent.click(redo);
    expect(ids()).toEqual(["b", "a"]);
  });

  it("work on the site document on the navigation screen, and are not shown to a viewer", async () => {
    const { store } = await fakeDraft(
      new FakeDraftApi({ site: { homePageId: "home" }, pages: [{ id: "home" }] }),
    );
    const editor = renderSiteScreen(
      <>
        <SiteHistory />
        <NavigationScreen />
      </>,
      { store },
    );
    expect(await screen.findByRole("button", { name: "Undo" })).toHaveProperty("disabled", true);
    // One pair of buttons: the screen has none of its own.
    expect(screen.getAllByRole("button", { name: "Undo" })).toHaveLength(1);
    editor.unmount();
    renderSiteScreen(
      <>
        <SiteHistory />
        <NavigationScreen />
      </>,
      { store, role: "viewer" },
    );
    await screen.findByRole("heading", { name: "Navigation" });
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("are absent from a screen that edits no document", async () => {
    const { store } = await fakeDraft(new FakeDraftApi({ pages: [{ id: "home" }] }));
    renderSiteScreen(
      <>
        <SiteHistory />
        <PagesScreen />
      </>,
      { store },
    );
    await screen.findAllByRole("listitem");
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });
});

describe("beside the page's title", () => {
  it("marks the home page with an icon and says nothing else of a page in the next publish", async () => {
    const { store } = await fakeDraft(
      new FakeDraftApi({
        site: { homePageId: "home" },
        pages: [{ id: "home", title: { en: "Welcome" } }],
      }),
    );
    renderSiteScreen(<PageEditorScreen pageId="home" />, { store });
    const heading = await screen.findByRole("heading", { name: /Welcome/, level: 2 });
    expect(within(heading).getByRole("img", { name: "Home page" })).toBeTruthy();
    expect(screen.queryByTestId("page-not-in-next")).toBeNull();
  });

  it("says a page is left out of the next publish, in the page list's words", async () => {
    const { store } = await fakeDraft(
      new FakeDraftApi({
        site: { homePageId: "home" },
        pages: [{ id: "home" }, { id: "about", title: { en: "About" }, status: "draft" }],
      }),
    );
    renderSiteScreen(<PageEditorScreen pageId="about" />, { store });
    const heading = await screen.findByRole("heading", { name: "About", level: 2 });
    expect(within(heading).queryByRole("img")).toBeNull();
    expect(screen.getByTestId("page-not-in-next").textContent).toBe("Not in the next publish");
    // Turning the switch on takes the mark away.
    await userEvent.click(screen.getByRole("switch", { name: /Part of the next publish/ }));
    expect(screen.queryByTestId("page-not-in-next")).toBeNull();
  });
});
