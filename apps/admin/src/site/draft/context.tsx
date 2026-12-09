/**
 * The draft store in React: one store per event, made by `SiteDraftProvider` (the site screens'
 * layout), read through hooks that re-render only what they read.
 */
import { findBlock } from "@openodeon/document";
import type { StoredBlock } from "@openodeon/schema";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useAnnounce } from "../../editor/announce.tsx";
import { HI, useHistoryKeys } from "../../editor/history.tsx";
import { useT } from "../../i18n/i18n.tsx";
import { BlockDocsProvider, type BlockDocs } from "../../editor/blocks.tsx";
import { diffMergePatch } from "../../editor/edits.ts";
import {
  pageKey,
  type BlockPatch,
  type DocKey,
  type Edit,
  type PageDoc,
  type SiteDoc,
} from "./edits.ts";
import type { DraftStore, SaveState } from "./store.ts";

const StoreCtx = createContext<DraftStore | null>(null);

/**
 * The document whose undo stack the screen on show works on (a page in its editor, the site
 * document on the navigation, theme and settings screens), for the header's undo and redo. Null on
 * a screen that edits no document of the draft.
 */
const HistoryCtx = createContext<{ doc: DocKey | null; set(doc: DocKey | null): void }>({
  doc: null,
  set: () => {},
});

/**
 * How often an open document is read again while the window is visible. Polling, because no
 * channel carries draft changes: the live channel is public, and a hint on it would tell anyone
 * when an organizer is working on the site.
 */
export const REFRESH_MS = 30_000;

/** The pages of a store as the block editor's documents (`editor/blocks.tsx`), by page id. */
function pageBlocks(store: DraftStore): BlockDocs {
  return {
    subscribe: store.subscribe,
    blocks: (pageId) => store.page(pageId)?.blocks ?? null,
    apply: (pageId, op) => store.apply({ ...op, pageId }),
    undo: (pageId) => store.undoLast(pageKey(pageId)),
    redo: (pageId) => store.redoLast(pageKey(pageId)),
    flush: () => store.flush(),
  };
}

/**
 * Provides a loaded store to the screens below, and its pages to the block editor. The caller owns
 * its life (`site/shell/layout.tsx`).
 */
export function SiteDraftProvider({ store, children }: { store: DraftStore; children: ReactNode }) {
  const docs = useMemo(() => pageBlocks(store), [store]);
  const [doc, set] = useState<DocKey | null>(null);
  const history = useMemo(() => ({ doc, set }), [doc]);
  return (
    <StoreCtx.Provider value={store}>
      <HistoryCtx.Provider value={history}>
        <BlockDocsProvider docs={docs}>{children}</BlockDocsProvider>
      </HistoryCtx.Provider>
    </StoreCtx.Provider>
  );
}

export function useDraftStore(): DraftStore {
  const store = useContext(StoreCtx);
  if (!store) throw new Error("useDraftStore outside the site screens");
  return store;
}

/** A value of the store, re-read on every change, re-rendering when it is a new object. */
function useStoreValue<T>(read: (s: DraftStore) => T): T {
  const store = useDraftStore();
  const get = useCallback(() => read(store), [read, store]);
  return useSyncExternalStore(store.subscribe, get, get);
}

/**
 * The site document with the unsaved edits.
 *
 * @public
 */
export function useSiteDraft(): SiteDoc {
  const site = useStoreValue(useCallback((s: DraftStore) => s.site(), []));
  if (!site) throw new Error("the site draft is not loaded");
  return site;
}

/** A page with its blocks and the unsaved edits; null when there is no such page. */
export function usePageDraft(pageId: string): PageDoc | null {
  return useStoreValue(useCallback((s: DraftStore) => s.page(pageId), [pageId]));
}

/** Every page, in position order. */
export function usePagesDraft(): PageDoc[] {
  return useStoreValue(useCallback((s: DraftStore) => s.pages(), []));
}

/** What the save state is: saving, saved, not saved and why, conflicts. */
export function useSaveState(): SaveState {
  return useStoreValue(useCallback((s: DraftStore) => s.save(), []));
}

/**
 * Whether a document has entries to undo and to redo.
 *
 * @public
 */
export function useUndoState(key: DocKey): { canUndo: boolean; canRedo: boolean } {
  const undo = useStoreValue(useCallback((s: DraftStore) => s.undo.canUndo(key), [key]));
  const redo = useStoreValue(useCallback((s: DraftStore) => s.undo.canRedo(key), [key]));
  return useMemo(() => ({ canUndo: undo, canRedo: redo }), [undo, redo]);
}

/** Undo and redo of a document's stack, each said to screen readers when it did something. */
export function useHistoryActions(key: DocKey): { undo(): void; redo(): void } {
  const t = useT();
  const store = useDraftStore();
  const announce = useAnnounce();
  const undo = useCallback(() => {
    if (store.undoLast(key)) announce(t(HI.undone));
  }, [store, key, announce, t]);
  const redo = useCallback(() => {
    if (store.redoLast(key)) announce(t(HI.redone));
  }, [store, key, announce, t]);
  return useMemo(() => ({ undo, redo }), [undo, redo]);
}

/**
 * Called by a screen that edits `key`: while it shows, the site header's undo and redo
 * (`site/shell/header.tsx`) and Mod+Z, Shift+Mod+Z outside text fields work on that document's
 * stack. `enabled` is whether the caller's role may edit it.
 */
export function useEditHistory(key: DocKey, enabled = true): void {
  const { set } = useContext(HistoryCtx);
  const { undo, redo } = useHistoryActions(key);
  useHistoryKeys(enabled, undo, redo);
  useEffect(() => {
    if (!enabled) return;
    set(key);
    return () => set(null);
  }, [set, key, enabled]);
}

/** The document the screen on show edits, for the header; null when it edits none. */
export function useHistoryDoc(): DocKey | null {
  return useContext(HistoryCtx).doc;
}

/**
 * Keeps a document fresh while a screen shows it: read again when the window regains focus and
 * every 30 seconds while it is visible. A newer version replaces the old one when nothing is
 * pending.
 */
export function useOpenDocument(key: DocKey | null): void {
  const store = useDraftStore();
  useEffect(() => {
    if (!key) return;
    const refresh = () => {
      if (document.visibilityState === "visible") void store.refresh(key);
    };
    const timer = setInterval(refresh, REFRESH_MS);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [store, key]);
}

/** The edits a screen applies. Each throws, changing nothing, when it does not apply. */
export interface DraftActions {
  /** Any edit (`edits.ts`). */
  apply(edit: Edit): void;
  /** Props (a merge patch), variant and placement of a block. */
  applyBlockEdit(pageId: string, blockId: string, patch: BlockPatch): void;
  /**
   * Sets props of a block to new values: the merge patch is computed against what the block holds,
   * so a translatable value can lose a locale. `null` or `undefined` removes a prop.
   */
  setBlockProps(pageId: string, blockId: string, props: Record<string, unknown>): void;
  addBlock(
    pageId: string,
    block: StoredBlock,
    where?: { parentId?: string | null; position?: number },
  ): void;
  moveBlock(
    pageId: string,
    blockId: string,
    where: { parentId?: string | null; position?: number },
  ): void;
  removeBlock(pageId: string, blockId: string): void;
  /** Page settings: each field replaces the stored one, `null` removes it. */
  updatePage(pageId: string, patch: Record<string, unknown>): void;
  /** Parts of the site document, each sent whole. */
  updateSite(patch: Record<string, unknown>): void;
  undo(key: DocKey): boolean;
  redo(key: DocKey): boolean;
  /** Sends what is pending now (blur, a new selection, before publishing). */
  flush(): Promise<void>;
}

export function useDraftActions(): DraftActions {
  const store = useDraftStore();
  return useMemo<DraftActions>(
    () => ({
      apply: (edit) => store.apply(edit),
      applyBlockEdit: (pageId, blockId, patch) =>
        store.apply({ kind: "block.update", pageId, blockId, patch }),
      setBlockProps: (pageId, blockId, props) => {
        const block = findBlock(store.page(pageId)?.blocks ?? [], blockId);
        if (!block) throw new Error(`no block ${blockId}`);
        const before: Record<string, unknown> = {};
        const after: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(props)) {
          before[k] = block.props[k];
          after[k] = v ?? undefined;
        }
        const patch = diffMergePatch(before, after);
        if (Object.keys(patch).length)
          store.apply({ kind: "block.update", pageId, blockId, patch: { props: patch } });
      },
      addBlock: (pageId, block, where = {}) =>
        store.apply({
          kind: "block.add",
          pageId,
          block,
          parentId: where.parentId ?? null,
          ...(where.position === undefined ? {} : { position: where.position }),
        }),
      moveBlock: (pageId, blockId, where) =>
        store.apply({
          kind: "block.move",
          pageId,
          blockId,
          parentId: where.parentId ?? null,
          ...(where.position === undefined ? {} : { position: where.position }),
        }),
      removeBlock: (pageId, blockId) => store.apply({ kind: "block.remove", pageId, blockId }),
      updatePage: (pageId, patch) => store.apply({ kind: "page.update", pageId, patch }),
      updateSite: (patch) => store.apply({ kind: "site.update", patch }),
      undo: (key) => store.undoLast(key),
      redo: (key) => store.redoLast(key),
      flush: () => store.flush(),
    }),
    [store],
  );
}

export { pageKey };
