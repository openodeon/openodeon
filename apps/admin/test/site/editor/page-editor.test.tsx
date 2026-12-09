/**
 * The page editor through the site editor's internal API: select a block in the outline, edit its
 * heading with the generated form, see the preview render it and the draft save it; the content
 * locale; `?block=`; undo and redo from the toolbar and the keyboard.
 */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { PageEditorScreen } from "../../../src/site/editor/page-editor.tsx";
import { act, block, FakeDraftApi, fakeDraft, fakeEngine, renderSiteScreen } from "../fakes.tsx";

/** The frame says it is ready, as preview.js does. */
async function frameReady() {
  const frame = await screen.findByTitle("Preview of the page");
  const win = (frame as HTMLIFrameElement).contentWindow!;
  await act(async () => {
    window.dispatchEvent(
      new MessageEvent("message", { data: { type: "odeon:ready" }, source: win }),
    );
  });
}

describe("the page editor", () => {
  it("edits a heading: the preview renders each keystroke and the draft saves it", async () => {
    const { api, store } = await fakeDraft(
      new FakeDraftApi({
        pages: [{ id: "home", blocks: [block("hero", { heading: { en: "Hello" } })] }],
      }),
    );
    const engine = fakeEngine();
    renderSiteScreen(<PageEditorScreen pageId="home" />, { store, engine });

    const outline = await screen.findByRole("region", { name: "Blocks of the page" });
    await userEvent.click(within(outline).getByRole("treeitem", { name: /Hero/ }));
    const input = await screen.findByRole("textbox", { name: /Heading/ });
    expect(input).toHaveProperty("value", "Hello");

    await frameReady();
    await userEvent.clear(input);
    await userEvent.type(input, "Welcome");
    await waitFor(() => {
      const last = engine.renders.at(-1)!;
      expect(last.docs.pages[0]!.blocks![0]!.props.heading).toEqual({ en: "Welcome" });
    });
    await act(() => store.flush());
    await waitFor(() =>
      expect(api.pages.get("home")!.blocks![0]!.props.heading).toEqual({ en: "Welcome" }),
    );
  });

  it("edits the locale the preview shows, with the default locale's text as the source", async () => {
    const { store } = await fakeDraft(
      new FakeDraftApi({
        pages: [{ id: "home", blocks: [block("hero", { heading: { en: "Hello" } })] }],
      }),
    );
    renderSiteScreen(<PageEditorScreen pageId="home" />, { store });
    await userEvent.click(await screen.findByRole("treeitem", { name: /Hero/ }));
    await userEvent.selectOptions(await screen.findByRole("combobox", { name: "Language" }), "fr");
    const input = await screen.findByRole("textbox", { name: /Heading/ });
    expect(input).toHaveProperty("value", "");
    const row = input.closest("[data-field]") as HTMLElement;
    expect(within(row).getByText("To translate")).toBeTruthy();
    expect(within(row).getByText("Hello").getAttribute("lang")).toBe("en");
    // The outline counts what is left to translate.
    expect(screen.getByRole("treeitem", { name: /1 to translate/ })).toBeTruthy();
    await userEvent.type(input, "Bonjour");
    expect(store.page("home")!.blocks![0]!.props.heading).toEqual({ en: "Hello", fr: "Bonjour" });
    expect(within(row).queryByText("To translate")).toBeNull();
  });

  it("keeps a value that fails the block's schema in the form, out of the draft", async () => {
    const { store } = await fakeDraft(
      new FakeDraftApi({
        pages: [
          {
            id: "home",
            blocks: [block("v", { url: "https://vimeo.com/1" }, "video@1")],
          },
        ],
      }),
    );
    renderSiteScreen(<PageEditorScreen pageId="home" />, { store });
    await userEvent.click(await screen.findByRole("treeitem", { name: /Video/ }));
    const url = await screen.findByRole("textbox", { name: /address/i });
    await userEvent.clear(url);
    await userEvent.type(url, "not a url");
    expect(url).toHaveProperty("value", "not a url");
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(store.page("home")!.blocks![0]!.props.url).toBe("https://vimeo.com/1");
  });

  it("undoes and redoes with the keyboard", async () => {
    const { store } = await fakeDraft(
      new FakeDraftApi({
        pages: [{ id: "home", blocks: [block("a"), block("b")] }],
      }),
    );
    renderSiteScreen(<PageEditorScreen pageId="home" />, { store });
    await frameReady();
    const rowA = (await screen.findAllByRole("treeitem"))[0]!;
    rowA.focus();
    await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");
    const ids = () => store.page("home")!.blocks!.map((b) => b.id);
    expect(ids()).toEqual(["b", "a"]);
    // Outside a text field, Ctrl+Z is the editor's undo.
    screen.getAllByRole("treeitem")[0]!.focus();
    await userEvent.keyboard("{Control>}z{/Control}");
    expect(ids()).toEqual(["a", "b"]);
    await userEvent.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
    expect(ids()).toEqual(["b", "a"]);
  });

  it("shows the page settings when nothing is selected", async () => {
    const { store } = await fakeDraft(
      new FakeDraftApi({ pages: [{ id: "home", title: { en: "Home" } }] }),
    );
    renderSiteScreen(<PageEditorScreen pageId="home" />, { store });
    expect(await screen.findByRole("heading", { name: "Page settings" })).toBeTruthy();
    const title = screen.getByRole("textbox", { name: /Title/ });
    await userEvent.clear(title);
    await userEvent.type(title, "Welcome");
    expect(store.page("home")!.title).toEqual({ en: "Welcome" });
    await userEvent.click(screen.getByRole("switch", { name: /Part of the next publish/ }));
    expect(store.page("home")!.status).toBe("draft");
  });

  it("shows a slug the server refuses under the slug", async () => {
    const { api, store } = await fakeDraft(
      new FakeDraftApi({ pages: [{ id: "home", slug: { en: "home" } }] }),
    );
    renderSiteScreen(<PageEditorScreen pageId="home" />, { store });
    const slug = await screen.findByRole("textbox", { name: /URL/ });
    api.failWith = { status: 409, code: "slug_reserved" };
    await userEvent.clear(slug);
    await userEvent.type(slug, "healthz");
    await act(() => store.flush());
    const row = slug.closest("[data-field]") as HTMLElement;
    await waitFor(() => expect(within(row).getByRole("alert").textContent).toMatch(/Not saved/));
  });
});
