/**
 * The edits of the site editor: what an editor does to the site document and to a page,
 * each sent as one operation of the API. Pure: applying an edit to a document, the edit that undoes
 * it, and what it touches (for the rebase after a `412`). The block operations are the block
 * editor's (`editor/edits.ts`), addressed by page.
 */
import {
  applyBlockOp,
  blockOpCoalesceKey,
  blockOpTouches,
  changedBlockIds,
  inverseBlockOp,
  isStructuralOp,
  mergeBlockPatches,
  type BlockOp,
  type BlockPatch,
  type Touches,
} from "../../editor/edits.ts";
import type { DocModel } from "../../editor/doc-store.ts";
import { canonicalEqual, type StoredBlock } from "@openodeon/schema";

/** A page as the `pages` resource returns it. */
export interface PageDoc {
  id: string;
  position: number;
  updatedAt: string;
  blocks?: StoredBlock[];
  [field: string]: unknown;
}

/** The site document as `site.get` returns it. */
export interface SiteDoc {
  updatedAt: string;
  liveVersion: number | null;
  [part: string]: unknown;
}

/** A document the editor saves: the site document, or one page. */
export type DocKey = "site" | `page:${string}`;

export const pageKey = (pageId: string): DocKey => `page:${pageId}`;
export const pageIdOf = (key: DocKey): string | null =>
  key.startsWith("page:") ? key.slice("page:".length) : null;

export type { BlockPatch };

/** A block operation of a page (`page_blocks.*`): a `BlockOp` of `editor/edits.ts` and its page. */
type PageBlockEdit = BlockOp & { pageId: string };

export type Edit =
  | PageBlockEdit
  /** Page settings: each field sent replaces the stored one, `null` removes it (`pages.update`). */
  | { kind: "page.update"; pageId: string; patch: Record<string, unknown> }
  /** Parts of the site document, each sent whole, `null` removes it (`site.update`). */
  | { kind: "site.update"; patch: Record<string, unknown> };

/** Edits that change the structure of a page: sent at once, never merged. */
export const isStructural = (e: Edit) => isStructuralOp(e);

export function keyOf(edit: Edit): DocKey {
  return edit.kind === "site.update" ? "site" : pageKey(edit.pageId);
}

/** Each field of `patch` replaces the document's, `null` removes it. */
function applyShallow<T extends Record<string, unknown>>(
  doc: T,
  patch: Record<string, unknown>,
): T {
  const out: Record<string, unknown> = { ...doc };
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete out[k];
    else out[k] = v;
  }
  return out as T;
}

/** A page with an edit applied. Throws as the server would, on a block that is not there. */
export function applyPageEdit(page: PageDoc, edit: Edit): PageDoc {
  switch (edit.kind) {
    case "page.update":
      return applyShallow(page, edit.patch);
    case "site.update":
      throw new Error("a site edit on a page");
    default:
      return { ...page, blocks: applyBlockOp(page.blocks ?? [], edit) };
  }
}

export function applySiteEdit(site: SiteDoc, edit: Edit): SiteDoc {
  if (edit.kind !== "site.update") throw new Error("a page edit on the site");
  return applyShallow(site, edit.patch);
}

/** The edits that undo `edit` on `doc` (the document before it). */
export function inverseOf(doc: PageDoc | SiteDoc, edit: Edit): Edit[] {
  if (edit.kind === "site.update" || edit.kind === "page.update") {
    const patch: Record<string, unknown> = {};
    for (const k of Object.keys(edit.patch))
      patch[k] = doc[k] === undefined ? null : structuredClone(doc[k]);
    return [{ ...edit, patch }];
  }
  const { pageId } = edit;
  return inverseBlockOp((doc as PageDoc).blocks ?? [], edit).map((op) => ({ ...op, pageId }));
}

export function touchesOf(edit: Edit): Touches {
  switch (edit.kind) {
    case "page.update":
    case "site.update":
      return { blocks: [], fields: Object.keys(edit.patch) };
    default:
      return { blocks: blockOpTouches(edit), fields: [] };
  }
}

/** The blocks that differ between two versions of a page: changed, added or removed. */
export function changedBlocks(before: PageDoc | undefined, after: PageDoc | undefined): string[] {
  return changedBlockIds(before?.blocks, after?.blocks);
}

/**
 * Whether `edits`, made on `before`, still hold on `after`: no block or field they rely on changed.
 * Returns the blocks and fields that did.
 */
export function conflictsOf(
  edits: readonly Edit[],
  before: PageDoc | SiteDoc,
  after: PageDoc | SiteDoc,
): Touches {
  const out: Touches = { blocks: [], fields: [] };
  const isPage = (d: PageDoc | SiteDoc): d is PageDoc => "position" in d;
  const changed = isPage(before) && isPage(after) ? new Set(changedBlocks(before, after)) : null;
  // A block added here is not in either version; one that only moved inside a section it holds
  // still counts, through the section's list of children.
  const own = new Set(edits.flatMap((e) => (e.kind === "block.add" ? [e.block.id] : [])));
  for (const e of edits) {
    const t = touchesOf(e);
    for (const id of t.blocks)
      if (!own.has(id) && changed?.has(id) && !out.blocks.includes(id)) out.blocks.push(id);
    for (const f of t.fields)
      if (!canonicalEqual(before[f], after[f]) && !out.fields.includes(f)) out.fields.push(f);
  }
  return out;
}

/** What makes two edits "typing in one field": the same block or document and the same keys. */
function coalesceKey(edit: Edit): string | undefined {
  switch (edit.kind) {
    case "page.update":
      return `page/${edit.pageId}:${Object.keys(edit.patch).sort().join(",")}`;
    case "site.update":
      return `site:${Object.keys(edit.patch).sort().join(",")}`;
    default: {
      const k = blockOpCoalesceKey(edit);
      return k ? `${edit.pageId}/${k}` : undefined;
    }
  }
}

/** `next` merged into the pending `pending` when they update the same block, page or site. */
function mergeEdits(pending: Edit, next: Edit): Edit | null {
  if (pending.kind === "block.update" && next.kind === "block.update")
    return pending.blockId === next.blockId
      ? { ...pending, patch: mergeBlockPatches(pending.patch, next.patch) }
      : null;
  if (
    (pending.kind === "page.update" && next.kind === "page.update") ||
    (pending.kind === "site.update" && next.kind === "site.update")
  )
    return { ...pending, patch: { ...pending.patch, ...next.patch } } as Edit;
  return null;
}

/** The site's documents for the block editor's store (`editor/doc-store.ts`). */
export const siteModel: DocModel<Edit, PageDoc | SiteDoc, DocKey> = {
  keyOf,
  apply: (doc, edit) =>
    edit.kind === "site.update"
      ? applySiteEdit(doc as SiteDoc, edit)
      : applyPageEdit(doc as PageDoc, edit),
  inverse: inverseOf,
  isStructural,
  merge: mergeEdits,
  barrier: (pending, next) => {
    const mine = touchesOf(next).blocks;
    if (isStructural(pending) && touchesOf(pending).blocks.some((b) => mine.includes(b)))
      return true;
    return (
      pending.kind === "block.add" &&
      next.kind === "block.update" &&
      pending.block.id === next.blockId
    );
  },
  conflicts: conflictsOf,
  changed: (before, after) => {
    if ("position" in before && "position" in after)
      return { blocks: changedBlocks(before as PageDoc, after as PageDoc), fields: [] };
    const parts = new Set([...Object.keys(before), ...Object.keys(after)]);
    const fields = [...parts].filter(
      (k) => k !== "updatedAt" && JSON.stringify(before[k]) !== JSON.stringify(after[k]),
    );
    return { blocks: [], fields };
  },
  undo: {
    coalesceKey,
    mergeForward: (a, b) => mergeEdits(a, b) ?? b,
    touches: (edit) => {
      const t = touchesOf(edit);
      return edit.kind === "block.add" ? { ...t, blocks: [...t.blocks, edit.block.id] } : t;
    },
  },
  missingCode: "site_not_found",
};
