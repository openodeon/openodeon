/**
 * The draft store of the app editor: the app document as the API returned it, plus the
 * edits not saved yet, in one queue (the app is one document with one `If-Match`). Saving,
 * conflicts and undo are the block editor's store (`editor/doc-store.ts`). Each edit is the
 * operation an API client would use.
 */
import type { Client } from "@openodeon/sdk";
import {
  DocStore,
  type DocSource,
  type DocStoreOptions,
  type SaveState as DocSaveState,
} from "../../editor/doc-store.ts";
import { appModel, type AppDoc, type AppEdit, type AppKey } from "./edits.ts";

export type AppSource = DocSource<AppEdit, AppDoc, AppKey>;
export type AppSaveState = DocSaveState<AppDoc, AppKey>;

/** The app document's operations over the SDK, with its `updatedAt` as `If-Match`. */
export function apiAppSource(api: Client, eventId: string): AppSource {
  const doc = (r: unknown) => r as AppDoc;
  return {
    fetch: async () => doc(await api.app.get({ event: eventId })),
    send: async (edit, base) => {
      const q = { event: eventId, ...(base.updatedAt ? { ifMatch: base.updatedAt } : {}) };
      // A screen's blocks are a flat list: an edit's `parentId` is always null there.
      const placement = (e: { position?: number }) =>
        e.position === undefined ? {} : { position: e.position };
      switch (edit.kind) {
        case "block.update":
          return doc(
            await api.appBlocks.update(edit.screenId, edit.blockId, edit.patch as never, q),
          );
        case "block.add":
          return doc(
            await api.appBlocks.create(
              edit.screenId,
              { block: edit.block as never, ...placement(edit) },
              q,
            ),
          );
        case "block.move":
          return doc(await api.appBlocks.move(edit.screenId, edit.blockId, placement(edit), q));
        case "block.remove":
          return doc(await api.appBlocks.delete(edit.screenId, edit.blockId, q));
        case "screen.add":
          return doc(
            await api.appScreens.create(
              {
                screen: edit.screen as never,
                ...(edit.position === undefined ? {} : { position: edit.position }),
              },
              q,
            ),
          );
        case "screen.update":
          return doc(await api.appScreens.update(edit.screenId, { title: edit.title }, q));
        case "screen.remove":
          return doc(await api.appScreens.delete(edit.screenId, q));
        case "app.update":
          return doc(await api.app.update(edit.patch as never, q));
      }
    },
  };
}

export class AppDraftStore extends DocStore<AppEdit, AppDoc, AppKey> {
  private readonly appSource: AppSource;

  constructor(options: DocStoreOptions & { source: AppSource }) {
    super(appModel, options.source, options);
    this.appSource = options.source;
  }

  /** Reads the app document: the festival pack's default one until the first write. */
  async load(): Promise<void> {
    const doc = await this.appSource.fetch("app");
    if (doc) this.setBase("app", doc);
    this.changed();
  }

  /** The document as the editor shows it, or null before `load()`. */
  app(): AppDoc | null {
    return this.doc("app");
  }

  /** Takes the document as a publish or a rollback left it (its live version moved). */
  replace(doc: AppDoc): void {
    this.replaceDoc("app", doc);
  }
}
