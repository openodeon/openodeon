/**
 * Edits of a list of stored blocks, shared by the documents the block editor saves (a page of the
 * website, a screen of the app): JSON merge patches, the four block operations of
 * `@openodeon/document` with the operations that undo them, and what each relies on (for the
 * rebase after a `412`). Pure.
 */
import {
  addBlock,
  findBlock,
  moveBlock,
  removeBlock,
  updateBlock,
  type BlockPatch,
} from "@openodeon/document";
import { canonicalEqual, canonicalJson, type StoredBlock } from "@openodeon/schema";

export type { BlockPatch };

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** RFC 7386: `null` removes a key, an object merges, anything else replaces. */
export function applyMergePatch(target: unknown, patch: unknown): unknown {
  if (!isObject(patch)) return patch;
  const out: Record<string, unknown> = isObject(target) ? { ...target } : {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete out[k];
    else out[k] = applyMergePatch(out[k], v);
  }
  return out;
}

/** Merges two merge patches into one with the effect of `a` then `b`. */
export function composeMergePatch(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...a };
  for (const [k, v] of Object.entries(b)) {
    out[k] = isObject(v) && isObject(out[k]) ? composeMergePatch(out[k], v) : v;
  }
  return out;
}

/** The merge patch that brings `after` back to `before`, for the keys `patch` touched. */
export function inverseMergePatch(before: unknown, patch: Record<string, unknown>) {
  const old = isObject(before) ? before : {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) {
    if (isObject(v) && isObject(old[k])) out[k] = inverseMergePatch(old[k], v);
    else out[k] = old[k] === undefined ? null : structuredClone(old[k]);
  }
  return out;
}

/** The merge patch from `before` to `after`: what changed, `null` for what was removed. */
export function diffMergePatch(before: unknown, after: unknown): Record<string, unknown> {
  const a = isObject(before) ? before : {};
  const b = isObject(after) ? after : {};
  const out: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (b[k] === undefined) {
      if (a[k] !== undefined) out[k] = null;
    } else if (isObject(a[k]) && isObject(b[k])) {
      const inner = diffMergePatch(a[k], b[k]);
      if (Object.keys(inner).length) out[k] = inner;
    } else if (!canonicalEqual(a[k], b[k])) {
      out[k] = b[k];
    }
  }
  return out;
}

/**
 * The merge patch of a block's props that sets `props` (`undefined` removes one), empty when
 * nothing changes. Throws when the block is not in `blocks`.
 */
export function propsPatch(
  blocks: readonly StoredBlock[],
  blockId: string,
  props: Record<string, unknown>,
): Record<string, unknown> {
  const block = findBlock(blocks, blockId);
  if (!block) throw new Error(`no block ${blockId}`);
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(props)) {
    before[k] = block.props[k];
    after[k] = v ?? undefined;
  }
  return diffMergePatch(before, after);
}

/** Two pending updates of one block as one. */
export function mergeBlockPatches(a: BlockPatch, b: BlockPatch): BlockPatch {
  const out: BlockPatch = { ...a, ...b };
  if (a.props && b.props) out.props = composeMergePatch(a.props, b.props);
  return out;
}

/** One operation on a list of blocks, as `pageBlocks.*` and `appBlocks.*` take it. */
export type BlockOp =
  /** Props (a JSON merge patch), variant and placement of one block. */
  | { kind: "block.update"; blockId: string; patch: BlockPatch }
  /** A new block, named by the client. */
  | { kind: "block.add"; block: StoredBlock; parentId: string | null; position?: number }
  | { kind: "block.move"; blockId: string; parentId: string | null; position?: number }
  | { kind: "block.remove"; blockId: string };

/** Block operations that change the structure: sent at once, never merged. */
export const isStructuralOp = (e: { kind: string }) =>
  e.kind === "block.add" || e.kind === "block.move" || e.kind === "block.remove";

const placement = (op: { parentId: string | null; position?: number }) => ({
  parentId: op.parentId,
  ...(op.position === undefined ? {} : { position: op.position }),
});

/** The blocks with an operation applied. Throws as the server would, on a block that is not there. */
export function applyBlockOp(blocks: readonly StoredBlock[], op: BlockOp): StoredBlock[] {
  const list = blocks as StoredBlock[];
  switch (op.kind) {
    case "block.update":
      return updateBlock(list, op.blockId, op.patch);
    case "block.add":
      return addBlock(list, op.block, placement(op));
    case "block.move":
      return moveBlock(list, op.blockId, placement(op));
    case "block.remove":
      return removeBlock(list, op.blockId);
  }
}

/** Where a block sits: its parent (null for the list) and its index among its siblings. */
export function placementOf(
  blocks: readonly StoredBlock[],
  id: string,
): { parentId: string | null; position: number } | null {
  const top = blocks.findIndex((b) => b.id === id);
  if (top >= 0) return { parentId: null, position: top };
  for (const b of blocks) {
    const i = b.children?.findIndex((c) => c.id === id) ?? -1;
    if (i >= 0) return { parentId: b.id, position: i };
  }
  return null;
}

/** The operations that undo `op` on `blocks` (the list before it). */
export function inverseBlockOp(blocks: readonly StoredBlock[], op: BlockOp): BlockOp[] {
  switch (op.kind) {
    case "block.update": {
      const block = findBlock(blocks as StoredBlock[], op.blockId);
      if (!block) return [];
      const patch: BlockPatch = {};
      if (op.patch.props) patch.props = inverseMergePatch(block.props, op.patch.props);
      for (const k of ["variant", "moments"] as const) {
        if (op.patch[k] !== undefined)
          (patch as Record<string, unknown>)[k] =
            block[k] === undefined ? null : structuredClone(block[k]);
      }
      return [{ kind: "block.update", blockId: op.blockId, patch }];
    }
    case "block.add":
      return [{ kind: "block.remove", blockId: op.block.id }];
    case "block.remove": {
      const block = findBlock(blocks as StoredBlock[], op.blockId);
      const at = placementOf(blocks, op.blockId);
      if (!block || !at) return [];
      return [{ kind: "block.add", block: structuredClone(block), ...at }];
    }
    case "block.move": {
      const at = placementOf(blocks, op.blockId);
      if (!at) return [];
      return [{ kind: "block.move", blockId: op.blockId, ...at }];
    }
  }
}

/** The blocks whose content or presence an operation relies on. */
export function blockOpTouches(op: BlockOp): string[] {
  switch (op.kind) {
    case "block.update":
    case "block.remove":
      return [op.blockId];
    case "block.move":
      return op.parentId ? [op.blockId, op.parentId] : [op.blockId];
    case "block.add":
      return op.parentId ? [op.parentId] : [];
  }
}

/** What an undo entry of the same typing shares: the block and the fields an update sets. */
export function blockOpCoalesceKey(op: BlockOp): string | undefined {
  if (op.kind !== "block.update") return undefined;
  const fields = [
    ...Object.keys(op.patch.props ?? {}).map((k) => `props.${k}`),
    ...(["variant", "moments"] as const).filter((k) => op.patch[k] !== undefined),
  ].sort();
  return `${op.blockId}:${fields.join(",")}`;
}

/** The blocks that differ between two lists: changed, added or removed. */
export function changedBlockIds(
  before: readonly StoredBlock[] | undefined,
  after: readonly StoredBlock[] | undefined,
): string[] {
  const index = (blocks: readonly StoredBlock[] | undefined) => {
    const m = new Map<string, string>();
    for (const b of blocks ?? []) {
      const { children, ...own } = b;
      m.set(b.id, canonicalJson({ ...own, children: children?.map((c) => c.id) }));
      for (const c of children ?? []) m.set(c.id, canonicalJson(c));
    }
    return m;
  };
  const a = index(before);
  const b = index(after);
  const out: string[] = [];
  for (const id of new Set([...a.keys(), ...b.keys()])) if (a.get(id) !== b.get(id)) out.push(id);
  return out;
}

/** What an edit depends on, to tell whether someone else changed it meanwhile. */
export interface Touches {
  /** Blocks whose content or presence the edit relies on. */
  blocks: string[];
  /** Fields or parts of the document. */
  fields: string[];
}
