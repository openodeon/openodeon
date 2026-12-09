/**
 * The app's routes. All but the public draft and its live channel are the app operations of
 * @openodeon/core, registered by `operationRoutes`:
 *
 *   GET    /v1/app?event=                          the app document (ETag: its version)
 *   PATCH  /v1/app?event=                          update (merge patch of its top-level parts)
 *   GET    /v1/app/preview?event=&locale=          the draft as an app snapshot, never stored
 *   POST   /v1/app/preview-links?event=            a link that opens the draft in openodeon Go
 *   GET    /v1/app/draft?token=&locale=&caps=      the draft for the holder of such a link (public)
 *   GET    /v1/app/draft/live?token=               its live channel, with `draft` events (public)
 *   GET    /v1/app/diff?event=&from=&to=           what a publish would change
 *   POST   /v1/app/publish | rollback
 *   GET    /v1/app-versions?event=                 versions, newest first; /{version}?event= one
 *   POST   /v1/app-screens?event=                  add a screen; PATCH | DELETE /{screenId}?event=
 *   POST   /v1/app-blocks/{screenId}?event=        add a block
 *   PATCH  /v1/app-blocks/{screenId}/{blockId}?event=  update; POST .../move; DELETE removes
 *   GET    /v1/app-controls?event=                 the controls (ETag: their version)
 *   PATCH  /v1/app-controls?event=                 change them: live at once
 */
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { appOperations, clientCaps } from "@openodeon/core";
import { appCapabilities, CLIENT_HEADER } from "@openodeon/schema";
import type { Container } from "../container.ts";
import { access } from "./access.ts";
import type { V1Env } from "./env.ts";
import { errors, errorSchema, fail } from "./errors.ts";
import { liveFull } from "./live.ts";
import { etagHeader, ifNoneMatchHeader, retryAfterHeader } from "./openapi.ts";
import { limitBodies, operationRoutes } from "./operations.ts";

/** True when `If-None-Match` lists this entity tag. */
function matches(header: string | undefined, tag: string): boolean {
  if (!header) return false;
  const bare = (t: string) => t.trim().replace(/^W\//, "");
  return header.split(",").some((t) => bare(t) === tag);
}

const tokenQuery = z.string().openapi({
  description: "`{eventId}.{expiry}.{signature}`, from an app preview link",
});

/**
 * The draft for the holder of an app preview link: the snapshot and its live channel.
 * The token is the caller's right to read the draft.
 */
function draftRoutes(app: OpenAPIHono<V1Env>, deps: Pick<Container, "app" | "db" | "live">) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/app/draft",
      operationId: "app.draft",
      tags: ["app"],
      summary: "The draft of an app, for the holder of a preview link",
      description:
        "Public. The app layout snapshot `app.preview` compiles, for the event the token names and the block types the client renders (`caps`, or the caps hash of `X-Odeon-Client`, as for the snapshot pointer; without either, every app block type), as canonical JSON. Its `ETag` is the sha256 of the body, the name the offline store keeps it under, and `If-None-Match` answers 304. The app's controls do not apply: no update gate, no maintenance, no kill switch. `401 preview_token_invalid` for a token this install did not sign, `410 preview_token_expired` once its time has passed. Never cached: `Cache-Control: private, no-store`.",
      ...access.public,
      request: {
        headers: ifNoneMatchHeader,
        query: z.object({
          token: tokenQuery,
          locale: z.string().optional().openapi({
            description: "Defaults to the event's default locale",
          }),
          caps: z.string().optional().openapi({
            description: "Block types the client renders, comma-separated",
          }),
        }),
      },
      responses: {
        200: {
          description: "An app layout snapshot of the draft (`LayoutSnapshot`). Never stored.",
          headers: etagHeader,
          content: { "application/json": { schema: z.record(z.string(), z.unknown()) } },
        },
        304: { description: "Not modified (If-None-Match)", headers: etagHeader },
        ...errors(400, 401, 404, 410, 422),
      },
    }),
    (async (c: any) => {
      const q = c.req.valid("query");
      // Before the token is read too: a refusal says nothing a cache should keep.
      c.header("cache-control", "private, no-store");
      c.header("vary", CLIENT_HEADER);
      const draft = await deps.app.draft({
        token: q.token,
        locale: q.locale,
        // A caller that names no block types gets the app's own, as `app.preview` compiles.
        caps: async () => {
          const capsHash = c.get("client").capsHash;
          return q.caps === undefined && capsHash === undefined
            ? appCapabilities()
            : clientCaps(deps.db, { caps: q.caps, capsHash });
        },
        proto: c.get("proto"),
      });
      c.header("etag", `"${draft.name}"`);
      if (matches(c.req.header("if-none-match"), `"${draft.name}"`)) return c.body(null, 304);
      c.header("content-type", "application/json; charset=utf-8");
      return c.body(draft.text, 200);
    }) as never,
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/app/draft/live",
      operationId: "app.draftLive",
      tags: ["app"],
      summary: "Server-Sent Events for the holder of a preview link: the draft or a feed changed",
      description:
        "Public. The live channel of the event the token names (`GET /v1/live` of its current edition: `feed`, `layout`, `resync`), with one more event, `draft` with data `{}`, when the draft of the app was written: the client reads `GET /v1/app/draft` again. The stream ends when the link expires. Refusals as for `GET /v1/app/draft` and `GET /v1/live`.",
      ...access.public,
      request: {
        query: z.object({ token: tokenQuery }),
        headers: z.object({
          "last-event-id": z
            .string()
            .optional()
            .openapi({ description: "Sent by reconnecting clients: answered with `resync`" }),
        }),
      },
      responses: {
        200: {
          description: "An event stream that stays open until the link expires",
          content: { "text/event-stream": { schema: z.string() } },
        },
        ...errors(401, 404, 410),
        503: {
          description:
            "This server has as many streams as it serves (`live_full`, with Retry-After), or has no live channel (`live_unavailable`)",
          headers: retryAfterHeader,
          content: { "application/json": { schema: errorSchema } },
        },
      },
    }),
    (async (c: any) => {
      c.header("cache-control", "no-store");
      const { scope, expiresAt } = await deps.app.draftScope({
        token: c.req.valid("query").token,
      });
      const { live } = deps;
      if (!live) return fail(c, 503, "live_unavailable");
      const stream = live.subscribe(scope, {
        resumed: c.req.header("last-event-id") !== undefined,
        draft: true,
        until: expiresAt * 1000,
      });
      if (!stream) return liveFull(c);
      return c.body(stream, 200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-store",
        "x-accel-buffering": "no",
      });
    }) as never,
  );
}

export function appRoutes(
  app: OpenAPIHono<V1Env>,
  /** `db` and `live` are for the public draft routes: capability records and the live channel. */
  deps: Pick<Container, "app" | "db" | "live">,
) {
  draftRoutes(app, deps);
  for (const base of ["/app", "/app-versions", "/app-screens", "/app-blocks", "/app-controls"]) {
    limitBodies(app, base);
  }
  operationRoutes(app, appOperations(), deps);
}
