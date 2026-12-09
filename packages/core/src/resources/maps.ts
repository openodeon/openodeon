/**
 * What differs for the map: the rules the schema leaves to the API.
 *
 * - Coordinates are rounded to `MAP_COORDINATE_DECIMALS` on write (`roundGeometry`,
 *   `roundCoordinate`), before validation: a feature's geometry, a map's bounds, view and center, and
 *   its overlays' corners (`normalize`).
 * - A map's `tiles` is the server's (`serverSet`): read from its column, never written by a client,
 *   set by the `map.tiles` job. A write that changes `bounds` or `basemap`, creates or restores a
 *   map with streets, or deletes a map holding a file enqueues that job (`MapTilesHooks`), in the
 *   write's transaction. Its overlays' images are media of the organization, checked like any
 *   media field.
 * - A feature's `target` names a live place of the map's event or a live item of the named
 *   custom collection in that event; a map holds at most one live feature per target and at most
 *   `MAP_FEATURES_MAX` live features. `mapId` is a map of the feature's edition (the generic
 *   reference check, `owner.ts`).
 * - A map with live features cannot be deleted (`409 map_not_empty`), as a collection with live
 *   items cannot: its features are deleted first, or the map is unpublished.
 */
import type { Tx } from "@openodeon/db";
import {
  MAP_FEATURES_MAX,
  roundCoordinate,
  roundGeometry,
  type MapGeometry,
  type MapTarget,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { ServiceError } from "../errors.ts";
import type { Doc, ListFilterSpec, ResourceHooks, ResourceSpec } from "./define.ts";
import { changed } from "./festival.ts";
import { checkIds } from "./owner.ts";

// Rounding (normalize)

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

const round = (v: unknown) => (isNumber(v) ? roundCoordinate(v) : v);

/** A list of positions with every number rounded; anything else unchanged. */
const roundPositions = (v: unknown) =>
  Array.isArray(v) ? v.map((p) => (Array.isArray(p) ? p.map(round) : p)) : v;

const isPosition = (p: unknown) => Array.isArray(p) && p.length >= 2 && p.every(isNumber);
const isPositions = (v: unknown) => Array.isArray(v) && v.every(isPosition);

/** Whether `g` has the shape `roundGeometry` reads; its limits are the schema's to check. */
function isGeometryShape(g: unknown): g is MapGeometry {
  if (!isObject(g)) return false;
  switch (g.type) {
    case "Point":
      return isPosition(g.coordinates);
    case "LineString":
      return isPositions(g.coordinates);
    case "Polygon":
      return Array.isArray(g.coordinates) && g.coordinates.every(isPositions);
    default:
      return false;
  }
}

/** A geometry as stored: rounded, a polygon's ring closed (`roundGeometry`), keys kept. */
export function normalizeGeometry(g: unknown): unknown {
  return isGeometryShape(g) ? { ...g, ...roundGeometry(g) } : g;
}

/** An object's numeric `keys` rounded. */
const roundKeys =
  (...keys: string[]) =>
  (v: unknown): unknown =>
    isObject(v) ? { ...v, ...Object.fromEntries(keys.map((k) => [k, round(v[k])])) } : v;

function normalizeOverlays(v: unknown): unknown {
  if (!Array.isArray(v)) return v;
  return v.map((o) => (isObject(o) ? { ...o, corners: roundPositions(o.corners) } : o));
}

export const mapNormalize: ResourceSpec["normalize"] = {
  bounds: roundKeys("west", "south", "east", "north"),
  center: roundKeys("latitude", "longitude"),
  view: roundKeys("west", "south", "east", "north"),
  overlays: normalizeOverlays,
};

export const mapFeatureNormalize: ResourceSpec["normalize"] = { geometry: normalizeGeometry };

// Maps

/** Fields of a map only the server writes: its tile file, set by the `map.tiles` job. */
export const MAP_SERVER_SET = ["tiles"] as const;

const overlayImages = (d: Doc | null): string[] =>
  ((d?.overlays as { imageId: string }[] | undefined) ?? []).map((o) => o.imageId);

export const mapHooks: ResourceHooks = {
  select: sql`t.tiles AS _tiles`,
  read(row, doc) {
    if (row._tiles) doc.tiles = row._tiles;
  },
  async check({ w, op, owner, doc, prev }) {
    if (op === "delete") {
      const [r] = (
        await w.tx.execute(sql`SELECT EXISTS (SELECT 1 FROM map_features
          WHERE map_id = ${doc.id as string} AND deleted_at IS NULL) AS busy`)
      ).rows as { busy: boolean }[];
      if (r!.busy) throw new ServiceError("map_not_empty", 409);
      return;
    }
    // Overlay images are media of the organization: those a write adds must be live.
    const before = new Set(op === "update" ? overlayImages(prev) : []);
    const added = overlayImages(doc).filter((id) => !before.has(id));
    await checkIds(w.tx, owner, "media", added, "overlays");
  },
  after({ w, op, doc, prev, host }) {
    if (needsTiles(op, doc, prev, host?.mapTiles?.configured ?? false)) {
      const tiles = host!.mapTiles!;
      w.defer((tx) => tiles.enqueue(tx, w.ctx.orgId, doc.id as string));
    }
    return Promise.resolve();
  },
};

const tileName = (d: Doc | null) => (d?.tiles as { name?: string } | undefined)?.name;

/**
 * Whether a write gives the map's tile file work: a map with streets created
 * or restored, `bounds` or `basemap` changed, or a map holding a file deleted. Without a tile
 * source only the removal of a file is work.
 */
function needsTiles(op: string, doc: Doc, prev: Doc | null, configured: boolean): boolean {
  const streets = doc.basemap === "streets";
  switch (op) {
    case "create":
    case "restore":
      return configured && streets;
    case "update":
      return (
        (changed(prev?.bounds, doc.bounds) || changed(prev?.basemap, doc.basemap)) &&
        (configured || tileName(prev) !== undefined)
      );
    case "delete":
      return tileName(prev) !== undefined;
    default:
      return false;
  }
}

// Features

export const mapFeatureFilters: Record<string, ListFilterSpec> = {
  map: {
    type: "uuid",
    description: "Only features of this map.",
    where: (v) => sql`t.map_id = ${v}`,
  },
  target: {
    type: "uuid",
    description: "Only features standing for this item (a place, or an item of a collection).",
    where: (v) => sql`t.target_id = ${v}`,
  },
};

/** 409 `target_on_map` when another live feature of the map stands for `target`. */
async function checkTargetFree(tx: Tx, mapId: string, featureId: string, target: MapTarget) {
  const r = await tx.execute(sql`SELECT 1 FROM map_features
    WHERE map_id = ${mapId} AND target_entity = ${target.entity} AND target_id = ${target.id}
      AND id <> ${featureId} AND deleted_at IS NULL LIMIT 1`);
  if (r.rows.length) throw new ServiceError("target_on_map", 409, { field: "target" });
}

/**
 * 409 `map_full` when the map already holds `MAP_FEATURES_MAX` live features. The map's row is
 * locked first, so two writers adding to one map count one after the other.
 */
async function checkRoom(tx: Tx, mapId: string) {
  await tx.execute(sql`SELECT 1 FROM maps WHERE id = ${mapId} FOR UPDATE`);
  const [r] = (
    await tx.execute(sql`SELECT count(*)::int AS n FROM map_features
      WHERE map_id = ${mapId} AND deleted_at IS NULL`)
  ).rows as { n: number }[];
  if (r!.n >= MAP_FEATURES_MAX) throw new ServiceError("map_full", 409, { max: MAP_FEATURES_MAX });
}

export const mapFeatureHooks: ResourceHooks = {
  select: sql`t.target_entity AS _target_entity, t.target_id AS _target_id`,
  read(row, doc) {
    if (row._target_id) doc.target = { entity: row._target_entity, id: row._target_id };
  },
  columns(doc) {
    const target = doc.target as MapTarget | undefined;
    return {
      target_entity: sql`${target?.entity ?? null}::text`,
      target_id: sql`${target?.id ?? null}::uuid`,
    };
  },
  async check({ w, op, owner, doc, prev }) {
    if (op === "delete") return;
    const mapId = doc.mapId as string;
    if (op !== "update") await checkRoom(w.tx, mapId);
    const target = doc.target as MapTarget | undefined;
    if (!target || (op === "update" && !changed(prev?.target, target))) return;
    // `place` or `collection:<key>`, the vocabulary of x-odeon-ref: the same check.
    await checkIds(w.tx, owner, target.entity, [target.id], "target");
    await checkTargetFree(w.tx, mapId, doc.id as string, target);
  },
};
