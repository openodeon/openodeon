/**
 * Copying a map into an edition: last year's map, with its features, as a
 * draft of this year's. One write: the map and every feature are created through the resources'
 * own create, with its checks, translation tracking and audit, plus one `map.copy` entry.
 *
 * - The copy is a draft, at the end of the edition's maps. Its `tiles` is not copied: the server
 *   prepares the new map's own.
 * - A feature keeps its status, so publishing the copy shows what the original showed.
 * - A `place` target, and the map's venue, are kept when the place is a live place of the new
 *   edition's event: places belong to the event, so last year's main stage is this year's. The
 *   feed serves such a feature once the place is in the new edition. Copied into another event, a
 *   feature whose place is not there becomes scenery named as the place was, and the venue is
 *   left out (the copy is of the whole event).
 * - A custom item target is kept when the item is a live item of its collection in the new
 *   edition's event, as a feature's target must be; otherwise the feature becomes scenery, without
 *   a name (an item has no name of its own to take).
 */
import type { Db, Tx } from "@openodeon/db";
import { uuid, type MapTarget } from "@openodeon/schema";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { CallerContext } from "../access/context.ts";
import { ServiceError } from "../errors.ts";
import { loadMapForTiles } from "../map-tiles/state.ts";
import { defineOperations, type Operation } from "../operation.ts";
import { runWrite } from "../write/path.ts";
import type { Doc, ResourceDef, Row } from "./define.ts";
import { resourceDef } from "./defs.ts";
import type { Services } from "./index.ts";
import { resolveParent } from "./owner.ts";
import { resourceSchema } from "./schemas.ts";
import type { Resource } from "./service.ts";
import { pgArray, rawDocFromRow, selectList, parseDoc } from "./store.ts";

export const mapCopySchema = z
  .object({
    id: uuid.describe("The map to copy, of any edition of the organization."),
    editionId: uuid.describe("The edition the copy goes to."),
  })
  .meta({ id: "EventMapCopy" });

export const mapCopyResultSchema = z
  .object({
    map: resourceSchema(resourceDef("maps")),
    features: z.int().min(0).describe("How many features were copied."),
    scenery: z
      .array(uuid)
      .describe(
        "The copied features that lost their target (a place or an item that is not in the edition's event): they are scenery now.",
      ),
  })
  .meta({ id: "EventMapCopyResult" });

export type MapCopyResult = z.infer<typeof mapCopyResultSchema>;

export const mapRebuildTilesSchema = z
  .object({ id: uuid.describe("The map whose streets to prepare again.") })
  .meta({ id: "EventMapRebuildTiles" });

/**
 * The map operations beside `maps`'s generic ones. The server writes their routes (`maps.ts`),
 * which say what a copy keeps.
 */
export function mapOperations(): Operation<{ db: Db; services: Services }>[] {
  return defineOperations("resource", [
    {
      resource: "maps",
      name: "copy",
      permission: "content:write",
      input: mapCopySchema,
      output: mapCopyResultSchema,
      http: { method: "post", path: "/maps/{id}/copy", status: 201, custom: true },
      run: ({ db, services }, ctx, a) => copyMap(db, services, ctx, a),
    },
    {
      resource: "maps",
      name: "rebuildTiles",
      permission: "content:write",
      input: mapRebuildTilesSchema,
      output: resourceSchema(resourceDef("maps")),
      http: { method: "post", path: "/maps/{id}/rebuild-tiles", status: 202, custom: true },
      run: ({ db, services }, ctx, a) => rebuildMapTiles(db, services, ctx, a),
    },
  ]);
}

/**
 * Prepares a map's streets again: enqueues `map.tiles` for it, for when the
 * operator has updated the tile source. The job runs a moment later and sets `tiles.state` to
 * `building`, then `ready` or `failed`. `409 map_tiles_unavailable` without a tile source (or a job
 * queue), `map_without_streets` for `basemap: none`, `map_without_bounds` without bounds.
 */
export async function rebuildMapTiles(
  db: Db,
  services: Services,
  ctx: CallerContext,
  input: unknown,
): Promise<Resource> {
  const parsed = mapRebuildTilesSchema.safeParse(input);
  if (!parsed.success) throw new ServiceError("not_found", 404);
  const { id } = parsed.data;
  const tiles = services.hooks.mapTiles;
  await runWrite(db, ctx, "content:write", async (w) => {
    const map = await loadMapForTiles(w.tx, id, true);
    if (!map || map.deleted) throw new ServiceError("not_found", 404);
    if (!tiles?.configured) throw new ServiceError("map_tiles_unavailable", 409);
    if (map.basemap !== "streets") throw new ServiceError("map_without_streets", 409);
    if (!map.bounds) throw new ServiceError("map_without_bounds", 409);
    await tiles.enqueue(w.tx, ctx.orgId, id);
    w.audit({ action: "map.rebuild_tiles", entityType: "map", entityId: id });
  });
  return services.resource("maps").get(ctx, id);
}

/** The live documents of `def` that `where` selects, by position. */
async function liveDocs(tx: Tx, def: ResourceDef, where: SQL): Promise<Doc[]> {
  const rows = (
    await tx.execute(
      sql`SELECT ${selectList(def)} FROM ${sql.raw(def.tableName)} t
        WHERE ${where} AND t.deleted_at IS NULL ORDER BY t.position, t.id`,
    )
  ).rows as Row[];
  const raw = rows.map((r) => rawDocFromRow(def, r));
  if (raw.length) await def.hooks?.readMany?.(tx, raw);
  return raw.map((d) => parseDoc(def, d));
}

/**
 * Which of `placeIds` are live places of `eventId`, and the name of each, whatever its state: a
 * deleted place still gives its name to the scenery it leaves.
 */
async function eventPlaces(
  tx: Tx,
  placeIds: string[],
  eventId: string,
): Promise<{ live: Set<string>; names: Map<string, Record<string, string>> }> {
  const live = new Set<string>();
  const names = new Map<string, Record<string, string>>();
  if (!placeIds.length) return { live, names };
  const rows = (
    await tx.execute(
      sql`SELECT id, name, event_id = ${eventId} AND deleted_at IS NULL AS live
        FROM places WHERE id = ANY(${pgArray(placeIds)}::uuid[])`,
    )
  ).rows as { id: string; name: Record<string, string>; live: boolean }[];
  for (const p of rows) {
    names.set(p.id, p.name);
    if (p.live) live.add(p.id);
  }
  return { live, names };
}

/** The custom item targets among `targets` that are live items of their collection in the event. */
async function liveItems(tx: Tx, targets: MapTarget[], eventId: string): Promise<Set<string>> {
  if (!targets.length) return new Set();
  const rows = (
    await tx.execute(sql`SELECT ci.id::text AS id, 'collection:' || c.key AS entity
      FROM collection_items ci JOIN collections c ON c.id = ci.collection_id
      WHERE ci.id = ANY(${pgArray(targets.map((t) => t.id))}::uuid[])
        AND c.event_id = ${eventId} AND ci.deleted_at IS NULL AND c.deleted_at IS NULL`)
  ).rows as { id: string; entity: string }[];
  return new Set(rows.map((r) => `${r.entity}\n${r.id}`));
}

/** Map fields a copy carries over: everything a client writes, but the owner and the status. */
const MAP_FIELDS = [
  "name",
  "bounds",
  "center",
  "zoom",
  "bearing",
  "pitch",
  "view",
  "basemap",
  "overlays",
];
/** Feature fields a copy carries over as they are. */
const FEATURE_FIELDS = [
  "geometry",
  "name",
  "icon",
  "iconId",
  "color",
  "opacity",
  "height",
  "base",
  "size",
  "showLabel",
  "minZoom",
  "position",
  "status",
  "publishedAt",
];

const pick = (doc: Doc, fields: readonly string[]) =>
  Object.fromEntries(fields.filter((f) => doc[f] !== undefined).map((f) => [f, doc[f]]));

/**
 * Copies map `input.id` and its live features into edition `input.editionId`. Needs
 * `content:write`, and `content:publish` when a copied feature is published.
 */
export async function copyMap(
  db: Db,
  services: Services,
  ctx: CallerContext,
  input: unknown,
): Promise<MapCopyResult> {
  const parsed = mapCopySchema.safeParse(input);
  // An id that names no map, well-formed or not, is not found, as for any item.
  if (!uuid.safeParse((input as { id?: unknown } | null)?.id).success) {
    throw new ServiceError("not_found", 404);
  }
  if (!parsed.success) {
    const path = parsed.error.issues[0]?.path ?? [];
    throw new ServiceError("invalid_body", 400, path.length ? { field: path.join(".") } : {});
  }
  const { id, editionId } = parsed.data;
  const maps = services.resource("maps");
  const features = services.resource("map-features");
  return runWrite(db, ctx, "content:write", async (w) => {
    const [source] = await liveDocs(w.tx, maps.def, sql`t.id = ${id}`);
    if (!source) throw new ServiceError("not_found", 404);
    const target = await resolveParent(w.tx, ctx.orgId, "edition", editionId, {
      field: "editionId",
    });
    const items = await liveDocs(w.tx, features.def, sql`t.map_id = ${id}`);

    const placeTargets = items
      .map((f) => f.target as MapTarget | undefined)
      .filter((t): t is MapTarget => t?.entity === "place")
      .map((t) => t.id);
    const venue = source.placeId as string | undefined;
    const places = await eventPlaces(
      w.tx,
      [...new Set([...placeTargets, ...(venue ? [venue] : [])])],
      target.eventId!,
    );
    const custom = items
      .map((f) => f.target as MapTarget | undefined)
      .filter((t): t is MapTarget => t !== undefined && t.entity !== "place");
    const kept = await liveItems(w.tx, custom, target.eventId!);

    const map: Resource = await maps.createWith(w, {
      ...pick(source, MAP_FIELDS),
      editionId,
      ...(venue && places.live.has(venue) ? { placeId: venue } : {}),
      status: "draft",
    });
    const scenery: string[] = [];
    for (const f of items) {
      const t = f.target as MapTarget | undefined;
      let next: MapTarget | undefined;
      let name: Record<string, string> | undefined;
      if (t?.entity === "place") {
        if (places.live.has(t.id)) next = t;
        else name = places.names.get(t.id);
      } else if (t) {
        if (kept.has(`${t.entity}\n${t.id}`)) next = t;
      }
      const created = await features.createWith(w, {
        ...pick(f, FEATURE_FIELDS),
        editionId,
        mapId: map.id,
        ...(next ? { target: next, name: undefined } : {}),
        ...(!next && t ? { name: name && Object.keys(name).length ? name : undefined } : {}),
      });
      if (t && !next) scenery.push(created.id as string);
    }
    w.audit({
      action: "map.copy",
      entityType: "map",
      entityId: map.id as string,
      summary: { from: id, features: items.length, scenery: scenery.length },
    });
    return { map, features: items.length, scenery };
  });
}
