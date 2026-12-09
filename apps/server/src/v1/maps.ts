/**
 * The map beyond its resources. Maps and features are the generic `maps` and
 * `map-features` resources (content.ts). Here:
 *
 *   POST /v1/maps/{id}/copy             copy a map and its features into an edition   content:write
 *   POST /v1/maps/{id}/rebuild-tiles    prepare the map's streets again                content:write
 *
 * Public, for anyone holding a map's `tilesUrl` (no session; cacheable as immutable):
 *
 *   GET  /v1/map-tiles/{org}/{name}.pmtiles    a map's tile file, with byte ranges
 */
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import {
  copyMap,
  isSuspended,
  mapOperations,
  ORGANIZATION_SUSPENDED,
  rebuildMapTiles,
} from "@openodeon/core";
import type { Context } from "hono";
import { MAP_TILES_TYPE, mapTilesKey } from "../jobs/tasks/map.ts";
import type { Storage } from "../storage/index.ts";
import type { Container } from "../container.ts";
import { access } from "./access.ts";
import type { V1Env } from "./env.ts";
import { errorSchema, errors, fail } from "./errors.ts";
import { byteRange } from "./media.ts";
import { etagHeader } from "./openapi.ts";
import { callerOf } from "./org.ts";

const IMMUTABLE = "public, max-age=31536000, immutable";
const ORG_ID = /^[A-Za-z0-9_-]{1,128}$/;
const FILE = /^([0-9a-f]{64})\.pmtiles$/;
/** Sizes of tile files by storage key: a file never changes, so a range request needs no HEAD. */
const SIZES_MAX = 2000;

/** The size of the stored object `key`, from this process's memory when it was asked before. */
function fileSizes(storage: Storage) {
  const sizes = new Map<string, number>();
  return {
    async get(key: string): Promise<number | null> {
      const known = sizes.get(key);
      if (known !== undefined) {
        sizes.delete(key);
        sizes.set(key, known);
        return known;
      }
      const head = await storage.head(key);
      if (!head) return null;
      if (sizes.size >= SIZES_MAX) sizes.delete(sizes.keys().next().value!);
      sizes.set(key, head.size);
      return head.size;
    },
    forget: (key: string) => void sizes.delete(key),
  };
}

export function mapRoutes(
  app: OpenAPIHono<V1Env>,
  deps: Pick<Container, "db" | "services" | "storage">,
) {
  const copy = mapOperations().find((o) => o.name === "copy")!;
  const input = copy.input as z.ZodObject;
  app.openapi(
    createRoute({
      method: "post",
      path: copy.http.path,
      operationId: "maps.copy",
      tags: ["maps"],
      summary: "Copy a map and its features into an edition (EventMap)",
      description:
        "Needs `content:write` (and `content:publish` when a copied feature is published). The copy is a draft at the end of the edition's maps, without its tiles. A feature standing for a place takes the place of the new edition with the same slug; one with no match becomes scenery named as the place was. A feature standing for an item of a custom collection keeps it when the item is in the new edition's event, and becomes scenery otherwise. `scenery` lists the copied features that lost their target.",
      ...access.member(copy.permission, ...copy.alsoAllowed),
      request: {
        params: z.object({ id: z.string() }),
        body: {
          required: true,
          content: { "application/json": { schema: input.omit({ id: true }) } },
        },
      },
      responses: {
        201: {
          description: "The copy",
          content: { "application/json": { schema: copy.output! } },
        },
        ...errors(400, 401, 403, 404, 409, 422),
      },
    }),
    (async (c: Context<V1Env>) => {
      const body = (c.req as unknown as { valid(t: "json"): Record<string, unknown> }).valid(
        "json",
      );
      const result = await copyMap(deps.db, deps.services, callerOf(c), {
        ...body,
        id: c.req.param("id"),
      });
      return c.json(result, 201);
    }) as never,
  );

  const rebuild = mapOperations().find((o) => o.name === "rebuildTiles")!;
  app.openapi(
    createRoute({
      method: "post",
      path: rebuild.http.path,
      operationId: "maps.rebuildTiles",
      tags: ["maps"],
      summary: "Prepare a map's streets again (EventMap)",
      description:
        "Needs `content:write`. Cuts the map's tile file from the install's tile source again, for when the operator has updated the source; a change of `bounds` or `basemap` does it by itself. The job starts a few seconds later: `tiles.state` becomes `building`, then `ready` with the new file or `failed` with a `code`; the map moves up the `maps` feed each time. `409 map_tiles_unavailable` when the install has no tile source (`ODEON_MAP_TILES_SOURCE`), `map_without_streets` for `basemap: none`, `map_without_bounds` for a map without bounds.",
      ...access.member(rebuild.permission, ...rebuild.alsoAllowed),
      request: { params: z.object({ id: z.string() }) },
      responses: {
        202: {
          description: "The map, as it is until the job runs",
          content: { "application/json": { schema: rebuild.output! } },
        },
        ...errors(401, 403, 404, 409),
      },
    }),
    (async (c: Context<V1Env>) =>
      c.json(
        await rebuildMapTiles(deps.db, deps.services, callerOf(c), { id: c.req.param("id") }),
        202,
      )) as never,
  );

  let known: ReturnType<typeof fileSizes> | undefined;
  const sizesOf = () => (known ??= fileSizes(deps.storage));
  app.openapi(
    createRoute({
      method: "get",
      path: "/map-tiles/{org}/{file}",
      operationId: "mapTiles.file",
      tags: ["maps"],
      summary: "A map's tile file (its `tilesUrl`)",
      description:
        "Public. `file` is `<name>.pmtiles`, `name` the map's `tiles.name`: a PMTiles archive, read with `Range` requests of one span of bytes (`206`). Cached as immutable: the name is the file's sha256. A file stays served for an hour after its map stops naming it, so a page or an app holding the previous feed finishes reading it. The same file is at `/_/map/{org}/{name}.pmtiles` on an event's website.",
      ...access.public,
      request: {
        params: z.object({
          org: z.string().openapi({ description: "The organization's id" }),
          file: z.string().openapi({ example: `${"0".repeat(64)}.pmtiles` }),
        }),
      },
      responses: {
        200: {
          description: "The whole file (`application/vnd.pmtiles`)",
          headers: etagHeader,
        },
        206: { description: "The bytes of the `Range` asked for, with `Content-Range`" },
        304: { description: "Not modified (If-None-Match)", headers: etagHeader },
        404: {
          description: "No such file (`not_found`)",
          content: { "application/json": { schema: errorSchema } },
        },
        416: { description: "The `Range` starts past the end of the file" },
      },
    }),
    (async (c: Context<V1Env>) => {
      const { org, file } = c.req.param() as { org: string; file: string };
      const name = FILE.exec(file)?.[1];
      if (!name || !ORG_ID.test(org)) return fail(c, 404, "not_found");
      const sizes = sizesOf();
      // A suspended organization's files answer 503.
      if (await isSuspended(deps.db, org)) return fail(c, 503, ORGANIZATION_SUSPENDED);
      // Any stored file is served, with no check that a public map names it: the admin's editor
      // reads a draft map's file here. A file exists only while a map names it and an hour after,
      // and its name is a hash nobody guesses without the map's exact bounds.
      const key = mapTilesKey(org, name);
      const size = await sizes.get(key);
      if (size === null) return fail(c, 404, "not_found");
      const etag = `"${name}"`;
      c.header("content-type", MAP_TILES_TYPE);
      c.header("cache-control", IMMUTABLE);
      c.header("etag", etag);
      c.header("accept-ranges", "bytes");
      c.header("x-content-type-options", "nosniff");
      c.header("content-security-policy", "default-src 'none'; sandbox");
      c.header("cross-origin-resource-policy", "cross-origin");
      c.header("access-control-allow-origin", "*");
      // Read by script (the PMTiles reader), so the headers it reads are exposed.
      c.header("access-control-expose-headers", "ETag, Content-Range, Accept-Ranges");
      const inm = c.req.header("if-none-match");
      if (inm && inm.split(",").some((t) => t.trim().replace(/^W\//, "") === etag)) {
        return c.body(null, 304);
      }
      const range = byteRange(c.req.header("range"), size);
      if (range === "unsatisfiable") {
        c.header("content-range", `bytes */${size}`);
        return c.body(null, 416);
      }
      const length = range ? range.end - range.start + 1 : size;
      c.header("content-length", String(length));
      if (range) c.header("content-range", `bytes ${range.start}-${range.end}/${size}`);
      const status = range ? 206 : 200;
      if (c.req.method === "HEAD") return c.body(null, status);
      const obj = await deps.storage.get(key, range ?? undefined);
      if (!obj) {
        // Removed since its size was read.
        sizes.forget(key);
        for (const h of ["content-length", "content-range", "etag", "cache-control"]) {
          c.header(h, undefined);
        }
        return fail(c, 404, "not_found");
      }
      return c.body(obj.body, status);
    }) as never,
  );
}
