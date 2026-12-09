/**
 * Where content refers to media. Media counts as used while any live row (not deleted;
 * drafts count) refers to it in one of three ways:
 *
 * 1. A media column of an entity: every field with metadata `kind: "media"` (`imageId`, `iconId`,
 *    `floorPlanId`, `logoId`, `coverId`, `seoImageId`), the columns the
 *    `odeon_media_deleted` trigger clears. Read from the resource definitions, so a new media field
 *    is covered without a change here. A translatable one (a promo's `imageId`, `{ locale: id }`)
 *    refers to every locale's id, each with its locale. The same for a media field inside a json
 *    column: a map's overlays name their images.
 * 2. A custom collection item's `data`, at every place its collection's schema marks
 *    `x-odeon-ref: "media"`, at any depth, and an activity's `data` by its type's schema.
 * 3. A markdown field (`kind: "markdown"`: bios, descriptions, article bodies, answers), in any
 *    locale, through the reference syntax `media:<uuid>`, used as a link or image destination:
 *    `![Site map](media:6f1c…)`. Renderers resolve it to the item's `url`. Any `media:<uuid>` in
 *    the text counts, inside link syntax or not, so a reference is never missed.
 *
 * 4. The website: a media prop of a block in `pages.blocks`, a media field of the site
 *    document (`sites.doc`), `media:<uuid>` in their markdown texts (a block's body, the footer),
 *    and the same places in the body of the site version that is live, which visitors see while
 *    the draft has moved on.
 *
 * 5. The app: a media field of the app document (`apps.doc`: icon, launch image), a media
 *    prop of a block on one of its screens, `media:<uuid>` in its markdown texts, and the same
 *    places in the body of the app version that is live, which apps show while the draft moves on.
 *
 * `referenceSources` is the one description of these places. Unused media (`referencedMediaQuery`)
 * and the usage of one item (`usageQuery`) are both built from it, so they never disagree.
 */
import type { Tx } from "@openodeon/db";
import {
  App,
  blockRegistry,
  defOf,
  fieldMeta,
  REF_KEYWORD,
  Site,
  unwrapSchema,
  type BlockRegistry,
} from "@openodeon/schema";
import { sql, type SQL } from "drizzle-orm";
import type { z } from "zod";
import { ident, type ResourceDef } from "../resources/define.ts";
import { resourceDefs } from "../resources/defs.ts";

/** `media:<uuid>` in markdown text. */
const MARKDOWN_MEDIA_REF_SQL =
  "media:([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})";

interface Column {
  resource: string;
  table: string;
  field: string;
  column: string;
}

export interface MediaColumn extends Column {
  /** A list of ids (`uuid[]`) rather than one. */
  many: boolean;
  /** `{ locale: id }` in a jsonb column rather than one id. */
  translatable: boolean;
}

export interface MarkdownColumn extends Column {
  translatable: boolean;
}

function columnOf(def: ResourceDef, field: string) {
  return def.columns.find((c) => c.field === field);
}

/** Every column holding a media id, from the resource definitions. */
export function mediaColumns(defs: readonly ResourceDef[] = resourceDefs): MediaColumn[] {
  return defs.flatMap((def) =>
    def.refs
      .filter((r) => r.target === "media")
      .map((r) => ({
        resource: def.name,
        table: def.tableName,
        field: r.field,
        column: columnOf(def, r.field)!.column,
        many: r.many,
        translatable: r.translatable,
      })),
  );
}

/**
 * Every markdown column of content, from the resource definitions. Private resources
 * are left out: they cannot use media, and the usage of a media item, which anyone who reads
 * content sees, must never name a private record.
 */
export function markdownColumns(defs: readonly ResourceDef[] = resourceDefs): MarkdownColumn[] {
  return defs.flatMap((def) => {
    if (def.private) return [];
    const shape = def.entity.schema.shape as unknown as Record<string, z.ZodType>;
    return Object.entries(shape)
      .filter(([, s]) => fieldMeta(s)?.kind === "markdown")
      .flatMap(([field]) => {
        const c = columnOf(def, field);
        return c
          ? [
              {
                resource: def.name,
                table: def.tableName,
                field,
                column: c.column,
                translatable: c.kind === "translatable",
              },
            ]
          : [];
      });
  });
}

export interface NestedMediaColumn extends Column {
  /** SQL/JSON paths of the media ids in the column's value: `$[*]."imageId"`. */
  paths: string[];
}

/**
 * Every json column of content holding media ids below its top level (a map's overlays, whose
 * `imageId` is media), from the resource definitions. Private resources hold no media.
 */
export function nestedMediaColumns(
  defs: readonly ResourceDef[] = resourceDefs,
): NestedMediaColumn[] {
  return defs.flatMap((def) => {
    if (def.private) return [];
    const shape = def.entity.schema.shape as unknown as Record<string, z.ZodType>;
    return def.columns
      .filter((c) => c.kind === "json" && shape[c.field])
      .flatMap((c) => {
        const paths = kindPaths(shape[c.field]!, "media").filter(Boolean);
        return paths.length
          ? [
              {
                resource: def.name,
                table: def.tableName,
                field: c.field,
                column: c.column,
                paths: paths.map((p) => `$${p}`),
              },
            ]
          : [];
      });
  });
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** A jsonpath member accessor for any key: `."key"`, quotes and backslashes escaped. */
const member = (key: string) => `."${key.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/** A value a custom collection's schema marks `x-odeon-ref: "media"`: its path and title. */
export interface MediaRefTarget {
  /** SQL/JSON path in the item's `data`: `$."logo"`, `$."gallery"[*]`. */
  path: string;
  /** The schema's `title` of the value, or of the array holding it. */
  title: string | null;
}

/** Every value a custom collection's schema marks `x-odeon-ref: "media"`, at any depth. */
export function mediaRefTargets(
  schema: unknown,
  path = "$",
  title: string | null = null,
): MediaRefTarget[] {
  if (!isObject(schema)) return [];
  const own = typeof schema.title === "string" && schema.title ? schema.title : title;
  if (schema[REF_KEYWORD] === "media") return [{ path, title: own }];
  if (schema.type === "object" && isObject(schema.properties)) {
    return Object.entries(schema.properties).flatMap(([k, s]) =>
      mediaRefTargets(s, path + member(k)),
    );
  }
  if (schema.type === "array") return mediaRefTargets(schema.items, `${path}[*]`, own);
  return [];
}

/**
 * SQL/JSON paths, relative to a value of `schema`, of what its field metadata marks `kind`:
 * `."imageId"`, `."items"[*]."imageId"`.
 */
export function kindPaths(schema: z.ZodType, kind: "media" | "markdown", path = ""): string[] {
  if (fieldMeta(schema)?.kind === kind) return [path];
  const d = defOf(unwrapSchema(schema).inner);
  if (d.type === "array") return kindPaths(d.element as z.ZodType, kind, `${path}[*]`);
  if (d.type !== "object") return [];
  return Object.entries(d.shape as Record<string, z.ZodType>).flatMap(([k, v]) =>
    kindPaths(v, kind, path + member(k)),
  );
}

/**
 * SQL/JSON paths of every media prop of the blocks under `root` (a list of stored blocks), one
 * level of children included: `$[*] ? (@.type == "hero@1").props."imageId"`.
 */
export function blockMediaPaths(root: string, registry: BlockRegistry = blockRegistry): string[] {
  return registry.all().flatMap((def) =>
    kindPaths(def.props, "media").flatMap((p) => {
      const at = ` ? (@.type == ${JSON.stringify(def.type)}).props${p}`;
      return [`${root}[*]${at}`, `${root}[*].children[*]${at}`];
    }),
  );
}

const SITE_MEDIA_PATHS = kindPaths(Site.schema, "media");
const siteShape = Site.schema.shape as unknown as Record<string, z.ZodType>;

/** The top-level field of the site document a path is under: `."footer"."text"` gives `footer`. */
const siteField = (path: string) => /^\."([^"]+)"/.exec(path)![1]!;

/** Rows `(id text)`: the string values of `doc` at `paths`, lowercase. */
const valuesAt = (doc: SQL, paths: readonly string[]): SQL =>
  sql`(SELECT lower(v #>> '{}') AS id
    FROM unnest(${`{${paths.map((p) => JSON.stringify(p)).join(",")}}`}::text[]) p
    CROSS JOIN LATERAL jsonb_path_query(${doc}, p::jsonpath) v WHERE jsonb_typeof(v) = 'string')`;

/** Rows `(id text)`: every `media:<uuid>` in the text of `doc`, in any string of it. */
const markdownIn = (doc: SQL): SQL =>
  sql`(SELECT lower(m[1]) AS id
    FROM regexp_matches(${doc}::text, ${MARKDOWN_MEDIA_REF_SQL}, 'g') m
    WHERE ${doc}::text LIKE '%media:%')`;

/** The app document of an event as a referring item, named as its operations are. */
export const APP_RESOURCE = "app";
/** Where the app document refers to media: its own fields, then its screens' blocks. */
const APP_MEDIA_PATHS = (prefix: string) => [
  ...kindPaths(App.schema, "media").map((p) => `${prefix}${p}`),
  ...blockMediaPaths(`${prefix}."screens"[*]."blocks"`),
];

/** The site document of an event as a referring item: not a resource, named as its operations are. */
export const SITE_RESOURCE = "site";
/** The field naming the published version of a site: what visitors see. */
export const SITE_LIVE_FIELD = "liveVersion";

export type ReferenceKind = "field" | "markdown" | "collection";

/** One place a live row can refer to media from: a media column, a markdown column, a path. */
export interface ReferenceSource {
  kind: ReferenceKind;
  /** The referring resource, as the catalog names it (`sessions`, `collection-items`). */
  resource: string;
  /** The document field (`data` for a custom item). */
  field: string;
  /** Message id of the field's label in the admin catalog (entity fields only). */
  labelId: string | null;
  /** SQL/JSON path in a custom item's `data`. */
  path: string | null;
  /** The custom collection schema's title of the value. */
  title: string | null;
  /**
   * Rows `(row_id uuid, id text, locale text)`: every live row of the source with a media id it
   * refers to (lowercase text, repeats kept) and, for a translated markdown text, the locale.
   * Given `only` (a lowercase id), a cheap condition every row referring to `only` meets may leave
   * other rows out; the caller still filters on `id`. Given `eventId`, only the rows that belong
   * to that event: its own items, those of its editions, its site and its app.
   */
  rows(only?: string, eventId?: string): SQL;
}

/**
 * The condition (starting with `AND`) that row `t` of a resource belongs to event `eventId`, as
 * the usage of an item says where a referring item belongs (`ownerSelect` in service.ts): an
 * event's own items, and the items of its editions. Nothing without `eventId`.
 */
function ofEvent(def: ResourceDef | undefined, eventId?: string): SQL {
  if (!eventId) return sql``;
  if (def?.scope === "event") return sql`AND t.event_id = ${eventId}::uuid`;
  if (def?.scope === "edition") {
    return sql`AND t.edition_id IN (SELECT ed.id FROM editions ed WHERE ed.event_id = ${eventId}::uuid)`;
  }
  // What belongs to the organization belongs to no event, but the event itself.
  return def?.name === "events" ? sql`AND t.id = ${eventId}::uuid` : sql`AND false`;
}

function fieldLabelId(def: ResourceDef | undefined, field: string): string | null {
  const s = (def?.entity.schema.shape as unknown as Record<string, z.ZodType> | undefined)?.[field];
  return (s && fieldMeta(s)?.label.id) || null;
}

/**
 * Every place a live row of the organization can refer to media from: the one definition of
 * "used". Runs inside `withOrg`: custom collections are the organization's live ones.
 */
export async function referenceSources(tx: Tx): Promise<ReferenceSource[]> {
  const out: ReferenceSource[] = [];
  const defs = new Map(resourceDefs.map((d) => [d.name, d]));
  for (const c of mediaColumns()) {
    const col = ident(c.column);
    const table = ident(c.table);
    out.push({
      kind: "field",
      resource: c.resource,
      field: c.field,
      labelId: fieldLabelId(defs.get(c.resource), c.field),
      path: null,
      title: null,
      rows: (only, eventId) =>
        c.translatable
          ? sql`SELECT t.id AS row_id, lower(e.value) AS id, e.locale
              FROM ${table} t CROSS JOIN LATERAL jsonb_each_text(t.${col}) e(locale, value)
              WHERE t.deleted_at IS NULL
              ${only ? sql`AND t.${col}::text ILIKE ${`%${only}%`}` : sql``}
              ${ofEvent(defs.get(c.resource), eventId)}`
          : c.many
            ? sql`SELECT t.id AS row_id, unnest(t.${col})::text AS id, NULL::text AS locale
              FROM ${table} t WHERE t.deleted_at IS NULL
              ${only ? sql`AND t.${col} @> ARRAY[${only}::uuid]` : sql``}
              ${ofEvent(defs.get(c.resource), eventId)}`
            : sql`SELECT t.id AS row_id, t.${col}::text AS id, NULL::text AS locale
              FROM ${table} t WHERE t.deleted_at IS NULL AND t.${col} IS NOT NULL
              ${only ? sql`AND t.${col} = ${only}::uuid` : sql``}
              ${ofEvent(defs.get(c.resource), eventId)}`,
    });
  }
  for (const c of markdownColumns()) {
    const col = ident(c.column);
    const table = ident(c.table);
    // The pattern needs `media:` as is: texts without it are skipped before the regex runs. A text
    // referring to `only` holds `media:<only>`, in any case.
    const holds = (text: SQL, only?: string) =>
      sql`AND ${text} LIKE '%media:%' ${only ? sql`AND ${text} ILIKE ${`%media:${only}%`}` : sql``}`;
    out.push({
      kind: "markdown",
      resource: c.resource,
      field: c.field,
      labelId: fieldLabelId(defs.get(c.resource), c.field),
      path: null,
      title: null,
      rows: (only, eventId) =>
        c.translatable
          ? sql`SELECT t.id AS row_id, lower(m[1]) AS id, e.locale
              FROM ${table} t CROSS JOIN LATERAL jsonb_each_text(t.${col}) e(locale, value)
              CROSS JOIN LATERAL regexp_matches(e.value, ${MARKDOWN_MEDIA_REF_SQL}, 'g') m
              WHERE t.deleted_at IS NULL ${holds(sql`e.value`, only)}
              ${ofEvent(defs.get(c.resource), eventId)}`
          : sql`SELECT t.id AS row_id, lower(m[1]) AS id, NULL::text AS locale
              FROM ${table} t
              CROSS JOIN LATERAL regexp_matches(t.${col}, ${MARKDOWN_MEDIA_REF_SQL}, 'g') m
              WHERE t.deleted_at IS NULL ${holds(sql`t.${col}`, only)}
              ${ofEvent(defs.get(c.resource), eventId)}`,
    });
  }
  const holdsId = (doc: SQL, only?: string) =>
    only ? sql`AND ${doc}::text ILIKE ${`%${only}%`}` : sql``;
  // The site, the app and a custom item name their event themselves.
  const ofRow = (alias: SQL, eventId?: string) =>
    eventId ? sql`AND ${alias}.event_id = ${eventId}::uuid` : sql``;
  // Media fields inside a json column (a map's overlays): one entry per column.
  for (const c of nestedMediaColumns()) {
    const col = sql`t.${ident(c.column)}`;
    out.push({
      kind: "field",
      resource: c.resource,
      field: c.field,
      labelId: fieldLabelId(defs.get(c.resource), c.field),
      path: null,
      title: null,
      rows: (only, eventId) => sql`SELECT t.id AS row_id, r.id, NULL::text AS locale
        FROM ${ident(c.table)} t CROSS JOIN LATERAL ${valuesAt(col, c.paths)} r
        WHERE t.deleted_at IS NULL AND ${col} IS NOT NULL ${holdsId(col, only)}
          ${ofEvent(defs.get(c.resource), eventId)}`,
    });
  }
  // The website. A page's blocks are one field of the page: media props and markdown
  // texts inside them give one entry. Text that holds `only` holds it as is.
  const pageDef = defs.get("pages");
  if (pageDef) {
    const paths = blockMediaPaths("$");
    out.push({
      kind: "field",
      resource: "pages",
      field: "blocks",
      labelId: fieldLabelId(pageDef, "blocks"),
      path: null,
      title: null,
      rows: (only, eventId) => sql`SELECT t.id AS row_id, r.id, NULL::text AS locale
        FROM pages t CROSS JOIN LATERAL (
          SELECT id FROM ${valuesAt(sql`t.blocks`, paths)} a
          UNION ALL SELECT id FROM ${markdownIn(sql`t.blocks`)} b) r
        WHERE t.deleted_at IS NULL AND t.blocks <> '[]'::jsonb ${holdsId(sql`t.blocks`, only)}
          ${ofEvent(pageDef, eventId)}`,
    });
  }
  const siteLabel = (field: string) => fieldMeta(siteShape[field]!)?.label.id ?? null;
  for (const path of SITE_MEDIA_PATHS) {
    const field = siteField(path);
    out.push({
      kind: "field",
      resource: SITE_RESOURCE,
      field,
      labelId: siteLabel(field),
      path: null,
      title: null,
      rows: (only, eventId) => sql`SELECT s.id AS row_id, r.id, NULL::text AS locale
        FROM sites s CROSS JOIN LATERAL ${valuesAt(sql`s.doc`, [`$${path}`])} r
        WHERE true ${holdsId(sql`s.doc`, only)} ${ofRow(sql`s`, eventId)}`,
    });
  }
  for (const path of kindPaths(Site.schema, "markdown")) {
    const field = siteField(path);
    out.push({
      kind: "markdown",
      resource: SITE_RESOURCE,
      field,
      labelId: siteLabel(field),
      path: null,
      title: null,
      // A translatable text: `{ locale: markdown }` at the path.
      rows: (only, eventId) => sql`SELECT s.id AS row_id, lower(m[1]) AS id, e.locale
        FROM sites s
        CROSS JOIN LATERAL jsonb_path_query(s.doc, ${`$${path}`}::jsonpath) t
        CROSS JOIN LATERAL jsonb_each_text(t) e(locale, value)
        CROSS JOIN LATERAL regexp_matches(e.value, ${MARKDOWN_MEDIA_REF_SQL}, 'g') m
        WHERE jsonb_typeof(t) = 'object' AND e.value LIKE '%media:%'
          ${only ? sql`AND e.value ILIKE ${`%media:${only}%`}` : sql``}
          ${ofRow(sql`s`, eventId)}`,
    });
  }
  // What visitors see: the body of the live version, the site document and every page in it.
  const livePaths = [
    ...SITE_MEDIA_PATHS.map((p) => `$."site"${p}`),
    ...blockMediaPaths(`$."pages"[*]."blocks"`),
  ];
  out.push({
    kind: "field",
    resource: SITE_RESOURCE,
    field: SITE_LIVE_FIELD,
    labelId: null,
    path: null,
    title: null,
    rows: (only, eventId) => sql`SELECT s.id AS row_id, r.id, NULL::text AS locale
      FROM sites s JOIN site_versions v ON v.event_id = s.event_id AND v.version = s.live_version
      CROSS JOIN LATERAL (
        SELECT id FROM ${valuesAt(sql`v.body`, livePaths)} a
        UNION ALL SELECT id FROM ${markdownIn(sql`v.body`)} b) r
      WHERE true ${holdsId(sql`v.body`, only)} ${ofRow(sql`s`, eventId)}`,
  });
  // The app: the draft document and the body of the live version. Markdown anywhere in
  // either counts.
  out.push({
    kind: "field",
    resource: APP_RESOURCE,
    field: "screens",
    labelId: null,
    path: null,
    title: null,
    rows: (only, eventId) => sql`SELECT a.id AS row_id, r.id, NULL::text AS locale
      FROM apps a CROSS JOIN LATERAL (
        SELECT id FROM ${valuesAt(sql`a.doc`, APP_MEDIA_PATHS("$"))} x
        UNION ALL SELECT id FROM ${markdownIn(sql`a.doc`)} y) r
      WHERE true ${holdsId(sql`a.doc`, only)} ${ofRow(sql`a`, eventId)}`,
  });
  out.push({
    kind: "field",
    resource: APP_RESOURCE,
    field: SITE_LIVE_FIELD,
    labelId: null,
    path: null,
    title: null,
    rows: (only, eventId) => sql`SELECT a.id AS row_id, r.id, NULL::text AS locale
      FROM apps a JOIN app_versions v ON v.event_id = a.event_id AND v.version = a.live_version
      CROSS JOIN LATERAL (
        SELECT id FROM ${valuesAt(sql`v.body`, APP_MEDIA_PATHS(`$."app"`))} x
        UNION ALL SELECT id FROM ${markdownIn(sql`v.body`)} y) r
      WHERE true ${holdsId(sql`v.body`, only)} ${ofRow(sql`a`, eventId)}`,
  });
  const collections = (
    await tx.execute(
      sql`SELECT id, json_schema FROM collections WHERE deleted_at IS NULL ORDER BY id`,
    )
  ).rows as { id: string; json_schema: unknown }[];
  for (const c of collections) {
    for (const target of mediaRefTargets(c.json_schema)) {
      out.push({
        kind: "collection",
        resource: "collection-items",
        field: "data",
        labelId: null,
        path: target.path,
        title: target.title,
        // An item whose value is `only` holds it as is in its JSON.
        rows: (only, eventId) => sql`SELECT ci.id AS row_id, v #>> '{}' AS id, NULL::text AS locale
          FROM collection_items ci
          CROSS JOIN LATERAL jsonb_path_query(ci.data, ${target.path}::jsonpath) v
          WHERE ci.collection_id = ${c.id} AND ci.deleted_at IS NULL
          ${only ? sql`AND ci.data::text LIKE ${`%${only}%`}` : sql``} ${ofRow(sql`ci`, eventId)}`,
      });
    }
  }
  // An activity's `data`, at every place its type's schema marks `x-odeon-ref: "media"`.
  const types = (
    await tx.execute(
      sql`SELECT id, json_schema FROM activity_types
        WHERE deleted_at IS NULL AND json_schema IS NOT NULL ORDER BY id`,
    )
  ).rows as { id: string; json_schema: unknown }[];
  for (const type of types) {
    for (const target of mediaRefTargets(type.json_schema)) {
      out.push({
        kind: "collection",
        resource: "activities",
        field: "data",
        labelId: null,
        path: target.path,
        title: target.title,
        rows: (only, eventId) => sql`SELECT a.id AS row_id, v #>> '{}' AS id, NULL::text AS locale
          FROM activities a
          CROSS JOIN LATERAL jsonb_path_query(a.data, ${target.path}::jsonpath) v
          WHERE a.activity_type_id = ${type.id} AND a.deleted_at IS NULL AND a.data IS NOT NULL
          ${only ? sql`AND a.data::text LIKE ${`%${only}%`}` : sql``}
          ${eventId ? sql`AND a.event_id = ${eventId}::uuid` : sql``}`,
      });
    }
  }
  return out;
}

/**
 * A query listing the media ids (as text) every live row of the organization refers to, with
 * repeats. Runs inside `withOrg`, so it only sees the organization's rows.
 */
export async function referencedMediaQuery(tx: Tx): Promise<SQL> {
  const sources = await referenceSources(tx);
  return sql`SELECT r.id FROM (${sql.join(
    sources.map((s) => s.rows()),
    sql` UNION ALL `,
  )}) r`;
}

/**
 * A query listing the media ids (as text, lowercase, with repeats) the live rows of one event
 * refer to: the rows of `referencedMediaQuery` that belong to the event. An item is in it exactly
 * when its usage (`usageQuery`) has an entry whose `eventId` is the event's. Media the event only
 * uploaded, and media of another event, are not.
 */
export async function eventMediaQuery(tx: Tx, eventId: string): Promise<SQL> {
  const sources = await referenceSources(tx);
  return sql`SELECT r.id FROM (${sql.join(
    sources.map((s) => s.rows(undefined, eventId)),
    sql` UNION ALL `,
  )}) r`;
}

/**
 * A query listing the references to media item `id` (lowercase), one row per reference: `src` (the
 * index of its source in `sources`), `resource`, `field`, `path` ('' outside custom items), `row_id`
 * and `locale`. The rows of `referencedMediaQuery` whose id is `id`.
 */
export function usageQuery(sources: readonly ReferenceSource[], id: string): SQL {
  return sql.join(
    sources.map(
      (s, i) => sql`SELECT ${i}::int AS src, ${s.resource}::text AS resource,
        ${s.field}::text AS field, ${s.path ?? ""}::text AS path, r.row_id, r.locale
        FROM (${s.rows(id)}) r WHERE r.id = ${id}`,
    ),
    sql` UNION ALL `,
  );
}
