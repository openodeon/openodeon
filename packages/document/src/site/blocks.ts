/**
 * Operations on the blocks of one page: add, update, move and remove a block by id.
 * Pure: each takes the page's blocks and returns the new list. The page write that follows
 * validates the result against the stored schema (one level of children, 200 blocks, unique ids).
 */
import { BLOCK_ID, type StoredBlock } from "@openodeon/schema";
import { ServiceError } from "../errors.ts";

const ID_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";

/** A new block or list item id: 12 characters of the id alphabet. */
export function newBlockId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  let out = "";
  for (const b of bytes) out += ID_ALPHABET[b & 63];
  return out;
}

/** A block as a write may give it: the server names it, and its children, when it has no id. */
export type NewBlock = Omit<StoredBlock, "id" | "children"> & {
  id?: string;
  children?: NewBlock[];
};

/** `block` with an id on itself and on each child that has none. */
export function withIds(block: NewBlock): StoredBlock {
  const { children, ...rest } = block;
  return {
    ...rest,
    id: block.id ?? newBlockId(),
    ...(children ? { children: children.map(withIds) } : {}),
  };
}

export interface Placement {
  /** The section to put the block in. Absent or null: the page itself. */
  parentId?: string | null;
  /** Index among its siblings, from 0. Absent or past the end: last. */
  position?: number;
}

const notFound = () => new ServiceError("block_not_found", 404);

function insert(list: StoredBlock[], block: StoredBlock, position: number | undefined) {
  const at = position === undefined ? list.length : Math.min(Math.max(position, 0), list.length);
  return [...list.slice(0, at), block, ...list.slice(at)];
}

function place(blocks: StoredBlock[], block: StoredBlock, where: Placement): StoredBlock[] {
  if (where.parentId === undefined || where.parentId === null) {
    return insert(blocks, block, where.position);
  }
  const parent = blocks.find((b) => b.id === where.parentId);
  // The stored schema then says whether this block may hold children.
  if (!parent) throw new ServiceError("parent_not_found", 422, { field: "parentId" });
  return blocks.map((b) =>
    b === parent ? { ...b, children: insert(b.children ?? [], block, where.position) } : b,
  );
}

/** The block with this id, among the page's blocks and their children. */
export function findBlock(blocks: readonly StoredBlock[], id: string): StoredBlock | undefined {
  for (const b of blocks) {
    if (b.id === id) return b;
    const child = b.children?.find((c) => c.id === id);
    if (child) return child;
  }
  return undefined;
}

function without(blocks: readonly StoredBlock[], id: string): StoredBlock[] {
  return blocks
    .filter((b) => b.id !== id)
    .map((b) => (b.children ? { ...b, children: b.children.filter((c) => c.id !== id) } : b));
}

export function addBlock(
  blocks: readonly StoredBlock[],
  block: NewBlock,
  where: Placement = {},
): StoredBlock[] {
  const named = withIds(block);
  if (!BLOCK_ID.test(named.id)) throw new ServiceError("invalid_body", 400, { field: "block.id" });
  return place([...blocks], named, where);
}

/** What `page_blocks.update` changes of one block. */
export interface BlockPatch {
  /** A JSON merge patch (RFC 7386) of the block's props: `null` removes a key, a list is replaced. */
  props?: Record<string, unknown>;
  variant?: string | null;
  moments?: StoredBlock["moments"] | null;
}

function mergePatch(target: unknown, patch: unknown): unknown {
  if (typeof patch !== "object" || patch === null || Array.isArray(patch)) return patch;
  const base =
    typeof target === "object" && target !== null && !Array.isArray(target)
      ? { ...(target as Record<string, unknown>) }
      : {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete base[k];
    else base[k] = mergePatch(base[k], v);
  }
  return base;
}

export function updateBlock(
  blocks: readonly StoredBlock[],
  id: string,
  patch: BlockPatch,
): StoredBlock[] {
  if (!findBlock(blocks, id)) throw notFound();
  const apply = (b: StoredBlock): StoredBlock => {
    if (b.id !== id) return b.children ? { ...b, children: b.children.map(apply) } : b;
    const next: Record<string, unknown> = { ...b };
    if (patch.props !== undefined) next.props = mergePatch(b.props, patch.props);
    for (const key of ["variant", "moments"] as const) {
      const v = patch[key];
      if (v === null) delete next[key];
      else if (v !== undefined) next[key] = v;
    }
    return next as unknown as StoredBlock;
  };
  return blocks.map(apply);
}

export function moveBlock(
  blocks: readonly StoredBlock[],
  id: string,
  where: Placement,
): StoredBlock[] {
  const block = findBlock(blocks, id);
  if (!block) throw notFound();
  if (where.parentId === id) throw new ServiceError("parent_not_found", 422, { field: "parentId" });
  return place(without(blocks, id), block, where);
}

export function removeBlock(blocks: readonly StoredBlock[], id: string): StoredBlock[] {
  if (!findBlock(blocks, id)) throw notFound();
  return without(blocks, id);
}
