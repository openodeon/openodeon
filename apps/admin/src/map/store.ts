/**
 * The map editor's draft store: the map and its features as the API returned
 * them, plus the edits not saved yet (`model.ts`), on the block editor's store. What the
 * canvas and the panes show is `map()` and `features()`, the base with the pending edits applied.
 *
 * Beyond the generic store:
 *
 * - The rules the API checks are checked first, so an edit the server would refuse never shows:
 *   a shape within the schema's limits, at most `MAP_FEATURES_MAX` features, one per target.
 * - `refreshAll()` (on focus and every 30 s) reads the map and its features again: new ones and
 *   changed ones without pending edits come in quietly, and those deleted elsewhere leave.
 * - The order of the features is their `position`; `reorder` writes the positions that changed,
 *   as one undo entry.
 */
import { MAP_FEATURES_MAX, type MapGeometry, type MapTarget } from "@openodeon/schema";
import { newUuid } from "../api/uuid.ts";
import { DocStore, type DocSource, type DocStoreOptions } from "../editor/doc-store.ts";
import {
  featureIdOf,
  featureKey,
  MAP_KEY,
  MapEditError,
  mapModel,
  newFeature,
  sameTarget,
  type DocKey,
  type FeatureValue,
  type MapDoc,
  type MapEdit,
  type MapValue,
} from "./model.ts";

/** What the store needs of the API, so tests can give a fake. */
export interface MapApi {
  getMap(id: string): Promise<MapValue>;
  updateMap(id: string, patch: Record<string, unknown>, ifMatch: string | null): Promise<MapValue>;
  /** Every live feature of a map. */
  listFeatures(mapId: string): Promise<FeatureValue[]>;
  /** A feature, or null when it is not live. */
  getFeature(id: string): Promise<FeatureValue | null>;
  createFeature(body: Record<string, unknown>): Promise<FeatureValue>;
  updateFeature(
    id: string,
    patch: Record<string, unknown>,
    ifMatch: string | null,
  ): Promise<FeatureValue>;
  deleteFeature(id: string, ifMatch: string | null): Promise<void>;
  restoreFeature(id: string): Promise<FeatureValue>;
  publishFeature(id: string, ifMatch: string | null): Promise<FeatureValue>;
  unpublishFeature(id: string, ifMatch: string | null): Promise<FeatureValue>;
}

const live = (v: Record<string, unknown>): MapDoc => ({
  state: "live",
  updatedAt: typeof v.updatedAt === "string" ? v.updatedAt : null,
  value: v,
});

/** Fields of a feature its create body leaves out: the server sets them. */
const SERVER_SET = ["updatedAt", "createdAt", "schemaVersion"];

const strip = (v: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(v).filter(([k]) => !SERVER_SET.includes(k)));

/** The patch from one value to another, over the fields that differ (`null` for removed ones). */
function diff(from: Record<string, unknown>, to: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(from), ...Object.keys(to)])) {
    if (SERVER_SET.includes(k) || k === "id" || k === "mapId" || k === "editionId") continue;
    if (JSON.stringify(from[k]) !== JSON.stringify(to[k])) out[k] = k in to ? to[k] : null;
  }
  return out;
}

export function mapSource(api: MapApi, mapId: string): DocSource<MapEdit, MapDoc, DocKey> {
  return {
    async fetch(key) {
      const id = featureIdOf(key);
      if (!id) return live(await api.getMap(mapId));
      const f = await api.getFeature(id);
      return f ? live(f) : null;
    },
    async send(edit, base) {
      const id = featureIdOf(edit.key);
      if (!id) {
        if (edit.op !== "update") throw new MapEditError("not_supported");
        return live(await api.updateMap(mapId, edit.patch, base.updatedAt));
      }
      switch (edit.op) {
        case "create": {
          if (base.state === "absent") return live(await api.createFeature(strip(edit.value)));
          // Deleted earlier (an undo of a removal): restored, then given the value back.
          let restored =
            base.state === "deleted" ? await api.restoreFeature(id) : (base.value as FeatureValue);
          const patch = diff(restored as Record<string, unknown>, edit.value);
          if (Object.keys(patch).length)
            restored = await api.updateFeature(id, patch, restored.updatedAt ?? null);
          return live(restored);
        }
        case "update":
          return live(await api.updateFeature(id, edit.patch, base.updatedAt));
        case "delete":
          await api.deleteFeature(id, base.updatedAt);
          return { state: "deleted", updatedAt: null, value: base.value };
        case "publish":
          return live(await api.publishFeature(id, base.updatedAt));
        case "unpublish":
          return live(await api.unpublishFeature(id, base.updatedAt));
      }
    },
  };
}

const byPosition = (a: FeatureValue, b: FeatureValue) =>
  a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export class MapStore extends DocStore<MapEdit, MapDoc, DocKey> {
  readonly mapId: string;
  private readonly api: MapApi;
  private featureCache: { revision: number; list: FeatureValue[] } | null = null;

  constructor(api: MapApi, mapId: string, options: DocStoreOptions = {}) {
    super(mapModel, mapSource(api, mapId), options);
    this.api = api;
    this.mapId = mapId;
  }

  /** Reads the map and its features. Throws when the map cannot be read. */
  async load(): Promise<void> {
    const [map, features] = await Promise.all([
      this.api.getMap(this.mapId),
      this.api.listFeatures(this.mapId),
    ]);
    this.setBase(MAP_KEY, live(map));
    for (const f of features) this.setBase(featureKey(f.id), live(f));
    this.changed();
  }

  // Reading

  map(): MapValue | null {
    const d = this.doc(MAP_KEY);
    return d?.state === "live" ? (d.value as MapValue) : null;
  }

  /** The features on the map, in draw order (`position`, then id). */
  features(): FeatureValue[] {
    if (this.featureCache?.revision === this.revision) return this.featureCache.list;
    const list: FeatureValue[] = [];
    for (const key of this.docs.keys()) {
      if (key === MAP_KEY) continue;
      const d = this.doc(key);
      if (d?.state === "live" && d.value) list.push(d.value as FeatureValue);
    }
    list.sort(byPosition);
    this.featureCache = { revision: this.revision, list };
    return list;
  }

  feature(id: string): FeatureValue | null {
    const d = this.doc(featureKey(id));
    return d?.state === "live" ? (d.value as FeatureValue) : null;
  }

  /** The feature standing for `target`, if one is on the map. */
  featureOf(target: MapTarget): FeatureValue | null {
    return this.features().find((f) => sameTarget(f.target, target)) ?? null;
  }

  /** Whether the server has not seen a feature yet (it is being created). */
  isNew(id: string): boolean {
    return this.base(featureKey(id))?.state === "absent";
  }

  canUndo(): boolean {
    return this.undo.canUndo(MAP_KEY);
  }

  canRedo(): boolean {
    return this.undo.canRedo(MAP_KEY);
  }

  // Editing

  /**
   * Puts a new feature on the map, at the end of the draw order. Refused (`MapEditError`) past
   * `MAP_FEATURES_MAX`, for a target already on the map, and for a shape outside the limits.
   */
  createFeature(o: {
    id?: string;
    geometry: MapGeometry;
    target?: MapTarget;
    extra?: Record<string, unknown>;
  }): string {
    const map = this.map();
    if (!map) throw new MapEditError("not_found");
    const features = this.features();
    if (features.length >= MAP_FEATURES_MAX)
      throw new MapEditError("map_full", { max: MAP_FEATURES_MAX });
    if (o.target && this.featureOf(o.target)) throw new MapEditError("target_on_map");
    const id = o.id ?? newUuid();
    const key = featureKey(id);
    const position = features.reduce((m, f) => Math.max(m, f.position + 1), 0);
    const value = newFeature({
      id,
      mapId: map.id,
      editionId: map.editionId,
      geometry: o.geometry,
      position,
      ...(o.target ? { target: o.target } : {}),
      ...(o.extra ? { extra: o.extra } : {}),
    });
    // Checked before the document is added, so a refused shape leaves nothing behind.
    mapModel.apply({ state: "absent", updatedAt: null, value: null }, { key, op: "create", value });
    if (!this.docs.has(key)) this.setBase(key, { state: "absent", updatedAt: null, value: null });
    this.apply({ key, op: "create", value });
    return id;
  }

  /** Changes fields of a feature (`null` clears one). Refused for a shape outside the limits. */
  updateFeature(id: string, patch: Record<string, unknown>): void {
    const target = patch.target as MapTarget | undefined;
    if (target) {
      const other = this.featureOf(target);
      if (other && other.id !== id) throw new MapEditError("target_on_map");
    }
    const current = this.feature(id);
    const full = { ...patch };
    // What the schema allows only with something else goes with it, so the server takes the patch:
    // a height on an area only, a name on scenery only.
    const geometry = patch.geometry as MapGeometry | undefined;
    if (geometry && geometry.type !== "Polygon") {
      if (current?.height !== undefined) full.height = null;
      if (current?.base !== undefined) full.base = null;
    }
    if (target && current?.name !== undefined) full.name = null;
    this.apply({ key: featureKey(id), op: "update", patch: full });
  }

  deleteFeature(id: string): void {
    this.apply({ key: featureKey(id), op: "delete" });
  }

  /** Several features removed as one undo entry. */
  deleteFeatures(ids: readonly string[]): void {
    this.applyAll(ids.map((id) => ({ key: featureKey(id), op: "delete" as const })));
  }

  updateMap(patch: Record<string, unknown>): void {
    this.apply({ key: MAP_KEY, op: "update", patch });
  }

  setPublished(id: string, published: boolean): void {
    this.apply({ key: featureKey(id), op: published ? "publish" : "unpublish" }, { record: false });
  }

  /** Puts the features in this order (ids of features on the map), as one undo entry. */
  reorder(ids: readonly string[]): void {
    const features = this.features();
    const known = new Set(features.map((f) => f.id));
    const order = [
      ...ids.filter((id) => known.has(id)),
      ...features.map((f) => f.id).filter((id) => !ids.includes(id)),
    ];
    const edits: MapEdit[] = [];
    order.forEach((id, position) => {
      if (this.feature(id)!.position !== position)
        edits.push({ key: featureKey(id), op: "update", patch: { position } });
    });
    this.applyAll(edits);
  }

  override undoLast(key: DocKey = MAP_KEY): boolean {
    return super.undoLast(key);
  }

  override redoLast(key: DocKey = MAP_KEY): boolean {
    return super.redoLast(key);
  }

  /** Takes the map as a screen wrote it itself (publish, rebuild the streets). */
  takeMap(map: MapValue): void {
    this.replaceDoc(MAP_KEY, live(map));
  }

  /**
   * Reads the map and its features again. A document without pending edits takes the server's
   * version; one that someone deleted leaves; one someone added comes in.
   */
  async refreshAll(): Promise<void> {
    let map: MapValue;
    let features: FeatureValue[];
    try {
      [map, features] = await Promise.all([
        this.api.getMap(this.mapId),
        this.api.listFeatures(this.mapId),
      ]);
    } catch {
      return;
    }
    let moved = false;
    const take = (key: DocKey, fresh: MapDoc) => {
      const base = this.base(key);
      if (!this.isQuiet(key)) return;
      if (base && base.state === fresh.state && base.updatedAt === fresh.updatedAt) return;
      if (base) this.undo.dropTouching(MAP_KEY, mapModel.changed(base, fresh));
      if (base) {
        const state = this.docs.get(key)!;
        state.base = fresh;
      } else this.setBase(key, fresh);
      this.invalidate(key);
      moved = true;
    };
    take(MAP_KEY, live(map));
    const seen = new Set<string>();
    for (const f of features) {
      seen.add(f.id);
      take(featureKey(f.id), live(f));
    }
    for (const key of this.docs.keys()) {
      const id = featureIdOf(key);
      if (!id || seen.has(id)) continue;
      const base = this.base(key);
      if (base?.state === "live")
        take(key, { state: "deleted", updatedAt: null, value: base.value });
    }
    if (moved) this.changed();
  }
}
