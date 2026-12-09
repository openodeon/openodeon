/**
 * The app's draft: one document, one queue, one `If-Match`; screens and blocks as the
 * block editor's edits; a screen still named by a tab or as home refused as the server would; a
 * write by someone else on another screen taken quietly, on the same block a conflict.
 */
import { describe, expect, it } from "vitest";
import { AppEditError, appModel, inverseAppEdit, type AppDoc } from "../../src/app/draft/edits.ts";
import { settle } from "../site/fakes.tsx";
import { appDoc, fakeApp, FakeAppSource } from "./fakes.tsx";

const hero = (id: string, heading: string) => ({
  id,
  type: "hero@1",
  props: { heading: { en: heading } },
});

describe("the app's edits", () => {
  it("refuses to remove a screen a tab, More or the home screen names", () => {
    const doc = appDoc();
    for (const id of ["home", "schedule", "news"])
      expect(() => appModel.apply(doc, { kind: "screen.remove", screenId: id })).toThrow(
        AppEditError,
      );
    const after = appModel.apply(doc, { kind: "screen.remove", screenId: "info" });
    expect(after.screens.map((s) => s.id)).toEqual(["home", "schedule", "news"]);
  });

  it("undoes a screen's removal with its blocks, at its place", () => {
    const doc: AppDoc = { ...appDoc(), screens: [...appDoc().screens] };
    doc.screens[3] = { ...doc.screens[3]!, blocks: [hero("x", "Kept")] };
    const [undo] = inverseAppEdit(doc, { kind: "screen.remove", screenId: "info" });
    expect(undo).toEqual({ kind: "screen.add", screen: doc.screens[3], position: 3 });
  });

  it("names a block by its screen, since block ids are unique per screen only", () => {
    const before = appDoc();
    const after = appModel.apply(before, {
      kind: "block.update",
      screenId: "home",
      blockId: "h1",
      patch: { props: { heading: { en: "Hello" } } },
    });
    expect(appModel.changed(before, after)).toEqual({ blocks: ["home/h1"], fields: [] });
  });
});

describe("the app's draft store", () => {
  it("sends edits of two screens one after the other, each with the last updatedAt", async () => {
    const { source, store } = await fakeApp();
    store.apply({
      kind: "block.add",
      screenId: "schedule",
      block: hero("s1", "Day one"),
      parentId: null,
    });
    store.apply({
      kind: "block.update",
      screenId: "home",
      blockId: "h1",
      patch: { props: { heading: { en: "Welcome" } } },
    });
    await store.flush();
    expect(source.sent.map((s) => s.edit.kind)).toEqual(["block.add", "block.update"]);
    expect(source.sent[1]!.ifMatch).not.toBe(source.sent[0]!.ifMatch);
    expect(store.save().status).toBe("saved");
    expect(source.doc.screens.find((s) => s.id === "schedule")!.blocks[0]!.id).toBe("s1");
  });

  it("adds a screen at a position, and undoes it as a saved edit", async () => {
    const { source, store } = await fakeApp();
    store.apply({
      kind: "screen.add",
      screen: { id: "tickets", title: { en: "Tickets" }, blocks: [] },
      position: 1,
    });
    await store.flush();
    expect(source.doc.screens.map((s) => s.id)).toEqual([
      "home",
      "tickets",
      "schedule",
      "news",
      "info",
    ]);
    expect(store.undoLast("app")).toBe(true);
    await store.flush();
    expect(source.doc.screens.map((s) => s.id)).toEqual(["home", "schedule", "news", "info"]);
  });

  it("takes a write of another screen quietly, and stops on the same block", async () => {
    const source = new FakeAppSource();
    const { store } = await fakeApp(source);
    source.others((d) => ({
      ...d,
      screens: d.screens.map((s) =>
        s.id === "schedule" ? { ...s, blocks: [hero("o1", "Theirs")] } : s,
      ),
    }));
    store.apply({
      kind: "block.update",
      screenId: "home",
      blockId: "h1",
      patch: { props: { heading: { en: "Mine" } } },
    });
    await store.flush();
    await settle();
    expect(store.save().conflicts).toHaveLength(0);
    expect(source.doc.screens[0]!.blocks[0]!.props.heading).toEqual({ en: "Mine" });
    expect(source.doc.screens[1]!.blocks[0]!.id).toBe("o1");

    source.others((d) => ({
      ...d,
      screens: d.screens.map((s) =>
        s.id === "home" ? { ...s, blocks: [hero("h1", "Theirs too")] } : s,
      ),
    }));
    store.apply({
      kind: "block.update",
      screenId: "home",
      blockId: "h1",
      patch: { props: { heading: { en: "Mine again" } } },
    });
    await store.flush();
    await settle();
    expect(store.save().status).toBe("conflict");
    expect(store.save().conflicts[0]!.touches.blocks).toEqual(["home/h1"]);
    store.resolve("app", "theirs");
    expect(store.app()!.screens[0]!.blocks[0]!.props.heading).toEqual({ en: "Theirs too" });
  });

  it("sends the first write of the default document without If-Match", async () => {
    const source = new FakeAppSource(appDoc({ id: null, updatedAt: null }));
    const { store } = await fakeApp(source);
    store.apply({ kind: "app.update", patch: { homeScreenId: "schedule" } });
    await store.flush();
    expect(source.sent[0]!.ifMatch).toBeNull();
    expect(store.app()!.homeScreenId).toBe("schedule");
  });
});
