/**
 * The operations of every resource, built from its definition: list, get, create,
 * update, delete, restore, purge, reorder, publish, unpublish, schedule, the publication of many
 * items at once and bulk upsert. Every
 * call takes the caller context; writes go through `runWrite` (permission, audit, translation
 * tracking) and reads through `runRead`.
 *
 * Deleting keeps the row (`deleted_at`): it leaves the lists, the website and the apps, and can
 * be restored. `purge` removes a deleted row for good, with the rows that belong to it; the feeds
 * keep serving its tombstone from `feed_tombstones` (feed.ts). It needs `trash:purge`, which no
 * token holds, and the resource's write permission.
 *
 * Concurrency: last write wins, unless the caller sends the version it read (`ifMatch`, the
 * resource's `updatedAt`): then a write over a newer version fails with 412 `version_mismatch`.
 * A write to another row can change the version too (a renamed participant touches the sessions
 * that list it), so a caller may get a 412 for a row nobody edited, and reads it again.
 *
 * Reads return every locale of a translatable field. Flattening to one locale would change the
 * response's shape under the same path. Feeds serve flattened items.
 */
import type { Db, Tx } from "@openodeon/db";
import { canonicalJson, isPublic, uuid } from "@openodeon/schema";
import { sql, type SQL } from "drizzle-orm";
import type { z } from "zod";
import type { CallerContext } from "../access/context.ts";
import type { Permission } from "../access/permissions.ts";
import { pgConstraint, pgErrorCode, ServiceError } from "../errors.ts";
import { keepTombstones } from "../feed.ts";
import type { MediaAddress } from "../media/urls.ts";
import { runRead, runWrite, type WriteScope } from "../write/path.ts";
import { diffSummary } from "../write/summary.ts";
import { onlyTranslations, type TranslatableValues } from "../write/translations.ts";
import {
  ident,
  publishPermission,
  readPermission,
  writePermission,
  type Doc,
  type Owner,
  type ResourceDef,
  type Row,
} from "./define.ts";
import { checkRefs, ownerOfRow, resolveParent } from "./owner.ts";
import { resourceDefs } from "./defs.ts";
import { isSearchable, searchCondition, searchLexemes, searchWords } from "./search.ts";
import {
  bulkSchema,
  createSchema,
  defaultSort,
  immutableFields,
  LIST_LIMIT_DEFAULT,
  listSortNames,
  publicationSchema,
  updateSchema,
} from "./schemas.ts";
import {
  insertRow,
  ownerColumns,
  rawDocFromRow,
  selectList,
  updateRow,
  parseDoc,
} from "./store.ts";

export type Resource = Doc & { updatedAt: string; createdAt: string };

export interface Page {
  items: Resource[];
  nextCursor: string | null;
}

export interface ListQuery {
  event?: string;
  edition?: string;
  collection?: string;
  status?: "draft" | "published";
  tag?: string;
  /** Text search; empty or blank searches nothing. */
  q?: string;
  deleted?: "true" | "false" | boolean;
  sort?: string;
  cursor?: string;
  limit?: number;
  /** A resource's own filters (`ResourceSpec.filters`), by name. */
  [filter: string]: unknown;
}

export interface WriteOptions {
  /** The `updatedAt` the caller read. A newer stored version fails with 412 `version_mismatch`. */
  ifMatch?: string;
}

export interface BulkInput {
  source?: string;
  items: Record<string, unknown>[];
}

export interface BulkResult {
  items: { id: string; ref?: string; result: "created" | "updated" | "unchanged" }[];
}

/** One publication action for several items (`publicationSchema`). */
export interface PublicationInput {
  action: "publish" | "unpublish" | "schedule";
  /** The time of `schedule`. */
  publishedAt?: string;
  items: { id: string; ifMatch?: string }[];
}

/** Hooks a service host provides (apps/server wires them to jobs). */
export interface ServiceHooks {
  /** An item becomes public at `at`, later than now: schedule the job that touches it then. */
  publishAt?(tx: Tx, orgId: string, at: Date): Promise<void>;
  /** The public URL of a media item, served as its `url`. */
  mediaUrl?(m: MediaAddress): string;
  /**
   * A media item was made, in a write that is not committed yet: the host renders the variants
   * the apps ask for once it is.
   */
  mediaAdded?(orgId: string, id: string): void;
  /** A map's tile file: the `map.tiles` job and where files are served. */
  mapTiles?: MapTilesHooks;
  /**
   * Removes a stored file's bytes by its key: a media item removed for good takes its file with
   * it when nothing else uses it. Without it the bytes stay in storage.
   */
  deleteFile?(key: string): Promise<void>;
  /**
   * Removes every stored file whose key starts with `prefix`, which ends with `/`: the variants
   * rendered of a media item removed for good.
   */
  deleteFiles?(prefix: string): Promise<void>;
  /**
   * Whether the install sends mail (`ODEON_MAIL_URL`): ticket sales open only then, since a sale
   * without one sends no confirmation. Absent: it does not.
   */
  mailConfigured?: boolean;
  /**
   * For a payment account about to be removed for good: what deletes, once that is committed, the
   * webhook endpoint the server made for it in Stripe (`automaticWebhookRemoval`). Without it, or
   * when it answers null, nothing is deleted there.
   */
  paymentWebhookRemoval?(
    tx: Tx,
    orgId: string,
    accountId: string,
  ): Promise<(() => Promise<void>) | null>;
}

/** What the host offers for maps' tile files. */
export interface MapTilesHooks {
  /** Whether the install has a tile source (`ODEON_MAP_TILES_SOURCE`): maps can have streets. */
  configured: boolean;
  /**
   * The map's streets need building, or its file removing: enqueue `map.tiles` for it, in `tx`.
   * Several calls in a short time make one build, with the map as it is then.
   */
  enqueue(tx: Tx, orgId: string, mapId: string): Promise<void>;
  /** The public URL of a tile file, served as a map's `tilesUrl`. Absent without a public URL. */
  url?(orgId: string, name: string): string;
}

export interface ResourceService {
  readonly def: ResourceDef;
  list(ctx: CallerContext, query?: ListQuery): Promise<Page>;
  get(ctx: CallerContext, id: string): Promise<Resource>;
  create(ctx: CallerContext, input: Record<string, unknown>): Promise<Resource>;
  /**
   * `create` inside a write already open, so an operation made of several creates (copying a map
   * with its features) is one transaction and one audited write. The caller holds the resource's
   * write permission; the rest is checked as `create` checks it.
   */
  createWith(w: WriteScope, input: Record<string, unknown>): Promise<Resource>;
  update(
    ctx: CallerContext,
    id: string,
    patch: Record<string, unknown>,
    opts?: WriteOptions,
  ): Promise<Resource>;
  /**
   * `update` inside a write already open, as `createWith` is `create`'s: an operation made of many
   * updates (prices put on many sessions) is one transaction.
   */
  updateWith(w: WriteScope, id: string, patch: Record<string, unknown>): Promise<Resource>;
  /**
   * An update whose patch is computed from the stored item, inside the write's transaction: the
   * item is locked first, so nothing changes between the read and the write.
   */
  modify(
    ctx: CallerContext,
    id: string,
    change: (current: Resource) => Record<string, unknown>,
    opts?: WriteOptions,
  ): Promise<Resource>;
  delete(ctx: CallerContext, id: string, opts?: WriteOptions): Promise<void>;
  restore(ctx: CallerContext, id: string, opts?: WriteOptions): Promise<Resource>;
  /**
   * Removes a deleted item for good, with its entries and the rows it owns. 409 `not_deleted` for
   * a live item: it is deleted first.
   */
  purge(ctx: CallerContext, id: string): Promise<void>;
  reorder(ctx: CallerContext, items: { id: string; position: number }[]): Promise<Page>;
  publish(ctx: CallerContext, id: string, opts?: WriteOptions): Promise<Resource>;
  unpublish(ctx: CallerContext, id: string, opts?: WriteOptions): Promise<Resource>;
  schedule(
    ctx: CallerContext,
    id: string,
    publishedAt: string,
    opts?: WriteOptions,
  ): Promise<Resource>;
  /**
   * Publishes, unpublishes or schedules every item of `input` in one transaction: each is written
   * and audited as its own publish, unpublish or schedule, and one that fails (unknown, changed
   * since its `ifMatch`, refused) fails them all, with its `index`.
   */
  publication(ctx: CallerContext, input: PublicationInput): Promise<{ items: Resource[] }>;
  bulkUpsert(ctx: CallerContext, input: BulkInput): Promise<BulkResult>;
}

/** The first issue of a failed parse, as `{ field }` (a top-level field name). */
function invalid(err: z.ZodError, code = "invalid_body"): ServiceError {
  const path = err.issues[0]?.path ?? [];
  return new ServiceError(code, 400, path.length ? { field: path.map(String).join(".") } : {});
}

/** A broken constraint becomes a code; anything else is rethrown. */
export function mapWriteError(err: unknown): never {
  if (err instanceof ServiceError) throw err;
  const code = pgErrorCode(err);
  const constraint = pgConstraint(err) ?? "";
  if (code === "23505") {
    if (constraint.startsWith("slugs_")) throw new ServiceError("slug_taken", 409);
    if (constraint === "events_org_id_slug_key") throw new ServiceError("slug_taken", 409);
    if (constraint === "collections_org_id_event_id_key_key") {
      throw new ServiceError("key_taken", 409);
    }
    if (constraint === "lineup_entries_edition_participant_key") {
      throw new ServiceError("already_on_lineup", 409);
    }
    if (
      constraint === "activity_entries_edition_activity_key" ||
      constraint === "place_entries_edition_place_key" ||
      constraint === "partner_entries_edition_partner_key" ||
      constraint === "promo_entries_edition_promo_key"
    ) {
      throw new ServiceError("already_in_edition", 409);
    }
    if (constraint === "forms_event_key_key") throw new ServiceError("key_taken", 409);
    // One live row of a session's sales, and of an edition's ticket settings.
    if (constraint === "session_tickets_session_key") {
      throw new ServiceError("session_tickets_exist", 409, { field: "sessionId" });
    }
    if (constraint === "ticket_settings_edition_key") {
      throw new ServiceError("ticket_settings_exist", 409);
    }
    if (constraint === "map_features_map_target_key") {
      throw new ServiceError("target_on_map", 409, { field: "target" });
    }
    if (constraint.endsWith("_pkey")) throw new ServiceError("id_taken", 409);
    throw new ServiceError("conflict", 409);
  }
  if (code === "23503") throw new ServiceError("reference_not_found", 422);
  if (code === "23514") throw new ServiceError("invalid_body", 400);
  throw err;
}

const same = (a: unknown, b: unknown) => canonicalJson(a ?? null) === canonicalJson(b ?? null);

function decodeCursor(cursor: string): [string, unknown, string] {
  try {
    const v = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as unknown;
    if (
      Array.isArray(v) &&
      v.length === 3 &&
      typeof v[0] === "string" &&
      typeof v[2] === "string" &&
      uuid.safeParse(v[2]).success
    ) {
      return v as [string, unknown, string];
    }
  } catch {
    // fall through
  }
  throw new ServiceError("invalid_cursor", 400);
}

const encodeCursor = (sort: string, value: unknown, id: string) =>
  Buffer.from(JSON.stringify([sort, value, id])).toString("base64url");

/** The definition of a relation's target entity, for search through relations. */
const targetOf = (entityType: string) => resourceDefs.find((d) => d.entityType === entityType);

const SORT_COLUMNS: Record<string, { expr: string; type: string }> = {
  position: { expr: "t.position", type: "integer" },
  createdAt: { expr: "t.created_at", type: "timestamptz" },
  updatedAt: { expr: "t.updated_at", type: "timestamptz" },
};

export function createResourceService(
  db: Db,
  def: ResourceDef,
  hooks: ServiceHooks = {},
): ResourceService {
  const owners = ownerColumns(def);
  const table = ident(def.tableName);
  const read = readPermission(def);
  const write = writePermission(def);
  const publish = publishPermission(def);
  const immutable = immutableFields(def);
  const tracked = def.translatable.length > 0 || def.hooks?.translations !== undefined;

  /**
   * The caller as this resource sees it. A private resource is closed to AI agents:
   * an MCP call counts as holding no permission, whatever its token's scopes, so it is refused
   * and recorded like any other call without the permission. What an agent reads goes to a model
   * provider. Sending personal data there is the organizer's decision as data controller, and no
   * setting per install records that decision.
   */
  const callerOf = (ctx: CallerContext): CallerContext =>
    def.private && ctx.source === "mcp" ? { ...ctx, scopes: [] } : ctx;

  /** 404 for a generic operation the resource does not have (`ResourceSpec.operations`). */
  const offered = (op: string) => {
    if (def.operations && !def.operations.includes(op)) throw new ServiceError("not_found", 404);
  };

  // Reading

  async function readRows(tx: Tx, where: SQL, tail: SQL = sql``): Promise<Row[]> {
    return (await tx.execute(sql`SELECT ${selectList(def)} FROM ${table} t WHERE ${where} ${tail}`))
      .rows as Row[];
  }

  async function docsOf(tx: Tx, rows: Row[]): Promise<Doc[]> {
    const raw = rows.map((r) => rawDocFromRow(def, r));
    if (raw.length) await def.hooks?.readMany?.(tx, raw);
    return raw.map((d) => parseDoc(def, d));
  }

  function resourceOf(row: Row, doc: Doc): Resource {
    const out: Resource = {
      ...doc,
      updatedAt: row._updated_at as string,
      createdAt: row._created_at as string,
    };
    if (def.parent && !def.parent.inDoc) {
      out[def.parent.field] = row[`_${def.parent.kind}_id`];
    }
    if (def.name === "maps") {
      const name = (doc.tiles as { name?: string } | undefined)?.name;
      const url = name && hooks.mapTiles?.url?.(row._org_id as string, name);
      if (url) out.tilesUrl = url;
    }
    if (def.name === "media" && hooks.mediaUrl) {
      out.url = hooks.mediaUrl({
        orgId: row._org_id as string,
        id: doc.id as string,
        fileId: doc.fileId as string,
      });
    }
    return out;
  }

  async function load(tx: Tx, id: string, deleted = false) {
    if (!uuid.safeParse(id).success) return undefined;
    const [row] = await readRows(
      tx,
      sql`t.id = ${id} AND t.deleted_at IS ${sql.raw(deleted ? "NOT NULL" : "NULL")}`,
      sql`FOR UPDATE`,
    );
    if (!row) return undefined;
    const [doc] = await docsOf(tx, [row]);
    return { row, doc: doc!, resource: resourceOf(row, doc!) };
  }

  async function reload(tx: Tx, id: string): Promise<Resource> {
    const [row] = await readRows(tx, sql`t.id = ${id}`);
    const [doc] = await docsOf(tx, [row!]);
    return resourceOf(row!, doc!);
  }

  // Shared write steps

  async function translatableValues(
    tx: Tx,
    doc: Doc | null,
    owner: Owner,
  ): Promise<TranslatableValues | null> {
    if (!doc) return null;
    const custom = await def.hooks?.translations?.(doc, owner, { tx, def });
    if (custom) return custom;
    return Object.fromEntries(
      def.translatable.map((f) => [f, doc[f] as Record<string, unknown> | undefined]),
    );
  }

  async function track(w: WriteScope, owner: Owner, id: string, prev: Doc | null, doc: Doc) {
    if (!tracked) return;
    const after = (await translatableValues(w.tx, doc, owner))!;
    if (!Object.keys(after).length && !prev) return;
    await w.translations({
      entityType: def.entityType,
      entityId: id,
      eventId: def.scope === "organization" && def.name !== "events" ? null : owner.eventId,
      sourceLocale: owner.sourceLocale,
      before: await translatableValues(w.tx, prev, owner),
      after,
    });
  }

  /**
   * Publishing (or scheduling) needs the resource's publish permission (`content:publish`, or
   * `site:write` for pages); so does changing a published item's state.
   */
  function checkPublication(w: WriteScope, prev: Doc | null, doc: Doc | null) {
    if (!def.hasStatus) return;
    const was = prev?.status === "published";
    const is = doc?.status === "published";
    if (!was && !is) return;
    if (prev && doc && same(prev.status, doc.status) && same(prev.publishedAt, doc.publishedAt)) {
      return;
    }
    w.require(publish);
  }

  function schedule(w: WriteScope, doc: Doc) {
    // A scheduled page waits for a publish of the site after its time: no job touches it.
    if (def.name === "pages") return;
    if (!hooks.publishAt || doc.status !== "published" || typeof doc.publishedAt !== "string") {
      return;
    }
    const at = new Date(doc.publishedAt);
    if (at.getTime() <= Date.now()) return;
    w.defer((tx) => hooks.publishAt!(tx, w.ctx.orgId, at));
  }

  function validateDoc(doc: Doc): Doc {
    const r = def.entity.schema.safeParse(doc);
    if (!r.success) throw invalid(r.error);
    return r.data as Doc;
  }

  async function nextPosition(tx: Tx, owner: Owner): Promise<number> {
    const scope = def.scopeColumn === "org_id" ? owner.orgId : scopeValue(owner);
    const [r] = (
      await tx.execute(
        sql`SELECT coalesce(max(position), 0) + 1 AS n FROM ${table}
          WHERE ${ident(def.scopeColumn)} = ${scope} AND deleted_at IS NULL
          ${owner.collectionId ? sql`AND collection_id = ${owner.collectionId}` : sql``}`,
      )
    ).rows as { n: number }[];
    return Number(r!.n);
  }

  function scopeValue(owner: Owner): string | null {
    return def.scopeColumn === "edition_id" ? owner.editionId : owner.eventId;
  }

  /** An item of another resource, created in this write (`HookArgs.createOther`). */
  function createOther(w: WriteScope, resource: string, input: Doc): Promise<Resource> {
    const other = resourceDefs.find((d) => d.name === resource);
    if (!other) throw new Error(`unknown resource ${resource}`);
    return createResourceService(db, other, hooks).createWith(w, input);
  }

  async function createIn(w: WriteScope, input: Record<string, unknown>): Promise<Resource> {
    const parsed = createSchema(def).safeParse(input);
    if (!parsed.success) throw invalid(parsed.error);
    const data = { ...parsed.data } as Doc;
    w.require(write);
    let owner: Owner;
    if (def.parent) {
      owner = await resolveParent(w.tx, w.ctx.orgId, def.parent.kind, data[def.parent.field], {
        field: def.parent.field,
      });
    } else {
      owner = {
        orgId: w.ctx.orgId,
        eventId: null,
        perpetual: null,
        editionId: null,
        collectionId: null,
        sourceLocale: null,
        enabledLocales: [],
        collectionSchema: null,
        collectionKey: null,
      };
    }
    const id = (data.id as string | undefined) ?? crypto.randomUUID();
    if (def.parent && !def.parent.inDoc) delete data[def.parent.field];
    const extra: Doc = {};
    for (const k of Object.keys(def.createInput ?? {})) {
      if (data[k] !== undefined) extra[k] = data[k];
      delete data[k];
    }
    const draft: Doc = { ...data, id, schemaVersion: def.entity.schemaVersion };
    if (def.name === "events") {
      draft.orgId = w.ctx.orgId;
      const l = draft.locales as { defaultLocale?: string; enabledLocales?: string[] } | undefined;
      owner = {
        ...owner,
        eventId: id,
        perpetual: (draft.perpetual as boolean | undefined) ?? null,
        sourceLocale: l?.defaultLocale ?? null,
        enabledLocales: l?.enabledLocales ?? [],
      };
    }
    if (def.hasStatus && draft.status === undefined) draft.status = "draft";
    if (def.hasPosition && draft.position === undefined) {
      draft.position = await nextPosition(w.tx, owner);
    }
    await def.hooks?.prepare?.({ w, owner, doc: draft });
    const doc = validateDoc(draft);
    checkPublication(w, null, doc);
    await checkRefs(w.tx, def, owner, doc, null);
    const args = {
      w,
      def,
      op: "create" as const,
      owner,
      doc,
      prev: null,
      host: hooks,
      input: extra,
      createOther: (resource: string, input: Doc) => createOther(w, resource, input),
    };
    await def.hooks?.check?.(args);
    const cols: Record<string, unknown> = { org_id: w.ctx.orgId };
    if (owners.includes("event_id")) cols.event_id = owner.eventId;
    if (
      owners.includes("edition_id") &&
      owner.editionId &&
      !def.columns.some((c) => c.column === "edition_id")
    ) {
      cols.edition_id = owner.editionId;
    }
    if (owners.includes("collection_id")) cols.collection_id = owner.collectionId;
    await insertRow(w.tx, def, doc, cols).catch(mapWriteError);
    await def.hooks?.after?.(args);
    await track(w, owner, id, null, doc);
    w.audit({
      action: `${def.entityType}.create`,
      entityType: def.entityType,
      entityId: id,
      summary: { changes: diffSummary(null, doc) },
    });
    schedule(w, doc);
    return reload(w.tx, id);
  }

  async function updateIn(
    w: WriteScope,
    id: string,
    change: Record<string, unknown> | ((current: Resource) => Record<string, unknown>),
    opts: WriteOptions = {},
  ): Promise<{ resource: Resource; changed: boolean }> {
    const cur = await load(w.tx, id);
    if (!cur) throw new ServiceError("not_found", 404);
    if (opts.ifMatch !== undefined && opts.ifMatch !== cur.resource.updatedAt) {
      throw new ServiceError("version_mismatch", 412);
    }
    const patch = typeof change === "function" ? change(cur.resource) : change;
    for (const k of Object.keys(patch)) {
      if (immutable.has(k) && !same(patch[k], cur.resource[k])) {
        throw new ServiceError("immutable_field", 400, { field: k });
      }
    }
    const parsed = updateSchema(def).safeParse(patch);
    if (!parsed.success) throw invalid(parsed.error);
    const prev = cur.doc;
    const draft: Doc = { ...prev };
    for (const [k, v] of Object.entries(parsed.data)) {
      if (v === null) delete draft[k];
      else if (v !== undefined) draft[k] = v;
    }
    draft.schemaVersion = def.entity.schemaVersion;
    let owner: Owner | undefined;
    if (def.hooks?.prepare && w.can(write)) {
      owner = await ownerOfRow(w.tx, def, cur.row, prev);
      await def.hooks.prepare({ w, owner, doc: draft });
    }
    const doc = validateDoc(draft);
    if (same(prev, doc)) return { resource: cur.resource, changed: false };
    owner ??= await ownerOfRow(w.tx, def, cur.row, prev);
    if (!w.can(write)) {
      const custom = def.hooks?.onlyTranslations;
      const translatorOk =
        w.can("translations:write") &&
        (custom
          ? await custom(prev, doc, owner, { tx: w.tx, def })
          : def.translatable.length > 0 &&
            onlyTranslations(prev, doc, def.translatable, owner.sourceLocale));
      if (!translatorOk) w.require(write);
    }
    checkPublication(w, prev, doc);
    await checkRefs(w.tx, def, owner, doc, prev);
    const args = { w, def, op: "update" as const, owner, doc, prev, host: hooks };
    await def.hooks?.check?.(args);
    await updateRow(w.tx, def, doc).catch(mapWriteError);
    await def.hooks?.after?.(args);
    await track(w, owner, id, prev, doc);
    w.audit({
      action: `${def.entityType}.update`,
      entityType: def.entityType,
      entityId: id,
      summary: { changes: diffSummary(prev, doc) },
    });
    schedule(w, doc);
    return { resource: await reload(w.tx, id), changed: true };
  }

  // A translator may start an update; what it may change is checked inside (updateIn).
  const anyWrite: Permission[] = tracked ? [write, "translations:write"] : [write];

  async function setState(
    ctx: CallerContext,
    id: string,
    patch: Record<string, unknown>,
    opts?: WriteOptions,
  ): Promise<Resource> {
    if (!def.hasStatus) throw new ServiceError("not_found", 404);
    return runWrite(db, callerOf(ctx), publish, async (w) => {
      const r = await updateIn(w, id, patch, opts);
      return r.resource;
    });
  }

  return {
    def,

    async list(ctx, query = {}) {
      offered("list");
      const limit = query.limit ?? LIST_LIMIT_DEFAULT;
      const rawSort = query.sort ?? defaultSort(def);
      const desc = rawSort.startsWith("-");
      const sortName = desc ? rawSort.slice(1) : rawSort;
      if (!listSortNames(def).includes(sortName)) throw new ServiceError("invalid_sort", 400);
      const sort = def.sorts?.[sortName] ?? SORT_COLUMNS[sortName]!;
      const deleted = query.deleted === true || query.deleted === "true";
      const where: SQL[] = [sql.raw(`t.deleted_at IS ${deleted ? "NOT NULL" : "NULL"}`)];
      const filters: [keyof ListQuery, string][] = [
        ["event", "event_id"],
        ["edition", "edition_id"],
        ["collection", "collection_id"],
      ];
      for (const [k, col] of filters) {
        const v = query[k];
        if (v === undefined) continue;
        if (!owners.includes(col) && !(def.name === "editions" && col === "event_id")) {
          throw new ServiceError("invalid_query", 400, { field: k });
        }
        if (typeof v !== "string" || !uuid.safeParse(v).success) {
          return { items: [], nextCursor: null };
        }
        where.push(sql`t.${sql.raw(col)} = ${v}`);
      }
      if (query.status !== undefined) {
        if (!def.hasStatus) throw new ServiceError("invalid_query", 400, { field: "status" });
        where.push(sql`t.status = ${query.status}`);
      }
      // A resource's own `tag` or `q` filter (`filters`) stands in for the generic one.
      if (query.tag !== undefined && !def.filters?.tag) {
        if (!def.hasTags) throw new ServiceError("invalid_query", 400, { field: "tag" });
        if (!uuid.safeParse(query.tag).success) return { items: [], nextCursor: null };
        where.push(
          def.hooks?.tagFilter?.(query.tag) ?? sql`t.tag_ids @> ARRAY[${query.tag}]::uuid[]`,
        );
      }
      // Conditions built inside the read (`ListFilterSpec.whereIn`).
      const later: ((tx: Tx) => Promise<SQL>)[] = [];
      for (const [name, f] of Object.entries(def.filters ?? {})) {
        const v = query[name];
        if (v === undefined) continue;
        if (typeof v !== "string") throw new ServiceError("invalid_query", 400, { field: name });
        if (f.type === "uuid" && !uuid.safeParse(v).success) return { items: [], nextCursor: null };
        if (Array.isArray(f.type) && !f.type.includes(v)) {
          throw new ServiceError("invalid_query", 400, { field: name });
        }
        if (f.where) where.push(f.where(v));
        if (f.whereIn) later.push((tx) => f.whereIn!(tx, v));
      }
      const ownSearch = def.filters?.q !== undefined;
      if (query.q !== undefined && !ownSearch && !isSearchable(def)) {
        throw new ServiceError("invalid_query", 400, { field: "q" });
      }
      const words = ownSearch ? null : searchWords(query.q);
      const expr = sql.raw(sort.expr);
      if (query.cursor !== undefined) {
        const [cs, value, id] = decodeCursor(query.cursor);
        if (cs !== rawSort) throw new ServiceError("invalid_cursor", 400);
        where.push(
          sql`(${expr}, t.id) ${sql.raw(desc ? "<" : ">")} (${value}::${sql.raw(sort.type)}, ${id}::uuid)`,
        );
      }
      const dir = sql.raw(desc ? "DESC" : "ASC");
      return runRead(
        db,
        callerOf(ctx),
        async (tx) => {
          for (const condition of later) where.push(await condition(tx));
          if (words) {
            const plan = await searchLexemes(tx, words);
            if (plan) where.push(searchCondition(def, plan, targetOf));
          }
          const rows = (
            await tx.execute(
              sql`SELECT ${selectList(def)}, (${expr})::text AS _sort FROM ${table} t
              WHERE ${sql.join(where, sql` AND `)}
              ORDER BY ${expr} ${dir}, t.id ${dir} LIMIT ${limit + 1}`,
            )
          ).rows as Row[];
          const page = rows.slice(0, limit);
          const docs = await docsOf(tx, page);
          const last = page.at(-1);
          return {
            items: page.map((r, i) => resourceOf(r, docs[i]!)),
            nextCursor:
              rows.length > limit && last
                ? encodeCursor(rawSort, last._sort, last.id as string)
                : null,
          };
        },
        read,
      );
    },

    async get(ctx, id) {
      offered("get");
      return runRead(
        db,
        callerOf(ctx),
        async (tx) => {
          if (!uuid.safeParse(id).success) throw new ServiceError("not_found", 404);
          const [row] = await readRows(tx, sql`t.id = ${id} AND t.deleted_at IS NULL`);
          if (!row) throw new ServiceError("not_found", 404);
          const [doc] = await docsOf(tx, [row]);
          return resourceOf(row, doc!);
        },
        read,
      );
    },

    async create(ctx, input) {
      offered("create");
      return runWrite(db, callerOf(ctx), write, (w) => createIn(w, input));
    },

    async createWith(w, input) {
      offered("create");
      return createIn(w, input);
    },

    async update(ctx, id, patch, opts) {
      offered("update");
      return runWrite(
        db,
        callerOf(ctx),
        anyWrite,
        async (w) => (await updateIn(w, id, patch, opts)).resource,
      );
    },

    async updateWith(w, id, patch) {
      offered("update");
      return (await updateIn(w, id, patch)).resource;
    },

    async modify(ctx, id, change, opts) {
      return runWrite(
        db,
        callerOf(ctx),
        anyWrite,
        async (w) => (await updateIn(w, id, change, opts)).resource,
      );
    },

    async delete(ctx, id, opts = {}) {
      offered("delete");
      await runWrite(db, callerOf(ctx), write, async (w) => {
        const cur = await load(w.tx, id);
        if (!cur) throw new ServiceError("not_found", 404);
        if (opts.ifMatch !== undefined && opts.ifMatch !== cur.resource.updatedAt) {
          throw new ServiceError("version_mismatch", 412);
        }
        if (def.hasStatus && isPublic(cur.doc as { status?: string })) {
          w.require(publish);
        }
        // Its entries go with it: taking a published one down is publishing.
        if (def.entries) {
          const { table: entries, column } = def.entries;
          const live = await w.tx.execute(sql`SELECT 1 FROM ${ident(entries)}
            WHERE ${ident(column)} = ${id} AND deleted_at IS NULL AND status = 'published' LIMIT 1`);
          if (live.rows.length) w.require("content:publish");
        }
        const owner = await ownerOfRow(w.tx, def, cur.row, cur.doc);
        const args = {
          w,
          def,
          op: "delete" as const,
          owner,
          doc: cur.doc,
          prev: cur.doc,
          host: hooks,
        };
        await def.hooks?.check?.(args);
        await w.tx.execute(
          def.feedTable
            ? sql`UPDATE ${table} SET deleted_at = now() WHERE id = ${id}`
            : sql`UPDATE ${table} SET deleted_at = now(), updated_at = clock_timestamp() WHERE id = ${id}`,
        );
        await def.hooks?.after?.(args);
        w.audit({ action: `${def.entityType}.delete`, entityType: def.entityType, entityId: id });
      });
    },

    async restore(ctx, id, opts = {}) {
      offered("restore");
      return runWrite(db, callerOf(ctx), write, async (w) => {
        if (def.restore === false) throw new ServiceError("restore_not_supported", 409);
        const cur = await load(w.tx, id, true);
        if (!cur) throw new ServiceError("not_found", 404);
        if (opts.ifMatch !== undefined && opts.ifMatch !== cur.resource.updatedAt) {
          throw new ServiceError("version_mismatch", 412);
        }
        if (def.parent) {
          await resolveParent(w.tx, ctx.orgId, def.parent.kind, cur.row[`_${def.parent.kind}_id`], {
            field: def.parent.field,
          });
        }
        const owner = await ownerOfRow(w.tx, def, cur.row, cur.doc);
        checkPublication(w, null, cur.doc);
        await checkRefs(w.tx, def, owner, cur.doc, null);
        const args = {
          w,
          def,
          op: "restore" as const,
          owner,
          doc: cur.doc,
          prev: null,
          host: hooks,
        };
        await def.hooks?.check?.(args);
        await w.tx
          .execute(
            def.feedTable
              ? sql`UPDATE ${table} SET deleted_at = NULL WHERE id = ${id}`
              : sql`UPDATE ${table} SET deleted_at = NULL, updated_at = clock_timestamp() WHERE id = ${id}`,
          )
          .catch(mapWriteError);
        await def.hooks?.after?.(args);
        // Deleting an item forgot its translation state: its values are tracked again.
        await track(w, owner, id, null, cur.doc);
        w.audit({ action: `${def.entityType}.restore`, entityType: def.entityType, entityId: id });
        schedule(w, cur.doc);
        return reload(w.tx, id);
      });
    },

    async purge(ctx, id) {
      offered("purge");
      if (def.purge === false) throw new ServiceError("not_found", 404);
      const afterCommit: (() => Promise<void>)[] = [];
      await runWrite(db, callerOf(ctx), "trash:purge", async (w) => {
        w.require(write);
        const cur = await load(w.tx, id, true);
        if (!cur) {
          throw (await load(w.tx, id))
            ? new ServiceError("not_deleted", 409)
            : new ServiceError("not_found", 404);
        }
        const args = {
          w,
          def,
          doc: cur.doc,
          host: hooks,
          afterCommit: (fn: () => Promise<void>) => void afterCommit.push(fn),
        };
        await def.hooks?.purge?.(args);
        // What belongs to it goes first: the rows that put it in editions, then the rows it owns.
        const removed: Record<string, number> = {};
        const owned = [
          ...(def.entries
            ? [
                {
                  def: resourceDefs.find((d) => d.tableName === def.entries!.table)!,
                  column: def.entries.column,
                },
              ]
            : []),
          ...(def.owns ?? []).map((o) => ({
            def: resourceDefs.find((d) => d.name === o.resource)!,
            column: o.column,
          })),
        ];
        for (const o of owned) {
          const n = await removeRows(w.tx, o.def, o.column, id);
          if (n) removed[o.def.name] = n;
        }
        await removeRows(w.tx, def, "id", id);
        await def.hooks?.purged?.(args);
        w.audit({
          action: `${def.entityType}.purge`,
          entityType: def.entityType,
          entityId: id,
          ...(Object.keys(removed).length ? { summary: { removed } } : {}),
        });
      });
      // The removal is committed: a failure here leaves bytes behind, never a row without them.
      for (const fn of afterCommit) await fn().catch(() => {});
    },

    async reorder(ctx, items) {
      if (!def.hasPosition) throw new ServiceError("not_found", 404);
      return runWrite(db, callerOf(ctx), write, async (w) => {
        const out: Resource[] = [];
        for (const [index, item] of items.entries()) {
          try {
            out.push((await updateIn(w, item.id, { position: item.position })).resource);
          } catch (err) {
            throw withIndex(err, index);
          }
        }
        return { items: out, nextCursor: null };
      });
    },

    publish(ctx, id, opts) {
      return setState(ctx, id, { status: "published", publishedAt: null }, opts);
    },

    unpublish(ctx, id, opts) {
      return setState(ctx, id, { status: "draft", publishedAt: null }, opts);
    },

    schedule(ctx, id, publishedAt, opts) {
      return setState(ctx, id, { status: "published", publishedAt }, opts);
    },

    async publication(ctx, input) {
      if (!def.hasStatus) throw new ServiceError("not_found", 404);
      const parsed = publicationSchema.safeParse(input);
      if (!parsed.success) throw invalid(parsed.error);
      const { action, publishedAt, items } = parsed.data;
      const patch =
        action === "schedule"
          ? { status: "published", publishedAt }
          : { status: action === "publish" ? "published" : "draft", publishedAt: null };
      return runWrite(db, callerOf(ctx), publish, async (w) => {
        const out: Resource[] = [];
        for (const [index, item] of items.entries()) {
          try {
            out.push((await updateIn(w, item.id, patch, { ifMatch: item.ifMatch })).resource);
          } catch (err) {
            throw withIndex(err, index);
          }
        }
        return { items: out };
      });
    },

    async bulkUpsert(ctx, input) {
      offered("bulkUpsert");
      const parsed = bulkSchema(def).safeParse(input);
      if (!parsed.success) throw invalid(parsed.error);
      const { source, items } = parsed.data as {
        source?: string;
        items: Record<string, unknown>[];
      };
      return runWrite(db, callerOf(ctx), anyWrite, async (w) => {
        const results: BulkResult["items"] = [];
        for (const [index, raw] of items.entries()) {
          try {
            const { ref, ...item } = raw as Record<string, unknown> & { ref?: string };
            if (ref !== undefined && source === undefined) {
              throw new ServiceError("source_required", 400);
            }
            let id = item.id as string | undefined;
            const named = id !== undefined;
            let found: { entity_id: string } | undefined;
            if (ref !== undefined) {
              [found] = (
                await w.tx.execute(
                  sql`SELECT entity_id FROM import_refs WHERE source = ${source}
                    AND entity_type = ${def.entityType} AND external_id = ${ref}`,
                )
              ).rows as { entity_id: string }[];
              if (found && id !== undefined && found.entity_id !== id) {
                // A ref names one item. One that was deleted gives way to the item named here,
                // as it gives way to a new item when none is named.
                if (await load(w.tx, found.entity_id)) throw new ServiceError("ref_conflict", 409);
              } else id = found?.entity_id ?? id;
            }
            const existing = id ? await load(w.tx, id) : undefined;
            // A ref's item is what the next import writes: binding one is a write of the
            // resource, never a translation.
            if (ref !== undefined && found?.entity_id !== existing?.resource.id) w.require(write);
            let result: BulkResult["items"][number];
            if (existing) {
              const { id: _id, ...patch } = item;
              const r = await updateIn(w, existing.resource.id as string, patch);
              result = { id: id!, result: r.changed ? "updated" : "unchanged" };
            } else {
              const deleted = id ? await load(w.tx, id, true) : undefined;
              // An id the caller named must be restored first; a ref whose item was deleted
              // creates a new one.
              if (deleted && named) throw new ServiceError("deleted", 409);
              const created = await createIn(w, { ...item, id: deleted ? undefined : id });
              result = { id: created.id as string, result: "created" };
            }
            if (ref !== undefined) {
              await w.tx.execute(sql`
                INSERT INTO import_refs (org_id, source, entity_type, external_id, entity_id)
                VALUES (${ctx.orgId}, ${source}, ${def.entityType}, ${ref}, ${result.id})
                ON CONFLICT (org_id, source, entity_type, external_id)
                DO UPDATE SET entity_id = EXCLUDED.entity_id, updated_at = now()
                WHERE import_refs.entity_id <> EXCLUDED.entity_id`);
              result.ref = ref;
            }
            results.push(result);
          } catch (err) {
            throw withIndex(err, index);
          }
        }
        return { items: results };
      });
    },
  };
}

/**
 * Removes for good the rows of `def` whose `column` is `value`, and returns how many: their
 * tombstones are kept for the feeds that served them, and what imports remember of them is
 * forgotten, so the same source imported again makes new items. A row of a public resource must be
 * deleted already (409 `not_deleted`), and one another row still points at stays (409 `in_use`).
 */
async function removeRows(tx: Tx, def: ResourceDef, column: string, value: string) {
  const table = ident(def.tableName);
  const col = ident(column);
  if (!def.private) {
    const live = await tx.execute(
      sql`SELECT 1 FROM ${table} WHERE ${col} = ${value} AND deleted_at IS NULL LIMIT 1`,
    );
    if (live.rows.length) throw new ServiceError("not_deleted", 409);
  }
  await keepTombstones(tx, def, column, value);
  await tx.execute(sql`DELETE FROM import_refs r USING ${table} t
    WHERE t.${col} = ${value} AND r.entity_type = ${def.entityType} AND r.entity_id = t.id`);
  try {
    const r = await tx.execute(sql`DELETE FROM ${table} WHERE ${col} = ${value}`);
    return r.rowCount ?? 0;
  } catch (err) {
    if (pgErrorCode(err) === "23503") throw new ServiceError("in_use", 409);
    throw err;
  }
}

/** A bulk or reorder failure names the item it failed on. */
function withIndex(err: unknown, index: number): unknown {
  if (err instanceof ServiceError) {
    return new ServiceError(err.code, err.status, { ...err.details, index });
  }
  return err;
}
