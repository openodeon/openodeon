/**
 * The website's routes. All but the public draft are the site operations of @openodeon/core,
 * registered by `operationRoutes`:
 *
 *   GET    /v1/site?event=                       the site document (ETag: its version)
 *   PATCH  /v1/site?event=                       update (merge patch; created by the first write)
 *   GET    /v1/site/preview?event=&locale=&page= the draft as a web snapshot, never stored
 *   POST   /v1/site/preview-links?event=         a link to the draft for someone without an account
 *   GET    /v1/site/draft?token=&locale=         public: the draft, for the holder of such a link
 *   GET    /v1/site/diff?event=&from=&to=        what a publish would change
 *   POST   /v1/site/publish | unpublish | rollback
 *   GET    /v1/site-versions?event=              versions, newest first; /{version}?event= one
 *   GET    /v1/blocks                            the block catalog, with props schemas and fixtures
 *   POST   /v1/page-blocks/{pageId}              add a block
 *   PATCH  /v1/page-blocks/{pageId}/{blockId}    update; POST .../move; DELETE removes
 */
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { siteOperations } from "@openodeon/core";
import type { Container } from "../container.ts";
import { access } from "./access.ts";
import type { V1Env } from "./env.ts";
import { errors } from "./errors.ts";
import { limitBodies, operationRoutes } from "./operations.ts";

export function siteRoutes(app: OpenAPIHono<V1Env>, deps: Pick<Container, "site">) {
  // The token is the caller's right to read the draft.
  app.openapi(
    createRoute({
      method: "get",
      path: "/site/draft",
      operationId: "site.draft",
      tags: ["site"],
      summary: "The draft of a site, for the holder of a preview link",
      description:
        "Public. The web layout snapshot `site.preview` compiles, for the event the token names. `401 preview_token_invalid` for a token this install did not sign, `410 preview_token_expired` once its time has passed. Never cached: `Cache-Control: private, no-store`.",
      ...access.public,
      request: {
        query: z.object({
          token: z.string().openapi({
            description: "`{eventId}.{expiry}.{signature}`, from a preview link",
          }),
          locale: z.string().optional().openapi({
            description: "Defaults to the event's default locale",
          }),
        }),
      },
      responses: {
        200: {
          description: "A web layout snapshot of the draft (`LayoutSnapshot`). Never stored.",
          content: { "application/json": { schema: z.record(z.string(), z.unknown()) } },
        },
        ...errors(400, 401, 404, 410, 422),
      },
    }),
    async (c) => {
      const q = c.req.valid("query");
      // Before the token is read too: a refusal says nothing a cache should keep.
      c.header("cache-control", "private, no-store");
      return c.json(await deps.site.draft({ token: q.token, locale: q.locale }), 200);
    },
  );
  for (const base of ["/site", "/site-versions", "/blocks", "/page-blocks"]) limitBodies(app, base);
  operationRoutes(app, siteOperations(), deps);
}
