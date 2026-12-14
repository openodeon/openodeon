/**
 * What the OpenAPI document says about every route, beyond each route's own schemas: the response
 * headers the middleware sends (`X-Request-Id`, `X-Odeon-Proto`), `Retry-After` on refusals that
 * say when to come back, the `ETag` header and the
 * `If-None-Match` parameter of conditional reads, the server's default page sizes, and the rule
 * that every operation has an `operationId`.
 *
 * `operationId` is `<group>.<name>`: the group is the first path segment in camel case and the
 * name the SDK method's, so `client.<operationId>` is the SDK call. Names come from the
 * resource catalog, except where the SDK already used another one before operation ids existed
 * (`bulk` for `bulkUpsert`, `import`, `unused` and `unusedDelete` for media's `importUrl`,
 * `listUnused` and `deleteUnused`, `putMapping` for imports' `updateMapping`).
 */
import { z, type OpenAPIHono } from "@hono/zod-openapi";
import type { V1Env } from "./env.ts";

const header = (name: string) => ({ $ref: `#/components/headers/${name}` });

/** The `ETag` response header, for responses that send one. */
export const etagHeader = { ETag: header("ETag") };

/** `Retry-After`, for a refusal that says when to come back (every 429 has it already). */
export const retryAfterHeader = { "Retry-After": header("Retry-After") };

/** `If-None-Match` for conditional reads (answered 304 when it lists the current ETag). */
export const ifNoneMatchHeader = z.object({
  "if-none-match": z.string().optional().openapi({
    description: "ETags the client holds: the server answers 304 when one is current.",
  }),
});

/** The `edition` query parameter of the routes that read one edition. */
export const editionQuery = z.object({ edition: z.string().describe("The edition (uuid).") });

/** A JSON response of `schema`. */
export const json = <T extends z.ZodType>(schema: T, description: string) => ({
  description,
  content: { "application/json": { schema } },
});

/** A required JSON request body of `schema`. */
export const body = <T extends z.ZodType>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});

/** A list query whose `limit` declares the server's default page size. */
export function withLimitDefault<T extends z.ZodObject>(query: T, value: number): T {
  const limit = query.shape.limit as z.ZodType | undefined;
  if (!limit) throw new Error("withLimitDefault: the query has no limit");
  return query.extend({ limit: limit.meta({ default: value }) }) as unknown as T;
}

/**
 * Registers the header components, then declares on every response the headers the middleware
 * sends: `X-Request-Id` and `X-Odeon-Proto` always, `Retry-After` on every 429. Call after every
 * route is registered. Fails when an operation has no `operationId`.
 */
export function finishDocument(app: OpenAPIHono<V1Env>) {
  const registry = app.openAPIRegistry;
  registry.registerComponent("headers", "ETag", {
    description:
      "The version of the representation; send it back in `If-Match` or `If-None-Match`.",
    schema: { type: "string" },
  });
  registry.registerComponent("headers", "Retry-After", {
    description: "Seconds to wait before trying again.",
    schema: { type: "integer", minimum: 0 },
  });
  registry.registerComponent("headers", "X-Request-Id", {
    description: "The request's id, as sent by the client or made up by the server. Audited.",
    schema: { type: "string" },
  });
  registry.registerComponent("headers", "X-Odeon-Proto", {
    description: "The sync protocol the response is written in.",
    schema: { type: "integer" },
  });
  for (const d of registry.definitions) {
    if (d.type !== "route") continue;
    const route = d.route;
    if (!route.operationId)
      throw new Error(`${route.method.toUpperCase()} ${route.path} has no operationId`);
    route.responses = Object.fromEntries(
      Object.entries(route.responses).map(([status, r]) => {
        const response = r as { headers?: Record<string, unknown> };
        return [
          status,
          {
            ...response,
            headers: {
              ...response.headers,
              ...(status === "429" ? retryAfterHeader : {}),
              "X-Request-Id": header("X-Request-Id"),
              "X-Odeon-Proto": header("X-Odeon-Proto"),
            },
          },
        ];
      }),
    ) as typeof route.responses;
  }
}
