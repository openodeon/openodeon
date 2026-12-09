/**
 * REST for every resource of the content model: the generic operations the resource catalog of
 * @openodeon/core gives each resource, registered by `operationRoutes`, with the same paths,
 * pagination, filters and errors everywhere. Every route declares the catalog's permission of its
 * operation; the services check what an operation needs beyond it, audit every write and track
 * translations.
 *
 *   GET    /v1/{resource}                 list (filters, `sort`, `cursor`, `limit`)
 *   POST   /v1/{resource}                 create (`?event=` for a resource made in an event)
 *   GET    /v1/{resource}/{id}            get (ETag: the version)
 *   PATCH  /v1/{resource}/{id}            update (merge patch; `null` removes; If-Match optional)
 *   DELETE /v1/{resource}/{id}            delete (kept as a tombstone)
 *   POST   /v1/{resource}/{id}/restore    restore a deleted item (If-Match optional)
 *   POST   /v1/{resource}/{id}/purge      remove a deleted item for good (`trash:purge`)
 *   POST   /v1/{resource}/{id}/publish    publish now; /unpublish; /schedule { publishedAt }
 *   POST   /v1/{resource}/reorder         set positions
 *   POST   /v1/{resource}/publication     publish, unpublish or schedule many items at once
 *   POST   /v1/{resource}/bulk            idempotent bulk upsert (by id, or by `source` + `ref`;
 *                                         `?event=` as for create)
 */
import { resourceDefs, resourceOperations } from "@openodeon/core";
import type { OpenAPIHono } from "@hono/zod-openapi";
import type { MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Container } from "../container.ts";
import type { V1Env } from "./env.ts";
import { fail } from "./errors.ts";
import { operationRoutes } from "./operations.ts";

/** Bodies up to 8 MB, bulk requests up to 32 MB (500 items with long translated texts). */
const BODY_MAX = 8 * 1024 * 1024;
const BULK_BODY_MAX = 32 * 1024 * 1024;

export function contentRoutes(app: OpenAPIHono<V1Env>, deps: Pick<Container, "services">) {
  const limit = bodyLimit({
    maxSize: BODY_MAX,
    onError: (c) => fail(c, 413, "payload_too_large"),
  });
  const bulkLimit = bodyLimit({
    maxSize: BULK_BODY_MAX,
    onError: (c) => fail(c, 413, "payload_too_large"),
  });
  const limits: MiddlewareHandler<V1Env> = (c, next) =>
    c.req.path.endsWith("/bulk") ? bulkLimit(c, next) : limit(c, next);
  for (const info of resourceOperations()) {
    // Read-only resources without a definition, so without a service (audit), have routes of
    // their own.
    if (!resourceDefs.some((d) => d.name === info.name)) continue;
    const base = `/${info.name}`;
    app.use(base, limits);
    app.use(`${base}/*`, limits);
    // A resource's own operations (media's, maps', sessions') have their routes in their files.
    operationRoutes(app, info.operations, deps);
  }
}
