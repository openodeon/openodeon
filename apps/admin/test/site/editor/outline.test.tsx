/**
 * The outline's commands: each is one `page_blocks` operation and one undo entry, by keyboard,
 * from the toolbar and from the row menu; focus stays on the block and the move is announced.
 */
import type { StoredBlock } from "@openodeon/schema";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { pageKey } from "../../../src/site/draft/edits.ts";
import { PageEditorScreen } from "../../../src/site/editor/page-editor.tsx";
import { block, FakeDraftApi, fakeDraft, renderSiteScreen } from "../fakes.tsx";

const section = (id: string, children: StoredBlock[] = []): StoredBlock => ({
  id,
  type: "section@1",
  props: {},
  ...(children.length ? { children } : {}),
});

async function editor(blocks: StoredBlock[], role = "editor") {
  const { api, store } = await fakeDraft(new FakeDraftApi({ pages: [{ id: "home", blocks }] }));
  renderSiteScreen(<PageEditorScreen pageId="home" />, { store, role });
  await screen.findByRole("tree");
  const shape = () =>
    store
      .page("home")!
      .blocks!.map((b) =>
        b.children?.length ? `${b.id}[${b.children.map((c) => c.id).join(",")}]` : b.id,
      );
  const row = (id: string) => document.querySelector<HTMLElement>(`[data-block-row="${id}"]`)!;
  return { api, store, shape, row, key: pageKey("home") };
}

const status = () =>
  screen
    .getAllByRole("status")
    .map((s) => s.textContent)
    .join(" ");

describe("the outline", () => {
  it("is a tree with one tab stop that the arrows move through", async () => {
    const { row } = await editor([block("a"), section("s", [block("c")]), block("b")]);
    const items = screen.getAllByRole("treeitem");
    expect(items.map((i) => i.getAttribute("tabindex"))).toEqual(["0", "-1", "-1", "-1"]);
    expect(row("c").getAttribute("aria-level")).toBe("2");
    expect(row("s").getAttribute("aria-expanded")).toBe("true");
    row("a").focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(row("s"));
    await userEvent.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(row("c"));
    await userEvent.keyboard("{ArrowLeft}");
    expect(document.activeElement).toBe(row("s"));
    await userEvent.keyboard("{ArrowLeft}");
    expect(row("s").getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector('[data-block-row="c"]')).toBeNull();
    await userEvent.keyboard("{End}");
    expect(document.activeElement).toBe(row("b"));
    // Enter selects and moves to the inspector's heading.
    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Hero" })),
    );
  });

  it("moves with Alt and the arrows, each move one undo entry", async () => {
    const { store, shape, row, key } = await editor([block("a"), block("b"), block("c")]);
    row("a").focus();
    await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");
    expect(shape()).toEqual(["b", "a", "c"]);
    await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");
    expect(shape()).toEqual(["b", "c", "a"]);
    expect(document.activeElement).toBe(row("a"));
    expect(status()).toMatch(/Hero moved: position 3 of 3/);
    await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");
    expect(status()).toMatch(/cannot move further/);
    store.undoLast(key);
    expect(shape()).toEqual(["b", "a", "c"]);
    store.undoLast(key);
    expect(shape()).toEqual(["a", "b", "c"]);
    expect(store.undo.canUndo(key)).toBe(false);
  });

  it("moves into the section above and out of it, one undo entry each", async () => {
    const { api, store, shape, row, key } = await editor([section("s", [block("c")]), block("a")]);
    row("a").focus();
    await userEvent.keyboard("{Alt>}{ArrowRight}{/Alt}");
    expect(shape()).toEqual(["s[c,a]"]);
    expect(status()).toMatch(/moved into Section/);
    expect(document.activeElement).toBe(row("a"));
    await userEvent.keyboard("{Alt>}{ArrowUp}{/Alt}");
    expect(shape()).toEqual(["s[a,c]"]);
    await userEvent.keyboard("{Alt>}{ArrowUp}{/Alt}");
    expect(shape()).toEqual(["a", "s[c]"]);
    row("c").focus();
    await userEvent.keyboard("{Alt>}{ArrowLeft}{/Alt}");
    expect(shape()).toEqual(["a", "s", "c"]);
    // A section never goes into a section.
    row("s").focus();
    await userEvent.keyboard("{Alt>}{ArrowRight}{/Alt}");
    expect(shape()).toEqual(["a", "s", "c"]);
    await store.flush();
    expect(api.sent.map((s) => s.edit.kind)).toEqual([
      "block.move",
      "block.move",
      "block.move",
      "block.move",
    ]);
    store.undoLast(key);
    expect(shape()).toEqual(["a", "s[c]"]);
  });

  it("duplicates with Mod+D and deletes with Delete, with an undo in the toast", async () => {
    const { store, shape, row, key } = await editor([
      block("a", { heading: { en: "Hi" } }),
      block("b"),
    ]);
    row("a").focus();
    await userEvent.keyboard("{Control>}d{/Control}");
    const ids = shape();
    expect(ids).toHaveLength(3);
    expect(ids[0]).toBe("a");
    const copy = store.page("home")!.blocks![1]!;
    expect(copy.id).not.toBe("a");
    expect(copy.props.heading).toEqual({ en: "Hi" });
    expect(document.activeElement).toBe(row(copy.id));
    store.undoLast(key);
    expect(shape()).toEqual(["a", "b"]);

    row("a").focus();
    await userEvent.keyboard("{Delete}");
    expect(shape()).toEqual(["b"]);
    // Focus goes to the next row.
    expect(document.activeElement).toBe(row("b"));
    const toast = await screen.findByText("Hero deleted.", { selector: "li *" });
    await userEvent.click(within(toast.closest("li")!).getByRole("button", { name: "Undo" }));
    expect(shape()).toEqual(["a", "b"]);
  });

  it("offers the same commands in the toolbar, on the selected block", async () => {
    const { shape, key, store, row } = await editor([section("s"), block("a"), block("b")]);
    await userEvent.click(row("a"));
    const bar = screen.getByRole("toolbar", { name: "Block commands" });
    await userEvent.click(within(bar).getByRole("button", { name: "Move into section" }));
    expect(shape()).toEqual(["s[a]", "b"]);
    await userEvent.click(within(bar).getByRole("button", { name: "Move out of the section" }));
    expect(shape()).toEqual(["s", "a", "b"]);
    await userEvent.click(within(bar).getByRole("button", { name: "Move down" }));
    expect(shape()).toEqual(["s", "b", "a"]);
    await userEvent.click(within(bar).getByRole("button", { name: "Duplicate" }));
    expect(shape()).toHaveLength(4);
    await userEvent.click(within(bar).getByRole("button", { name: "Delete" }));
    expect(shape()).toHaveLength(3);
    for (let i = 0; i < 5; i++) store.undoLast(key);
    expect(shape()).toEqual(["s", "a", "b"]);
  });

  it("moves into a section from the row menu", async () => {
    const { shape, row } = await editor([section("s", [block("c")]), block("a")]);
    row("a").focus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    const menu = await screen.findByRole("menu");
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Move into section" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /^Section/ }));
    expect(shape()).toEqual(["s[c,a]"]);
  });

  it("marks hidden blocks in words", async () => {
    await editor([{ ...block("a"), moments: ["after"] }, block("b")]);
    expect(
      screen.getByRole("treeitem", { name: /Not shown at the moment previewed/ }),
    ).toBeTruthy();
  });

  it("says when a block limited to moments shows, in the preview menu's words", async () => {
    await editor([{ ...block("a"), moments: ["before", "during"] }, block("b")]);
    const row = screen.getAllByRole("treeitem")[0]!;
    expect(within(row).getByText("Before the edition")).toBeTruthy();
    expect(within(row).getByText("During the edition")).toBeTruthy();
    expect(within(row).queryByText(/^before/)).toBeNull();
  });

  it("shows neither commands nor drag handles to a viewer", async () => {
    await editor([block("a")], "viewer");
    expect(screen.queryByRole("toolbar", { name: "Block commands" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add a block" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });
});
