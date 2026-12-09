/**
 * The routes of the operations @openodeon/core declares: one loop registers each operation's
 * route from its HTTP binding, validates with its schemas, publishes them in the OpenAPI document
 * and calls its `run`. Operations whose binding is `custom` have a route written by hand in their
 * area's file.
 */
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { needs, type HttpRoute, type Operation } from "@openodeon/core";
import { bodyLimit } from "hono/body-limit";
import { access } from "./access.ts";
import type { V1Env } from "./env.ts";
import { errors, fail } from "./errors.ts";
import { etagHeader, withLimitDefault } from "./openapi.ts";
import { callerOf } from "./org.ts";

/** Bodies up to 8 MB. */
const BODY_MAX = 8 * 1024 * 1024;

const ifMatchHeader = z.object({
  "if-match": z.string().optional().openapi({
    description: "The ETag (`updatedAt`) read: the write fails with 412 if it changed.",
  }),
});

/** The version in `If-Match`: an entity tag, quoted, weak or not. */
function ifMatchOf(header: string | undefined): string | undefined {
  if (!header) return undefined;
  return header
    .trim()
    .replace(/^W\//, "")
    .replace(/^"(.*)"$/, "$1");
}

/** Body limits for a path prefix. */
export function limitBodies(app: OpenAPIHono<V1Env>, base: string, maxSize = BODY_MAX) {
  const limit = bodyLimit({ maxSize, onError: (c) => fail(c, 413, "payload_too_large") });
  app.use(base, limit);
  app.use(`${base}/*`, limit);
}

const pick = (shape: Record<string, z.ZodType>, keys: string[]) =>
  z.object(Object.fromEntries(keys.map((k) => [k, shape[k]!])));

/** What the route validates and documents, from where the binding says each input key comes. */
function requestOf(op: Operation<never>, http: HttpRoute) {
  const input = op.input as z.ZodObject;
  const shape = input.shape as Record<string, z.ZodType>;
  const params = http.params ?? [];
  const request: Record<string, unknown> = {};
  // Path values are checked by the operation and its service: a malformed id is their 404.
  if (http.params)
    request.params = z.object(Object.fromEntries(params.map((k) => [k, z.string()])));
  let query: z.ZodObject | undefined;
  if (http.query === true) {
    query = params.length
      ? pick(
          shape,
          Object.keys(shape).filter((k) => !params.includes(k)),
        )
      : input;
  } else if (Array.isArray(http.query)) query = pick(shape, http.query);
  else query = http.query;
  if (query) {
    request.query = http.limitDefault ? withLimitDefault(query, http.limitDefault) : query;
  }
  if (http.ifMatch) request.headers = ifMatchHeader;
  if (http.body) {
    const taken = new Set([...params, ...(query ? Object.keys(query.shape) : []), "ifMatch"]);
    const schema =
      http.body === true
        ? http.params || query || http.ifMatch
          ? pick(
              shape,
              Object.keys(shape).filter((k) => !taken.has(k)),
            )
          : input
        : typeof http.body === "string"
          ? shape[http.body]!
          : http.body;
    request.body = { required: true, content: { "application/json": { schema } } };
  }
  return request;
}

function routeOf(op: Operation<never>, http: HttpRoute) {
  const described = http.response ?? http.summary;
  return createRoute({
    method: http.method,
    path: http.path,
    operationId: http.operationId ?? op.name,
    tags: [http.tag ?? op.name.split(".")[0]!],
    summary: http.summary,
    description: http.description ?? needs(op),
    ...access.member(op.permission, ...op.alsoAllowed),
    request: requestOf(op, http) as never,
    responses: {
      [http.status]: op.output
        ? {
            description: described,
            ...(http.etag ? { headers: etagHeader } : {}),
            content: { "application/json": { schema: op.output } },
          }
        : { description: described },
      ...errors(...http.errors),
    } as never,
  });
}

/**
 * Registers the routes of `ops`, in their order, leaving out the ones with a route written by
 * hand. `services` is only handed to an operation's `run` when a request arrives: registering
 * reads nothing of it.
 */
export function operationRoutes<S>(app: OpenAPIHono<V1Env>, ops: Operation<S>[], services: S) {
  for (const op of ops) {
    const http = op.http;
    if ("custom" in http) continue;
    app.openapi(routeOf(op, http), (async (c: any) => {
      const ctx = callerOf(c);
      const body = http.body ? c.req.valid("json") : undefined;
      const input = {
        ...(http.params ? c.req.valid("param") : {}),
        ...(http.query ? c.req.valid("query") : {}),
        ...(typeof http.body === "string" ? { [http.body]: body } : body),
        ...(http.ifMatch ? { ifMatch: ifMatchOf(c.req.header("if-match")) } : {}),
      };
      // Before the service is called too: a refusal says nothing a cache should keep.
      if (http.noStore) c.header("cache-control", "private, no-store");
      const out = (await op.run(services, ctx, input)) as { updatedAt?: unknown } | undefined;
      if (op.output === null) return c.body(null, 204);
      if (http.etag && out?.updatedAt != null) c.header("etag", `"${String(out.updatedAt)}"`);
      return c.json(out, http.status);
    }) as never);
  }
}

/**
 * The operations named, in that order, where an area registers its routes in another order than
 * its catalog lists them. Every operation of `ops` with a route must be named, so a new one
 * cannot be left without its place.
 */
export function inOrder<S>(ops: Operation<S>[], names: string[]): Operation<S>[] {
  const routed = ops.filter((o) => !("custom" in o.http));
  const missing = routed.filter((o) => !names.includes(o.name)).map((o) => o.name);
  if (missing.length) throw new Error(`no place among the routes for ${missing.join(", ")}`);
  return names.map((n) => {
    const op = routed.find((o) => o.name === n);
    if (!op) throw new Error(`no operation ${n} with a route`);
    return op;
  });
}
