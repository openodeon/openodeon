/**
 * The maps' MapLibre styles, public like snapshots:
 *
 *   GET /v1/map-styles/{name}    a style as canonical JSON whose sha256 is its name, immutable
 *
 * The `maps` feed names them (`styles: { web, app }`) and stores each one it names
 * (`packages/core/src/map-styles.ts`). Any origin may read one: the admin's preview frame runs in
 * an opaque origin.
 */
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import * as core from "@openodeon/core";
import type { Container } from "../container.ts";
import { boundedCompress } from "./compress.ts";
import { access } from "./access.ts";
import type { V1Env } from "./env.ts";
import { errors } from "./errors.ts";
import { etagHeader, ifNoneMatchHeader } from "./openapi.ts";

const IMMUTABLE = "public, max-age=31536000, immutable";

const mapStyleSchema = z
  .looseObject({
    version: z.literal(8),
    sources: z.record(z.string(), z.unknown()),
    layers: z.array(z.unknown()),
  })
  .meta({
    id: "MapStyle",
    description:
      'A MapLibre style (style specification version 8). The `web` style names site paths, the `app` style `odeon://` URLs an app rewrites (CONTRACT.md, "The map").',
  });

export function mapStyleRoutes(app: OpenAPIHono<V1Env>, deps: Pick<Container, "db">) {
  app.use("/map-styles/*", boundedCompress());
  app.openapi(
    createRoute({
      method: "get",
      path: "/map-styles/{name}",
      operationId: "mapStyles.get",
      tags: ["sync"],
      summary: "An immutable map style, as canonical JSON whose sha256 is its name",
      ...access.public,
      request: { params: z.object({ name: z.string() }), headers: ifNoneMatchHeader },
      responses: {
        200: {
          description: "The style a `maps` feed item names in `styles.web` or `styles.app`",
          headers: etagHeader,
          content: { "application/json": { schema: mapStyleSchema } },
        },
        304: { description: "Not modified (If-None-Match)", headers: etagHeader },
        ...errors(404),
      },
    }),
    async (c) => {
      const name = c.req.valid("param").name;
      const text = await core.mapStyleByName(deps.db, name);
      c.header("access-control-allow-origin", "*");
      if (text === null) return c.json({ error: { code: "not_found" } }, 404);
      const etag = `"${name}"`;
      c.header("cache-control", IMMUTABLE);
      c.header("etag", etag);
      const asked = c.req.header("if-none-match");
      if (asked && asked.split(",").some((t) => t.trim().replace(/^W\//, "") === etag)) {
        return c.body(null, 304);
      }
      c.header("content-type", "application/json; charset=utf-8");
      return c.body(text, 200) as never;
    },
  );
}
