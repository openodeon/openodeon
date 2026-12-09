/**
 * The app's draft store in React: one store per event, made by the app layout, read through hooks
 * that re-render only what they read. Its screens are the block editor's documents
 * (`editor/blocks.tsx`), by screen id.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { BlockDocsProvider, type BlockDocs } from "../../editor/blocks.tsx";
import type { AppDoc, AppEdit, AppPart } from "./edits.ts";
import type { AppDraftStore, AppSaveState } from "./store.ts";

const StoreCtx = createContext<AppDraftStore | null>(null);

/** How often the document is read again while the window is visible. */
const REFRESH_MS = 30_000;

function screenBlocks(store: AppDraftStore): BlockDocs {
  return {
    subscribe: store.subscribe,
    blocks: (screenId) => store.app()?.screens.find((s) => s.id === screenId)?.blocks ?? null,
    apply: (screenId, op) => store.apply({ ...op, screenId }),
    undo: () => store.undoLast("app"),
    redo: () => store.redoLast("app"),
    flush: () => store.flush(),
  };
}

/** Provides a loaded store to the app screens below, and its screens to the block editor. */
export function AppDraftProvider({
  store,
  children,
}: {
  store: AppDraftStore;
  children: ReactNode;
}) {
  const docs = useMemo(() => screenBlocks(store), [store]);
  return (
    <StoreCtx.Provider value={store}>
      <BlockDocsProvider docs={docs}>{children}</BlockDocsProvider>
    </StoreCtx.Provider>
  );
}

export function useAppStore(): AppDraftStore {
  const store = useContext(StoreCtx);
  if (!store) throw new Error("useAppStore outside the app screens");
  return store;
}

function useStoreValue<T>(read: (s: AppDraftStore) => T): T {
  const store = useAppStore();
  const get = useCallback(() => read(store), [read, store]);
  return useSyncExternalStore(store.subscribe, get, get);
}

/** The app document with the unsaved edits. */
export function useAppDraft(): AppDoc {
  const app = useStoreValue(useCallback((s: AppDraftStore) => s.app(), []));
  if (!app) throw new Error("the app draft is not loaded");
  return app;
}

export function useAppSaveState(): AppSaveState {
  return useStoreValue(useCallback((s: AppDraftStore) => s.save(), []));
}

export function useAppUndoState(): { canUndo: boolean; canRedo: boolean } {
  const undo = useStoreValue(useCallback((s: AppDraftStore) => s.undo.canUndo("app"), []));
  const redo = useStoreValue(useCallback((s: AppDraftStore) => s.undo.canRedo("app"), []));
  return useMemo(() => ({ canUndo: undo, canRedo: redo }), [undo, redo]);
}

/** Reads the document again when the window regains focus and every 30 seconds while visible. */
export function useOpenApp(): void {
  const store = useAppStore();
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") void store.refresh("app");
    };
    const timer = setInterval(refresh, REFRESH_MS);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [store]);
}

/** The edits the app screens apply. Each throws, changing nothing, when it does not apply. */
export interface AppActions {
  apply(edit: AppEdit): void;
  /** Parts of the document, each sent whole. */
  update(patch: Partial<Record<AppPart, unknown>>): void;
  undo(): boolean;
  redo(): boolean;
  flush(): Promise<void>;
}

export function useAppActions(): AppActions {
  const store = useAppStore();
  return useMemo<AppActions>(
    () => ({
      apply: (edit) => store.apply(edit),
      update: (patch) => store.apply({ kind: "app.update", patch }),
      undo: () => store.undoLast("app"),
      redo: () => store.redoLast("app"),
      flush: () => store.flush(),
    }),
    [store],
  );
}
