/**
 * The page editor's layout at laptop widths: which arrangement of the panes a width gets (the same
 * as the app's screens editor), the device the preview shows by default in a pane that wide, the
 * order of the panes, and the folded panes remembered per user in this browser (and forgotten
 * quietly when storage refuses).
 */
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PageEditorScreen, readPanes } from "../../../src/site/editor/page-editor.tsx";
import { paneLayout, THREE_PANES_FROM } from "../../../src/editor/panes.tsx";
import { fitDevice } from "../../../src/editor/state.tsx";
import { block, FakeDraftApi, fakeDraft, renderSiteScreen } from "../fakes.tsx";

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("the page editor's layout", () => {
  it("lays the panes out by the editor's width", () => {
    expect(paneLayout(null)).toBe("three");
    // A 1024 px window with the section navigation open: the editor is 640 px wide.
    expect(paneLayout(640)).toBe("tabs");
    // The same window with the navigation collapsed (the rail alone): 888 px, three panes.
    expect(paneLayout(888)).toBe("three");
    expect(paneLayout(THREE_PANES_FROM)).toBe("three");
    expect(paneLayout(THREE_PANES_FROM - 1)).toBe("tabs");
    // 1280 and 1440 px windows, navigation open.
    expect(paneLayout(896)).toBe("three");
    expect(paneLayout(1056)).toBe("three");
  });

  it("puts the blocks first, the preview in the middle and the inspector last", async () => {
    const { store } = await fakeDraft(
      new FakeDraftApi({ pages: [{ id: "home", blocks: [block("hero", {})] }] }),
    );
    renderSiteScreen(<PageEditorScreen pageId="home" />, { store, role: "editor" });
    const outline = await screen.findByRole("region", { name: "Blocks of the page" });
    const preview = screen.getByRole("region", { name: "Preview" });
    const inspector = screen.getByRole("region", { name: "Selected block" });
    const follows = (a: Element, b: Element) =>
      !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(outline, preview)).toBe(true);
    expect(follows(preview, inspector)).toBe(true);
    // Each side pane folds by itself.
    expect(screen.getByRole("button", { name: "Hide the blocks" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Hide the inspector" }));
    expect(screen.queryByRole("region", { name: "Selected block" })).toBeNull();
    expect(screen.getByRole("button", { name: "Show the inspector" })).toBeTruthy();
  });

  it("shows the widest device the preview pane keeps legible", () => {
    expect(fitDevice(0)).toBe("desktop");
    // Beside the two side panes, the navigation collapsed, a 1440 px window leaves about 750 px.
    expect(fitDevice(750)).toBe("desktop");
    // With the navigation open it leaves about 500 px, a 1280 px window about 350.
    expect(fitDevice(500)).toBe("tablet");
    expect(fitDevice(350)).toBe("tablet");
    expect(fitDevice(300)).toBe("phone");
    expect(fitDevice(120)).toBe("phone");
  });

  it("remembers the folded panes per user, and opens both when storage refuses", async () => {
    const { store } = await fakeDraft(
      new FakeDraftApi({ pages: [{ id: "home", blocks: [block("hero", {})] }] }),
    );
    renderSiteScreen(<PageEditorScreen pageId="home" />, { store, role: "editor" });
    expect(await screen.findByRole("region", { name: "Blocks of the page" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Hide the blocks" }));
    expect(screen.queryByRole("region", { name: "Blocks of the page" })).toBeNull();
    expect(screen.getByRole("button", { name: "Show the blocks" })).toBeTruthy();
    const key = Object.keys(localStorage).find((k) => k.startsWith("odeon.siteEditor.panes."));
    expect(key).toBeTruthy();
    const userId = key!.slice("odeon.siteEditor.panes.".length);
    expect(readPanes(userId)).toEqual({ outline: false, inspector: true });
    expect(readPanes("someone-else")).toEqual({ outline: true, inspector: true });

    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    expect(readPanes(userId)).toEqual({ outline: true, inspector: true });
  });
});
