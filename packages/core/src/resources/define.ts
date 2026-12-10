/**
 * Resource definitions: one per entity, derived from the entity's zod schema in
 * `@openodeon/schema` and its table in `@openodeon/db`. From the entity the definition reads the
 * document shape, the translatable fields, whether it has `status` and `position`, and the
 * references to check (field metadata `relation`, `media` and `tags`). From the table it reads the
 * column of every field (same name, snake case) and its SQL type. Only what differs per entity is
 * written by hand: where it belongs, fields stored outside plain columns, and hooks for checks that
 * are not references.
 *
 * Services, `/v1` routes, the OpenAPI document and the machine-readable catalog MCP, the SDK and the
 * admin read (catalog.ts) are all built from these definitions.
 */
import type { Tx } from "@openodeon/db";
import {
  canonicalJson,
  defOf,
  fieldMeta,
  isTranslatable,
  unwrapSchema,
  type CUSTOM_FEED,
  type EntityDefinition,
  type FeedCollection,
  type RelationTarget,
} from "@openodeon/schema";
import { getTableColumns, getTableName, sql, type SQL } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import type { z } from "zod";
import type { Permission } from "../access/permissions.ts";
import type { CoreBinding } from "../binding.ts";
import type { FeedEvent } from "../feed-items.ts";
import type { MediaAddress } from "../media/urls.ts";
import { assertProduct, type Product } from "../products/index.ts";
import type { LeafInfo } from "@openodeon/document";
import type { WriteScope } from "../write/path.ts";
import type { ServiceHooks } from "./service.ts";

export type Row = Record<string, unknown>;
export type Doc = Record<string, unknown>;

/** Where a resource belongs. */
export type ResourceScope = "organization" | "event" | "edition";

/** What names the owner of a new item: an event, an edition, or a custom collection. */
export type ParentKind = "event" | "edition" | "collection";

export interface ParentSpec {
  kind: ParentKind;
  /** The create input's field: `eventId`, `editionId` or `collectionId`. */
  field: string;
  /** Whether the field is part of the stored document (`Edition.eventId`) or only of the resource. */
  inDoc: boolean;
}

/** The owner of an item, resolved before a write. */
export interface Owner {
  orgId: string;
  eventId: string | null;
  /** Whether the event runs a year-round programme (a venue). Null without an event (media). */
  perpetual: boolean | null;
  editionId: string | null;
  collectionId: string | null;
  /** The event's default locale: the source of translations. Null for media. */
  sourceLocale: string | null;
  enabledLocales: string[];
  /** The custom collection's JSON Schema, for its items. */
  collectionSchema: Record<string, unknown> | null;
  collectionKey: string | null;
}

export type ColumnKind =
  | "translatable"
  | "json"
  | "uuidArray"
  | "textArray"
  | "instant"
  | "date"
  | "bigint"
  | "scalar";

export interface FieldColumn {
  field: string;
  column: string;
  sqlType: string;
  kind: ColumnKind;
}

/** A column list search matches (field metadata `searchable`). */
export interface SearchColumn {
  field: string;
  column: string;
  kind: ColumnKind;
}

/** A searchable relation: matches when its target's searchable fields match. */
export interface SearchRelation {
  field: string;
  target: RelationTarget;
  /** Its uuid column, or null when stored elsewhere (`hooks.searchRelation`). */
  column: string | null;
  many: boolean;
}

/** A reference to check before a write: the target must be a live row of the right scope. */
export interface RefSpec {
  field: string;
  target: RelationTarget | "media" | "tag";
  many: boolean;
  /** The field holds `{ locale: id }` (a promo's image): every locale's id is a reference. */
  translatable: boolean;
}

export type Operation = "create" | "update" | "delete" | "restore";

export interface HookArgs {
  w: WriteScope;
  def: ResourceDef;
  op: Operation;
  owner: Owner;
  /** The document after the write (before it, for a delete). */
  doc: Doc;
  /** The document before the write, null for a create. */
  prev: Doc | null;
  /** What the service's host offers (jobs, URLs). Absent outside the resource service. */
  host?: ServiceHooks;
  /** A create's `createInput` values, by name. Empty for any other operation. */
  input?: Doc;
  /**
   * Creates an item of another resource in the same write, through its own checks and hooks: a
   * venue's edition, made with the event. Absent outside the resource service.
   */
  createOther?(resource: string, input: Doc): Promise<Doc>;
}

/** What a purge hook gets: the deleted item about to be removed for good. */
export interface PurgeArgs {
  w: WriteScope;
  def: ResourceDef;
  doc: Doc;
  host?: ServiceHooks;
  /** Runs `fn` once the removal is committed: for what cannot be undone (a stored file's bytes). */
  afterCommit(fn: () => Promise<void>): void;
}

/** What the translation hooks may read: the transaction and the resource. */
export interface TranslationsAt {
  tx: Tx;
  def: ResourceDef;
}

export interface ResourceHooks {
  /** Extra select expressions, aliased, read by `read`. */
  select?: SQL;
  /** Fills fields that are not plain columns from a row. */
  read?(row: Row, doc: Doc): void;
  /** Fills fields stored in other tables, for a page of rows. */
  readMany?(tx: Tx, docs: Doc[]): Promise<void>;
  /** Column values of fields that are not plain columns: `{ column: sql value }`. */
  columns?(doc: Doc): Record<string, SQL>;
  /**
   * Translatable values of a document by field, when they are not its translatable fields alone:
   * a custom item's `data`, an activity's `data` by its type's schema, an activity type's role
   * labels. A field below the top level is named by its path (`data:<property>`).
   */
  translations?(
    doc: Doc,
    owner: Owner,
    at: TranslationsAt,
  ):
    | Record<string, Record<string, unknown> | undefined>
    | Promise<Record<string, Record<string, unknown> | undefined>>;
  /**
   * Translatable leaves below the top level: each with its path and what a
   * translation unit says about it, and how one locale of a leaf is written into a document. With
   * it, the entity's translation units are its leaves, not its translatable fields.
   */
  leaves?: {
    list(doc: Doc): LeafInfo[];
    /** Sets or removes (undefined) one locale of the leaf at `path`, in place. */
    set(doc: Doc, path: string, locale: string, text: string | undefined): boolean;
  };
  /**
   * Whether going from `prev` to `doc` changes only translatable values outside the source locale
   * (what a translator may write), when they are not the entity's translatable fields.
   */
  onlyTranslations?(
    prev: Doc,
    doc: Doc,
    owner: Owner,
    at: TranslationsAt,
  ): boolean | Promise<boolean>;
  /**
   * Fills what the server makes when a write gives none (a slug from the name), on the document
   * before it is validated. Runs on a create, and on an update by a caller who may write the
   * resource: a translator's update fills nothing.
   */
  prepare?(a: { w: WriteScope; owner: Owner; doc: Doc }): Promise<void>;
  /** Checks before the row is written (cycles, schema rules). Throws a ServiceError. */
  check?(a: HookArgs): Promise<void>;
  /** Work after the row is written, in the same transaction (join tables, dependent touches). */
  after?(a: HookArgs): Promise<void>;
  /**
   * Before a deleted item is removed for good: refuses it (a ServiceError) or removes what points
   * at the row and is no resource of its own (a session's participant list). `check` and `after`
   * do not run for a purge.
   */
  purge?(a: PurgeArgs): Promise<void>;
  /** After the row is removed for good, in the same transaction (a media item's file). */
  purged?(a: PurgeArgs): Promise<void>;
  /**
   * The condition "a searchable relation stored outside a column names one of `ids`" (a subquery
   * of target ids), for list search (search.ts). Session participants live in a join table.
   */
  searchRelation?(field: string, ids: SQL): SQL;
  /**
   * The condition "item `t` has tag `id`" of the list's `tag` filter, when not its own `tag_ids`
   * alone (a session also has the tags of what it names).
   */
  tagFilter?(id: string): SQL;
}

/** A list filter of one resource, besides its owner, status and tag: `?kind=person`. */
export interface ListFilterSpec {
  /** What the value must be; anything else matches nothing (uuid) or is refused (enum). */
  type: "uuid" | "text" | readonly [string, ...string[]];
  description: string;
  /** The condition on the table aliased `t`. */
  where?(value: string): SQL;
  /** The same, for a condition that reads the database to be built (media used in an event). */
  whereIn?(tx: Tx, value: string): Promise<SQL>;
}

/**
 * The name a served resource's feed has: a feed of the schema's entity list, or `CUSTOM_FEED` for
 * the items of custom collections, each collection's feed being `collection:<key>`.
 */
export type FeedName = FeedCollection | typeof CUSTOM_FEED;

/** What a feed is read for: the edition asked for, its event and its organization. */
export interface FeedScope {
  orgId: string;
  eventId: string;
  editionId: string;
}

/** What the hooks that make a feed's items get: the public rows of one page, and the request. */
export interface FeedPageContext {
  tx: Tx;
  core: CoreBinding;
  scope: FeedScope;
  /** The page's public rows, in the feed's order. The feed's `select` columns are read here. */
  rows: readonly Row[];
  /** Their stored documents, with every locale and `updatedAt`, in the same order. */
  docs: readonly Doc[];
  locale: string;
  event: FeedEvent;
  /** The JSON Schema of the custom collection whose feed is read. Null for any other feed. */
  collectionSchema: Record<string, unknown> | null;
  /** The public URL of a media item, when media has a public origin. */
  mediaUrl?: (m: MediaAddress) => string;
  /** The public URL of a map's tile file. */
  mapTilesUrl?: (orgId: string, name: string) => string;
}

/** A page's items, and the ids of the rows left out, which the feed serves as tombstones. */
export interface FeedItems {
  items: Record<string, unknown>[];
  gone?: string[];
}

/**
 * How a resource is served to clients. The name is all most feeds say: the scope, the entry join
 * and the public state are read from the rest of the definition (`ResourceFeed`). The other
 * fields are what one feed does besides, in two kinds.
 *
 * What the rows are (SQL, on the resource's table aliased `t`):
 * - `join` and `public`: rows of other tables a row is public with (a map feature's map and
 *   target), and a condition besides the row's own state (a session names something public).
 * - `touchedBy`: the joined rows whose `updated_at` counts for the item's `updatedAt`.
 * - `select`: columns besides the document's, for `finish` (an entry's `position`).
 * - `stored`: the item is a document kept in one column, not the row's fields (a page's live
 *   version).
 *
 * What the items are (on the page's public rows):
 * - `flatten`: makes the items from the stored documents in place of the generic flattening of
 *   the entity's translatable fields.
 * - `finish`: completes the flattened items, and may leave some out.
 */
export interface FeedSpec<N extends FeedName = FeedName> {
  name: N;
  /** Joins after the resource's table (`t`), read by `public`, `touchedBy` and `select`. */
  join?: SQL;
  /** A condition a row is public under, besides being live and published. */
  public?(scope: FeedScope): SQL;
  /** Aliases of `join` whose `updated_at` counts: the item's `updatedAt` is the latest. */
  touchedBy?: readonly string[];
  /**
   * Select expressions besides the document's columns, each aliased with a leading underscore:
   * on `t` and the joins, or on the entry (`le`) of a resource served through its `entries`.
   */
  select?: SQL;
  /**
   * The jsonb column holding the item's document. A row is public while it is set, whatever its
   * `status` and `deleted_at`, and the document is served as it is stored there.
   */
  stored?: string;
  /** The items of the page's stored documents, in order, in place of the generic flattening. */
  flatten?(docs: readonly Doc[], page: FeedPageContext): Record<string, unknown>[];
  /**
   * The items as served, from the flattened ones (in the order of `page.rows`): what the entity's
   * item holds beyond its flattened fields. An item it cannot serve is named in `gone`.
   */
  finish?(items: Record<string, unknown>[], page: FeedPageContext): FeedItems | Promise<FeedItems>;
}

/** A feed as the feed code reads it: what the definition says, and what follows from the rest. */
export interface ResourceFeed extends FeedSpec {
  /**
   * What the feed's rows are those of, and its markers are kept under. `edition` for a resource
   * of an edition and for one of the event served through its `entries`; `collection` for the
   * items of one custom collection, whose feed is addressed by the collection's key.
   */
  scope: "edition" | "event" | "org" | "collection";
  /** Rows name an optional edition: those of another edition are tombstones. */
  editionField: boolean;
}

export interface ResourceSpec {
  /** Path segment and catalog name, plural: `sessions`, `lineup-entries`. */
  name: string;
  /** Snake case singular: audit log, translation_state and import_refs entity type. */
  entityType: string;
  entity: EntityDefinition<string, number, z.ZodRawShape>;
  table: PgTable;
  scope: ResourceScope;
  parent?: ParentSpec;
  /** Document fields stored outside a plain column of the same name (see `hooks`). */
  custom?: readonly string[];
  /**
   * Fields an update cannot change, besides `id` and the parent. The update input leaves them out,
   * so naming one there is ignored.
   */
  immutable?: readonly string[];
  /**
   * Fields set at creation that an update cannot change either, but may name: with the value the
   * item holds, or else `400 immutable_field` (an event's `perpetual` and `slug`).
   */
  kept?: readonly string[];
  /**
   * What a create takes besides the document, by name, never stored on it: an event's `edition`.
   * The hooks read it (`HookArgs.input`).
   */
  createInput?: Readonly<Record<string, z.ZodType>>;
  /**
   * Fields only the server writes (a push notification's state and results): part of
   * the resource, out of the create and update inputs, and kept in columns the generic write path
   * never writes, so `hooks.read` fills them. They count as `custom`.
   */
  serverSet?: readonly string[];
  /** Permission to read it, on a private resource only, which must name one. */
  read?: Permission;
  /** Permission to write it. Default `content:write`; a private resource must name its own. */
  write?: Permission;
  /**
   * Permission to change its `status` and `publishedAt`. Default `content:publish`. A page's
   * status only means "part of the next publish of the site", so it takes `site:write`.
   */
  publish?: Permission;
  /**
   * A private resource: data that never becomes public. It names the permissions that
   * read and write it (`read`, `write`), which are never the content ones: no private
   * resource is open by default. It has no feed, no feed columns, no translatable field and
   * no media, and only private entities may reference it. `defineResource` and `checkPrivacy`
   * throw when a definition breaks one of these rules.
   */
  private?: boolean;
  /**
   * The generic operations it has, when not all of them (`operationsOf` in catalog.ts). The others
   * have no route and the service answers them 404.
   */
  operations?: readonly string[];
  /**
   * What the API does to a field's input before validating it, by field: a map's coordinates are
   * rounded to the decimals the schema allows. Applied by the create, update and bulk
   * input schemas (schemas.ts), so the routes, MCP tools and services all see the value as it is
   * stored. Gets any input and must give anything it cannot read back unchanged, for the schema to
   * refuse. The published JSON Schemas are the field's own.
   */
  normalize?: Readonly<Record<string, (value: unknown) => unknown>>;
  /**
   * The entries that put it in editions (a participant's lineup entries), whose table and column
   * naming it: deleting the item deletes them, so deleting one that has a published entry needs
   * the entries' `content:publish`. A served resource with entries is served through them: an
   * edition's feed holds the items with an entry in it, at the entry's position, and an item is
   * public there while its entry is.
   */
  entries?: { table: string; column: string };
  /** The feed serving it to clients, when one does. */
  feed?: FeedSpec;
  /** Extra list filters, by query parameter name. */
  filters?: Record<string, ListFilterSpec>;
  /** Extra list sorts: `{ name: SQL expression }`, besides position, createdAt and updatedAt. */
  sorts?: Record<string, { expr: string; type: string }>;
  defaultSort?: string;
  /** Has its own `deleted_at` restore rules; false refuses restore. Default true. */
  restore?: boolean;
  /**
   * False for a resource whose deleted items are never removed for good: it has no `purge`.
   * Default true.
   */
  purge?: boolean;
  /**
   * Rows of other resources that belong to an item and are removed for good with it: `column` of
   * `resource` names the item. They are deleted already (an item with live ones cannot be
   * deleted), except those of a private resource, which a deleted item keeps (a form's
   * submissions). Its `entries` go with it too.
   */
  owns?: readonly { resource: string; column: string }[];
  /**
   * The product of the event it belongs to (`site` for pages, `app` for push
   * notifications): while the product is off for the event, its writes fail with `403
   * product_disabled`, except those that take an item down (`takesDown`).
   */
  product?: Product;
  hooks?: ResourceHooks;
}

export interface ResourceDef extends Omit<ResourceSpec, "feed"> {
  feed?: ResourceFeed;
  tableName: string;
  columns: FieldColumn[];
  translatable: string[];
  hasStatus: boolean;
  hasPosition: boolean;
  hasTags: boolean;
  refs: RefSpec[];
  /** What list search (`q`) matches, from field metadata `searchable`. */
  search: { columns: SearchColumn[]; relations: SearchRelation[] };
  /** Columns the scope lives in: `event_id`, `edition_id`, `org_id`. */
  scopeColumn: string;
  /** Has the feed columns and touch trigger (seq, xid). Events and editions do not. */
  feedTable: boolean;
}

function kindOf(field: string, isTr: boolean, sqlType: string): ColumnKind {
  if (isTr) return "translatable";
  switch (sqlType) {
    case "jsonb":
      return "json";
    case "uuid[]":
      return "uuidArray";
    case "text[]":
      return "textArray";
    case "timestamp with time zone":
      return "instant";
    case "date":
      return "date";
    case "bigint":
      return "bigint";
    default:
      if (sqlType.endsWith("[]")) throw new Error(`${field}: unsupported array type ${sqlType}`);
      return "scalar";
  }
}

const REF_KINDS: Record<string, RefSpec["target"] | undefined> = { media: "media", tags: "tag" };

/** The relation the objects of a list field name (`participantId`), when they name one. */
function listRelation(s: z.ZodType): RelationTarget | undefined {
  const list = defOf(unwrapSchema(s).inner);
  if (list.type !== "array") return undefined;
  const item = defOf(unwrapSchema(list.element as z.ZodType).inner);
  if (item.type !== "object") return undefined;
  const refs = Object.values(item.shape as Record<string, z.ZodType>)
    .map((f) => fieldMeta(f))
    .filter((m) => m?.kind === "relation" && m.ref)
    .map((m) => m!.ref!);
  return refs.length === 1 ? refs[0] : undefined;
}

/** The feed of a definition, with what the rest of the definition says about it. */
function resourceFeed(spec: ResourceSpec, shape: Record<string, z.ZodType>): ResourceFeed {
  const scope =
    spec.parent?.kind === "collection"
      ? "collection"
      : spec.entries || spec.scope === "edition"
        ? "edition"
        : spec.scope === "event"
          ? "event"
          : "org";
  return {
    ...spec.feed!,
    scope,
    editionField: (scope === "event" || scope === "collection") && "editionId" in shape,
  };
}

/**
 * `N` is the feed the definition names, kept in the result's type so that `defs.ts` can hold the
 * definitions to the schema's entity list.
 */
export function defineResource<const N extends FeedName = never>(
  spec: ResourceSpec & { feed?: FeedSpec<N> },
): ResourceDef & { readonly serves?: N } {
  const shape = spec.entity.schema.shape as unknown as Record<string, z.ZodType>;
  const cols = getTableColumns(spec.table) as Record<string, PgColumn>;
  const custom = new Set([...(spec.custom ?? []), ...(spec.serverSet ?? [])]);
  const columns: FieldColumn[] = [];
  const translatable: string[] = [];
  const refs: RefSpec[] = [];
  const search: ResourceDef["search"] = { columns: [], relations: [] };
  for (const [field, s] of Object.entries(shape)) {
    if (field === "id" || field === "schemaVersion") continue;
    const tr = isTranslatable(s);
    if (tr) translatable.push(field);
    const meta = fieldMeta(s);
    const target = meta?.kind === "relation" ? meta.ref : REF_KINDS[meta?.kind ?? ""];
    const many = defOf(unwrapSchema(s).inner).type === "array";
    if (target && field !== spec.parent?.field)
      refs.push({ field, target, many, translatable: tr });
    // A list of objects naming one relation each (a session's participants with their billing)
    // searches as that relation.
    const listRef = meta?.searchable && meta.kind === "list" ? listRelation(s) : undefined;
    const searchTarget = meta?.kind === "relation" ? meta.ref : listRef;
    if (meta?.searchable && searchTarget) {
      const column = custom.has(field) ? null : (cols[field]?.name ?? null);
      if (!column && !spec.hooks?.searchRelation) {
        throw new Error(`${spec.name}: searchable relation ${field} needs hooks.searchRelation`);
      }
      search.relations.push({ field, target: searchTarget, column, many });
    }
    if (custom.has(field)) {
      if (meta?.searchable && !searchTarget) {
        throw new Error(`${spec.name}: searchable field ${field} must be a column`);
      }
      continue;
    }
    const col = cols[field];
    if (!col) throw new Error(`${spec.name}: no column for field ${field}`);
    const sqlType = col.getSQLType();
    const kind = kindOf(field, tr, sqlType);
    columns.push({ field, column: col.name, sqlType, kind });
    if (meta?.searchable && meta.kind !== "relation") {
      if (kind !== "translatable" && kind !== "json" && kind !== "scalar") {
        throw new Error(`${spec.name}: field ${field} of kind ${kind} cannot be searchable`);
      }
      search.columns.push({ field, column: col.name, kind });
    }
  }
  const scopeColumn =
    spec.scope === "organization" ? "org_id" : spec.scope === "event" ? "event_id" : "edition_id";
  if (!cols[snakeToCamel(scopeColumn)]) throw new Error(`${spec.name}: no ${scopeColumn}`);
  if (spec.private) {
    const broken = (why: string) => new Error(`${spec.name}: a private resource ${why}`);
    if (spec.feed) throw broken("cannot have a feed");
    if ("seq" in cols || "xid" in cols) throw broken("cannot have feed columns (seq, xid)");
    // Translatable text travels in the translation view, the XLIFF and CSV exchange and the
    // glossary, which translators read.
    if (translatable.length) throw broken(`cannot have translatable fields (${translatable[0]})`);
    if (spec.hooks?.translations) throw broken("cannot have translatable values");
    // Every media item has a public URL, which is wrong for a private file.
    const file = refs.find((r) => r.target === "media" || r.target === "tag");
    if (file) throw broken(`cannot reference ${file.target} (${file.field})`);
    // Every role holds `content:read`, and editors write content: neither keeps data private.
    for (const p of [spec.read, spec.write]) {
      if (p === undefined) throw broken("names its read and write permissions");
      if (p.startsWith("content:")) throw broken(`cannot be opened by ${p}`);
    }
  } else if (spec.read !== undefined) {
    throw new Error(`${spec.name}: only a private resource names its read permission`);
  }
  // A feed is read in the order of its rows' positions: the entries', or the table's own.
  if (spec.feed && !spec.entries && !("seq" in cols)) {
    throw new Error(`${spec.name}: a served resource needs feed columns (seq, xid) or entries`);
  }
  const { feed, ...rest } = spec;
  return {
    ...rest,
    hooks: spec.product ? productHooks(spec.product, spec.hooks) : spec.hooks,
    ...(feed ? { feed: resourceFeed(spec, shape) } : {}),
    tableName: getTableName(spec.table),
    columns,
    translatable,
    hasStatus: "status" in shape,
    hasPosition: "position" in shape,
    hasTags: "tagIds" in shape,
    refs,
    search,
    scopeColumn,
    feedTable: "seq" in cols,
  };
}

/**
 * Whether a write only takes an item down from where the public sees it: a delete, or an update
 * that makes it a draft and changes nothing else. Allowed while the item's product is off.
 */
export function takesDown(op: Operation, doc: Doc, prev: Doc | null): boolean {
  if (op === "delete") return true;
  if (op !== "update" || !prev || doc.status !== "draft") return false;
  const rest = ({ status: _s, publishedAt: _p, ...d }: Doc) => canonicalJson(d);
  return rest(doc) === rest(prev);
}

/**
 * `hooks` with the product's check before the resource's own: every write of an item (create,
 * update, delete, restore, bulk, reorder, publishing, a translation unit) runs `check`.
 */
function productHooks(product: Product, hooks: ResourceHooks | undefined): ResourceHooks {
  return {
    ...hooks,
    async check(a) {
      if (a.owner.eventId && !takesDown(a.op, a.doc, a.prev)) {
        await assertProduct(a.w.tx, a.owner.eventId, product);
      }
      await hooks?.check?.(a);
    },
  };
}

function snakeToCamel(s: string) {
  return s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
}

export const ident = (name: string) => sql.raw(`"${name.replace(/"/g, '""')}"`);

/** Entity types of private resources: what only a private entity may reference. */
export const privateTargets = (defs: readonly ResourceDef[]) =>
  new Set(defs.filter((d) => d.private).map((d) => d.entityType));

/**
 * The privacy rule that needs every definition: a public entity never references a private
 * one. Throws on the first definition that does.
 */
export function checkPrivacy(defs: readonly ResourceDef[]): void {
  const priv = privateTargets(defs);
  for (const def of defs) {
    if (def.private) continue;
    const ref = def.refs.find((r) => priv.has(r.target));
    if (ref) {
      throw new Error(
        `${def.name}: ${ref.field} references the private ${ref.target}; only a private resource may`,
      );
    }
  }
}

/** The permission a caller needs to read a resource. */
export const readPermission = (def: Pick<ResourceSpec, "read">): Permission =>
  def.read ?? "content:read";

/** The permission a caller needs to publish, unpublish or schedule an item of a resource. */
export const publishPermission = (def: Pick<ResourceSpec, "publish">): Permission =>
  def.publish ?? "content:publish";

/** The permission a caller needs to write a resource. */
export const writePermission = (def: Pick<ResourceSpec, "write">): Permission =>
  def.write ?? "content:write";
