/**
 * A map's `tiles` in the database, for the `map.tiles` job. The job runs these
 * in transactions scoped to the map's organization; the files themselves are the host's.
 *
 * - `tiles` is written straight to the row, as only the server sets it. The write moves the map
 *   up the `maps` feed and notifies the live channel, like any write of the row.
 * - A file is named by its sha256 and may be shared: two maps of one organization with the same
 *   bounds hold the same file. A file is removed only while no live map names it and no build froze
 *   it (`tileNameInUse`), under a lock on its name (`lockTileName`). The job stores a file with no
 *   transaction open, then names it under that lock, storing it again if a removal took it
 *   meanwhile, so a map is never given a file that is gone.
 */
import type { Tx } from "@openodeon/db";
import { canonicalJson, MAP_TILES_CODES, type MapBounds, type MapTiles } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { systemCaller } from "../access/context.ts";
import { auditIn } from "../write/path.ts";

export interface MapForTiles {
  id: string;
  basemap: string;
  bounds: MapBounds | null;
  tiles: MapTiles | null;
  deleted: boolean;
  /** What a build depends on: `bounds` and `basemap`. A build of another key is stale. */
  key: string;
}

/** The map `id` as its tiles see it, locked with `forUpdate`. Null when there is none. */
export async function loadMapForTiles(
  tx: Tx,
  id: string,
  forUpdate = false,
): Promise<MapForTiles | null> {
  const [r] = (
    await tx.execute(sql`SELECT id, basemap, bounds, tiles, deleted_at IS NOT NULL AS deleted
      FROM maps WHERE id = ${id} ${forUpdate ? sql`FOR UPDATE` : sql``}`)
  ).rows as {
    id: string;
    basemap: string;
    bounds: MapBounds | null;
    tiles: MapTiles | null;
    deleted: boolean;
  }[];
  if (!r) return null;
  return { ...r, key: canonicalJson({ bounds: r.bounds, basemap: r.basemap }) };
}

/** Sets the map's `tiles` (null: none) and records it in the audit log. */
export async function setMapTiles(
  tx: Tx,
  orgId: string,
  id: string,
  tiles: MapTiles | null,
): Promise<void> {
  await tx.execute(
    sql`UPDATE maps SET tiles = ${tiles ? JSON.stringify(tiles) : null}::jsonb WHERE id = ${id}`,
  );
  await auditIn(tx, systemCaller(orgId), {
    action: "map.tiles",
    entityType: "map",
    entityId: id,
    summary: tiles
      ? {
          state: tiles.state,
          ...(tiles.size !== undefined ? { size: tiles.size } : {}),
          ...(tiles.code ? { code: tiles.code } : {}),
        }
      : { state: "none" },
  });
}

/** `tiles` after a failed build: the previous file kept, with why it failed. */
export function failedTiles(prev: MapTiles | null, code: string): MapTiles {
  const known = (MAP_TILES_CODES as readonly string[]).includes(code) ? code : "internal";
  const { name, size, attribution } = prev ?? {};
  return {
    state: "failed",
    ...(name ? { name, size, attribution } : {}),
    code: known,
  } as MapTiles;
}

/** Waits for, then holds until the transaction ends, the lock on tile file `name`. */
export async function lockTileName(tx: Tx, orgId: string, name: string): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`map-tiles:${orgId}:${name}`}, 0))`,
  );
}

/**
 * Whether tile file `name` of the organization is in use: a live map names it, or a build froze it
 * (a `build_files` row naming it in storage), which a build agent may read for as long as
 * the row is kept.
 */
export async function tileNameInUse(tx: Tx, name: string): Promise<boolean> {
  const [r] = (
    await tx.execute(sql`SELECT EXISTS (SELECT 1 FROM maps
        WHERE deleted_at IS NULL AND tiles ->> 'name' = ${name})
      OR EXISTS (SELECT 1 FROM build_files
        WHERE sha256 = ${name} AND storage_key IS NOT NULL) AS used`)
  ).rows as { used: boolean }[];
  return r!.used;
}
