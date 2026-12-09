/**
 * Where the outline's commands put a block: one level of children under a
 * section, a section never inside a section. Pure, over the page's blocks; each answer is the
 * `{ parentId, position }` of one `moveBlock`, so every command is one undo entry. A position is
 * counted after the block left its place, as `moveBlock` places it.
 */
import { placementOf } from "./edits.ts";
import type { StoredBlock } from "@openodeon/schema";

export interface Where {
  parentId: string | null;
  position: number;
}

export const isSection = (b: StoredBlock | undefined) => !!b && b.type.startsWith("section@");

function siblings(blocks: readonly StoredBlock[], parentId: string | null): readonly StoredBlock[] {
  if (!parentId) return blocks;
  return blocks.find((b) => b.id === parentId)?.children ?? [];
}

/** One place up: before the previous sibling, or out of the section above its first child. */
export function moveUp(blocks: readonly StoredBlock[], id: string): Where | null {
  const at = placementOf(blocks, id);
  if (!at) return null;
  if (at.position > 0) return { parentId: at.parentId, position: at.position - 1 };
  if (at.parentId) {
    const section = placementOf(blocks, at.parentId)!;
    return { parentId: null, position: section.position };
  }
  return null;
}

/** One place down: after the next sibling, or out of the section below its last child. */
export function moveDown(blocks: readonly StoredBlock[], id: string): Where | null {
  const at = placementOf(blocks, id);
  if (!at) return null;
  const list = siblings(blocks, at.parentId);
  if (at.position < list.length - 1) return { parentId: at.parentId, position: at.position + 1 };
  if (at.parentId) {
    const section = placementOf(blocks, at.parentId)!;
    // The block leaves the section first, so the section keeps its index.
    return { parentId: null, position: section.position + 1 };
  }
  return null;
}

/** The section a top-level block can go into: the one just above it. */
export function sectionAbove(blocks: readonly StoredBlock[], id: string): StoredBlock | null {
  const at = placementOf(blocks, id);
  const block = blocks.find((b) => b.id === id);
  if (!at || at.parentId || !block || isSection(block) || at.position === 0) return null;
  const prev = blocks[at.position - 1];
  return isSection(prev) ? prev! : null;
}

/** Into a section, at its end (or at `position`). Null for a section or a child. */
export function intoSection(
  blocks: readonly StoredBlock[],
  id: string,
  sectionId: string,
  position?: number,
): Where | null {
  const block = blocks.find((b) => b.id === id);
  const section = blocks.find((b) => b.id === sectionId);
  if (!block || isSection(block) || !isSection(section)) return null;
  const count = section!.children?.length ?? 0;
  return { parentId: sectionId, position: Math.min(position ?? count, count) };
}

/** Out of its section, just after it. */
export function outOfSection(blocks: readonly StoredBlock[], id: string): Where | null {
  const at = placementOf(blocks, id);
  if (!at?.parentId) return null;
  const section = placementOf(blocks, at.parentId)!;
  return { parentId: null, position: section.position + 1 };
}

/** The sections of a page, for "move into section". */
export function sections(blocks: readonly StoredBlock[]): StoredBlock[] {
  return blocks.filter(isSection);
}

/**
 * The rows of the outline in order, the children of the sections that are open. Used for the
 * tree's keyboard: Up and Down move through it.
 */
export function visibleRows(
  blocks: readonly StoredBlock[],
  collapsed: ReadonlySet<string>,
): { block: StoredBlock; parentId: string | null; depth: number }[] {
  const out: { block: StoredBlock; parentId: string | null; depth: number }[] = [];
  for (const b of blocks) {
    out.push({ block: b, parentId: null, depth: 1 });
    if (!collapsed.has(b.id))
      for (const c of b.children ?? []) out.push({ block: c, parentId: b.id, depth: 2 });
  }
  return out;
}

/** The block that takes the focus when `id` is removed: the next one, else the one before. */
export function neighbour(
  blocks: readonly StoredBlock[],
  id: string,
  collapsed: ReadonlySet<string>,
): string | null {
  const rows = visibleRows(blocks, collapsed).filter((r) => r.parentId !== id);
  const i = rows.findIndex((r) => r.block.id === id);
  if (i < 0) return null;
  return rows[i + 1]?.block.id ?? rows[i - 1]?.block.id ?? null;
}
