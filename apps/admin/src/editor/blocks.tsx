/**
 * The documents of blocks the block editor's outline, inspector and picker work on: a page of the
 * website, a screen of the app. Each editor provides them over its own draft store (the site's
 * `SiteDraftProvider`, the app's `AppDraftProvider`); the components address a document by its id
 * and read and edit its blocks through the hooks here.
 */
import { findBlock } from "@openodeon/document";
import type { StoredBlock } from "@openodeon/schema";
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { diffMergePatch, type BlockOp, type BlockPatch } from "./edits.ts";

export interface BlockDocs {
  subscribe(listener: () => void): () => void;
  /** The blocks of a document as shown, the same array until they change; null without one. */
  blocks(docId: string): StoredBlock[] | null;
  /** Applies an operation to the draft and saves it. Throws, changing nothing, when it does not apply. */
  apply(docId: string, op: BlockOp): void;
  /** Undoes the last entry of the stack the document's edits go to. */
  undo(docId: string): boolean;
  redo(docId: string): boolean;
  /** Sends what is pending now. */
  flush(): Promise<void>;
}

const Ctx = createContext<BlockDocs | null>(null);

export function BlockDocsProvider({ docs, children }: { docs: BlockDocs; children: ReactNode }) {
  return <Ctx.Provider value={docs}>{children}</Ctx.Provider>;
}

function useBlockDocs(): BlockDocs {
  const docs = useContext(Ctx);
  if (!docs) throw new Error("the block editor outside a BlockDocsProvider");
  return docs;
}

/** The blocks of a document as shown, or null when there is no such document. */
export function useDocBlocks(docId: string): StoredBlock[] | null {
  const docs = useBlockDocs();
  const get = useCallback(() => docs.blocks(docId), [docs, docId]);
  return useSyncExternalStore(docs.subscribe, get, get);
}

/** One block of a document as shown, or null. */
export function useBlockDraft(docId: string, blockId: string | null): StoredBlock | null {
  const blocks = useDocBlocks(docId);
  return useMemo(
    () => (blocks && blockId ? (findBlock(blocks, blockId) ?? null) : null),
    [blocks, blockId],
  );
}

export interface BlockActions {
  /** Props (a merge patch), variant and placement of a block. */
  applyBlockEdit(docId: string, blockId: string, patch: BlockPatch): void;
  /**
   * Sets props of a block to new values: the merge patch is computed against what the block holds,
   * so a translatable value can lose a locale. `null` or `undefined` removes a prop.
   */
  setBlockProps(docId: string, blockId: string, props: Record<string, unknown>): void;
  addBlock(
    docId: string,
    block: StoredBlock,
    where?: { parentId?: string | null; position?: number },
  ): void;
  moveBlock(
    docId: string,
    blockId: string,
    where: { parentId?: string | null; position?: number },
  ): void;
  removeBlock(docId: string, blockId: string): void;
  undo(docId: string): boolean;
  redo(docId: string): boolean;
  flush(): Promise<void>;
}

const placed = (where: { parentId?: string | null; position?: number }) => ({
  parentId: where.parentId ?? null,
  ...(where.position === undefined ? {} : { position: where.position }),
});

/** Edits of blocks. Each throws, changing nothing, when it does not apply. */
export function useBlockActions(): BlockActions {
  const docs = useBlockDocs();
  return useMemo<BlockActions>(
    () => ({
      applyBlockEdit: (docId, blockId, patch) =>
        docs.apply(docId, { kind: "block.update", blockId, patch }),
      setBlockProps: (docId, blockId, props) => {
        const block = findBlock(docs.blocks(docId) ?? [], blockId);
        if (!block) throw new Error(`no block ${blockId}`);
        const before: Record<string, unknown> = {};
        const after: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(props)) {
          before[k] = block.props[k];
          after[k] = v ?? undefined;
        }
        const patch = diffMergePatch(before, after);
        if (Object.keys(patch).length)
          docs.apply(docId, { kind: "block.update", blockId, patch: { props: patch } });
      },
      addBlock: (docId, block, where = {}) =>
        docs.apply(docId, { kind: "block.add", block, ...placed(where) }),
      moveBlock: (docId, blockId, where) =>
        docs.apply(docId, { kind: "block.move", blockId, ...placed(where) }),
      removeBlock: (docId, blockId) => docs.apply(docId, { kind: "block.remove", blockId }),
      undo: (docId) => docs.undo(docId),
      redo: (docId) => docs.redo(docId),
      flush: () => docs.flush(),
    }),
    [docs],
  );
}
