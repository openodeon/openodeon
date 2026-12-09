import { findBlock } from "@openodeon/document";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyMergePatch,
  composeMergePatch,
  diffMergePatch,
  inverseMergePatch,
} from "../../src/editor/edits.ts";
import { conflictsOf, type PageDoc } from "../../src/site/draft/edits.ts";
import { DraftStore, RETRY_MS, SAVE_DELAY_MS } from "../../src/site/draft/store.ts";
import { COALESCE_MS, UNDO_LIMIT } from "../../src/editor/undo.ts";
import { block, FakeDraftApi, settle } from "./fakes.tsx";

const heading = (store: DraftStore, id: string, blockId = "a") =>
  (findBlock(store.page(id)!.blocks ?? [], blockId)?.props.heading as Record<string, string>)?.en;

function setup(
  pages = [{ id: "home", blocks: [block("a", { heading: { en: "A" } }), block("b")] }],
) {
  const api = new FakeDraftApi({ pages });
  const store = new DraftStore({ api });
  return { api, store };
}

const typeHeading = (store: DraftStore, text: string, blockId = "a") =>
  store.apply({
    kind: "block.update",
    pageId: "home",
    blockId,
    patch: { props: { heading: { en: text } } },
  });

describe("merge patches", () => {
  it("applies, composes, inverts and diffs RFC 7386 patches", () => {
    const before = { heading: { en: "A", fr: "B" }, n: 1 };
    const patch = { heading: { en: "C", fr: null }, m: 2 };
    const after = applyMergePatch(before, patch);
    expect(after).toEqual({ heading: { en: "C" }, n: 1, m: 2 });
    expect(applyMergePatch(after, inverseMergePatch(before, patch))).toEqual(before);
    expect(diffMergePatch(before, after)).toEqual(patch);
    expect(composeMergePatch({ heading: { en: "x" } }, { heading: { fr: "y" } })).toEqual({
      heading: { en: "x", fr: "y" },
    });
  });

  it("tells which blocks a set of edits relies on that changed", () => {
    const old = { id: "p", position: 0, updatedAt: "1", blocks: [block("a"), block("b")] };
    const theirs = { ...old, updatedAt: "2", blocks: [block("a"), block("b", { x: 1 })] };
    const update = (blockId: string) =>
      ({ kind: "block.update", pageId: "p", blockId, patch: { props: { y: 1 } } }) as const;
    expect(conflictsOf([update("a")], old, theirs)).toEqual({ blocks: [], fields: [] });
    expect(conflictsOf([update("b")], old, theirs).blocks).toEqual(["b"]);
    const removed: PageDoc = { ...old, blocks: [block("b")] };
    expect(conflictsOf([update("a")], old, removed).blocks).toEqual(["a"]);
    const added = {
      kind: "block.add",
      pageId: "p",
      block: block("new"),
      parentId: null,
    } as const;
    expect(conflictsOf([added, update("new")], old, theirs)).toEqual({ blocks: [], fields: [] });
  });
});

describe("the draft store", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("shows an edit at once and saves it 600 ms after the last keystroke, merged", async () => {
    const { api, store } = setup();
    await store.load();
    const seen: (string | undefined)[] = [];
    store.subscribe(() => seen.push(heading(store, "home")));
    typeHeading(store, "B");
    typeHeading(store, "Bo");
    typeHeading(store, "Bon");
    expect(heading(store, "home")).toBe("Bon");
    expect(seen.at(-1)).toBe("Bon");
    expect(store.save().status).toBe("pending");
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS - 50);
    expect(api.tried).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(100);
    expect(api.sent).toHaveLength(1);
    expect(api.sent[0]!.edit).toMatchObject({ patch: { props: { heading: { en: "Bon" } } } });
    expect(store.save().status).toBe("saved");
    expect(store.hasUnsaved()).toBe(false);
    expect(store.base("page:home")!.updatedAt).toBe(api.pages.get("home")!.updatedAt);
  });

  it("sends one request at a time, each with the updatedAt the last answer gave", async () => {
    const { api, store } = setup();
    await store.load();
    api.hold = true;
    typeHeading(store, "1", "a");
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    typeHeading(store, "2", "b");
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS * 2);
    expect(api.tried).toHaveLength(1);
    expect(store.save().status).toBe("saving");
    api.hold = false;
    await api.releaseAll();
    await vi.advanceTimersByTimeAsync(0);
    expect(api.sent.map((s) => s.edit.kind === "block.update" && s.edit.blockId)).toEqual([
      "a",
      "b",
    ]);
    expect(api.sent[1]!.ifMatch).not.toBe(api.sent[0]!.ifMatch);
    expect(heading(store, "home", "b")).toBe("2");
  });

  it("sends a structural edit at once, with what was queued before it", async () => {
    const { api, store } = setup();
    await store.load();
    typeHeading(store, "x");
    store.apply({ kind: "block.move", pageId: "home", blockId: "b", parentId: null, position: 0 });
    await vi.advanceTimersByTimeAsync(0);
    await settle();
    expect(api.sent.map((s) => s.edit.kind)).toEqual(["block.update", "block.move"]);
    expect(store.page("home")!.blocks!.map((b) => b.id)).toEqual(["b", "a"]);
  });

  it("refuses an edit that does not apply, changing nothing", async () => {
    const { store } = setup();
    await store.load();
    expect(() => store.apply({ kind: "block.remove", pageId: "home", blockId: "nope" })).toThrow();
    expect(store.hasUnsaved()).toBe(false);
  });

  it("rebases silently after a 412 when someone changed another block, or only updatedAt", async () => {
    const { api, store } = setup();
    await store.load();
    // A publish bumps updatedAt and nothing else.
    api.others("home");
    typeHeading(store, "mine");
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    await settle();
    expect(api.tried).toHaveLength(2);
    expect(api.sent).toHaveLength(1);
    expect(store.save().conflicts).toEqual([]);
    // Someone edits block b while this editor edits block a.
    api.others("home", (p) => ({
      ...p,
      blocks: p.blocks!.map((b) =>
        b.id === "b" ? { ...b, props: { heading: { en: "theirs" } } } : b,
      ),
    }));
    typeHeading(store, "mine again");
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    await settle();
    expect(store.save().status).toBe("saved");
    expect(heading(store, "home", "a")).toBe("mine again");
    expect(heading(store, "home", "b")).toBe("theirs");
    expect(heading({ page: (id: string) => api.pages.get(id) } as never, "home", "a")).toBe(
      "mine again",
    );
  });

  it("stops on a 412 when the same block changed, until the editor picks a side", async () => {
    const { api, store } = setup();
    await store.load();
    api.others("home", (p) => ({
      ...p,
      blocks: p.blocks!.map((b) =>
        b.id === "a" ? { ...b, props: { heading: { en: "theirs" } } } : b,
      ),
    }));
    typeHeading(store, "mine");
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    await settle();
    expect(store.save().status).toBe("conflict");
    expect(store.save().conflicts[0]!.touches.blocks).toEqual(["a"]);
    expect(heading(store, "home")).toBe("mine");
    store.resolve("page:home", "theirs");
    await settle();
    expect(heading(store, "home")).toBe("theirs");
    expect(store.hasUnsaved()).toBe(false);

    api.others("home", (p) => ({
      ...p,
      blocks: p.blocks!.map((b) =>
        b.id === "a" ? { ...b, props: { heading: { en: "again" } } } : b,
      ),
    }));
    typeHeading(store, "keep");
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    await settle();
    expect(store.save().status).toBe("conflict");
    store.resolve("page:home", "mine");
    await vi.advanceTimersByTimeAsync(0);
    await settle();
    expect(store.save().status).toBe("saved");
    expect((api.pages.get("home")!.blocks![0]!.props.heading as { en: string }).en).toBe("keep");
  });

  it("a block removed by someone else is a conflict; keeping mine drops the edit", async () => {
    const { api, store } = setup();
    await store.load();
    api.others("home", (p) => ({ ...p, blocks: p.blocks!.filter((b) => b.id !== "a") }));
    typeHeading(store, "mine");
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    await settle();
    expect(store.save().conflicts[0]!.touches.blocks).toEqual(["a"]);
    store.resolve("page:home", "mine");
    await settle();
    expect(store.hasUnsaved()).toBe(false);
    expect(store.page("home")!.blocks!.map((b) => b.id)).toEqual(["b"]);
  });

  it("drops a refused edit with its reason, and retries after a network failure", async () => {
    const { api, store } = setup();
    await store.load();
    api.failWith = { status: 422, code: "invalid_body" };
    typeHeading(store, "bad");
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    await settle();
    expect(store.save()).toMatchObject({
      status: "error",
      error: { code: "invalid_body", retrying: false },
    });
    expect(heading(store, "home")).toBe("A");

    api.failWith = { status: 503, code: "unavailable" };
    typeHeading(store, "later");
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    await settle();
    expect(store.save().error).toMatchObject({ retrying: true });
    expect(heading(store, "home")).toBe("later");
    api.failWith = null;
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    await settle();
    expect(store.save()).toMatchObject({ status: "saved", error: null });
    expect(api.sent).toHaveLength(1);
  });

  it("an edit whose answer was lost is saved, not a conflict, when it is sent again", async () => {
    const { api, store } = setup();
    await store.load();
    // The server writes the edit, then the connection drops before its answer arrives.
    const send = api.send.bind(api);
    let lose = false;
    api.send = async (edit, ifMatch) => {
      const r = await send(edit, ifMatch);
      if (lose) {
        lose = false;
        throw new TypeError("Failed to fetch");
      }
      return r;
    };
    lose = true;
    typeHeading(store, "mine");
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    await settle();
    expect(store.save().error).toMatchObject({ code: "network", retrying: true });
    // Typed in another block while the retry waits.
    typeHeading(store, "other", "b");
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    await settle();
    // The retry's If-Match is stale: a 412, and the re-read page already has "mine".
    expect(store.save()).toMatchObject({ status: "saved", error: null, conflicts: [] });
    expect(api.tried.map((t) => t.edit.kind === "block.update" && t.edit.blockId)).toEqual([
      "a",
      "a",
      "b",
    ]);
    expect(api.sent.map((t) => t.edit.kind === "block.update" && t.edit.blockId)).toEqual([
      "a",
      "b",
    ]);
    // A page field, the same way.
    lose = true;
    store.apply({ kind: "page.update", pageId: "home", patch: { title: { en: "T" } } });
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS + RETRY_MS);
    await settle();
    expect(store.save()).toMatchObject({ status: "saved", error: null, conflicts: [] });
    expect(store.hasUnsaved()).toBe(false);
    const page = api.pages.get("home")!;
    expect(heading({ page: () => page } as never, "home", "a")).toBe("mine");
    expect(heading({ page: () => page } as never, "home", "b")).toBe("other");
    expect(page.title).toEqual({ en: "T" });
    expect(store.page("home")).toEqual(page);
  });

  it("a lost answer is still a conflict when someone else changed the block after it", async () => {
    const { api, store } = setup();
    await store.load();
    const send = api.send.bind(api);
    let lose = 1;
    api.send = async (edit, ifMatch) => {
      const r = await send(edit, ifMatch);
      if (lose-- > 0) {
        api.others("home", (p) => ({
          ...p,
          blocks: p.blocks!.map((b) =>
            b.id === "a" ? { ...b, props: { heading: { en: "theirs" } } } : b,
          ),
        }));
        throw new TypeError("Failed to fetch");
      }
      return r;
    };
    typeHeading(store, "mine");
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS + RETRY_MS);
    await settle();
    expect(store.save().status).toBe("conflict");
    expect(store.save().conflicts[0]!.touches.blocks).toEqual(["a"]);
  });

  it("flush sends what waits, and refresh takes a newer version when nothing is pending", async () => {
    const { api, store } = setup();
    await store.load();
    typeHeading(store, "now");
    const flushed = store.flush();
    await vi.advanceTimersByTimeAsync(0);
    await flushed;
    expect(api.sent).toHaveLength(1);
    api.others("home", (p) => ({ ...p, title: { en: "Renamed" } }));
    await store.refresh("page:home");
    expect(store.page("home")!.title).toEqual({ en: "Renamed" });
  });

  it("saves page settings and site parts through their own operations", async () => {
    const { api, store } = setup();
    await store.load();
    store.apply({ kind: "page.update", pageId: "home", patch: { title: { en: "T" } } });
    store.apply({ kind: "site.update", patch: { theme: { colors: {} }, title: { en: "S" } } });
    await store.flush();
    await vi.advanceTimersByTimeAsync(0);
    await settle();
    expect(api.sent.map((s) => s.edit.kind).sort()).toEqual(["page.update", "site.update"]);
    expect(api.site!.title).toEqual({ en: "S" });
    expect(api.pages.get("home")!.title).toEqual({ en: "T" });
  });
});

describe("undo", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("undoes and redoes with saved edits; typing within a second is one entry", async () => {
    const { api, store } = setup();
    await store.load();
    typeHeading(store, "B");
    await vi.advanceTimersByTimeAsync(COALESCE_MS / 2);
    typeHeading(store, "Bo");
    await vi.advanceTimersByTimeAsync(COALESCE_MS * 2);
    typeHeading(store, "Bob");
    expect(store.undoLast("page:home")).toBe(true);
    expect(heading(store, "home")).toBe("Bo");
    expect(store.undoLast("page:home")).toBe(true);
    expect(heading(store, "home")).toBe("A");
    expect(store.undo.canUndo("page:home")).toBe(false);
    expect(store.redoLast("page:home")).toBe(true);
    expect(heading(store, "home")).toBe("Bo");
    await store.flush();
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    await settle();
    expect((api.pages.get("home")!.blocks![0]!.props.heading as { en: string }).en).toBe("Bo");
  });

  it("undoes structure: a remove puts the block back where it was", async () => {
    const { store } = setup();
    await store.load();
    store.apply({ kind: "block.remove", pageId: "home", blockId: "a" });
    store.apply({
      kind: "block.add",
      pageId: "home",
      block: block("c"),
      parentId: null,
      position: 1,
    });
    expect(store.page("home")!.blocks!.map((b) => b.id)).toEqual(["b", "c"]);
    store.undoLast("page:home");
    store.undoLast("page:home");
    expect(store.page("home")!.blocks!.map((b) => b.id)).toEqual(["a", "b"]);
  });

  it("holds 100 entries and drops those on a block someone else changed", async () => {
    const { api, store } = setup();
    await store.load();
    for (let i = 0; i < UNDO_LIMIT + 10; i++) {
      typeHeading(store, String(i), i % 2 ? "a" : "b");
      await vi.advanceTimersByTimeAsync(COALESCE_MS + 1);
    }
    let n = 0;
    while (store.undoLast("page:home")) n++;
    expect(n).toBe(UNDO_LIMIT);
    await store.flush();
    await vi.advanceTimersByTimeAsync(0);
    await settle();

    typeHeading(store, "x", "a");
    await vi.advanceTimersByTimeAsync(COALESCE_MS + 1);
    typeHeading(store, "y", "b");
    await store.flush();
    await vi.advanceTimersByTimeAsync(0);
    await settle();
    api.others("home", (p) => ({
      ...p,
      blocks: p.blocks!.map((b) => (b.id === "b" ? { ...b, props: { heading: { en: "z" } } } : b)),
    }));
    await store.refresh("page:home");
    expect(store.undoLast("page:home")).toBe(true);
    expect(heading(store, "home", "a")).not.toBe("x");
    expect(store.undo.canUndo("page:home")).toBe(false);
  });
});
