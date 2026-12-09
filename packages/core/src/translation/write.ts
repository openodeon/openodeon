/**
 * Writing translations: many units in one call, through the shared write path.
 *
 * Units are grouped by entity. Each entity is written in its own savepoint, so a unit that fails
 * (a slug taken, a schema check) fails its entity's units and no other. An entity's write is the
 * same update the resource service makes: the row is locked and read, the new document validated
 * against the entity schema, the resource's own checks and after-hooks run, the row written,
 * translation state recorded with `w.translations` and the change audited as `<entity>.update`.
 * Only the target locale of translatable fields changes, so a translator (`translations:write`)
 * may make any of these writes; that is checked again on the documents before writing. Pages,
 * forms, the site document, the app document and the app controls hold translatable leaves below
 * the top level: a unit names one by its path, and the write sets that
 * leaf where the path says.
 *
 * A unit may carry the `sourceHash` it was translated from: when the source changed since, the
 * unit is reported `outdated` and not written. Writing the text a unit already holds changes
 * nothing (`unchanged`), except that an outdated translation written again unchanged, with every
 * unit of its field, is marked current (`confirmed`): the translator checked it against the new
 * source. An import never confirms (an unchanged file says nothing about a changed source).
 *
 * List fields (`links`, `details`) are written as a whole list per locale. When the target list
 * exists with the source's length, a unit replaces one string in it. Otherwise (no target list, or
 * one of another length) the new list follows the source's items (kind and address of links from
 * the source), and the call must translate every string of it (`list_incomplete` otherwise).
 */
import type { Tx } from "@openodeon/db";
import { App, AppControls, canonicalJson, Site } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { translationOrigin, type CallerContext } from "../access/context.ts";
import { can, requirePermission } from "../access/permissions.ts";
import { appOnlyTranslations, controlsOnlyTranslations } from "@openodeon/document";
import { defaultAppOf } from "../app/default.ts";
import { appRow, storeApp, storeControls } from "../app/store-app.ts";
import { ServiceError } from "../errors.ts";
import { setActivityText } from "../resources/activities.ts";
import type { Doc, Owner, ResourceDef } from "../resources/define.ts";
import { checkRefs, ownerOfRow, resolveParent } from "../resources/owner.ts";
import { mapWriteError } from "../resources/service.ts";
import { updateRow } from "../resources/store.ts";
import { siteOnlyTranslations } from "@openodeon/document";
import { storeSite } from "../site/store-site.ts";
import { valueHash } from "../write/hash.ts";
import { auditIn, type AuditEntry, type WriteScope } from "../write/path.ts";
import { diffSummary } from "../write/summary.ts";
import { trackTranslations, type TranslatableValues } from "../write/translations.ts";
import type { UnitResult } from "./schemas.ts";
import { listKeys, parseUnitId, textIssue, type FieldSpec, type UnitAddress } from "./units.ts";
import {
  APP_CONTROLS_SOURCE,
  APP_SOURCE,
  defOfType,
  SITE_SOURCE,
  entityUnits,
  readEntities,
  stateRows,
  valuesOf,
  type EntityRecord,
  type EventInfo,
  type TranslationUnit,
} from "./view.ts";

/** Resources whose translatable values include paths below the top level (`data:<property>`). */
const NESTED = new Set(["activities", "activity-types"]);

export interface UnitWrite {
  id: string;
  target: string | null;
  sourceHash?: string;
  /** Import: the source text the file was made from; a different current source is `outdated`. */
  source?: string;
  /** Import: a problem found while reading the file (`locale_mismatch`, `unsupported_markup`). */
  error?: string;
}

export type WriteMode = "write" | "import";

const same = (a: unknown, b: unknown) => canonicalJson(a ?? null) === canonicalJson(b ?? null);
type Item = Record<string, unknown>;
const isItem = (v: unknown): v is Item => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * A write scope over a savepoint of `parent`: audit entries and deferred work stay local until the
 * savepoint succeeds (`commit`), so a failed entity leaves no audit entry behind.
 */
function childScope(parent: WriteScope, tx: Tx) {
  const entries: AuditEntry[] = [];
  const deferred: ((tx: Tx) => Promise<void>)[] = [];
  const scope: WriteScope = {
    tx,
    ctx: parent.ctx,
    can: parent.can,
    require: parent.require,
    audit: (e) => void entries.push(e),
    translations: (t) => trackTranslations(tx, parent.ctx, t),
    defer: (f) => void deferred.push(f),
  };
  return {
    scope,
    async finish() {
      for (const f of deferred) await f(tx);
    },
    commit() {
      for (const e of entries) parent.audit(e);
    },
  };
}

/**
 * Runs `fn` as a write in a transaction that is not a `runWrite` (a batch job's), with the
 * same checks and audit: `translations:write` first, audit entries appended at the end.
 */
export async function inScope<T>(
  tx: Tx,
  ctx: CallerContext,
  fn: (w: WriteScope) => Promise<T>,
): Promise<T> {
  requirePermission(ctx, "translations:write");
  const entries: AuditEntry[] = [];
  const deferred: ((tx: Tx) => Promise<void>)[] = [];
  const out = await fn({
    tx,
    ctx,
    can: (p) => can(ctx, p),
    require: (p) => requirePermission(ctx, p),
    audit: (e) => void entries.push(e),
    translations: (t) => trackTranslations(tx, ctx, t),
    defer: (f) => void deferred.push(f),
  });
  for (const f of deferred) await f(tx);
  for (const e of entries) await auditIn(tx, ctx, e);
  return out;
}

async function translatableValues(
  tx: Tx,
  def: ResourceDef,
  doc: Doc,
  owner: Owner,
): Promise<TranslatableValues> {
  const custom = await def.hooks?.translations?.(doc, owner, { tx, def });
  if (custom) return custom;
  return Object.fromEntries(
    def.translatable.map((f) => [f, doc[f] as Record<string, unknown> | undefined]),
  );
}

/**
 * Whether `next` differs from `prev` only in translatable values of locales other than `source`.
 * Covers custom items, whose translatable values are properties of `data`.
 */
async function translationOnly(
  tx: Tx,
  def: ResourceDef,
  owner: Owner,
  prev: Doc,
  next: Doc,
  source: string,
): Promise<boolean> {
  // Values below the top level: the entity's own rule (pages, forms, activities).
  const custom = def.hooks?.onlyTranslations;
  if (custom) return custom(prev, next, owner, { tx, def });
  const strip = async (doc: Doc) => {
    const values = await translatableValues(tx, def, doc, owner);
    const copy: Doc = structuredClone(doc);
    const holder: Item =
      def.name === "collection-items" ? ((copy.data ??= {}) as Item) : (copy as Item);
    for (const [field, map] of Object.entries(values)) {
      holder[field] = map?.[source] ?? null;
    }
    return copy;
  };
  return same(await strip(prev), await strip(next));
}

/** Writes an entity's new document as the resource service's update does. False if unchanged. */
async function writeDoc(
  w: WriteScope,
  rec: EntityRecord,
  draft: Doc,
  event: EventInfo,
): Promise<boolean> {
  const def = rec.def;
  if (def === SITE_SOURCE) return writeSite(w, rec, draft, event);
  if (def === APP_SOURCE) return writeApp(w, rec, draft, event);
  if (def === APP_CONTROLS_SOURCE) return writeControls(w, rec, draft, event);
  const prev = rec.doc;
  const parsed = def.entity.schema.safeParse({ ...draft, schemaVersion: def.entity.schemaVersion });
  if (!parsed.success) {
    const path = parsed.error.issues[0]?.path ?? [];
    throw new ServiceError("invalid_value", 400, path.length ? { field: path.join(".") } : {});
  }
  const doc = parsed.data as Doc;
  if (same(prev, doc)) return false;
  const owner = await ownerOfRow(w.tx, def, rec.row, prev);
  if (!(await translationOnly(w.tx, def, owner, prev, doc, event.defaultLocale))) {
    throw new ServiceError("forbidden", 403, { permission: def.write ?? "content:write" });
  }
  w.require("translations:write");
  await checkRefs(w.tx, def, owner, doc, prev);
  const args = { w, def, op: "update" as const, owner, doc, prev };
  await def.hooks?.check?.(args);
  await updateRow(w.tx, def, doc).catch(mapWriteError);
  await def.hooks?.after?.(args);
  await w.translations({
    entityType: def.entityType,
    entityId: rec.id,
    eventId: def.scope === "organization" ? null : owner.eventId,
    sourceLocale: owner.sourceLocale,
    before: await translatableValues(w.tx, def, prev, owner),
    after: await translatableValues(w.tx, def, doc, owner),
  });
  w.audit({
    action: `${def.entityType}.update`,
    entityType: def.entityType,
    entityId: rec.id,
    summary: { changes: diffSummary(prev, doc) },
  });
  return true;
}

/**
 * The same for the site document of an event, which is not a resource: validated
 * against the `Site` schema, checked to differ only in translations, and stored as `site.update`
 * stores it (references, translation state, the `site.update` audit entry).
 */
async function writeSite(
  w: WriteScope,
  rec: EntityRecord,
  draft: Doc,
  event: EventInfo,
): Promise<boolean> {
  const prev = rec.doc as Site & Doc;
  const parsed = Site.schema.safeParse({ ...draft, schemaVersion: Site.schemaVersion });
  if (!parsed.success) {
    const path = parsed.error.issues[0]?.path ?? [];
    throw new ServiceError("invalid_value", 400, path.length ? { field: path.join(".") } : {});
  }
  const doc = parsed.data as Site & Doc;
  if (same(prev, doc)) return false;
  if (!siteOnlyTranslations(prev, doc, event.defaultLocale)) {
    throw new ServiceError("forbidden", 403, { permission: "site:write" });
  }
  w.require("translations:write");
  const owner = await resolveParent(w.tx, w.ctx.orgId, "event", event.id);
  await storeSite(w, { eventId: event.id, owner, siteId: rec.id, prev, doc });
  return true;
}

const invalidValue = (issues: readonly { path: PropertyKey[] }[]) => {
  const path = issues[0]?.path ?? [];
  return new ServiceError("invalid_value", 400, path.length ? { field: path.join(".") } : {});
};

/**
 * The same for the app document of an event: validated against `App`, checked to differ
 * only in translations, and stored as the app service stores it (references, translation state,
 * the `app.update` audit entry). The draft changes; apps see it with the next publish.
 */
async function writeApp(
  w: WriteScope,
  rec: EntityRecord,
  draft: Doc,
  event: EventInfo,
): Promise<boolean> {
  const prev = rec.doc as unknown as App;
  const parsed = App.schema.safeParse({ ...draft, schemaVersion: App.schemaVersion });
  if (!parsed.success) throw invalidValue(parsed.error.issues);
  const doc = parsed.data;
  if (same(prev, doc)) return false;
  if (!appOnlyTranslations(prev, doc, event.defaultLocale)) {
    throw new ServiceError("forbidden", 403, { permission: "app:write" });
  }
  w.require("translations:write");
  const owner = await resolveParent(w.tx, w.ctx.orgId, "event", event.id);
  const row = await appRow(w.tx, event.id, true);
  await storeApp(w, { eventId: event.id, owner, row, prev, doc });
  return true;
}

/**
 * The same for the maintenance message of the app controls. The controls apply at once:
 * a translation of the message is live when written, as a translated activity title is, and
 * notifies the apps. A caller with `translations:write` may write it; its default locale and every
 * other control stay `app:publish`'s.
 */
async function writeControls(
  w: WriteScope,
  rec: EntityRecord,
  draft: Doc,
  event: EventInfo,
): Promise<boolean> {
  const prev = rec.doc as unknown as AppControls;
  const parsed = AppControls.safeParse(draft);
  if (!parsed.success) throw invalidValue(parsed.error.issues);
  const controls = parsed.data;
  if (same(prev, controls)) return false;
  if (!controlsOnlyTranslations(prev, controls, event.defaultLocale)) {
    throw new ServiceError("forbidden", 403, { permission: "app:publish" });
  }
  w.require("translations:write");
  const owner = await resolveParent(w.tx, w.ctx.orgId, "event", event.id);
  const row = await appRow(w.tx, event.id, true);
  await storeControls(w, {
    eventId: event.id,
    owner,
    row,
    prev,
    controls,
    defaultDoc: () => defaultAppOf(owner),
  });
  return true;
}

/**
 * Records an unchanged translation as made from the current source (`confirmed`). Media values are
 * originals: a newer write time is what makes them current.
 */
async function confirm(
  w: WriteScope,
  rec: EntityRecord,
  event: EventInfo,
  field: string,
  locale: string,
  sourceValue: unknown,
  targetValue: unknown,
) {
  const media = rec.def.scope === "organization";
  await w.tx.execute(sql`
    INSERT INTO translation_state (org_id, event_id, entity_type, entity_id, field, locale,
      value_hash, source_locale, source_hash, origin, updated_by, updated_at)
    VALUES (${w.ctx.orgId}, ${media ? null : event.id}::uuid, ${rec.def.entityType},
      ${rec.id}::uuid, ${field}, ${locale}, ${valueHash(targetValue)},
      ${media ? null : event.defaultLocale}, ${media ? null : valueHash(sourceValue)},
      ${translationOrigin(w.ctx)}, ${w.ctx.userId}, clock_timestamp())
    ON CONFLICT (org_id, entity_type, entity_id, field, locale) DO UPDATE SET
      value_hash = EXCLUDED.value_hash, source_locale = EXCLUDED.source_locale,
      source_hash = EXCLUDED.source_hash, origin = EXCLUDED.origin,
      updated_by = EXCLUDED.updated_by, updated_at = clock_timestamp()`);
  w.audit({
    action: "translation.confirm",
    entityType: rec.def.entityType,
    entityId: rec.id,
    summary: { field, locale },
  });
}

interface Pending {
  i: number;
  w: UnitWrite;
  addr: UnitAddress;
}

/**
 * Applies unit writes in `w`'s transaction and returns one result per write, in order. The locale
 * must have been checked (`checkTargetLocale`).
 */
export async function applyUnits(
  w: WriteScope,
  event: EventInfo,
  locale: string,
  writes: readonly UnitWrite[],
  mode: WriteMode,
): Promise<UnitResult[]> {
  w.require("translations:write");
  const results: UnitResult[] = Array.from({ length: writes.length });
  const groups = new Map<string, Pending[]>();
  const seen = new Set<string>();
  writes.forEach((u, i) => {
    const fail = (code: string) => (results[i] = { id: String(u.id), result: "failed", code });
    if (u.error) return fail(u.error);
    const addr = parseUnitId(u.id);
    if (!addr) return fail("invalid_unit_id");
    if (seen.has(u.id)) return fail("duplicate_unit");
    seen.add(u.id);
    if (!defOfType(addr.entityType)) return fail("unit_not_found");
    const key = `${addr.entityType}:${addr.entityId}`;
    groups.set(key, [...(groups.get(key) ?? []), { i, w: u, addr }]);
  });
  for (const key of [...groups.keys()].sort()) {
    const group = groups.get(key)!;
    const tentative = new Map<number, UnitResult>();
    try {
      await w.tx.transaction(async (tx) => {
        const child = childScope(w, tx);
        await applyEntity(child.scope, event, locale, group, mode, results, tentative);
        await child.finish();
        child.commit();
      });
      for (const [i, r] of tentative) results[i] = r;
    } catch (err) {
      if (!(err instanceof ServiceError)) throw err;
      for (const p of group) {
        if (!results[p.i]) results[p.i] = { id: p.w.id, result: "failed", code: err.code };
      }
    }
  }
  return results;
}

async function applyEntity(
  w: WriteScope,
  event: EventInfo,
  locale: string,
  group: Pending[],
  mode: WriteMode,
  results: UnitResult[],
  tentative: Map<number, UnitResult>,
) {
  const S = event.defaultLocale;
  const first = group[0]!.addr;
  const def = defOfType(first.entityType)!;
  const [rec] = await readEntities(w.tx, def, event.id, {
    ids: [first.entityId],
    limit: 1,
    lock: true,
  });
  const done = (p: Pending, r: Omit<UnitResult, "id">) => (results[p.i] = { id: p.w.id, ...r });
  if (!rec) {
    for (const p of group) done(p, { result: "failed", code: "unit_not_found" });
    return;
  }
  const rows = await stateRows(w.tx, def.entityType, [rec.id], [S, locale]);
  const units = new Map<string, TranslationUnit>(
    entityUnits(rec, event, locale, rows, null).map((u) => [u.id, u]),
  );
  const values = valuesOf(rec);

  // Check each unit, then group the ones to write by field.
  const byField = new Map<
    string,
    { spec: FieldSpec; items: { p: Pending; text: string | null }[] }
  >();
  for (const p of group) {
    const unit = units.get(p.w.id);
    const spec = rec.specs.find((s) => s.field === p.addr.field);
    if (!unit || !spec) {
      done(p, { result: "failed", code: "unit_not_found" });
      continue;
    }
    if (
      (p.w.source !== undefined && p.w.source !== unit.source) ||
      (p.w.sourceHash !== undefined && p.w.sourceHash !== unit.sourceHash)
    ) {
      done(p, { result: "outdated", sourceHash: unit.sourceHash });
      continue;
    }
    const text = p.w.target;
    if (mode === "import" && (text === null || text === "")) {
      done(p, { result: "skipped" });
      continue;
    }
    if (text === null) {
      if (p.addr.index !== undefined) {
        done(p, { result: "failed", code: "invalid_value" });
        continue;
      }
    } else {
      const issue = textIssue(spec, text);
      if (issue) {
        done(p, { result: "failed", code: issue });
        continue;
      }
    }
    const entry = byField.get(spec.field) ?? { spec, items: [] };
    entry.items.push({ p, text });
    byField.set(spec.field, entry);
  }

  // Build the new value of each field.
  const nextValues: Record<string, unknown> = {};
  const unchanged: { field: string; items: Pending[]; confirmable: boolean }[] = [];
  for (const [field, { spec, items }] of byField) {
    const map = values[field] ?? {};
    const sv = map[S];
    const tv = map[locale];
    let next: unknown;
    if (spec.kind === "links" || spec.kind === "details") {
      const source = sv as Item[];
      const fieldUnitIds = [...units.values()].filter((u) => u.field === field).map((u) => u.id);
      const fits = Array.isArray(tv) && tv.length === source.length;
      if (!fits && !fieldUnitIds.every((id) => items.some((x) => x.p.w.id === id))) {
        for (const x of items) done(x.p, { result: "failed", code: "list_incomplete" });
        continue;
      }
      const list: Item[] = fits
        ? structuredClone(tv as unknown[]).map((x) => (isItem(x) ? x : {}))
        : source.map((item) => {
            const copy: Item = isItem(item) ? structuredClone(item) : {};
            for (const k of listKeys(spec.kind, copy)) delete copy[k];
            return copy;
          });
      for (const x of items) list[x.p.addr.index!]![x.p.addr.key!] = x.text;
      next = list;
    } else {
      next = items[0]!.text ?? undefined;
    }
    if (same(next, tv)) {
      const coversField = [...units.values()]
        .filter((u) => u.field === field)
        .every((u) => items.some((x) => x.p.w.id === u.id));
      const outdated = [...units.values()].some((u) => u.field === field && u.state === "outdated");
      unchanged.push({
        field,
        items: items.map((x) => x.p),
        confirmable: mode === "write" && coversField && outdated,
      });
      continue;
    }
    nextValues[field] = next;
    for (const x of items) tentative.set(x.p.i, { id: x.p.w.id, result: "written" });
  }

  if (Object.keys(nextValues).length) {
    const draft: Doc = structuredClone(rec.doc);
    const leaves = def.hooks?.leaves;
    const holder: Item =
      def.name === "collection-items" ? ((draft.data ??= {}) as Item) : (draft as Item);
    for (const [field, v] of Object.entries(nextValues)) {
      if (leaves) {
        // A leaf below the top level, written where its path says.
        leaves.set(draft, field, locale, v as string | undefined);
        continue;
      }
      const map = { ...values[field] };
      if (v === undefined) delete map[locale];
      else map[locale] = v;
      if (NESTED.has(def.name)) setActivityText(draft, field, map);
      else holder[field] = map;
    }
    await writeDoc(w, rec, draft, event);
  }
  for (const u of unchanged) {
    if (u.confirmable) {
      const map = values[u.field] ?? {};
      await confirm(w, rec, event, u.field, locale, map[S], map[locale]);
    }
    for (const p of u.items) {
      tentative.set(p.i, { id: p.w.id, result: u.confirmable ? "confirmed" : "unchanged" });
    }
  }
}
