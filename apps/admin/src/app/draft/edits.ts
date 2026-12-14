/**
 * The edits of the app editor: what an editor does to the app document, each sent as one
 * operation of the API (`appBlocks.*`, `appScreens.*`, `app.update`). The app is one document, so
 * every edit goes into one queue with one `If-Match`. Pure: applying an edit, the edits that undo
 * it, and what it relies on (for the rebase after a `412`).
 *
 * Touches name blocks as `<screen id>/<block id>` (block ids are unique per screen only) and
 * fields as `part:<name>` (a part of the document) and `screen:<id>` (a screen's title and
 * presence).
 */
import { canonicalEqual, type AppIcon, type AppTheme, type StoredBlock } from "@openodeon/schema";
import type { DocModel } from "../../editor/doc-store.ts";
import {
  applyBlockOp,
  blockOpCoalesceKey,
  blockOpTouches,
  changedBlockIds,
  inverseBlockOp,
  isStructuralOp,
  mergeBlockPatches,
  type BlockOp,
  type Touches,
} from "../../editor/edits.ts";

/** A screen of the app document. */
export interface AppScreenDoc {
  id: string;
  title: Record<string, string>;
  blocks: StoredBlock[];
}

/** An entry of the tab bar or of the More tab. */
export interface AppTabDoc {
  id: string;
  screenId: string;
  label?: Record<string, string>;
  icon: AppIcon;
}

/** The app document as `app.get` returns it: `id` and `updatedAt` are null before its first write. */
export interface AppDoc {
  id: string | null;
  eventId: string;
  liveVersion: number | null;
  updatedAt: string | null;
  name?: Record<string, string>;
  iconId?: string;
  splashEnabled?: boolean;
  splashId?: string;
  splashColor?: string;
  homeScreenId: string;
  screens: AppScreenDoc[];
  tabs: AppTabDoc[];
  more: AppTabDoc[];
  theme: AppTheme;
  [part: string]: unknown;
}

/** The parts of the document `app.update` replaces whole. */
export type AppPart =
  | "name"
  | "iconId"
  | "splashEnabled"
  | "splashId"
  | "splashColor"
  | "homeScreenId"
  | "tabs"
  | "more"
  | "theme"
  | "measurement";

export type AppEdit =
  /** A block operation of one screen (`appBlocks.*`). */
  | (BlockOp & { screenId: string })
  /** A new screen at a position, its end by default (`appScreens.create`). */
  | { kind: "screen.add"; screen: AppScreenDoc; position?: number }
  | { kind: "screen.update"; screenId: string; title: Record<string, string> }
  /** Refused here, as by the server, while a tab, a More entry or the home screen names it. */
  | { kind: "screen.remove"; screenId: string }
  /** Parts of the document, each sent whole, `null` removes an optional one (`app.update`). */
  | { kind: "app.update"; patch: Partial<Record<AppPart, unknown>> };

export type AppKey = "app";

/** The error a refused edit throws: the code the API would answer. */
export class AppEditError extends Error {
  readonly code: string;
  /** As a refusal of the API, so the store drops the edit and says why. */
  readonly status = 400;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

/** What names a screen: a tab, a More entry, the home screen. */
export function screenUses(doc: AppDoc, screenId: string): ("tab" | "more" | "home")[] {
  const out: ("tab" | "more" | "home")[] = [];
  if (doc.tabs.some((t) => t.screenId === screenId)) out.push("tab");
  if (doc.more.some((t) => t.screenId === screenId)) out.push("more");
  if (doc.homeScreenId === screenId) out.push("home");
  return out;
}

const isBlockEdit = (e: AppEdit): e is BlockOp & { screenId: string } =>
  e.kind.startsWith("block.");

/**
 * The screens as the app orders them: those of the tab bar, those under More, then the ones no
 * entry opens. The lists of the editor show them this way; the order they are stored in shows
 * nowhere.
 */
export function screensInAppOrder(doc: AppDoc): AppScreenDoc[] {
  const rank = new Map<string, number>();
  for (const entry of [...doc.tabs, ...doc.more])
    if (!rank.has(entry.screenId)) rank.set(entry.screenId, rank.size);
  const at = (s: AppScreenDoc) => rank.get(s.id) ?? rank.size;
  return doc.screens.toSorted((a, b) => at(a) - at(b));
}

export const APP_SCREENS_MAX = 30;

/** The document with an edit applied. Throws as the server would, when it does not apply. */
export function applyAppEdit(doc: AppDoc, edit: AppEdit): AppDoc {
  const screenAt = (id: string) => {
    const i = doc.screens.findIndex((s) => s.id === id);
    if (i < 0) throw new AppEditError("screen_not_found");
    return i;
  };
  const withScreen = (i: number, screen: AppScreenDoc) => {
    const screens = [...doc.screens];
    screens[i] = screen;
    return { ...doc, screens };
  };
  if (isBlockEdit(edit)) {
    const i = screenAt(edit.screenId);
    const s = doc.screens[i]!;
    return withScreen(i, { ...s, blocks: applyBlockOp(s.blocks, edit) });
  }
  switch (edit.kind) {
    case "screen.add": {
      if (doc.screens.some((s) => s.id === edit.screen.id)) throw new AppEditError("invalid_body");
      if (doc.screens.length >= APP_SCREENS_MAX) throw new AppEditError("invalid_body");
      const screens = [...doc.screens];
      const at = Math.min(Math.max(edit.position ?? screens.length, 0), screens.length);
      screens.splice(at, 0, edit.screen);
      return { ...doc, screens };
    }
    case "screen.update": {
      const i = screenAt(edit.screenId);
      return withScreen(i, { ...doc.screens[i]!, title: edit.title });
    }
    case "screen.remove": {
      screenAt(edit.screenId);
      if (screenUses(doc, edit.screenId).length) throw new AppEditError("screen_in_use");
      if (doc.screens.length === 1) throw new AppEditError("invalid_body");
      return { ...doc, screens: doc.screens.filter((s) => s.id !== edit.screenId) };
    }
    case "app.update": {
      const out: AppDoc = { ...doc };
      for (const [k, v] of Object.entries(edit.patch)) {
        if (v === null) delete out[k];
        else if (v !== undefined) out[k] = v;
      }
      return out;
    }
  }
}

/** The edits that undo `edit` on `doc` (the document before it). */
export function inverseAppEdit(doc: AppDoc, edit: AppEdit): AppEdit[] {
  if (isBlockEdit(edit)) {
    const screen = doc.screens.find((s) => s.id === edit.screenId);
    if (!screen) return [];
    const { screenId } = edit;
    return inverseBlockOp(screen.blocks, edit).map((op) => ({ ...op, screenId }));
  }
  switch (edit.kind) {
    case "screen.add":
      return [{ kind: "screen.remove", screenId: edit.screen.id }];
    case "screen.update": {
      const s = doc.screens.find((x) => x.id === edit.screenId);
      return s ? [{ kind: "screen.update", screenId: s.id, title: structuredClone(s.title) }] : [];
    }
    case "screen.remove": {
      const i = doc.screens.findIndex((x) => x.id === edit.screenId);
      if (i < 0) return [];
      return [{ kind: "screen.add", screen: structuredClone(doc.screens[i]!), position: i }];
    }
    case "app.update": {
      const patch: Record<string, unknown> = {};
      for (const k of Object.keys(edit.patch))
        patch[k] = doc[k] === undefined ? null : structuredClone(doc[k]);
      return [{ kind: "app.update", patch }];
    }
  }
}

/** The blocks and fields an edit relies on. */
export function appTouches(edit: AppEdit): Touches {
  if (isBlockEdit(edit))
    return { blocks: blockOpTouches(edit).map((b) => `${edit.screenId}/${b}`), fields: [] };
  switch (edit.kind) {
    case "screen.add":
      return { blocks: [], fields: [] };
    case "screen.update":
    case "screen.remove":
      return { blocks: [], fields: [`screen:${edit.screenId}`] };
    case "app.update":
      return { blocks: [], fields: Object.keys(edit.patch).map((k) => `part:${k}`) };
  }
}

/** The blocks and fields that differ between two versions of the document. */
export function appChanges(before: AppDoc, after: AppDoc): Touches {
  const blocks: string[] = [];
  const fields: string[] = [];
  const old = new Map(before.screens.map((s) => [s.id, s]));
  const next = new Map(after.screens.map((s) => [s.id, s]));
  for (const id of new Set([...old.keys(), ...next.keys()])) {
    const a = old.get(id);
    const b = next.get(id);
    if (!a || !b || !canonicalEqual(a.title, b.title)) fields.push(`screen:${id}`);
    for (const block of changedBlockIds(a?.blocks, b?.blocks)) blocks.push(`${id}/${block}`);
  }
  const parts: AppPart[] = [
    "name",
    "iconId",
    "splashEnabled",
    "splashId",
    "splashColor",
    "homeScreenId",
    "tabs",
    "more",
    "theme",
    "measurement",
  ];
  for (const k of parts) if (!canonicalEqual(before[k], after[k])) fields.push(`part:${k}`);
  return { blocks, fields };
}

function coalesceKey(edit: AppEdit): string | undefined {
  if (isBlockEdit(edit)) {
    const k = blockOpCoalesceKey(edit);
    return k ? `${edit.screenId}/${k}` : undefined;
  }
  if (edit.kind === "screen.update") return `screen/${edit.screenId}:title`;
  if (edit.kind === "app.update") return `app:${Object.keys(edit.patch).sort().join(",")}`;
  return undefined;
}

function mergeEdits(pending: AppEdit, next: AppEdit): AppEdit | null {
  if (pending.kind === "block.update" && next.kind === "block.update")
    return pending.screenId === next.screenId && pending.blockId === next.blockId
      ? { ...pending, patch: mergeBlockPatches(pending.patch, next.patch) }
      : null;
  if (pending.kind === "screen.update" && next.kind === "screen.update")
    return pending.screenId === next.screenId ? next : null;
  if (pending.kind === "app.update" && next.kind === "app.update")
    return { kind: "app.update", patch: { ...pending.patch, ...next.patch } };
  return null;
}

const isStructural = (e: AppEdit) =>
  isStructuralOp(e) || e.kind === "screen.add" || e.kind === "screen.remove";

/** The app document for the block editor's store (`editor/doc-store.ts`). */
export const appModel: DocModel<AppEdit, AppDoc, AppKey> = {
  keyOf: () => "app",
  apply: applyAppEdit,
  inverse: inverseAppEdit,
  isStructural,
  merge: mergeEdits,
  barrier: (pending, next) => {
    const mine = appTouches(next).blocks;
    if (isStructural(pending) && appTouches(pending).blocks.some((b) => mine.includes(b)))
      return true;
    if (pending.kind === "block.add" && next.kind === "block.update")
      return pending.screenId === next.screenId && pending.block.id === next.blockId;
    if (pending.kind === "screen.add" && (next.kind === "screen.update" || isBlockEdit(next)))
      return pending.screen.id === next.screenId;
    return false;
  },
  conflicts: (edits, before, after) => {
    const changed = appChanges(before, after);
    const blocks = new Set(changed.blocks);
    const fields = new Set(changed.fields);
    const own = new Set(
      edits.flatMap((e) => (e.kind === "block.add" ? [`${e.screenId}/${e.block.id}`] : [])),
    );
    const out: Touches = { blocks: [], fields: [] };
    for (const e of edits) {
      const t = appTouches(e);
      for (const b of t.blocks)
        if (!own.has(b) && blocks.has(b) && !out.blocks.includes(b)) out.blocks.push(b);
      for (const f of t.fields) if (fields.has(f) && !out.fields.includes(f)) out.fields.push(f);
    }
    return out;
  },
  changed: appChanges,
  undo: {
    coalesceKey,
    mergeForward: (a, b) => mergeEdits(a, b) ?? b,
    touches: (edit) => {
      const t = appTouches(edit);
      if (edit.kind === "block.add")
        return { ...t, blocks: [...t.blocks, `${edit.screenId}/${edit.block.id}`] };
      if (edit.kind === "screen.add") return { ...t, fields: [`screen:${edit.screen.id}`] };
      return t;
    },
  },
  missingCode: "app_not_found",
};
