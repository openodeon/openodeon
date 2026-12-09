/**
 * The draft store of the block editor: documents as the API returned them (the
 * base), plus the edits not saved yet. What the editor and the preview show is the base with the
 * edits applied. The website keeps one document per page and one for the site; the app keeps one.
 * What an edit does to a document, how it is undone and what it relies on are the document's
 * (`DocModel`); how it is read and sent, its source's (`DocSource`).
 *
 * Saving: one queue per document. Requests go one at a time, each with the `updatedAt` the previous
 * answer returned as `If-Match`. An update is sent 600 ms after its last edit, and pending updates
 * of the same target merge. Structural edits (add, move, remove) are sent at once, with everything
 * queued before them. `flush()` sends everything now (blur, selection change, before publishing).
 *
 * A `412` re-reads the document. When nothing a pending edit relies on changed (other blocks, or
 * only `updatedAt` after a publish), the edits are applied to the new base and sent again without a
 * word. When a block or a field changed on both sides, saving stops and `conflict` is set until
 * `resolve("theirs" | "mine")`. An edit whose answer was lost (a network error after the server
 * wrote it) is sent again with the old `If-Match`; when the re-read document already reads as that
 * edit made it, the edit counts as saved and is not a conflict. `refresh()` (on focus and every 30 s) takes a newer base quietly
 * when there is nothing pending.
 *
 * Undo is a stack per document for the session (`undo.ts`): each edit records its inverse, so an
 * undo is one more saved edit.
 *
 * The store is plain TypeScript with `subscribe`, read by React through `useSyncExternalStore` and
 * by the preview directly, so a keystroke re-renders no route.
 */
import type { Touches } from "./edits.ts";
import { UndoStack, type UndoModel } from "./undo.ts";

/** A document the store saves: `updatedAt` is its `If-Match`, null before its first write. */
export interface StoredDoc {
  updatedAt: string | null;
}

/** What an edit does to a document of the store. Pure. */
export interface DocModel<E, D extends StoredDoc, K extends string> {
  /** The document an edit applies to. */
  keyOf(edit: E): K;
  /** The document with an edit applied. Throws as the server would, when it does not apply. */
  apply(doc: D, edit: E): D;
  /** The edits that undo `edit` on `doc` (the document before it). */
  inverse(doc: D, edit: E): E[];
  /** Sent at once, never merged (add, move, remove). */
  isStructural(edit: E): boolean;
  /** `next` merged into the pending `pending` when they update the same target, else null. */
  merge(pending: E, next: E): E | null;
  /** Whether `next` may not merge into an update queued before `pending`. */
  barrier(pending: E, next: E): boolean;
  /** The blocks and fields `edits`, made on `before`, rely on that changed in `after`. */
  conflicts(edits: readonly E[], before: D, after: D): Touches;
  /** The blocks and fields that differ between two versions of a document. */
  changed(before: D, after: D): Touches;
  undo: UndoModel<E>;
  /**
   * The undo stack a document's edits go on: its own by default. A screen whose documents are
   * edited together (a map and its features) names one stack for all of them, so an undo takes
   * the last edit whatever document it touched.
   */
  stackOf?(key: K): K;
  /** The error code of a document the server no longer has. */
  missingCode: string;
}

/** What the store needs of the API. */
export interface DocSource<E, D, K> {
  /** The document as the server holds it now; null when there is none. */
  fetch(key: K): Promise<D | null>;
  /** Sends one edit with the base's `updatedAt` as `If-Match`; answers the document after it. */
  send(edit: E, base: D): Promise<D>;
}

/** How long after its last edit an update is sent. */
export const SAVE_DELAY_MS = 600;
/** How long after a network failure a queue tries again. */
export const RETRY_MS = 5_000;

export type SaveStatus = "idle" | "pending" | "saving" | "saved" | "error" | "conflict";

/** A refused write: the edit was dropped, the reason is shown. */
export interface SaveError<K extends string = string> {
  key: K;
  /** The API's error code, `network`, or `internal`. */
  code: string;
  /** Whether the edit is still pending and will be sent again (network, server errors). */
  retrying: boolean;
}

/** A block or field changed by someone else and by this editor. */
export interface Conflict<D = unknown, K extends string = string> {
  key: K;
  /** The blocks and fields changed on both sides (a removed block counts). */
  touches: Touches;
  /** The document as the server holds it now. */
  theirs: D;
}

export interface SaveState<D = unknown, K extends string = string> {
  status: SaveStatus;
  /** The last refused or failed write, until the next success. */
  error: SaveError<K> | null;
  conflicts: Conflict<D, K>[];
}

interface Queued<E> {
  edit: E;
  /** When it may be sent: its last edit plus the delay, or now. */
  due: number;
}

interface DocState<E, D> {
  base: D;
  queue: Queued<E>[];
  inFlight: E | null;
  conflict: Conflict<D, string> | null;
  /** The base with every pending edit applied, cached until the state changes. */
  view: D | null;
  timer: ReturnType<typeof setTimeout> | null;
}

export interface DocStoreOptions {
  /** The clock and the timers, replaced in tests. */
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (t: ReturnType<typeof setTimeout>) => void;
  delayMs?: number;
}

const errorInfo = (err: unknown): { status: number; code: string } => {
  const e = err as { status?: unknown; code?: unknown };
  if (typeof e?.status === "number" && typeof e.code === "string")
    return { status: e.status, code: e.code };
  if (err instanceof TypeError) return { status: 0, code: "network" };
  return { status: 500, code: "internal" };
};

export class DocStore<E, D extends StoredDoc, K extends string> {
  protected readonly model: DocModel<E, D, K>;
  private readonly source: DocSource<E, D, K>;
  protected readonly now: () => number;
  private readonly setTimer: NonNullable<DocStoreOptions["setTimer"]>;
  private readonly clearTimer: NonNullable<DocStoreOptions["clearTimer"]>;
  private readonly delay: number;
  protected readonly docs = new Map<K, DocState<E, D>>();
  private listeners = new Set<() => void>();
  private saveState: SaveState<D, K> = { status: "idle", error: null, conflicts: [] };
  private savedOnce = false;
  private version = 0;
  private disposed = false;
  readonly undo: UndoStack<E, K>;

  constructor(model: DocModel<E, D, K>, source: DocSource<E, D, K>, options: DocStoreOptions) {
    this.model = model;
    this.source = source;
    this.undo = new UndoStack<E, K>(model.undo);
    this.now = options.now ?? Date.now;
    this.setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = options.clearTimer ?? ((t) => clearTimeout(t));
    this.delay = options.delayMs ?? SAVE_DELAY_MS;
  }

  /** The undo stack of a document's edits (`DocModel.stackOf`). */
  protected stackOf(key: K): K {
    return this.model.stackOf?.(key) ?? key;
  }

  // Reading

  /** Bumped by every change: the preview re-renders when it moves. */
  get revision(): number {
    return this.version;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** A document as the editor shows it, or null when the store does not hold it. */
  doc(key: K): D | null {
    return this.view(key);
  }

  /** The document as the server last returned it. */
  base(key: K): D | null {
    return this.docs.get(key)?.base ?? null;
  }

  save(): SaveState<D, K> {
    return this.saveState;
  }

  /** Whether an edit has not reached the server yet. */
  hasUnsaved(): boolean {
    for (const d of this.docs.values()) if (d.inFlight || d.queue.length || d.conflict) return true;
    return false;
  }

  // Editing

  /**
   * Applies an edit to the draft and queues it. Throws, changing nothing, when it does not apply
   * (a block that is not there). `record: false` keeps it off the undo stack.
   */
  apply(edit: E, options: { record?: boolean } = {}): void {
    const key = this.model.keyOf(edit);
    const doc = this.docs.get(key);
    if (!doc) throw new Error(`no document ${key}`);
    const before = this.view(key)!;
    this.model.apply(before, edit);
    if (options.record !== false)
      this.undo.record(this.stackOf(key), edit, this.model.inverse(before, edit), this.now());
    this.enqueue(doc, edit);
    this.invalidate(key);
    this.changed();
    this.pump(key);
  }

  /** Several edits as one undo entry (a duplicate, a move into a section). */
  applyAll(edits: readonly E[]): void {
    if (!edits.length) return;
    const key = this.model.keyOf(edits[0]!);
    const inverses: E[] = [];
    for (const edit of edits) {
      const before = this.view(this.model.keyOf(edit))!;
      inverses.unshift(...this.model.inverse(before, edit));
      this.apply(edit, { record: false });
    }
    this.undo.push({
      key: this.stackOf(key),
      forward: [...edits],
      inverse: inverses,
      at: this.now(),
    });
  }

  /** Undoes the last entry of a document's stack. Returns whether there was one. */
  undoLast(key: K): boolean {
    const entry = this.undo.takeUndo(key);
    if (!entry) return false;
    try {
      for (const e of entry.inverse) this.apply(e, { record: false });
    } catch {
      // A block someone removed meanwhile: the entry no longer applies.
      return false;
    }
    this.undo.pushRedo(entry);
    this.changed();
    return true;
  }

  redoLast(key: K): boolean {
    const entry = this.undo.takeRedo(key);
    if (!entry) return false;
    try {
      for (const e of entry.forward) this.apply(e, { record: false });
    } catch {
      return false;
    }
    this.undo.push(entry, { keepRedo: true });
    this.changed();
    return true;
  }

  /** Sends every pending edit now. Resolves when the queues are empty or stopped. */
  async flush(): Promise<void> {
    const t = this.now();
    for (const [key, doc] of this.docs) {
      for (const q of doc.queue) q.due = Math.min(q.due, t);
      this.pump(key);
    }
    await this.idle();
  }

  /** Resolves when no request is in flight and nothing is due. */
  idle(): Promise<void> {
    return new Promise((resolve) => {
      const check = () => {
        const busy = [...this.docs.values()].some(
          (d) =>
            d.inFlight ||
            (d.queue.length && !d.conflict && this.saveState.error?.retrying !== true),
        );
        if (!busy || this.disposed) {
          off();
          resolve();
        }
      };
      const off = this.subscribe(check);
      check();
    });
  }

  /**
   * Settles a conflict. `theirs` drops this editor's pending edits of the document and shows the
   * server's. `mine` sends them again over the server's version, dropping those that no longer apply.
   */
  resolve(key: K, choice: "theirs" | "mine"): void {
    const doc = this.docs.get(key);
    if (!doc?.conflict) return;
    const theirs = doc.conflict.theirs;
    const edits = doc.queue.map((q) => q.edit);
    this.undo.dropTouching(this.stackOf(key), this.model.changed(doc.base, theirs));
    doc.base = theirs;
    doc.conflict = null;
    doc.queue = [];
    if (choice === "mine") {
      let cur = theirs;
      for (const edit of edits) {
        try {
          cur = this.model.apply(cur, edit);
          doc.queue.push({ edit, due: this.now() });
        } catch {
          // Its block is gone.
        }
      }
    }
    this.invalidate(key);
    this.changed();
    this.pump(key);
  }

  /**
   * Reads a document again. A newer version replaces the base when nothing is pending; with
   * pending edits the next write finds out through its `412`.
   */
  async refresh(key: K): Promise<void> {
    const doc = this.docs.get(key);
    if (!doc || doc.inFlight || doc.queue.length || doc.conflict) return;
    let fresh: D | null;
    try {
      fresh = await this.source.fetch(key);
    } catch {
      return;
    }
    if (!fresh || doc.inFlight || doc.queue.length || fresh.updatedAt === doc.base.updatedAt)
      return;
    this.undo.dropTouching(this.stackOf(key), this.model.changed(doc.base, fresh));
    doc.base = fresh;
    this.invalidate(key);
    this.changed();
  }

  /**
   * Takes a document a screen wrote or read itself. Ignored while edits of it are pending: their
   * answers bring the newer one.
   */
  protected replaceDoc(key: K, base: D): void {
    const state = this.docs.get(key);
    if (state && (state.inFlight || state.queue.length)) return;
    if (state) state.base = base;
    else this.setBase(key, base);
    this.invalidate(key);
    this.changed();
  }

  /** Drops a document the server no longer has. */
  forget(key: K): void {
    const doc = this.docs.get(key);
    if (doc?.timer) this.clearTimer(doc.timer);
    this.docs.delete(key);
    if (this.stackOf(key) === key) this.undo.clear(key);
    this.invalidated(key);
    this.changed();
  }

  dispose(): void {
    this.disposed = true;
    for (const d of this.docs.values()) if (d.timer) this.clearTimer(d.timer);
    this.listeners.clear();
  }

  // For the stores built on this one

  protected setBase(key: K, base: D) {
    this.docs.set(key, {
      base,
      queue: [],
      inFlight: null,
      conflict: null,
      view: null,
      timer: null,
    });
    this.invalidated(key);
  }

  /** Whether a document's queue holds nothing and nothing of it is in flight. */
  protected isQuiet(key: K): boolean {
    const doc = this.docs.get(key);
    return !doc || (!doc.inFlight && !doc.queue.length);
  }

  /** Called when what a document shows may have changed: drop what is derived from it. */
  protected invalidated(_key: K): void {}

  protected invalidate(key: K) {
    const doc = this.docs.get(key);
    if (doc) doc.view = null;
    this.invalidated(key);
  }

  protected changed() {
    this.version++;
    this.updateSaveState();
    for (const l of this.listeners) l();
  }

  // Internals

  private view(key: K): D | null {
    const doc = this.docs.get(key);
    if (!doc) return null;
    if (!doc.view) {
      let cur = doc.base;
      for (const e of [...(doc.inFlight ? [doc.inFlight] : []), ...doc.queue.map((q) => q.edit)]) {
        try {
          cur = this.model.apply(cur, e);
        } catch {
          // An edit that no longer applies shows as nothing until the queue drops it.
        }
      }
      doc.view = cur;
    }
    return doc.view;
  }

  private enqueue(doc: DocState<E, D>, edit: E) {
    const t = this.now();
    if (this.model.isStructural(edit)) {
      for (const q of doc.queue) q.due = t;
      doc.queue.push({ edit, due: t });
      return;
    }
    // The pending update of the same target, with nothing after it that touches that target.
    for (let i = doc.queue.length - 1; i >= 0; i--) {
      const q = doc.queue[i]!;
      const merged = this.model.merge(q.edit, edit);
      if (merged) {
        q.edit = merged;
        q.due = t + this.delay;
        return;
      }
      if (this.model.barrier(q.edit, edit)) break;
    }
    doc.queue.push({ edit, due: t + this.delay });
  }

  private pump(key: K) {
    const doc = this.docs.get(key);
    if (!doc || this.disposed || doc.inFlight || doc.conflict) return;
    if (doc.timer) {
      this.clearTimer(doc.timer);
      doc.timer = null;
    }
    const head = doc.queue[0];
    if (!head) return this.notifySave();
    const wait = head.due - this.now();
    if (wait > 0) {
      doc.timer = this.setTimer(() => {
        doc.timer = null;
        this.pump(key);
      }, wait);
      return this.notifySave();
    }
    doc.queue.shift();
    doc.inFlight = head.edit;
    this.notifySave();
    void this.send(key, doc, head.edit);
  }

  private async send(key: K, doc: DocState<E, D>, edit: E) {
    try {
      const next = await this.source.send(edit, doc.base);
      if (this.docs.get(key) !== doc) return;
      doc.base = next;
      doc.inFlight = null;
      this.savedOnce = true;
      if (this.saveState.error?.key === key) this.saveState = { ...this.saveState, error: null };
      this.invalidate(key);
    } catch (err) {
      if (this.docs.get(key) !== doc) return;
      const { status, code } = errorInfo(err);
      if (status === 412) return this.rebase(key, doc, edit);
      if (status === 0 || status >= 500) {
        // Kept, and sent again later.
        doc.queue.unshift({ edit, due: this.now() + RETRY_MS });
        doc.inFlight = null;
        this.saveState = { ...this.saveState, error: { key, code, retrying: true } };
      } else {
        // Refused: the edit is dropped and the reason shown.
        doc.inFlight = null;
        this.saveState = { ...this.saveState, error: { key, code, retrying: false } };
        this.invalidate(key);
      }
    }
    this.changed();
    this.pump(key);
  }

  private async rebase(key: K, doc: DocState<E, D>, inFlight: E) {
    let fresh: D | null;
    try {
      fresh = await this.source.fetch(key);
      if (!fresh) {
        const code = this.model.missingCode;
        throw Object.assign(new Error(code), { status: 404, code });
      }
    } catch (err) {
      doc.queue.unshift({ edit: inFlight, due: this.now() + RETRY_MS });
      doc.inFlight = null;
      const { code } = errorInfo(err);
      this.saveState = { ...this.saveState, error: { key, code, retrying: true } };
      this.changed();
      this.pump(key);
      return;
    }
    if (this.docs.get(key) !== doc) return;
    // The in-flight edit may be the one that moved the document on: then the rest goes on from it.
    const landed = this.landed(doc.base, inFlight, fresh);
    if (landed) {
      this.savedOnce = true;
      if (this.saveState.error?.key === key) this.saveState = { ...this.saveState, error: null };
    }
    const before = landed ?? doc.base;
    const edits = landed
      ? doc.queue.map((q) => q.edit)
      : [inFlight, ...doc.queue.map((q) => q.edit)];
    const touches = this.model.conflicts(edits, before, fresh);
    doc.inFlight = null;
    doc.queue = edits.map((edit) => ({ edit, due: this.now() }));
    if (touches.blocks.length || touches.fields.length) {
      doc.base = before;
      doc.conflict = { key, touches, theirs: fresh };
    } else {
      this.undo.dropTouching(this.stackOf(key), this.model.changed(before, fresh));
      doc.base = fresh;
    }
    this.invalidate(key);
    this.changed();
    this.pump(key);
  }

  /**
   * `base` with `edit` applied, when `fresh` already reads that way in every block and field the
   * edit changes: the server wrote it. Else null.
   */
  private landed(base: D, edit: E, fresh: D): D | null {
    let mine: D;
    try {
      mine = this.model.apply(base, edit);
    } catch {
      return null;
    }
    const both = (a: D, b: D): Touches => {
      const c = this.model.changed(a, b);
      const t = this.model.conflicts([edit], a, b);
      return { blocks: [...c.blocks, ...t.blocks], fields: [...c.fields, ...t.fields] };
    };
    const did = both(base, mine);
    if (!did.blocks.length && !did.fields.length) return null;
    const differs = both(mine, fresh);
    if (did.blocks.some((b) => differs.blocks.includes(b))) return null;
    if (did.fields.some((f) => differs.fields.includes(f))) return null;
    return mine;
  }

  /** Tells the listeners when only the save state moved. */
  private notifySave() {
    if (this.updateSaveState()) for (const l of this.listeners) l();
  }

  private updateSaveState(): boolean {
    const conflicts = [...this.docs.values()].flatMap((d) =>
      d.conflict ? [d.conflict as Conflict<D, K>] : [],
    );
    const docs = [...this.docs.values()];
    let status: SaveStatus;
    if (conflicts.length) status = "conflict";
    else if (docs.some((d) => d.inFlight)) status = "saving";
    else if (this.saveState.error) status = "error";
    else if (docs.some((d) => d.queue.length)) status = "pending";
    else status = this.savedOnce ? "saved" : "idle";
    const prev = this.saveState;
    if (
      prev.status !== status ||
      prev.conflicts.length !== conflicts.length ||
      prev.conflicts.some((c, i) => c !== conflicts[i])
    ) {
      this.saveState = { ...prev, status, conflicts };
      return true;
    }
    return false;
  }
}
