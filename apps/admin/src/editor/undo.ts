/**
 * Undo and redo of the block editor: a stack per document (a page, the site, the app)
 * for the session. Each entry holds the edits it made and the edits that undo them, both ordinary
 * edits, so an undo is one more saved edit. Typing in one field within a second is one entry. A
 * stack holds 100 entries. Entries on a block or a field another person changed are dropped.
 *
 * What makes two edits "typing in one field", how they merge and what an edit relies on are the
 * document's (`UndoModel`).
 */
import type { Touches } from "./edits.ts";

export const UNDO_LIMIT = 100;
/** Edits of the same field closer than this are one entry. */
export const COALESCE_MS = 1_000;

export interface UndoModel<E> {
  /** Edits of the same target and fields share it, and merge within `COALESCE_MS`. */
  coalesceKey(edit: E): string | undefined;
  /** Two edits of the same typing as one. */
  mergeForward(a: E, b: E): E;
  /** The blocks (a block an edit adds included) and the fields an edit relies on. */
  touches(edit: E): Touches;
}

export interface UndoEntry<E, K extends string = string> {
  key: K;
  forward: E[];
  inverse: E[];
  /** When the entry last grew. */
  at: number;
  coalesce?: string;
}

export class UndoStack<E, K extends string = string> {
  private readonly undos = new Map<K, UndoEntry<E, K>[]>();
  private readonly redos = new Map<K, UndoEntry<E, K>[]>();
  private readonly model: UndoModel<E>;

  constructor(model: UndoModel<E>) {
    this.model = model;
  }

  private list(map: Map<K, UndoEntry<E, K>[]>, key: K): UndoEntry<E, K>[] {
    let l = map.get(key);
    if (!l) map.set(key, (l = []));
    return l;
  }

  /** Records one edit: merged into the last entry when it continues the same typing. */
  record(key: K, edit: E, inverse: E[], at: number): void {
    if (!inverse.length) return;
    const coalesce = this.model.coalesceKey(edit);
    const stack = this.list(this.undos, key);
    const top = stack.at(-1);
    this.redos.delete(key);
    if (top && coalesce && top.coalesce === coalesce && at - top.at < COALESCE_MS) {
      top.forward = [this.model.mergeForward(top.forward[0]!, edit)];
      top.at = at;
      return;
    }
    this.push({ key, forward: [edit], inverse, at, ...(coalesce ? { coalesce } : {}) });
  }

  push(entry: UndoEntry<E, K>, options: { keepRedo?: boolean } = {}): void {
    const stack = this.list(this.undos, entry.key);
    stack.push(entry);
    if (stack.length > UNDO_LIMIT) stack.splice(0, stack.length - UNDO_LIMIT);
    if (!options.keepRedo) this.redos.delete(entry.key);
  }

  takeUndo(key: K): UndoEntry<E, K> | undefined {
    return this.undos.get(key)?.pop();
  }

  takeRedo(key: K): UndoEntry<E, K> | undefined {
    return this.redos.get(key)?.pop();
  }

  pushRedo(entry: UndoEntry<E, K>): void {
    // A redone entry never merges with the typing that follows it.
    const { coalesce: _coalesce, ...rest } = entry;
    this.list(this.redos, entry.key).push(rest);
  }

  canUndo(key: K): boolean {
    return (this.undos.get(key)?.length ?? 0) > 0;
  }

  canRedo(key: K): boolean {
    return (this.redos.get(key)?.length ?? 0) > 0;
  }

  /** Drops the entries that rely on a block or field someone else changed. */
  dropTouching(key: K, changed: Touches): void {
    if (!changed.blocks.length && !changed.fields.length) return;
    const hit = (e: UndoEntry<E, K>) =>
      [...e.forward, ...e.inverse].some((edit) => {
        const t = this.model.touches(edit);
        return (
          t.blocks.some((b) => changed.blocks.includes(b)) ||
          t.fields.some((f) => changed.fields.includes(f))
        );
      });
    for (const map of [this.undos, this.redos]) {
      const l = map.get(key);
      if (l)
        map.set(
          key,
          l.filter((e) => !hit(e)),
        );
    }
  }

  clear(key: K): void {
    this.undos.delete(key);
    this.redos.delete(key);
  }
}
