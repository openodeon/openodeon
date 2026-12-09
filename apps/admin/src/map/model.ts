/**
 * The map editor's documents and edits, on the block editor's draft store
 * (`editor/doc-store.ts`): the map is one document, and each of its features is one,
 * since each is its own resource with its own `updatedAt`. An edit names its document:
 *
 * - `create`, `delete`: a feature comes onto the map or leaves it. Sent at once. A feature deleted
 *   and created again (an undo) is restored, so it keeps its id.
 * - `update`: a merge patch of fields (`null` removes one), the map's or a feature's. Pending
 *   updates of one document merge and go 600 ms after the last.
 * - `publish`, `unpublish`: a feature's status, through the operations of that name. They are not
 *   undone with Mod+Z: publishing is a decision, not an edit.
 *
 * Every document's edits go on one undo stack (the map's, `MAP_KEY`), so Mod+Z takes back the last thing
 * done on the map, whatever feature it was. A `412` re-reads the document and applies the pending
 * edits again unless someone changed a field they change; the map's row is also written by the
 * tiles job (`tiles`), which no edit touches, so its `412` passes without a word.
 */
import { canonicalJson, type MapGeometry, type MapTarget } from "@openodeon/schema";
import type { MapFeatureResource, EventMapResource } from "@openodeon/sdk";
import type { DocModel, StoredDoc } from "../editor/doc-store.ts";
import type { Touches } from "../editor/edits.ts";
import { geometryProblem, storedGeometry } from "./geometry.ts";

/** A feature as the editor holds it: the resource, its server-set fields optional. */
export type FeatureValue = Omit<MapFeatureResource, "updatedAt" | "createdAt" | "schemaVersion"> & {
  updatedAt?: string;
  createdAt?: string;
  schemaVersion?: 1;
};
export type MapValue = EventMapResource;

export type DocKey = "map" | `feature:${string}`;
export const MAP_KEY = "map" as const;
export const featureKey = (id: string): DocKey => `feature:${id}`;
export const featureIdOf = (key: DocKey): string | null =>
  key.startsWith("feature:") ? key.slice("feature:".length) : null;

/**
 * One document of the store. `absent`: a feature the server has never had (one the editor is
 * creating); `deleted`: one it holds as deleted, restorable.
 */
export interface MapDoc extends StoredDoc {
  state: "absent" | "live" | "deleted";
  value: Record<string, unknown> | null;
}

export type MapEdit =
  | { key: DocKey; op: "create"; value: Record<string, unknown> }
  | { key: DocKey; op: "update"; patch: Record<string, unknown> }
  | { key: DocKey; op: "delete" }
  | { key: DocKey; op: "publish" }
  | { key: DocKey; op: "unpublish" };

/** An edit that does not apply: the store refuses it before anything changes. */
export class MapEditError extends Error {
  readonly code: string;
  readonly values: Record<string, unknown>;
  constructor(code: string, values: Record<string, unknown> = {}) {
    super(code);
    this.code = code;
    this.values = values;
  }
}

const same = (a: unknown, b: unknown) => canonicalJson(a ?? null) === canonicalJson(b ?? null);

/** `value` with a merge patch applied: `null` removes a field, anything else replaces it. */
export function applyPatch(
  value: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const out = { ...value };
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === undefined) delete out[k];
    else out[k] = v;
  }
  return out;
}

/** The patch that takes `after` back to `before`, over the fields `patch` changed. */
function inversePatch(before: Record<string, unknown>, patch: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(patch)) out[k] = k in before ? before[k] : null;
  return out;
}

/** Fields the server sets, which no edit sends. */
const SERVER_FIELDS = new Set(["updatedAt", "createdAt", "schemaVersion", "tiles", "tilesUrl"]);

function changedFields(a: Record<string, unknown> | null, b: Record<string, unknown> | null) {
  const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
  return [...keys].filter((k) => !SERVER_FIELDS.has(k) && !same(a?.[k], b?.[k]));
}

/** A geometry checked against the schema's limits and stored as the API stores it. */
function checkedGeometry(g: unknown): MapGeometry {
  const geometry = storedGeometry(g as MapGeometry);
  const problem = geometryProblem(geometry);
  if (problem) throw new MapEditError(problem.code, problem);
  return geometry;
}

/** A feature value with its geometry checked and its fields as the schema allows them. */
function checkedValue(value: Record<string, unknown>): Record<string, unknown> {
  const out = { ...value };
  if (out.geometry) out.geometry = checkedGeometry(out.geometry);
  const g = out.geometry as MapGeometry | undefined;
  // Only an area is raised, and a shape that stands for an item takes its name.
  if (g && g.type !== "Polygon") {
    delete out.height;
    delete out.base;
  }
  if (out.target) delete out.name;
  return out;
}

const fieldsOf = (key: DocKey, fields: readonly string[]) => fields.map((f) => `${key}.${f}`);

export const mapModel: DocModel<MapEdit, MapDoc, DocKey> = {
  keyOf: (edit) => edit.key,
  // One undo stack for the editor: the map's.
  stackOf: () => MAP_KEY,
  apply(doc, edit) {
    switch (edit.op) {
      case "create":
        if (doc.state === "live") throw new MapEditError("already_on_map");
        return { ...doc, state: "live", value: checkedValue(edit.value) };
      case "update": {
        if (doc.state !== "live" || !doc.value) throw new MapEditError("not_on_map");
        const next = applyPatch(doc.value, edit.patch);
        return { ...doc, value: edit.key === MAP_KEY ? next : checkedValue(next) };
      }
      case "delete":
        if (doc.state !== "live") throw new MapEditError("not_on_map");
        return { ...doc, state: "deleted" };
      case "publish":
      case "unpublish":
        if (doc.state !== "live" || !doc.value) throw new MapEditError("not_on_map");
        return {
          ...doc,
          value: { ...doc.value, status: edit.op === "publish" ? "published" : "draft" },
        };
    }
  },
  inverse(doc, edit) {
    switch (edit.op) {
      case "create":
        return [{ key: edit.key, op: "delete" }];
      case "delete":
        return doc.value ? [{ key: edit.key, op: "create", value: doc.value }] : [];
      case "update":
        return doc.value
          ? [{ key: edit.key, op: "update", patch: inversePatch(doc.value, edit.patch) }]
          : [];
      case "publish":
        return [{ key: edit.key, op: "unpublish" }];
      case "unpublish":
        return [{ key: edit.key, op: "publish" }];
    }
  },
  isStructural: (edit) => edit.op !== "update",
  merge(pending, next) {
    if (pending.op !== "update" || next.op !== "update" || pending.key !== next.key) return null;
    return { ...pending, patch: { ...pending.patch, ...next.patch } };
  },
  barrier: (pending, next) => pending.key === next.key && pending.op !== "update",
  conflicts(edits, before, after) {
    const fields = new Set<string>();
    const changed = changedFields(before.value, after.value);
    for (const edit of edits) {
      if (edit.op === "update") {
        for (const f of Object.keys(edit.patch)) if (changed.includes(f)) fields.add(f);
        if (after.state !== "live") fields.add("*");
      } else if (edit.op === "create" || edit.op === "delete") {
        if (before.state !== after.state) fields.add("*");
      }
    }
    const key = edits[0]?.key;
    return { blocks: [], fields: key ? fieldsOf(key, [...fields]) : [] };
  },
  changed(before, after) {
    const fields = changedFields(before.value, after.value);
    const key = (after.value?.id ?? before.value?.id) as string | undefined;
    const docKey: DocKey = before.value && "mapId" in before.value ? featureKey(key!) : MAP_KEY;
    if (!fields.length && before.state === after.state) return { blocks: [], fields: [] };
    return { blocks: [], fields: [...fieldsOf(docKey, fields), `${docKey}.*`] };
  },
  undo: {
    coalesceKey: (edit) =>
      edit.op === "update" ? `${edit.key}:${Object.keys(edit.patch).sort().join(",")}` : undefined,
    mergeForward: (a, b) =>
      a.op === "update" && b.op === "update" ? { ...a, patch: { ...a.patch, ...b.patch } } : b,
    touches(edit): Touches {
      return {
        blocks: [],
        fields:
          edit.op === "update" ? fieldsOf(edit.key, Object.keys(edit.patch)) : [`${edit.key}.*`],
      };
    },
  },
  missingCode: "not_found",
};

// Building features

/** Whether two targets name the same item. */
export const sameTarget = (a: MapTarget | undefined, b: MapTarget | undefined) =>
  !!a && !!b && a.entity === b.entity && a.id === b.id;

/** What can be put on the map from the library: a place, or an item of a custom collection. */
export interface MapItem {
  target: MapTarget;
  /** Its name in the content locale, for lists. */
  label: string;
  /** Its coordinates, when it has some (a place). */
  position?: [number, number];
}

/** The data a row of the library carries when it is dragged onto the map. */
export const DRAG_TYPE = "application/x-odeon-map-item";

export function dragPayload(target: MapTarget): string {
  return JSON.stringify({ entity: target.entity, id: target.id });
}

/** The target a drop carries, or null when it is not one of the library's rows. */
export function readDragPayload(data: string): MapTarget | null {
  try {
    const v = JSON.parse(data) as unknown;
    if (!v || typeof v !== "object") return null;
    const { entity, id } = v as Record<string, unknown>;
    if (typeof entity !== "string" || typeof id !== "string") return null;
    if (entity !== "place" && !entity.startsWith("collection:")) return null;
    return { entity, id };
  } catch {
    return null;
  }
}

/** A new feature's value: a draft at the end of the draw order. */
export function newFeature(o: {
  id: string;
  mapId: string;
  editionId: string;
  geometry: MapGeometry;
  position: number;
  target?: MapTarget;
  extra?: Record<string, unknown>;
}): Record<string, unknown> {
  return {
    id: o.id,
    mapId: o.mapId,
    editionId: o.editionId,
    geometry: o.geometry,
    ...(o.target ? { target: o.target } : {}),
    ...o.extra,
    position: o.position,
    status: "draft",
  };
}
