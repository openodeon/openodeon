/**
 * Jobs of maps' tile files.
 *
 * - `map.tiles`: brings a map's tile file in line with the map. Enqueued by a write that changes
 *   `bounds` or `basemap`, creates, copies or restores a map with streets, or deletes a map holding
 *   a file, and by `maps.rebuildTiles`. One pending job per map (its key), run `MAP_TILES_DELAY_MS`
 *   after the last enqueue, so a burst of edits builds once, with the map as it is then.
 *   - A live map with streets and bounds, with a tile source: `tiles.state` becomes `building`
 *     (keeping the previous file, which clients go on drawing), the extract is written to a
 *     temporary file, stored as `map-tiles/<org>/<sha256>.pmtiles` and named in `tiles` (`ready`).
 *     The file is stored outside any transaction: a transaction that wrote or locked a row holds
 *     its id, and while it is open every feed of the cluster waits. The map is compared
 *     before storing and again once its row is locked, after: if `bounds` or `basemap` changed
 *     during the build, nothing is stored, or the stored file is let go (it is named by its
 *     content, so it is the same file another map may name), since the next job is already queued.
 *   - A failure that may pass (the source down or changed, the worker stopping) is retried, up to
 *     `maxAttempts`; on the last attempt, and for one that will not pass (too large, outside the
 *     source, not an archive), `tiles` becomes `failed` with its `code`, keeping the previous file.
 *   - A deleted map, one with `basemap: none` or without bounds: its file is let go and `tiles`
 *     cleared (a deleted map's row is left as it is).
 *   - Without a tile source nothing is fetched: a map's `tiles` stays as it is.
 * - `map.tiles_cleanup`: removes a file a map let go, `MAP_TILES_GRACE_MS` later, if no live map of
 *   the organization names it then and no build froze it (`tileNameInUse`). A page or an app that
 *   read the previous feed finishes reading the previous file meanwhile; a build agent reads a
 *   frozen one for as long as its `build_files` row is kept.
 *
 * The jobs read the source and the storage in their context (`deps.mapTiles`, `deps.storage`).
 */
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assertStorageRoom,
  extractTiles,
  failedTiles,
  loadMapForTiles,
  lockTileName,
  MAP_TILES_RETRIED,
  MapTilesError,
  ServiceError,
  setMapTiles,
  tileNameInUse,
  tilesSource,
  type ExtractResult,
  type MapTilesHooks,
} from "@openodeon/core";
import type { Tx } from "@openodeon/db";
import type { MapTiles } from "@openodeon/schema";
import { z } from "zod";
import type { Jobs } from "../registry.ts";
import { defineTask, JobError, type MapTilesOptions, type OrgTaskContext } from "../task.ts";

/** How long after the last change a build starts. */
export const MAP_TILES_DELAY_MS = 3000;
/** How long a file a map let go stays served. */
export const MAP_TILES_GRACE_MS = 60 * 60 * 1000;

export const MAP_TILES_TYPE = "application/vnd.pmtiles";

/** Where tile file `name` of an organization is stored. */
export const mapTilesKey = (orgId: string, name: string) => `map-tiles/${orgId}/${name}.pmtiles`;

/**
 * Enqueues `map.tiles` for a map on `jobs`, replacing the one already waiting. The delay is read
 * from `options` at each enqueue.
 */
export function enqueueMapTiles(
  jobs: Jobs,
  options: Pick<MapTilesOptions, "delayMs">,
): MapTilesHooks["enqueue"] {
  return async (tx, orgId, mapId) => {
    await jobs.enqueue(
      mapTilesTask,
      { mapId },
      {
        orgId,
        tx,
        runAt: new Date(Date.now() + (options.delayMs ?? MAP_TILES_DELAY_MS)),
        jobKey: `map.tiles:${mapId}`,
      },
    );
  };
}

/** Schedules the removal of file `name`, unless a map names it by then. */
async function letGo(ctx: OrgTaskContext, tx: Tx, name: string) {
  await ctx.jobs.enqueue(
    mapTilesCleanupTask,
    { name },
    {
      orgId: ctx.orgId,
      tx,
      runAt: new Date(Date.now() + (ctx.deps.mapTiles.graceMs ?? MAP_TILES_GRACE_MS)),
      jobKey: `map.tiles_cleanup:${ctx.orgId}:${name}`,
    },
  );
}

/** The map without a file: `tiles` cleared, the file it had let go. */
async function clear(ctx: OrgTaskContext, mapId: string) {
  await ctx.withOrg(async (tx) => {
    const map = await loadMapForTiles(tx, mapId, true);
    if (!map) return;
    if (!map.deleted && map.tiles) await setMapTiles(tx, ctx.orgId, mapId, null);
    if (map.tiles?.name) await letGo(ctx, tx, map.tiles.name);
  });
}

async function build(ctx: OrgTaskContext, mapId: string, source: string) {
  const r = ctx.deps.mapTiles;
  const { storage } = ctx.deps;
  const start = await ctx.withOrg((tx) => loadMapForTiles(tx, mapId));
  if (!start || start.deleted || start.basemap !== "streets" || !start.bounds) return;
  if (start.tiles?.state !== "building") {
    const { code: _code, ...rest } = start.tiles ?? { state: "none" };
    await ctx.withOrg((tx) =>
      setMapTiles(tx, ctx.orgId, mapId, { ...rest, state: "building" } as MapTiles),
    );
  }
  const out = join(r.tmpDir ?? tmpdir(), `odeon-map-tiles-${randomUUID()}.pmtiles`);
  const src = tilesSource(source, r.fetch);
  try {
    let result: ExtractResult;
    try {
      result = await extractTiles({
        source: src,
        bounds: start.bounds,
        out,
        signal: ctx.signal,
        ...(r.maxBytes ? { maxBytes: r.maxBytes } : {}),
      });
    } catch (err) {
      const code = err instanceof MapTilesError ? err.code : "internal";
      ctx.log.error("map.tiles_failed", {
        orgId: ctx.orgId,
        mapId,
        code,
        attempts: ctx.job.attempts,
        error: err instanceof MapTilesError ? String(err.cause ?? "") : String(err),
      });
      if (MAP_TILES_RETRIED.has(code) && ctx.job.attempts < ctx.job.maxAttempts) {
        throw new JobError(code, { cause: err });
      }
      // Given up: said on the map, unless the map changed and another build is coming.
      await ctx.withOrg(async (tx) => {
        const map = await loadMapForTiles(tx, mapId, true);
        if (!map || map.deleted || map.key !== start.key) return;
        await setMapTiles(tx, ctx.orgId, mapId, failedTiles(map.tiles, code));
      });
      return;
    }
    const name = result.sha256;
    const key = mapTilesKey(ctx.orgId, name);
    const store = () => storage.putFile(key, out, MAP_TILES_TYPE, name);
    // A file already kept under this name adds no bytes; a new one must fit storage_bytes.
    const fits = async (tx: Tx) =>
      (await tileNameInUse(tx, name)) || (await roomFor(ctx, tx, mapId, start.key, result.size));
    // Before storing: a stale build, or one past storage_bytes, stores nothing.
    const go = await ctx.withOrg(async (tx) => {
      const map = await loadMapForTiles(tx, mapId);
      return !!map && !map.deleted && map.key === start.key && (await fits(tx));
    });
    if (!go) return;
    await store();
    const named = await ctx.withOrg(async (tx) => {
      // The name's lock first, as the cleanup takes it: from here the file is not removed before
      // this transaction ends. A removal that ran since it was stored took it: it is stored again,
      // still before anything holds a transaction id (an advisory lock takes none).
      await lockTileName(tx, ctx.orgId, name);
      if (!(await storage.head(key))) await store();
      const map = await loadMapForTiles(tx, mapId, true);
      if (!map || map.deleted || map.key !== start.key || !(await fits(tx))) {
        await letGo(ctx, tx, name);
        return false;
      }
      await setMapTiles(tx, ctx.orgId, mapId, {
        state: "ready",
        name,
        size: result.size,
        ...(result.attribution ? { attribution: result.attribution } : {}),
      });
      const previous = map.tiles?.name;
      if (previous && previous !== name) await letGo(ctx, tx, previous);
      return true;
    });
    if (named) ctx.log.info("map.tiles_ready", { orgId: ctx.orgId, mapId, name, ...result.stats });
  } finally {
    await src.close();
    await rm(out, { force: true });
  }
}

/**
 * Whether `size` more bytes fit the organization's `storage_bytes`. When they do not, the map says
 * so (unless it changed since the build started, and another build is coming).
 */
async function roomFor(
  ctx: OrgTaskContext,
  tx: Tx,
  mapId: string,
  startKey: string,
  size: number,
): Promise<boolean> {
  try {
    await assertStorageRoom(tx, ctx.orgId, size);
    return true;
  } catch (err) {
    if (!(err instanceof ServiceError) || err.code !== "limit_reached") throw err;
    ctx.log.info("map.tiles_limit_reached", { orgId: ctx.orgId, mapId, size });
    const map = await loadMapForTiles(tx, mapId, true);
    if (map && !map.deleted && map.key === startKey) {
      await setMapTiles(tx, ctx.orgId, mapId, failedTiles(map.tiles, "limit_reached"));
    }
    return false;
  }
}

export const mapTilesTask = defineTask({
  name: "map.tiles",
  lane: "bulk",
  scope: "org",
  payload: z.object({ mapId: z.uuid() }),
  maxAttempts: 5,
  async run({ mapId }, ctx) {
    const { source } = ctx.deps.mapTiles;
    const map = await ctx.withOrg((tx) => loadMapForTiles(tx, mapId));
    if (!map) return;
    if (map.deleted || map.basemap !== "streets" || !map.bounds) return clear(ctx, mapId);
    // Without a source nothing is fetched, and a file made before stays.
    if (!source) return;
    await build(ctx, mapId, source);
  },
});

export const mapTilesCleanupTask = defineTask({
  name: "map.tiles_cleanup",
  lane: "bulk",
  scope: "org",
  payload: z.object({ name: z.string().regex(/^[0-9a-f]{64}$/) }),
  maxAttempts: 10,
  async run({ name }, ctx) {
    const { storage } = ctx.deps;
    await ctx.withOrg(async (tx) => {
      await lockTileName(tx, ctx.orgId, name);
      if (!(await tileNameInUse(tx, name))) await storage.delete(mapTilesKey(ctx.orgId, name));
    });
  },
});
