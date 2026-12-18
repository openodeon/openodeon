/**
 * Public sync reads: the feed of every collection and layout snapshots. Anyone can read them, so
 * any CDN can cache them. Feeds serve public items only (published, and their time has come);
 * the rest are tombstones. Custom collections are served at `/feeds/collections/<key>`: the feed's
 * name, in responses and in the sync crate, is `collection:<key>`, but a colon in the first
 * segment of a relative URL reads as a scheme, so the path spells it as two segments.
 *
 * Responses are written in the protocol picked by the client middleware. Feeds and the snapshot
 * pointer vary by `X-Odeon-Client`; a snapshot by name is immutable.
 *
 * Identical feed reads share one computation when the live channel's listener runs
 * (`../feed-cache.ts`): the same JSON, entity tag and gzip bytes as a computation of their own.
 */
import { createHash } from "node:crypto";
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import * as core from "@openodeon/core";
import {
  CLIENT_HEADER,
  customFeedKey,
  FEED_COLLECTIONS,
  feeds,
  layoutSnapshotSchema,
  SURFACES,
  tombstoneSchema,
  typeName,
  type FeedCollection,
} from "@openodeon/schema";
import type { Context } from "hono";
import { parseAccept } from "hono/utils/accept";
import { clientAddress } from "../client-address.ts";
import type { Container } from "../container.ts";
import { whole } from "../body.ts";
import { boundedCompress, gzipBytes } from "./compress.ts";
import { access } from "./access.ts";
import type { V1Env } from "./env.ts";
import { errors, retrying } from "./errors.ts";
import { etagHeader, ifNoneMatchHeader } from "./openapi.ts";
import { turns, TurnsFull } from "./turns.ts";

const IMMUTABLE = "public, max-age=31536000, immutable";
const REVALIDATE = "public, no-cache";

/** True when `If-None-Match` lists this entity tag (weak comparison, as for GET). */
function matches(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  if (header.trim() === "*") return true;
  const bare = (t: string) => t.trim().replace(/^W\//, "");
  return header.split(",").some((t) => bare(t) === bare(etag));
}

/** A JSON body with an entity tag, or 304 when the client already has it. */
function conditionalJson(
  c: Context<V1Env>,
  text: string,
  etag: string,
  headers: Record<string, string>,
): Response {
  for (const [k, v] of Object.entries(headers)) c.header(k, v);
  c.header("etag", etag);
  if (matches(c.req.header("if-none-match"), etag)) return c.body(null, 304);
  c.header("content-type", "application/json; charset=utf-8");
  return c.body(whole(text), 200);
}

/**
 * True when the compress middleware (`./compress.ts`) would gzip this response: the encoding it
 * picks from `Accept-Encoding` (gzip at q=1 first, else the highest q, gzip before deflate on a tie). Shared feed responses
 * carry their gzip bytes, computed once; the middleware leaves a response with
 * `Content-Encoding` alone, and its own output for the same text is byte for byte the same.
 */
function picksGzip(c: Context<V1Env>): boolean {
  const header = c.req.header("accept-encoding");
  if (header === undefined || c.req.method === "HEAD") return false;
  const accepts = parseAccept(header);
  const wildcard = accepts.find((a) => a.type === "*")?.q;
  const q = (enc: string) => accepts.find((a) => a.type.toLowerCase() === enc)?.q ?? wildcard ?? 0;
  const gzip = q("gzip");
  return gzip === 1 || (gzip > 0 && gzip >= q("deflate"));
}

/**
 * The gzip of the snapshots served last, by name. A name is the sha256 of its snapshot, so its
 * gzip never changes: compressing one again for every app that asks took most of the time of the
 * request. Least recently used first out, 16 MiB at most.
 */
const SNAPSHOT_GZIP_MAX_BYTES = 16 * 1024 * 1024;
const snapshotGzips = new Map<string, Uint8Array<ArrayBuffer>>();
let snapshotGzipBytes = 0;

async function snapshotGzip(name: string, text: string): Promise<Uint8Array<ArrayBuffer>> {
  const kept = snapshotGzips.get(name);
  if (kept) {
    // Insertion order is use order.
    snapshotGzips.delete(name);
    snapshotGzips.set(name, kept);
    return kept;
  }
  const out = await gzipBytes(text);
  const gz = new Uint8Array(out.buffer as ArrayBuffer, out.byteOffset, out.byteLength);
  if (!snapshotGzips.has(name)) {
    snapshotGzips.set(name, gz);
    snapshotGzipBytes += gz.byteLength;
    for (const [oldest, bytes] of snapshotGzips) {
      if (snapshotGzipBytes <= SNAPSHOT_GZIP_MAX_BYTES) break;
      snapshotGzips.delete(oldest);
      snapshotGzipBytes -= bytes.byteLength;
    }
  }
  return gz;
}

/** Route namespaces: responses of two registrations (other media URLs) never mix. */
let namespaces = 0;

/**
 * Feed and pointer computations running at once in this process, and how they wait (`turns`).
 * Feeds are public and a request chooses its cursor and limit, so a caller can ask for responses
 * nobody shares; each costs a transaction and several milliseconds of the process's one thread.
 * With two at a time the thread's queue stays short, so every other request is answered between
 * them. A change of a festival's feeds is some sixty computations (each feed in each locale,
 * whatever the number of apps), which two slots finish within a second or two.
 *
 * Callers take turns by address prefix (/24, /48), so the responses one address asks for delay
 * another's by one computation, not by its whole queue. A computation requests share waits at
 * the turn of each address that waits for it, and runs at the first. A computation that has waited 5 seconds
 * is refused with 503 `sync_busy` and a `Retry-After` of 1 to 5 seconds; so is a prefix with 1,000
 * waiting and anyone while 10,000 wait, which bounds memory. A website's server is one address:
 * it asks for every feed of its events at once and gets what two slots compute in 5 seconds.
 * Feeds and pointers queue apart, so a flood of one does not refuse the other.
 *
 * Not covered: a flood from more prefixes than a legitimate caller can wait behind. That is for
 * what stands in front of the server.
 */
const COMPUTATIONS = { max: 2, waitMs: 5_000, perCaller: 1_000, waiting: 10_000 };

function computations() {
  const t = turns(COMPUTATIONS);
  const caller = (c: Context<V1Env>) => core.truncateIp(clientAddress(c)) ?? "";
  return {
    /** `task` at the caller's turn. `id` names a computation other requests may wait for. */
    async run<T>(c: Context<V1Env>, task: () => Promise<T>, id?: string): Promise<T> {
      try {
        return await t.run(caller(c), task, id);
      } catch (err) {
        if (!(err instanceof TurnsFull)) throw err;
        // `retrying` at the call makes the header of it.
        throw new core.ServiceError("sync_busy", 503, {
          retryAfter: 1 + Math.floor(Math.random() * 5),
        });
      }
    },
    /** The caller waits for the computation `id`: it takes the first of their turns. */
    join: (c: Context<V1Env>, id: string) => t.join(id, caller(c)),
  };
}

const weakTag = (text: string) =>
  `W/"${createHash("sha256").update(text).digest("base64url").slice(0, 27)}"`;

/** Named copies for the OpenAPI document (`.meta` clones): the JSON they describe is the same. */
const named = <T extends z.ZodType>(schema: T, id = typeName(schema)) => {
  if (!id) throw new Error("a schema without a type name");
  return schema.meta({ id }) as T;
};
const tombstone = named(tombstoneSchema);

/** A feed's response with its upsert item type and the tombstone as named components. */
function feedDocSchema(feed: { upsert: z.ZodObject; response: z.ZodObject }): z.ZodObject {
  return named(
    feed.response.extend({
      upserts: z.array(named(feed.upsert)),
      tombstones: z.array(tombstone),
    }),
    typeName(feed.response),
  );
}

const feedDocSchemas = {
  ...Object.fromEntries(FEED_COLLECTIONS.map((name) => [name, feedDocSchema(feeds[name])])),
  custom: feedDocSchema(feeds.custom),
} as Record<FeedCollection | "custom", z.ZodObject>;

const snapshotPointerSchema = z
  .object({
    name: z.string().regex(/^[0-9a-f]{64}$/),
    proto: z.int(),
    minSupportedBuild: z.int(),
    recommendedBuild: z.int(),
    apiUrl: z.string().optional().openapi({
      description:
        "App pointers: the API address the event's apps use now, `https://{domain}/_/api` on its verified primary custom domain, else the install's. An app moves to it once the address answers the event's pointer itself.",
    }),
    heads: z.record(z.string(), z.string()).optional().openapi({
      description:
        "App pointers of an event with an edition: by feed name, the cursor that feed of the snapshot's edition ends at now, in any locale. A client whose stored cursor for a feed is this one, or sorts after it, has every item and does not read the feed; any other reads it from its cursor. Custom collections are named `collection:<key>`.",
    }),
  })
  .meta({ id: "SnapshotPointer" });

const snapshotSchema = named(layoutSnapshotSchema);

const clientHeader = z.object({
  [CLIENT_HEADER.toLowerCase()]: z.string().optional().openapi({
    example: "ios/1.4.2 (build 57; proto 1; caps <sha256 of block types>; shell 0.3.0)",
  }),
});

/**
 * What the sync reads take of the container. `media` and `services` give the public URLs that
 * media upserts carry as `url` and `maps` upserts as `tilesUrl`. Without `feeds` every read
 * computes its own response. `release` is part of what names a snapshot build, and app snapshots
 * link to the event's site at `siteAddress`. From `config` come the install's API address, from
 * which app pointers name the event's (`apiUrl`), and its logo.dev publishable key, which the
 * snapshots a pointer names carry.
 */
type SyncDeps = Pick<
  Container,
  "db" | "core" | "media" | "services" | "feeds" | "release" | "siteAddress" | "config"
>;

export function syncRoutes(app: OpenAPIHono<V1Env>, deps: SyncDeps) {
  const namespace = ++namespaces;
  const feedTurn = computations();
  const pointerTurn = computations();
  // Gzip with bounded memory: a herd's responses do not each hold a zlib state.
  app.use("/feeds/*", boundedCompress());
  app.use("/snapshots/*", boundedCompress());

  const feedQuery = z.object({
    edition: z.string().openapi({ description: "The edition whose feed to read (uuid)" }),
    locale: z.string().optional(),
    since: z.string().optional(),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(core.FEED_LIMIT_MAX)
      .optional()
      .openapi({ default: core.FEED_LIMIT_DEFAULT }),
  });
  const feedRoutes: {
    path: string;
    name: string;
    operationId: string;
    schema: z.ZodType;
    summary: string;
  }[] = [
    ...FEED_COLLECTIONS.map((name) => ({
      path: `/feeds/${name}`,
      name,
      operationId: `feeds.${core.groupOf(name)}`,
      schema: feedDocSchemas[name],
      summary: `The ${name} of an edition changed since a cursor, flattened to one locale`,
    })),
    {
      path: "/feeds/collections/{key}",
      name: "collection:<key>",
      operationId: "feeds.collection",
      schema: feedDocSchemas.custom,
      summary:
        "Items of the custom collection `<key>` (feed `collection:<key>`) changed since a cursor",
    },
  ];
  for (const f of feedRoutes) {
    const custom = f.name === "collection:<key>";
    app.openapi(
      createRoute({
        method: "get",
        path: f.path,
        operationId: f.operationId,
        tags: ["sync"],
        summary: f.summary,
        ...access.public,
        request: {
          headers: clientHeader.extend(ifNoneMatchHeader.shape),
          query: feedQuery,
          ...(custom ? { params: z.object({ key: z.string() }) } : {}),
        },
        responses: {
          200: {
            description: `Upserts and tombstones after \`since\`, at most \`limit\` (default ${core.FEED_LIMIT_DEFAULT}) records. A full page may have more after it.`,
            headers: etagHeader,
            content: { "application/json": { schema: f.schema } },
          },
          304: { description: "Not modified (If-None-Match)", headers: etagHeader },
          ...errors(400, 404, 503),
        },
      }),
      (async (c: Context<V1Env>) => {
        const q = c.req.query();
        const key = custom ? c.req.param("key") : undefined;
        const name = custom ? `collection:${key}` : f.name;
        if (custom && customFeedKey(name) === null)
          throw new core.ServiceError("feed_not_found", 404);
        const limit = q.limit === undefined ? undefined : Number(q.limit);
        const { db, core: binding, feeds } = deps;
        const req: core.FeedRequest = {
          collection: name,
          editionId: q.edition!,
          locale: q.locale,
          since: q.since,
          limit,
          proto: c.get("proto"),
          mediaUrl: deps.media.publicUrls ? deps.media.urls.url : undefined,
          mapTilesUrl: deps.services.hooks.mapTiles?.url,
        };
        const headers = {
          "cache-control": REVALIDATE,
          vary: `${CLIENT_HEADER}, Accept-Encoding`,
        };
        if (!feeds) {
          const text = JSON.stringify(
            await retrying(c, () => feedTurn.run(c, () => core.collectionFeed(db, binding, req))),
          );
          return conditionalJson(c, text, weakTag(text), headers);
        }
        // Everything the response depends on. The edition fixes the organization and
        // the event; the namespace fixes the media URLs.
        const shareKey = JSON.stringify([
          namespace,
          name,
          req.editionId,
          req.locale ?? null,
          req.since ?? null,
          limit ?? core.FEED_LIMIT_DEFAULT,
          req.proto,
        ]);
        const body = await retrying(c, () =>
          feeds.read(
            shareKey,
            async () => {
              const page = await feedTurn.run(
                c,
                () => core.collectionFeedPage(db, binding, req),
                shareKey,
              );
              const text = JSON.stringify(page.feed);
              return {
                text,
                etag: weakTag(text),
                scope: page.scope,
                collection: name,
                settled: page.settled,
              };
            },
            { joining: () => feedTurn.join(c, shareKey) },
          ),
        );
        if (!body.gzip || matches(c.req.header("if-none-match"), body.etag) || !picksGzip(c)) {
          return conditionalJson(c, body.text, body.etag, headers);
        }
        const gz = await body.gzip();
        for (const [k, v] of Object.entries(headers)) c.header(k, v);
        c.header("etag", body.etag);
        c.header("content-type", "application/json; charset=utf-8");
        c.header("content-encoding", "gzip");
        return c.body(whole(gz as Uint8Array<ArrayBuffer>), 200);
      }) as never,
    );
  }

  app.openapi(
    createRoute({
      method: "get",
      path: "/snapshots/current",
      operationId: "snapshots.current",
      tags: ["sync"],
      summary: "Name of the event's current layout snapshot for this client",
      ...access.public,
      request: {
        headers: clientHeader,
        query: z.object({
          event: z.string().optional().openapi({
            description:
              "The event's id (uuid), which names one event of the install. Either this or `slug`",
          }),
          slug: z.string().optional().openapi({
            description:
              "The event's slug, for a person who names the event by hand (the site's `ODEON_SITE_EVENT`, the bundle script). A slug is unique per organization only: one that several organizations use is `409 event_ambiguous`",
          }),
          locale: z.string().optional(),
          caps: z.string().optional().openapi({
            description:
              "Block types the client renders, comma-separated. Recorded under their capability hash: a later request may leave it out and send only the hash in `X-Odeon-Client` (`400 caps_unknown` for a hash the server has not seen). Without either, every block type the server knows.",
          }),
          surface: z.enum(SURFACES).optional().openapi({
            description:
              "`app` (the default): the app's screens, navigation, theme and controls, from its live version or the festival pack's default app. `web`: the site, its navigation, theme and pages, compiled from the live version (`404 site_not_published` without one).",
          }),
        }),
      },
      responses: {
        200: {
          description:
            "Pointer to the snapshot, with the build numbers for the platform named in `X-Odeon-Client`. Never cached: clients check it on every launch.",
          content: { "application/json": { schema: snapshotPointerSchema } },
        },
        308: {
          description:
            'The event\'s organization moved to another install: the same request there, at `Location`. The body is `{ error: { code: "event_moved", apiUrl } }`. Feeds, the live channel and device calls are answered the same way.',
        },
        ...errors(400, 404, 409, 503),
      },
    }),
    async (c) => {
      const q = c.req.valid("query");
      if ((q.event === undefined) === (q.slug === undefined)) {
        throw new core.ServiceError("invalid_query", 400, { field: "event" });
      }
      const client = c.get("client");
      const { db, core: binding, feeds } = deps;
      const { logoDevToken } = deps.config;
      const req: core.CurrentSnapshotRequest = {
        event: q.event !== undefined ? { eventId: q.event } : { slug: q.slug! },
        locale: q.locale,
        // The listed types, else those recorded for the header's caps hash.
        caps: await core.clientCaps(db, { caps: q.caps, capsHash: client.capsHash }),
        proto: c.get("proto"),
        surface: q.surface,
        platform: client.platform,
        release: deps.release,
        site: deps.siteAddress,
        apiUrl: deps.config.baseUrl,
        ...(logoDevToken ? { logoDevToken } : {}),
      };
      // With sharing on, identical pointer requests in flight share one computation, as feed
      // reads do: a request joins a computation started before it arrived only when no change of
      // the pointer's organization, event or edition was heard since, so its heads are never
      // older than the request and an app does not skip a feed that changed just before it
      // asked. Nothing is kept after it ends: the pointer names the current edition, which
      // changes with the date and sends no notification.
      let text: string;
      if (feeds) {
        const key = JSON.stringify([
          "pointer",
          req.event,
          req.locale ?? null,
          req.caps,
          req.proto,
          req.surface ?? "app",
          req.platform ?? null,
        ]);
        const shared = await retrying(c, () =>
          feeds.read(
            key,
            async () => {
              const s = await pointerTurn.run(c, () => core.scopedSnapshot(db, binding, req), key);
              return {
                text: JSON.stringify(s.pointer),
                etag: "",
                settled: s.settled,
                scopes: [
                  { kind: "org", id: s.scope.orgId },
                  { kind: "event", id: s.scope.eventId },
                  ...(s.scope.editionId
                    ? [{ kind: "edition" as const, id: s.scope.editionId }]
                    : []),
                ],
              };
            },
            { keep: false, joining: () => pointerTurn.join(c, key) },
          ),
        );
        text = shared.text;
      } else {
        text = JSON.stringify(
          await retrying(c, () => pointerTurn.run(c, () => core.currentSnapshot(db, binding, req))),
        );
      }
      c.header("cache-control", "no-cache");
      c.header("vary", CLIENT_HEADER);
      c.header("content-type", "application/json");
      return c.body(text, 200) as never;
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/snapshots/{name}",
      operationId: "snapshots.get",
      tags: ["sync"],
      summary: "An immutable layout snapshot, as canonical JSON whose sha256 is its name",
      ...access.public,
      request: { params: z.object({ name: z.string() }), headers: ifNoneMatchHeader },
      responses: {
        200: {
          description: "The snapshot, in the protocol it was built for",
          headers: etagHeader,
          content: { "application/json": { schema: snapshotSchema } },
        },
        304: { description: "Not modified (If-None-Match)", headers: etagHeader },
        ...errors(404, 503),
      },
    }),
    async (c) => {
      const name = c.req.valid("param").name;
      // Asked every time: a snapshot whose organization is gone or suspended is not served.
      const text = await core.snapshotByName(deps.db, name);
      if (text === null) return c.json({ error: { code: "not_found" } }, 404);
      const etag = `"${name}"`;
      if (matches(c.req.header("if-none-match"), etag) || !picksGzip(c)) {
        return conditionalJson(c, text, etag, { "cache-control": IMMUTABLE }) as never;
      }
      // As the compress middleware answers: the same bytes, a weak tag, the encoding in Vary.
      const gz = await snapshotGzip(name, text);
      c.header("cache-control", IMMUTABLE);
      c.header("vary", "Accept-Encoding");
      c.header("etag", `W/${etag}`);
      c.header("content-type", "application/json; charset=utf-8");
      c.header("content-encoding", "gzip");
      return c.body(whole(gz), 200) as never;
    },
  );
}
