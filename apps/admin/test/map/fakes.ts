/**
 * A fake of the map editor's API (`MapApi`): one map and its features held in memory, with
 * `updatedAt` checked as `If-Match` and the server's rules (one feature per target, rounding left
 * to the store). `sent` records each write; `hold()` keeps the next answer back until released.
 */
import type { FeatureValue, MapValue } from "../../src/map/model.ts";
import { MapStore, type MapApi } from "../../src/map/store.ts";

export const MAP_ID = "00000000-0000-4000-8000-0000000000a1";
export const EDITION_ID = "00000000-0000-4000-8000-000000000002";

let clock = 0;
const stamp = () => new Date(Date.UTC(2027, 0, 1) + ++clock * 1000).toISOString();

const fail = (status: number, code: string) => Object.assign(new Error(code), { status, code });

export function baseMap(extra: Partial<MapValue> = {}): MapValue {
  return {
    id: MAP_ID,
    editionId: EDITION_ID,
    name: { en: "Grounds" },
    basemap: "none",
    position: 0,
    status: "draft",
    schemaVersion: 1,
    updatedAt: stamp(),
    createdAt: stamp(),
    ...extra,
  };
}

export function feature(id: string, extra: Partial<FeatureValue> = {}): FeatureValue {
  return {
    id,
    mapId: MAP_ID,
    editionId: EDITION_ID,
    geometry: { type: "Point", coordinates: [6.135, 45.902] },
    position: 0,
    status: "draft",
    schemaVersion: 1,
    updatedAt: stamp(),
    createdAt: stamp(),
    ...extra,
  };
}

export class FakeMapApi implements MapApi {
  map: MapValue;
  features = new Map<string, { value: FeatureValue; deleted: boolean }>();
  sent: { op: string; id: string; ifMatch: string | null; body?: unknown }[] = [];

  constructor(map = baseMap(), features: FeatureValue[] = []) {
    this.map = map;
    for (const f of features) this.features.set(f.id, { value: f, deleted: false });
  }

  /** Another writer (a person, the tiles job) changes the map. */
  touchMap(patch: Partial<MapValue>) {
    this.map = { ...this.map, ...patch, updatedAt: stamp() };
  }

  touchFeature(id: string, patch: Partial<FeatureValue>) {
    const f = this.features.get(id)!;
    f.value = { ...f.value, ...patch, updatedAt: stamp() };
  }

  private live(id: string) {
    const f = this.features.get(id);
    if (!f || f.deleted) throw fail(404, "not_found");
    return f;
  }

  private check(current: string | undefined, ifMatch: string | null) {
    if (ifMatch && ifMatch !== current) throw fail(412, "version_mismatch");
  }

  async getMap() {
    return this.map;
  }

  async updateMap(_id: string, patch: Record<string, unknown>, ifMatch: string | null) {
    this.sent.push({ op: "map.update", id: this.map.id, ifMatch, body: patch });
    this.check(this.map.updatedAt, ifMatch);
    const next = { ...this.map } as Record<string, unknown>;
    for (const [k, v] of Object.entries(patch))
      if (v === null) delete next[k];
      else next[k] = v;
    this.map = { ...(next as MapValue), updatedAt: stamp() };
    return this.map;
  }

  async listFeatures() {
    return [...this.features.values()].filter((f) => !f.deleted).map((f) => f.value);
  }

  async getFeature(id: string) {
    const f = this.features.get(id);
    return f && !f.deleted ? f.value : null;
  }

  async createFeature(body: Record<string, unknown>) {
    const id = body.id as string;
    this.sent.push({ op: "create", id, ifMatch: null, body });
    const target = body.target as { entity: string; id: string } | undefined;
    if (
      target &&
      [...this.features.values()].some(
        (f) =>
          !f.deleted && f.value.target?.entity === target.entity && f.value.target.id === target.id,
      )
    )
      throw fail(409, "target_on_map");
    const value = { ...(body as FeatureValue), updatedAt: stamp(), createdAt: stamp() };
    this.features.set(id, { value, deleted: false });
    return value;
  }

  async updateFeature(id: string, patch: Record<string, unknown>, ifMatch: string | null) {
    this.sent.push({ op: "update", id, ifMatch, body: patch });
    const f = this.live(id);
    this.check(f.value.updatedAt, ifMatch);
    const next = { ...f.value } as Record<string, unknown>;
    for (const [k, v] of Object.entries(patch))
      if (v === null) delete next[k];
      else next[k] = v;
    f.value = { ...(next as FeatureValue), updatedAt: stamp() };
    return f.value;
  }

  async deleteFeature(id: string, ifMatch: string | null) {
    this.sent.push({ op: "delete", id, ifMatch });
    const f = this.live(id);
    this.check(f.value.updatedAt, ifMatch);
    f.deleted = true;
  }

  async restoreFeature(id: string) {
    this.sent.push({ op: "restore", id, ifMatch: null });
    const f = this.features.get(id);
    if (!f?.deleted) throw fail(404, "not_found");
    f.deleted = false;
    f.value = { ...f.value, updatedAt: stamp() };
    return f.value;
  }

  async publishFeature(id: string, ifMatch: string | null) {
    this.sent.push({ op: "publish", id, ifMatch });
    const f = this.live(id);
    this.check(f.value.updatedAt, ifMatch);
    f.value = { ...f.value, status: "published", updatedAt: stamp() };
    return f.value;
  }

  async unpublishFeature(id: string, ifMatch: string | null) {
    this.sent.push({ op: "unpublish", id, ifMatch });
    const f = this.live(id);
    this.check(f.value.updatedAt, ifMatch);
    f.value = { ...f.value, status: "draft", updatedAt: stamp() };
    return f.value;
  }
}

export async function fakeMap(features: FeatureValue[] = [], map = baseMap(), delayMs = 0) {
  const api = new FakeMapApi(map, features);
  const store = new MapStore(api, MAP_ID, { delayMs });
  await store.load();
  return { api, store };
}
