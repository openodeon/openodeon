/**
 * `GET /v1/live?edition=<id>`: the live channel, a Server-Sent Events stream. Public,
 * like feeds: the edition id is the address.
 *
 * It carries one event, `feed`, whose data names a collection of this edition that
 * changed (`{"collection":"sessions"}`); the client then reads that feed with its cursor. `resync`
 * (data `{}`) asks the client to read every feed: it is sent to a client that reconnects with
 * `Last-Event-ID` (events are not replayed) and to every client after the server's listener lost
 * its database connection. Comment lines keep the stream open, and `retry:` spreads reconnects.
 *
 * An organization at its `live_streams` limit in this process is refused the same way,
 * after the lookup, which is cached with the limit for a minute.
 *
 * A full process refuses before anything else is done for the request: no edition lookup,
 * no validation, a small fixed body, `Connection: close` so the socket is not kept, and a
 * `Retry-After` drawn between 30 and 60 seconds, so clients refused together do not come back
 * together. A full process still admits a stream of an organization holding fewer streams than
 * the largest holder, by ending one of the largest holder's (the hub's fair share). It refuses at
 * once when a stream of the edition it already holds shows that the organization would get no
 * room; for an edition it holds none of, it looks the edition up first (cached, as for any
 * stream). While full, an edition that does not exist is still `live_full`.
 */
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import * as core from "@openodeon/core";
import { withOrg } from "@openodeon/db";
import type { Container } from "../container.ts";
import { access } from "./access.ts";
import type { V1Env } from "./env.ts";
import { errors, errorSchema, fail } from "./errors.ts";
import { retryAfterHeader } from "./openapi.ts";

/** Editions already looked up, so a reconnect storm does not cost one query per client. */
const SCOPE_TTL_MS = 60_000;
const SCOPE_CACHE_MAX = 10_000;

/** `Retry-After` of `live_full`: at least this many seconds, at most twice as many. */
const LIVE_FULL_RETRY_AFTER_S = 30;
const FULL_BODY = JSON.stringify({ error: { code: "live_full" } });

/**
 * The refusal of a full process: fixed body, connection not kept, a spread `Retry-After`.
 *
 * Refusals are not rate limited or shed. One costs about 10 µs in process and leaves no memory
 * behind: the process stayed flat at 1,000 refusals a second for twenty minutes, and most of the
 * cost is the TCP connection. Without `Connection: close` each refused client could leave an idle
 * keep-alive socket for the 150 seconds the listener keeps one (`../listen.ts`).
 */
export function liveFull(c: Context<V1Env>) {
  const retryAfter =
    LIVE_FULL_RETRY_AFTER_S + Math.floor(Math.random() * (LIVE_FULL_RETRY_AFTER_S + 1));
  return c.body(FULL_BODY, 503, {
    "content-type": "application/json",
    "retry-after": String(retryAfter),
    "cache-control": "no-store",
    connection: "close",
  });
}

export function liveRoutes(app: OpenAPIHono<V1Env>, deps: Pick<Container, "db" | "live">) {
  // With the scope, the organization's live_streams limit, kept as long: a changed
  // limit applies to new streams within a minute. A suspension shows as late, per process, since
  // nothing clears this cache. Streams already open are not closed: they carry no content, and
  // the feed reads they trigger answer 503.
  type Scoped = { scope: core.LiveScope; limit: number | null };
  const scopes = new Map<string, Scoped & { at: number }>();
  const scopeOf = async (editionId: string): Promise<Scoped> => {
    const hit = scopes.get(editionId);
    if (hit && Date.now() - hit.at < SCOPE_TTL_MS) return hit;
    const scope = await core.liveScope(deps.db, editionId);
    const limit = await withOrg(deps.db, scope.orgId, (tx) =>
      core.effectiveLimit(tx, "live_streams"),
    );
    if (scopes.size >= SCOPE_CACHE_MAX) scopes.clear();
    scopes.set(editionId, { scope, limit, at: Date.now() });
    return { scope, limit };
  };

  // Before the route's validation and the edition lookup: a refusal costs as little as possible.
  app.use("/live", async (c, next) => {
    const { live } = deps;
    if (c.req.method === "GET" && live?.full()) {
      const edition = c.req.query("edition");
      if (!edition || live.refusesEdition(edition)) {
        live.refused();
        return liveFull(c);
      }
    }
    await next();
  });

  app.openapi(
    createRoute({
      method: "get",
      path: "/live",
      operationId: "live.list",
      tags: ["sync"],
      summary: "Server-Sent Events: which feeds of an edition changed",
      description:
        'Events: `feed` with data `{"collection": <feed name>}` when that feed of the edition changed (read it with your cursor), `layout` with data `{}` when the site of the event was published, rolled back or unpublished (ask for the snapshot pointer again), and `resync` with data `{}` when the client should read every feed. Event ids are not replayed: a client that reconnects with `Last-Event-ID` gets `resync`.',
      ...access.public,
      request: {
        query: z.object({
          edition: z.string().openapi({ description: "The edition whose feeds to follow (uuid)" }),
        }),
        headers: z.object({
          "last-event-id": z
            .string()
            .optional()
            .openapi({ description: "Sent by reconnecting clients: answered with `resync`" }),
        }),
      },
      responses: {
        200: {
          description: "An event stream that stays open",
          content: { "text/event-stream": { schema: z.string() } },
        },
        ...errors(404),
        503: {
          description:
            "This server has as many streams as it serves, or as the edition's organization may hold in it (`live_full`, with Retry-After between 30 and 60 seconds; the connection is closed), or has no live channel (`live_unavailable`)",
          headers: retryAfterHeader,
          content: { "application/json": { schema: errorSchema } },
        },
      },
    }),
    async (c) => {
      const { live } = deps;
      if (!live) return fail(c, 503, "live_unavailable");
      let scoped: Scoped;
      try {
        scoped = await scopeOf(c.req.valid("query").edition);
      } catch (err) {
        // A full process answers an unknown edition as it answers any request.
        if (live.full() && err instanceof core.ServiceError && err.status === 404) {
          live.refused();
          return liveFull(c) as never;
        }
        throw err;
      }
      const { scope, limit } = scoped;
      const stream = live.subscribe(scope, {
        resumed: c.req.header("last-event-id") !== undefined,
        orgLimit: limit,
      });
      // Full while the edition was looked up, or the organization holds its live_streams.
      if (!stream) return liveFull(c) as never;
      return c.body(stream, 200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-store",
        // Proxies such as nginx buffer responses unless told not to.
        "x-accel-buffering": "no",
      });
    },
  );
}
