/**
 * Media beyond its metadata: adding a file (an upload or a URL the server fetches),
 * finding and deleting media nothing refers to, and where an item is used.
 *
 * Adding a file runs in two steps. The bytes and their `files` row are recorded first, reusing a
 * file of the organization with the same sha256 and type, so the same image uploaded twice is
 * stored once. The media item is new every time: alt text and credit belong to the use, not to
 * the bytes. It is created through the media resource service, so it is
 * checked, audited and its alt text and credit tracked for translation like any other write. If
 * that fails, a file the first step created is removed again.
 *
 * What touches bytes (storage, the fetcher, the image probe) is the host's: this package never
 * reads a file.
 */
import { createHash } from "node:crypto";
import { schema, withOrg, type Db, type Tx } from "@openodeon/db";
import { uuid } from "@openodeon/schema";
import { and, eq, isNull, sql, type SQL } from "drizzle-orm";
import type { CallerContext } from "../access/context.ts";
import { requirePermission } from "../access/permissions.ts";
import { entityLabels } from "../audit/index.ts";
import { ServiceError } from "../errors.ts";
import { assertStorageRoom } from "../limits/index.ts";
import { ident, type Doc, type Row } from "../resources/define.ts";
import { resourceDef, resourceDefs } from "../resources/defs.ts";
import type { Services } from "../resources/index.ts";
import type { Page, Resource } from "../resources/service.ts";
import { rawDocFromRow, selectList, parseDoc } from "../resources/store.ts";
import { runRead, runWrite } from "../write/path.ts";
import { LIST_LIMIT_DEFAULT, LIST_LIMIT_MAX } from "../resources/schemas.ts";
import {
  referencedMediaQuery,
  referenceSources,
  APP_RESOURCE,
  SITE_RESOURCE,
  usageQuery,
  type ReferenceKind,
} from "./references.ts";
import { UPLOAD_LINK_SECONDS, uploadLinkToken } from "./upload-link.ts";
import type { MediaAddress } from "./urls.ts";

/** A file the host has read and checked: its type sniffed from the bytes, its size measured. */
export interface InspectedFile {
  bytes: Uint8Array;
  contentType: string;
  width?: number;
  height?: number;
  /** An image's ThumbHash in base64. */
  thumbhash?: string;
}

export interface MediaHost {
  /** Stores bytes under a server-made key (`<org id>/<file id>`). */
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  delete(key: string): Promise<void>;
  /** Sniffs and measures uploaded bytes. Throws a ServiceError for a type that is not allowed. */
  inspect(bytes: Uint8Array): Promise<InspectedFile>;
  /** Fetches a URL from the outside world, safely, and inspects what it got. */
  fetchUrl(url: string): Promise<InspectedFile>;
}

export interface MediaText {
  alt?: Record<string, string>;
  credit?: Record<string, string>;
}

export const UNUSED_LIMIT_DEFAULT = 100;
export const UNUSED_LIMIT_MAX = 500;
export const DELETE_UNUSED_MAX = 500;

export interface DeleteUnusedResult {
  /** Deleted now (kept as tombstones). */
  deleted: string[];
  /** Still referenced: left alone. */
  inUse: string[];
  /** Not a live media item of the organization. */
  notFound: string[];
}

/** One live item referring to a media item, through one field. */
export interface MediaUsage {
  /**
   * The referring item's resource, as the catalog names it: `sessions`, `collection-items`, or
   * `site` for the site document of an event (`id` is the site's, read with `site.get`).
   */
  resource: string;
  /** Its entity type, as the audit log names it: `session`, `collection_item`. */
  entityType: string;
  id: string;
  /** Its name or title now (the audit log's labels), null when it has none. */
  label: string | null;
  kind: ReferenceKind;
  /**
   * The field: a media field (`imageId`), a markdown field (`bio`), `data` for a custom item,
   * `blocks` for a page (a media prop or a markdown text of one of its blocks), or `liveVersion`
   * for a site whose published version still shows the item.
   */
  field: string;
  /** Message id of the field's label in the admin catalog; null for a custom item. */
  fieldLabelId: string | null;
  /** In a custom item's `data`: the SQL/JSON path (`$."gallery"[*]`) and the schema's title. */
  path: string | null;
  fieldTitle: string | null;
  /**
   * The locales of the markdown texts, or of the translatable media field (a promo's image),
   * referring to it; empty otherwise.
   */
  locales: string[];
  /** Where it belongs. */
  eventId: string | null;
  editionId: string | null;
  collectionId: string | null;
  /** It has a status and it is `draft`. */
  draft: boolean;
}

export interface UsageQuery {
  /** Locale of labels that are translated. */
  locale?: string;
  cursor?: string;
  limit?: number;
}

/** An address that takes a file into the library until it expires. */
export interface UploadLink {
  url: string;
  expiresAt: string;
  /** The largest file it takes, in bytes. */
  maxBytes: number;
}

export interface MediaService {
  /** Adds an uploaded file to the library. */
  upload(ctx: CallerContext, bytes: Uint8Array, text?: MediaText): Promise<Resource>;
  /**
   * Makes an upload link for the caller (`media:write`, audited as `media.upload_link`).
   * `409 upload_links_unavailable` on a server that signs none.
   */
  createUploadLink(ctx: CallerContext): Promise<UploadLink>;
  /** Fetches `url` and adds what it holds to the library. */
  importUrl(ctx: CallerContext, url: string, text?: MediaText): Promise<Resource>;
  /** Live media that no live row refers to, oldest first. */
  listUnused(ctx: CallerContext, query?: { cursor?: string; limit?: number }): Promise<Page>;
  /**
   * The live rows referring to media item `id`, by resource, item, field and path. Empty exactly
   * when `listUnused` lists the item. `not_found` for an unknown or deleted item.
   *
   * No index of references exists, so each call reads every markdown text of the organization:
   * about 120 ms measured with 40,000 texts of 1.7 KB. That is why media items carry no usage
   * count, which would run this scan once per item of a page.
   */
  listUsage(
    ctx: CallerContext,
    id: string,
    query?: UsageQuery,
  ): Promise<{ items: MediaUsage[]; nextCursor: string | null }>;
  /** Deletes those of `ids` that are still unused, in one transaction. */
  deleteUnused(ctx: CallerContext, ids: readonly string[]): Promise<DeleteUnusedResult>;
}

export interface MediaServiceDeps {
  db: Db;
  services: Services;
  host: MediaHost;
  /** The public URL of an item, as the media resource serves it. */
  mediaUrl?: (m: MediaAddress) => string;
  /**
   * Signs upload links: the install's auth secret, the address of the route that takes the file
   * (the token is added as its `token` query parameter) and the largest file it takes.
   */
  uploadLinks?: { secret: string; url: string; maxBytes: number; now?: () => Date };
}

const def = resourceDef("media");

function decodeCursor(cursor: string): [string, string] {
  try {
    const v = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as unknown;
    if (
      Array.isArray(v) &&
      v.length === 2 &&
      typeof v[0] === "string" &&
      typeof v[1] === "string" &&
      uuid.safeParse(v[1]).success
    ) {
      return v as [string, string];
    }
  } catch {
    // fall through
  }
  throw new ServiceError("invalid_cursor", 400);
}

type UsageKey = [resource: string, id: string, field: string, path: string];

function decodeUsageCursor(cursor: string): UsageKey {
  try {
    const v = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as unknown;
    if (
      Array.isArray(v) &&
      v.length === 4 &&
      v.every((x) => typeof x === "string") &&
      uuid.safeParse(v[1]).success
    ) {
      return v as UsageKey;
    }
  } catch {
    // fall through
  }
  throw new ServiceError("invalid_cursor", 400);
}

/** Where each resource's rows belong, and whether one is a draft: a select over `t`. */
function ownerSelect(resource: string): { from: SQL; select: SQL } | null {
  if (resource === APP_RESOURCE) {
    return {
      from: sql`apps t`,
      select: sql`t.id::text AS id, t.event_id::text AS event_id, NULL::text AS edition_id,
        NULL::text AS collection_id, false AS draft`,
    };
  }
  if (resource === SITE_RESOURCE) {
    return {
      from: sql`sites t`,
      select: sql`t.id::text AS id, t.event_id::text AS event_id, NULL::text AS edition_id,
        NULL::text AS collection_id, false AS draft`,
    };
  }
  const d = resourceDefs.find((r) => r.name === resource);
  if (!d) return null;
  const cols = new Set(d.columns.map((c) => c.column));
  const table = sql`${ident(d.tableName)} t`;
  const edition = d.scope === "edition";
  const eventId = d.scope === "event" ? sql`t.event_id` : edition ? sql`ed.event_id` : sql`NULL`;
  return {
    from: edition ? sql`${table} JOIN editions ed ON ed.id = t.edition_id` : table,
    select: sql`t.id::text AS id, ${eventId}::text AS event_id,
      ${edition ? sql`t.edition_id` : sql`NULL`}::text AS edition_id,
      ${cols.has("collection_id") ? sql`t.collection_id` : sql`NULL`}::text AS collection_id,
      ${d.hasStatus ? sql`t.status = 'draft'` : sql`false`} AS draft`,
  };
}

export function createMediaService(deps: MediaServiceDeps): MediaService {
  const { db, services, host } = deps;
  const media = services.resource("media");

  function resourceOf(row: Row, doc: Doc): Resource {
    const out: Resource = {
      ...doc,
      updatedAt: row._updated_at as string,
      createdAt: row._created_at as string,
    };
    if (deps.mediaUrl) {
      out.url = deps.mediaUrl({
        orgId: row._org_id as string,
        id: doc.id as string,
        fileId: doc.fileId as string,
      });
    }
    return out;
  }

  async function add(
    ctx: CallerContext,
    file: InspectedFile,
    text: MediaText = {},
  ): Promise<Resource> {
    const sha256 = createHash("sha256").update(file.bytes).digest("hex");
    const stored = await runWrite(db, ctx, "media:write", async (w) => {
      const [same] = await w.tx
        .select({ id: schema.files.id })
        .from(schema.files)
        .where(and(eq(schema.files.sha256, sha256), eq(schema.files.contentType, file.contentType)))
        .orderBy(schema.files.createdAt)
        .limit(1);
      if (same) {
        // A file stored before files had a ThumbHash takes the one just made of the same bytes.
        if (file.thumbhash) {
          await w.tx
            .update(schema.files)
            .set({ thumbhash: file.thumbhash })
            .where(and(eq(schema.files.id, same.id), isNull(schema.files.thumbhash)));
        }
        return { fileId: same.id, key: null };
      }
      await assertStorageRoom(w.tx, ctx.orgId, file.bytes.byteLength);
      const fileId = crypto.randomUUID();
      const key = `${ctx.orgId}/${fileId}`;
      await host.put(key, file.bytes, file.contentType);
      try {
        await w.tx.insert(schema.files).values({
          id: fileId,
          orgId: ctx.orgId,
          key,
          contentType: file.contentType,
          size: file.bytes.byteLength,
          sha256,
          width: file.width ?? null,
          height: file.height ?? null,
          thumbhash: file.thumbhash ?? null,
          createdBy: ctx.userId,
        });
      } catch (err) {
        await host.delete(key).catch(() => {});
        throw err;
      }
      return { fileId, key };
    });
    try {
      return await media.create(ctx, {
        fileId: stored.fileId,
        contentType: file.contentType,
        size: file.bytes.byteLength,
        ...(file.width !== undefined ? { width: file.width } : {}),
        ...(file.height !== undefined ? { height: file.height } : {}),
        ...(text.alt ? { alt: text.alt } : {}),
        ...(text.credit ? { credit: text.credit } : {}),
      });
    } catch (err) {
      if (stored.key) {
        // The file was new and nothing else refers to it yet.
        await withOrg(db, ctx.orgId, (tx) =>
          tx.delete(schema.files).where(eq(schema.files.id, stored.fileId)),
        ).catch(() => {});
        await host.delete(stored.key).catch(() => {});
      }
      throw err;
    }
  }

  /** Live media of the organization with no live reference, after `(createdAt, id)`. */
  async function unusedRows(tx: Tx, where: SQL, limit: number) {
    const refs = await referencedMediaQuery(tx);
    return (
      await tx.execute(sql`
        WITH refs(id) AS (${refs})
        SELECT ${selectList(def)}, t.created_at::text AS _sort FROM media t
        WHERE t.deleted_at IS NULL AND ${where}
          AND NOT EXISTS (SELECT 1 FROM refs WHERE refs.id = t.id::text)
        ORDER BY t.created_at, t.id
        LIMIT ${limit}`)
    ).rows as Row[];
  }

  return {
    async upload(ctx, bytes, text) {
      requirePermission(ctx, "media:write");
      return add(ctx, await host.inspect(bytes), text);
    },

    createUploadLink(ctx) {
      const links = deps.uploadLinks;
      if (!links) throw new ServiceError("upload_links_unavailable", 409);
      return runWrite(db, ctx, "media:write", async (w) => {
        const expiresAt =
          Math.floor((links.now?.() ?? new Date()).getTime() / 1000) + UPLOAD_LINK_SECONDS;
        const token = uploadLinkToken(
          links.secret,
          {
            orgId: ctx.orgId,
            userId: ctx.userId!,
            ...(ctx.clientName ? { clientName: ctx.clientName } : {}),
          },
          expiresAt,
        );
        // The token adds files to the library: it is never written to the log.
        w.audit({
          action: "media.upload_link",
          summary: { expiresAt: new Date(expiresAt * 1000).toISOString() },
        });
        return {
          url: `${links.url}?token=${token}`,
          expiresAt: new Date(expiresAt * 1000).toISOString(),
          maxBytes: links.maxBytes,
        };
      });
    },

    async importUrl(ctx, url, text) {
      // Before any request leaves the server.
      requirePermission(ctx, "media:write");
      return add(ctx, await host.fetchUrl(url), text);
    },

    async listUnused(ctx, query = {}) {
      const limit = query.limit ?? UNUSED_LIMIT_DEFAULT;
      if (!Number.isInteger(limit) || limit < 1 || limit > UNUSED_LIMIT_MAX) {
        throw new ServiceError("invalid_limit", 400);
      }
      const after = query.cursor === undefined ? null : decodeCursor(query.cursor);
      return runRead(db, ctx, async (tx) => {
        const rows = await unusedRows(
          tx,
          after
            ? sql`(t.created_at, t.id) > (${after[0]}::timestamptz, ${after[1]}::uuid)`
            : sql`true`,
          limit + 1,
        );
        const page = rows.slice(0, limit);
        const items = page.map((r) => resourceOf(r, parseDoc(def, rawDocFromRow(def, r))));
        const last = page.at(-1);
        return {
          items,
          nextCursor:
            rows.length > limit && last
              ? Buffer.from(JSON.stringify([last._sort, last.id])).toString("base64url")
              : null,
        };
      });
    },

    async listUsage(ctx, id, query = {}) {
      const limit = query.limit ?? LIST_LIMIT_DEFAULT;
      if (!Number.isInteger(limit) || limit < 1 || limit > LIST_LIMIT_MAX) {
        throw new ServiceError("invalid_limit", 400);
      }
      const after = query.cursor === undefined ? null : decodeUsageCursor(query.cursor);
      return runRead(db, ctx, async (tx) => {
        // As `GET /v1/media/{id}`: an unknown or deleted item is not found.
        if (!uuid.safeParse(id).success) throw new ServiceError("not_found", 404);
        const mediaId = id.toLowerCase();
        const live = await tx.execute(
          sql`SELECT 1 FROM media WHERE id = ${mediaId}::uuid AND deleted_at IS NULL`,
        );
        if (!live.rows.length) throw new ServiceError("not_found", 404);
        const sources = await referenceSources(tx);
        const C = sql.raw(`COLLATE "C"`);
        const rows = (
          await tx.execute(sql`
            SELECT min(u.src) AS src, u.resource, u.row_id::text AS id, u.field, u.path,
              array_remove(array_agg(DISTINCT u.locale ORDER BY u.locale), NULL) AS locales
            FROM (${usageQuery(sources, mediaId)}) u
            ${
              after
                ? sql`WHERE (u.resource ${C}, u.row_id, u.field ${C}, u.path ${C})
                    > (${after[0]}, ${after[1]}::uuid, ${after[2]}, ${after[3]})`
                : sql``
            }
            GROUP BY u.resource, u.row_id, u.field, u.path
            ORDER BY u.resource ${C}, u.row_id, u.field ${C}, u.path ${C}
            LIMIT ${limit + 1}`)
        ).rows as {
          src: number;
          resource: string;
          id: string;
          field: string;
          path: string;
          locales: string[];
        }[];
        const page = rows.slice(0, limit);
        // Owners and drafts, per resource; labels as the audit log reads them.
        const owners = new Map<string, Record<string, unknown>>();
        for (const resource of new Set(page.map((r) => r.resource))) {
          const o = ownerSelect(resource);
          if (!o) continue;
          const ids = page.filter((r) => r.resource === resource).map((r) => r.id);
          const found = (
            await tx.execute(sql`SELECT ${o.select} FROM ${o.from}
              WHERE t.id = ANY(${`{${ids.join(",")}}`}::uuid[])`)
          ).rows as Record<string, unknown>[];
          for (const f of found) owners.set(`${resource}\n${String(f.id)}`, f);
        }
        const typeOf = new Map(resourceDefs.map((d) => [d.name, d.entityType]));
        typeOf.set(SITE_RESOURCE, "site");
        typeOf.set(APP_RESOURCE, "app");
        const labels = await entityLabels(
          tx,
          ctx.orgId,
          page.map((r) => ({ type: typeOf.get(r.resource)!, id: r.id })),
          query.locale,
        );
        const items = page.map((r): MediaUsage => {
          const s = sources[r.src]!;
          const type = typeOf.get(r.resource)!;
          const o = owners.get(`${r.resource}\n${r.id}`) ?? {};
          return {
            resource: r.resource,
            entityType: type,
            id: r.id,
            label: labels.get(`${type}\n${r.id}`)?.label ?? null,
            kind: s.kind,
            field: r.field,
            fieldLabelId: s.labelId,
            path: r.path || null,
            fieldTitle: s.title,
            locales: r.locales,
            eventId: (o.event_id as string | null | undefined) ?? null,
            editionId: (o.edition_id as string | null | undefined) ?? null,
            collectionId: (o.collection_id as string | null | undefined) ?? null,
            draft: o.draft === true,
          };
        });
        const last = page.at(-1);
        return {
          items,
          nextCursor:
            rows.length > limit && last
              ? Buffer.from(
                  JSON.stringify([last.resource, last.id, last.field, last.path]),
                ).toString("base64url")
              : null,
        };
      });
    },

    async deleteUnused(ctx, ids) {
      if (ids.length < 1 || ids.length > DELETE_UNUSED_MAX) {
        throw new ServiceError("invalid_body", 400, { field: "ids" });
      }
      const wanted = [...new Set(ids.map((i) => i.toLowerCase()))];
      if (wanted.some((i) => !uuid.safeParse(i).success)) {
        throw new ServiceError("invalid_body", 400, { field: "ids" });
      }
      return runWrite(db, ctx, "media:write", async (w) => {
        const list = `{${wanted.join(",")}}`;
        // Lock the items first, so two calls never both decide about the same one.
        const live = (
          await w.tx.execute(sql`SELECT id FROM media
            WHERE id = ANY(${list}::uuid[]) AND deleted_at IS NULL ORDER BY id FOR UPDATE`)
        ).rows as { id: string }[];
        const unused = new Set(
          (await unusedRows(w.tx, sql`t.id = ANY(${list}::uuid[])`, wanted.length)).map(
            (r) => r.id as string,
          ),
        );
        const liveIds = new Set(live.map((r) => r.id));
        const result: DeleteUnusedResult = { deleted: [], inUse: [], notFound: [] };
        for (const id of wanted) {
          if (!liveIds.has(id)) result.notFound.push(id);
          else if (unused.has(id)) result.deleted.push(id);
          else result.inUse.push(id);
        }
        if (result.deleted.length) {
          await w.tx.execute(sql`UPDATE media SET deleted_at = now()
            WHERE id = ANY(${`{${result.deleted.join(",")}}`}::uuid[])`);
        }
        for (const id of result.deleted) {
          w.audit({
            action: "media.delete",
            entityType: "media",
            entityId: id,
            summary: { via: "deleteUnused" },
          });
        }
        return result;
      });
    },
  };
}
