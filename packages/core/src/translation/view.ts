/**
 * The per-locale translation view: the translation units of an event in
 * one target locale, read from the entities themselves and their translation_state rows.
 *
 * What an event's view covers: its editions and their sessions and maps, its participants,
 * activities (their type's translatable `data` properties included), activity types (their role
 * labels included), places, partners, categories, tags, articles, FAQs, pages with their blocks,
 * forms with their fields, custom collections and their items, the media it uses, the event's site
 * document, and its app document and app controls once the app has a row. Pages, forms,
 * the site document and the app hold translatable values below the top level: each leaf is a unit,
 * named by its path (`site/paths.ts`, `app/paths.ts`). Media belongs to the organization, not to
 * an event: an event's view lists the media the event uses (the references `eventMediaQuery` finds
 * in its own rows), with that event's default locale as the source. The rest of the library is
 * another event's work, or nobody's: it is not in this event's units, progress or exports, and a
 * unit of it cannot be written through this event. Nothing about media is stored per event, so
 * this narrows what is read, not data. Deleted items, and items of deleted editions and
 * collections, are left out. Drafts are in: they get translated before they are published.
 *
 * Units come in a stable order: by resource (the order of `resourceDefs`, then the site
 * document, the app document and the app controls), entity id, then field and list position. A cursor names the last unit returned.
 */
import type { Tx } from "@openodeon/db";
import { fieldMeta, localeTag, Site, TEXT_MAX_BYTES, uuid } from "@openodeon/schema";
import { sql, type SQL } from "drizzle-orm";
import type { z } from "zod";
import { parseApp } from "@openodeon/document";
import {
  appLeafInfos,
  appLeaves,
  appOnlyTranslations,
  controlsLeafInfos,
  controlsLeaves,
  controlsOnlyTranslations,
  setAppLeaf,
  setControlsLeaf,
} from "@openodeon/document";
import { ServiceError } from "../errors.ts";
import { eventMediaQuery } from "../media/references.ts";
import { activityTexts, activityTypeTexts } from "../resources/activities.ts";
import { translatableProps } from "../resources/collections.ts";
import { ident, type Doc, type ResourceDef, type Row } from "../resources/define.ts";
import { resourceDefs } from "../resources/defs.ts";
import { pgArray, rawDocFromRow, selectList, parseDoc } from "../resources/store.ts";
import {
  setSiteLeaf,
  siteLeafInfos,
  siteLeaves,
  siteOnlyTranslations,
  type LeafInfo,
} from "@openodeon/document";
import { readControls } from "../snapshot.ts";
import { isoSql } from "../time.ts";
import { valueHash } from "../write/hash.ts";
import { glossaryHit, matchTerms, type GlossaryTerm } from "./glossary.ts";
import type { translationUnitSchema } from "./schemas.ts";
import {
  fieldState,
  fieldUnits,
  formatUnitId,
  UNIT_STATES,
  type FieldSpec,
  type StateRow,
  type UnitKind,
  type UnitState,
} from "./units.ts";

export type TranslationUnit = z.infer<typeof translationUnitSchema>;

export interface EventInfo {
  id: string;
  defaultLocale: string;
  enabledLocales: string[];
}

/** Resources with translatable text, in view order. */
export const TRANSLATED: readonly ResourceDef[] = resourceDefs.filter(
  (d) => textFields(d).length > 0 || d.name === "collection-items",
);

/**
 * The translatable fields of a resource that hold text. A translatable value that is not text (a
 * promo's image and link, per locale) has no unit: it is chosen, not translated, by whoever writes
 * the entity.
 */
function textFields(def: ResourceDef): string[] {
  const shape = def.entity.schema.shape as unknown as Record<string, z.ZodType>;
  return def.translatable.filter((f) => {
    const kind = fieldMeta(shape[f]!)?.kind;
    return kind !== "media" && kind !== "link";
  });
}

/**
 * The site document of an event as the view sees it. It is not a resource: it has its
 * own table and its own write (`site/service.ts`), so this holds only what the view reads of a
 * definition, and `readEntities` and the unit write treat it apart.
 */
export const SITE_SOURCE = {
  name: "site",
  entityType: "site",
  scope: "event",
  translatable: [],
  hooks: {
    translations: (doc) => siteLeaves(doc),
    onlyTranslations: (prev, doc, owner) =>
      owner.sourceLocale !== null && siteOnlyTranslations(prev, doc, owner.sourceLocale),
    leaves: { list: siteLeafInfos, set: setSiteLeaf },
  },
} as Pick<ResourceDef, "name" | "entityType" | "scope" | "translatable" | "hooks"> as ResourceDef;

type SourceDef = Pick<ResourceDef, "name" | "entityType" | "scope" | "translatable" | "hooks">;

/**
 * The app document of an event, as `SITE_SOURCE`: its own table (`apps.doc`)
 * and its own write (`app/store-app.ts`). An event whose app was never written has no row and no
 * units: its app is the festival pack's default, built from the `app` catalog. Listing the
 * catalog's texts would show units with no row to write to, and writing one would create the app
 * from a translator's call.
 */
export const APP_SOURCE = {
  name: "app",
  entityType: "app",
  scope: "event",
  translatable: [],
  hooks: {
    translations: (doc) => appLeaves(doc),
    onlyTranslations: (prev, doc, owner) =>
      owner.sourceLocale !== null && appOnlyTranslations(prev, doc, owner.sourceLocale),
    leaves: { list: appLeafInfos, set: setAppLeaf },
  },
} as SourceDef as ResourceDef;

/**
 * The app controls' maintenance message: stored beside the app document in
 * `apps.controls`, live when written, so a unit of its own entity type with the app row's id.
 * A bulk write fails every unit of one entity together: under its own type, a refused controls
 * write does not fail the document's units in the same call.
 */
export const APP_CONTROLS_SOURCE = {
  name: "app-controls",
  entityType: "app_controls",
  scope: "event",
  translatable: [],
  hooks: {
    translations: (doc) => controlsLeaves(doc),
    onlyTranslations: (prev, doc, owner) =>
      owner.sourceLocale !== null && controlsOnlyTranslations(prev, doc, owner.sourceLocale),
    leaves: { list: controlsLeafInfos, set: setControlsLeaf },
  },
} as SourceDef as ResourceDef;

/**
 * Everything with translation units, in view order: the resources, the site document, the app
 * document and the app controls.
 */
export const SOURCES: readonly ResourceDef[] = [
  ...TRANSLATED,
  SITE_SOURCE,
  APP_SOURCE,
  APP_CONTROLS_SOURCE,
];

export function defOfType(entityType: string): ResourceDef | undefined {
  return SOURCES.find((d) => d.entityType === entityType);
}

/** The live event, or 404 `event_not_found`. */
export async function loadEvent(tx: Tx, eventId: unknown): Promise<EventInfo> {
  if (typeof eventId !== "string" || !uuid.safeParse(eventId).success) {
    throw new ServiceError("event_not_found", 404);
  }
  const [r] = (
    await tx.execute(sql`SELECT id, default_locale, enabled_locales FROM events
      WHERE id = ${eventId} AND deleted_at IS NULL`)
  ).rows as { id: string; default_locale: string; enabled_locales: string[] }[];
  if (!r) throw new ServiceError("event_not_found", 404);
  return { id: r.id, defaultLocale: r.default_locale, enabledLocales: r.enabled_locales };
}

/** A target locale must be one of the event's locales, other than its default (the source). */
export function checkTargetLocale(event: EventInfo, locale: unknown): asserts locale is string {
  if (typeof locale !== "string" || !localeTag.safeParse(locale).success) {
    throw new ServiceError("invalid_locale", 400, { field: "locale" });
  }
  if (locale === event.defaultLocale) {
    throw new ServiceError("source_locale", 400, { field: "locale" });
  }
  if (!event.enabledLocales.includes(locale)) {
    throw new ServiceError("locale_not_enabled", 400, { field: "locale" });
  }
}

// Fields

const KINDS: readonly UnitKind[] = ["text", "markdown", "slug", "links", "details"];
const specCache = new Map<string, FieldSpec[]>();
const num = (v: unknown) => (typeof v === "number" && Number.isInteger(v) ? v : null);
type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The fields of an entity whose units are its leaves (pages, forms, the site document). */
function leafSpecs(leaves: readonly LeafInfo[]): FieldSpec[] {
  return leaves.map((l) => ({
    field: l.path,
    kind: l.kind,
    labelId: l.labelId,
    title: null,
    maxLength: l.maxLength,
    minLength: null,
    ...(l.link ? { link: l.link } : {}),
  }));
}

/**
 * The `x-odeon-translatable` properties of a schema (a custom collection's, an activity type's),
 * as fields named `<prefix><property>`.
 */
function propSpecs(schema: unknown, prefix: string): FieldSpec[] {
  const props = (
    isObject(schema) && isObject(schema.properties) ? schema.properties : {}
  ) as Record<string, Json>;
  return translatableProps(schema).map((p) => ({
    field: `${prefix}${p}`,
    kind: "text",
    labelId: null,
    title: typeof props[p]?.title === "string" ? props[p].title : null,
    maxLength: num(props[p]?.maxLength),
    minLength: num(props[p]?.minLength),
  }));
}

/**
 * The translatable fields of an entity: a resource's own; a custom item's from its collection's
 * schema; besides its own, an activity's `data` properties from its type's schema
 * (`data:<property>`) and an activity type's role labels (`roles:<key>:label`).
 */
export function fieldSpecs(def: ResourceDef, schema?: unknown, doc?: Doc): FieldSpec[] {
  if (def.name === "collection-items") return propSpecs(schema, "");
  if (def.name === "activities") return [...ownSpecs(def), ...propSpecs(schema, "data:")];
  if (def.name === "activity-types") {
    const roles = (doc?.roles as { key: string }[] | undefined) ?? [];
    return [
      ...ownSpecs(def),
      ...roles.map((r) => ({
        field: `roles:${r.key}:label`,
        kind: "text" as const,
        labelId: ROLE_LABEL_ID,
        title: null,
        maxLength: null,
        minLength: null,
      })),
    ];
  }
  return ownSpecs(def);
}

/** The message id of a role's label, in the admin catalog. */
const ROLE_LABEL_ID = "field.activityType.roles.label";

/** A resource's top-level translatable text fields. */
function ownSpecs(def: ResourceDef): FieldSpec[] {
  let specs = specCache.get(def.name);
  if (!specs) {
    const shape = def.entity.schema.shape as unknown as Record<string, z.ZodType>;
    specs = textFields(def).map((field) => {
      const meta = fieldMeta(shape[field]!);
      const kind = KINDS.includes(meta?.kind as UnitKind) ? (meta!.kind as UnitKind) : "text";
      return {
        field,
        kind,
        labelId: meta?.label.id ?? null,
        title: null,
        maxLength: meta?.max ?? null,
        minLength: null,
      };
    });
    specCache.set(def.name, specs);
  }
  return specs;
}

// Entities

export interface EntityRecord {
  def: ResourceDef;
  id: string;
  row: Row;
  doc: Doc;
  specs: FieldSpec[];
  /** For custom items: the collection's key. */
  collectionKey: string | null;
}

/** `{ field: { locale: value } }` of an entity's translatable fields. */
export function valuesOf(rec: Pick<EntityRecord, "def" | "doc" | "specs" | "row">) {
  const out: Record<string, Record<string, unknown> | undefined> = {};
  const leaves = rec.def.hooks?.leaves;
  if (leaves) {
    for (const l of leaves.list(rec.doc)) out[l.path] = l.value;
    return out;
  }
  if (rec.def.name === "activities") return activityTexts(rec.def, rec.doc, rec.row._json_schema);
  if (rec.def.name === "activity-types") return activityTypeTexts(rec.def, rec.doc);
  const data = isObject(rec.doc.data) ? rec.doc.data : {};
  for (const s of rec.specs) {
    const v = rec.def.name === "collection-items" ? data[s.field] : rec.doc[s.field];
    out[s.field] = isObject(v) ? v : undefined;
  }
  return out;
}

function scopeSql(def: ResourceDef, eventId: string): SQL {
  if (def.scope === "organization") return sql`TRUE`;
  if (def.scope === "edition") {
    return sql`t.edition_id IN (SELECT id FROM editions WHERE event_id = ${eventId}
      AND deleted_at IS NULL)`;
  }
  if (def.name === "collection-items") {
    return sql`t.event_id = ${eventId} AND t.collection_id IN (SELECT id FROM collections
      WHERE event_id = ${eventId} AND deleted_at IS NULL)`;
  }
  return sql`t.event_id = ${eventId}`;
}

/** Live entities of one resource in an event's view, by id. */
export async function readEntities(
  tx: Tx,
  def: ResourceDef,
  eventId: string,
  opts: {
    from?: string | null;
    inclusive?: boolean;
    ids?: string[];
    limit: number;
    lock?: boolean;
  },
): Promise<EntityRecord[]> {
  if (def === SITE_SOURCE) return readSite(tx, eventId, opts);
  if (def === APP_SOURCE || def === APP_CONTROLS_SOURCE) return readApp(tx, def, eventId, opts);
  const where: SQL[] = [sql`t.deleted_at IS NULL`, scopeSql(def, eventId)];
  // Of the organization's library, the media this event uses.
  if (def.name === "media") {
    where.push(sql`t.id::text IN (${await eventMediaQuery(tx, eventId)})`);
  }
  if (opts.from) where.push(sql`t.id ${sql.raw(opts.inclusive ? ">=" : ">")} ${opts.from}::uuid`);
  if (opts.ids) where.push(sql`t.id = ANY(${pgArray(opts.ids)}::uuid[])`);
  const items = def.name === "collection-items";
  const activities = def.name === "activities";
  const rows = (
    await tx.execute(sql`
      SELECT ${selectList(def)}
        ${items ? sql`, c.json_schema AS _json_schema, c.key AS _collection_key` : sql``}
        ${activities ? sql`, at.json_schema AS _json_schema` : sql``}
      FROM ${ident(def.tableName)} t
        ${items ? sql`JOIN collections c ON c.id = t.collection_id` : sql``}
        ${activities ? sql`LEFT JOIN activity_types at ON at.id = t.activity_type_id AND at.deleted_at IS NULL` : sql``}
      WHERE ${sql.join(where, sql` AND `)}
      ORDER BY t.id LIMIT ${opts.limit} ${opts.lock ? sql`FOR UPDATE OF t` : sql``}`)
  ).rows as Row[];
  if (!rows.length) return [];
  const raw = rows.map((r) => rawDocFromRow(def, r));
  await def.hooks?.readMany?.(tx, raw);
  return rows.map((row, i) => {
    const doc = parseDoc(def, raw[i]!);
    return {
      def,
      id: row.id as string,
      row,
      doc,
      specs: def.hooks?.leaves
        ? leafSpecs(def.hooks.leaves.list(doc))
        : fieldSpecs(def, row._json_schema, doc),
      collectionKey: (row._collection_key as string | undefined) ?? null,
    };
  });
}

/** The site document of the event, as a record of the view: at most one. */
async function readSite(
  tx: Tx,
  eventId: string,
  opts: { from?: string | null; inclusive?: boolean; ids?: string[]; lock?: boolean },
): Promise<EntityRecord[]> {
  const where: SQL[] = [sql`t.event_id = ${eventId}`];
  if (opts.from) where.push(sql`t.id ${sql.raw(opts.inclusive ? ">=" : ">")} ${opts.from}::uuid`);
  if (opts.ids) where.push(sql`t.id = ANY(${pgArray(opts.ids)}::uuid[])`);
  const rows = (
    await tx.execute(sql`SELECT t.id, t.event_id, t.doc FROM sites t
      WHERE ${sql.join(where, sql` AND `)} ${opts.lock ? sql`FOR UPDATE` : sql``}`)
  ).rows as Row[];
  return rows.map((row) => {
    const doc = Site.schema.parse(row.doc) as Doc;
    return {
      def: SITE_SOURCE,
      id: row.id as string,
      row,
      doc,
      specs: leafSpecs(siteLeafInfos(doc)),
      collectionKey: null,
    };
  });
}

/**
 * The app document or the app controls of the event, as a record of the view: at most one, with
 * the app row's id. No row (the default app) is no record.
 */
async function readApp(
  tx: Tx,
  def: ResourceDef,
  eventId: string,
  opts: { from?: string | null; inclusive?: boolean; ids?: string[]; lock?: boolean },
): Promise<EntityRecord[]> {
  const where: SQL[] = [sql`t.event_id = ${eventId}`];
  if (opts.from) where.push(sql`t.id ${sql.raw(opts.inclusive ? ">=" : ">")} ${opts.from}::uuid`);
  if (opts.ids) where.push(sql`t.id = ANY(${pgArray(opts.ids)}::uuid[])`);
  const rows = (
    await tx.execute(sql`SELECT t.id, t.event_id, t.doc, t.controls FROM apps t
      WHERE ${sql.join(where, sql` AND `)} ${opts.lock ? sql`FOR UPDATE` : sql``}`)
  ).rows as Row[];
  return rows.map((row) => {
    const doc = (def === APP_SOURCE
      ? parseApp(row.doc)
      : readControls(row.controls)) as unknown as Doc;
    return {
      def,
      id: row.id as string,
      row,
      doc,
      specs: leafSpecs(def.hooks!.leaves!.list(doc)),
      collectionKey: null,
    };
  });
}

const stateKey = (id: string, field: string, locale: string) => `${id} ${field} ${locale}`;

/** translation_state rows of some entities and locales, by `stateKey`. */
export async function stateRows(
  tx: Tx,
  entityType: string,
  ids: string[],
  locales: string[],
): Promise<Map<string, StateRow>> {
  const out = new Map<string, StateRow>();
  if (!ids.length) return out;
  const rows = (
    await tx.execute(sql`
      SELECT entity_id, field, locale, value_hash, source_locale, source_hash,
        ${isoSql("updated_at")} AS updated_at
      FROM translation_state
      WHERE entity_type = ${entityType} AND entity_id = ANY(${pgArray(ids)}::uuid[])
        AND locale = ANY(${pgArray(locales)}::text[])`)
  ).rows as {
    entity_id: string;
    field: string;
    locale: string;
    value_hash: string;
    source_locale: string | null;
    source_hash: string | null;
    updated_at: string;
  }[];
  for (const r of rows) {
    out.set(stateKey(r.entity_id, r.field, r.locale), {
      valueHash: r.value_hash,
      sourceLocale: r.source_locale,
      sourceHash: r.source_hash,
      updatedAt: r.updated_at,
    });
  }
  return out;
}

const LABEL_FIELDS = ["name", "title", "label", "question", "alt", "credit"];

function pick(map: unknown, locale: string): string | null {
  if (!isObject(map)) return null;
  const v = map[locale] ?? Object.values(map)[0];
  return typeof v === "string" ? v : null;
}

/** A short name of the entity, for a translator: its name or title in the source locale. */
export function entityLabel(rec: EntityRecord, sourceLocale: string): string | null {
  let label: string | null = null;
  if (rec.def.name === "collection-items") {
    const data = isObject(rec.doc.data) ? rec.doc.data : {};
    for (const s of rec.specs) {
      label = pick(data[s.field], sourceLocale);
      if (label) break;
    }
  } else {
    for (const f of LABEL_FIELDS) {
      // A form's name is the staff's label, a plain string.
      label = typeof rec.doc[f] === "string" ? rec.doc[f] : pick(rec.doc[f], sourceLocale);
      if (label) break;
    }
  }
  if (!label) return null;
  const chars = [...label.replace(/\s+/g, " ").trim()];
  return chars.length > 120 ? `${chars.slice(0, 119).join("")}…` : chars.join("");
}

/**
 * Every unit of an entity in `locale`, in order. With `glossary`, each unit lists the terms that
 * occur in its source text.
 */
export function entityUnits(
  rec: EntityRecord,
  event: EventInfo,
  locale: string,
  states: Map<string, StateRow>,
  glossary: readonly GlossaryTerm[] | null,
): TranslationUnit[] {
  const S = event.defaultLocale;
  const values = valuesOf(rec);
  const label = entityLabel(rec, S);
  const out: TranslationUnit[] = [];
  for (const spec of rec.specs) {
    const map = values[spec.field];
    if (!map || map[S] === undefined) continue;
    const state = fieldState({
      sourceLocale: S,
      sourceValue: map[S],
      targetValue: map[locale],
      sourceRow: states.get(stateKey(rec.id, spec.field, S)),
      targetRow: states.get(stateKey(rec.id, spec.field, locale)),
    });
    const base = { entityType: rec.def.entityType, entityId: rec.id };
    for (const u of fieldUnits(spec, base, map[S], map[locale], state)) {
      const list = spec.kind === "links" || spec.kind === "details";
      out.push({
        id: formatUnitId(u.address),
        entityType: rec.def.entityType,
        entityId: rec.id,
        field: spec.field,
        ...(u.address.index !== undefined ? { index: u.address.index, key: u.address.key } : {}),
        sourceLocale: S,
        locale,
        state: u.state,
        ...(u.listMismatch ? { listMismatch: true } : {}),
        source: u.source,
        sourceHash: valueHash(u.source),
        target: u.target,
        context: {
          entityLabel: label,
          fieldLabelId: spec.labelId,
          fieldTitle: spec.title,
          kind: list ? "text" : (spec.kind as "text" | "markdown" | "slug"),
          ...(list ? { list: spec.kind as "links" | "details" } : {}),
          maxBytes: TEXT_MAX_BYTES,
          maxLength: spec.maxLength,
          ...(u.link ? { link: u.link } : spec.link ? { link: spec.link } : {}),
          ...(rec.collectionKey ? { collection: rec.collectionKey } : {}),
        },
        glossary: glossary ? matchTerms(u.source, glossary).map((g) => glossaryHit(g, locale)) : [],
      });
    }
  }
  return out;
}

// Listing

const BATCH = 200;

interface Position {
  /** Index in SOURCES. */
  t: number;
  id: string | null;
  /** Ordinal of the unit within its entity. */
  u: number;
}

function decodePosition(cursor: string): Position {
  try {
    const v = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as unknown;
    if (
      Array.isArray(v) &&
      Number.isInteger(v[0]) &&
      v[0] >= 0 &&
      v[0] < SOURCES.length &&
      typeof v[1] === "string" &&
      uuid.safeParse(v[1]).success &&
      Number.isInteger(v[2]) &&
      v[2] >= 0
    ) {
      return { t: v[0] as number, id: v[1], u: v[2] as number };
    }
  } catch {
    // fall through
  }
  throw new ServiceError("invalid_cursor", 400);
}

const encodePosition = (p: Position) =>
  Buffer.from(JSON.stringify([p.t, p.id, p.u])).toString("base64url");

export interface UnitFilter {
  states?: readonly UnitState[];
  /** Snake case entity types (`session`, `collection_item`, `media`). */
  entityTypes?: readonly string[];
  entityId?: string;
}

/** Checks a filter's entity types; an unknown one is 400 `invalid_entity_type`. */
export function checkFilter(f: UnitFilter) {
  for (const t of f.entityTypes ?? []) {
    if (!defOfType(t)) throw new ServiceError("invalid_entity_type", 400, { field: "entityType" });
  }
  if (f.entityId !== undefined && !uuid.safeParse(f.entityId).success) {
    throw new ServiceError("invalid_query", 400, { field: "entity" });
  }
}

/**
 * Walks the view from a cursor, calling `visit` with each unit and its position, until it returns
 * false. Units are built without glossary hits (`visit` adds them to the ones it keeps).
 *
 * A filter by state still reads every entity of the event, since a unit's state is computed from
 * the values and is not stored.
 */
async function walk(
  tx: Tx,
  event: EventInfo,
  locale: string,
  filter: UnitFilter,
  start: Position | null,
  visit: (u: TranslationUnit, at: Position) => boolean,
): Promise<void> {
  const types = filter.entityTypes?.length ? new Set(filter.entityTypes) : null;
  const states = new Set(filter.states?.length ? filter.states : UNIT_STATES);
  for (let t = start?.t ?? 0; t < SOURCES.length; t++) {
    const def = SOURCES[t]!;
    if (types && !types.has(def.entityType)) continue;
    let from = t === start?.t ? start.id : null;
    let inclusive = from !== null;
    for (;;) {
      const recs = await readEntities(tx, def, event.id, {
        from,
        inclusive,
        ids: filter.entityId ? [filter.entityId] : undefined,
        limit: BATCH,
      });
      inclusive = false;
      const rows = await stateRows(
        tx,
        def.entityType,
        recs.map((r) => r.id),
        [event.defaultLocale, locale],
      );
      for (const rec of recs) {
        const units = entityUnits(rec, event, locale, rows, null);
        for (const [u, unit] of units.entries()) {
          if (start && t === start.t && rec.id === start.id && u <= start.u) continue;
          if (!states.has(unit.state)) continue;
          if (!visit(unit, { t, id: rec.id, u })) return;
        }
      }
      if (recs.length < BATCH) break;
      from = recs.at(-1)!.id;
    }
  }
}

/** One page of units, and the cursor of the next one. */
export async function listUnits(
  tx: Tx,
  event: EventInfo,
  locale: string,
  filter: UnitFilter,
  page: { cursor?: string; limit: number },
  glossary: readonly GlossaryTerm[],
): Promise<{ items: TranslationUnit[]; nextCursor: string | null }> {
  const start = page.cursor ? decodePosition(page.cursor) : null;
  const items: { unit: TranslationUnit; at: Position }[] = [];
  await walk(tx, event, locale, filter, start, (unit, at) => {
    items.push({ unit, at });
    return items.length <= page.limit;
  });
  const kept = items.slice(0, page.limit);
  for (const { unit } of kept) {
    unit.glossary = matchTerms(unit.source, glossary).map((g) => glossaryHit(g, locale));
  }
  return {
    items: kept.map((k) => k.unit),
    nextCursor: items.length > page.limit ? encodePosition(kept.at(-1)!.at) : null,
  };
}

/** Every unit matching the filter, for an export. */
export async function allUnits(
  tx: Tx,
  event: EventInfo,
  locale: string,
  filter: UnitFilter,
  glossary: readonly GlossaryTerm[],
): Promise<TranslationUnit[]> {
  const out: TranslationUnit[] = [];
  await walk(tx, event, locale, filter, null, (unit) => {
    unit.glossary = matchTerms(unit.source, glossary).map((g) => glossaryHit(g, locale));
    out.push(unit);
    return true;
  });
  return out;
}

type Counts = Record<UnitState, number> & { total: number };
const zero = (): Counts => ({ total: 0, missing: 0, outdated: 0, current: 0 });

/** Unit counts per locale and entity type, for a progress display. */
export async function progress(
  tx: Tx,
  event: EventInfo,
  locales: string[],
): Promise<{ locale: string; counts: Counts; entityTypes: Record<string, Counts> }[]> {
  const out = locales.map((locale) => ({
    locale,
    counts: zero(),
    entityTypes: {} as Record<string, Counts>,
  }));
  for (const def of SOURCES) {
    let from: string | null = null;
    for (;;) {
      const recs = await readEntities(tx, def, event.id, { from, limit: BATCH });
      const rows = await stateRows(
        tx,
        def.entityType,
        recs.map((r) => r.id),
        [event.defaultLocale, ...locales],
      );
      for (const rec of recs) {
        for (const p of out) {
          for (const u of entityUnits(rec, event, p.locale, rows, null)) {
            const byType = (p.entityTypes[def.entityType] ??= zero());
            for (const c of [p.counts, byType]) {
              c.total++;
              c[u.state]++;
            }
          }
        }
      }
      if (recs.length < BATCH) break;
      from = recs.at(-1)!.id;
    }
  }
  return out;
}
