/**
 * Runs rows of an import through the resource services, the same write path as the API:
 * permissions, references, audit entries and translation state all come from there. Each row runs
 * in its own savepoint of the caller's transaction, so a row that fails leaves nothing behind (not
 * even the places it created) and the next row carries on.
 *
 * The preview runs every row this way in a transaction it then rolls back; applying runs them in
 * batches that commit. Both go through `createRunner`, so the preview reports what applying does.
 */
import type { Db, Tx } from "@openodeon/db";
import { sql } from "drizzle-orm";
import type { CallerContext } from "../access/context.ts";
import { ServiceError } from "../errors.ts";
import { resourceDef } from "../resources/defs.ts";
import { createServices, type Services } from "../resources/index.ts";
import type { Resource } from "../resources/service.ts";
import { pgArray } from "../resources/store.ts";
import { convertRow, type RelationNeed, type RowError } from "./convert.ts";
import { NAMED_TARGETS, sourcesOf, targetFields, type ImportMapping } from "./mapping.ts";
import { cellText, type CellProblem, type Table, type TableRow } from "./table.ts";

export type RowOutcome = "create" | "update" | "unchanged" | "error";

export interface RowResult {
  row: number;
  result: RowOutcome;
  /** The item's id; absent for a preview's new items, whose ids are not kept. */
  id?: string;
  ref?: string;
  errors?: RowError[];
  warnings?: CellProblem[];
}

/** A related item a row created because no name matched (`create: true`). */
export interface RelatedItem {
  resource: string;
  name: string;
  kind?: string;
  id: string;
}

export interface ImportScope {
  id: string;
  eventId: string;
  editionId: string | null;
  kind: "csv" | "ics";
}

export interface EventInfo {
  /**
   * The zone local dates and times are read in: the edition's, or for an import into the event
   * the current edition's (`UTC` before the event has one).
   */
  timeZone: string;
  defaultLocale: string;
  enabledLocales: string[];
  dayStartsAt: string | null;
}

export async function loadEventInfo(
  tx: Tx,
  eventId: string,
  editionId: string | null,
): Promise<EventInfo> {
  const [r] = (
    await tx.execute(sql`
      SELECT e.default_locale, e.enabled_locales, ed.time_zone,
        ${editionId ? sql`ed.day_starts_at` : sql`NULL`} AS day_starts_at
      FROM events e
        LEFT JOIN editions ed
          ON ed.id = ${editionId ? sql`${editionId}::uuid` : sql`odeon_current_edition(e.id)`}
      WHERE e.id = ${eventId}`)
  ).rows as {
    time_zone: string | null;
    default_locale: string;
    enabled_locales: string[];
    day_starts_at: string | null;
  }[];
  if (!r) throw new ServiceError("event_not_found", 422);
  return {
    timeZone: r.time_zone ?? "UTC",
    defaultLocale: r.default_locale,
    enabledLocales: r.enabled_locales,
    dayStartsAt: r.day_starts_at,
  };
}

/** The `import_refs` source of an import: the mapping's, or one per event or edition and kind. */
export function refSource(scope: ImportScope, mapping: ImportMapping): string {
  if (!mapping.key) return `import:${scope.id}`;
  return mapping.source ?? `${scope.kind}:${scope.editionId ?? scope.eventId}`;
}

/** Rows whose key an earlier row of the file already has. */
export function duplicateKeys(table: Table, mapping: ImportMapping): Set<number> {
  const out = new Set<number>();
  if (!mapping.key) return out;
  const seen = new Set<string>();
  for (const r of table.rows) {
    const k = cellText(r.cells[mapping.key.column]);
    if (!k) continue;
    if (seen.has(k)) out.add(r.row);
    seen.add(k);
  }
  return out;
}

/** The entries that put an imported item of the event in the import's edition. */
interface EntrySpec {
  resource: string;
  field: string;
  column: string;
  /** The entry carries the participant's billing rank. */
  rank?: true;
}
const ENTRIES: Partial<Record<string, EntrySpec>> = {
  participants: {
    resource: "lineup-entries",
    field: "participantId",
    column: "participant_id",
    rank: true,
  },
  activities: { resource: "activity-entries", field: "activityId", column: "activity_id" },
  places: { resource: "place-entries", field: "placeId", column: "place_id" },
  partners: { resource: "partner-entries", field: "partnerId", column: "partner_id" },
};

const norm = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim();

/** Where named items of each kind live, and the SQL that finds one by name in any locale. */
function scopeOf(resource: string, scope: ImportScope): { column: string; id: string } | null {
  const def = resourceDef(resource);
  if (def.scope === "edition")
    return scope.editionId ? { column: "edition_id", id: scope.editionId } : null;
  return { column: "event_id", id: scope.eventId };
}

export interface RunnerOptions {
  tx: Tx;
  ctx: CallerContext;
  scope: ImportScope;
  event: EventInfo;
  mapping: ImportMapping;
  duplicates: Set<number>;
  /** Keep this many resulting documents, for the preview's sample. */
  samples?: number;
}

/** A row's result, with the related items it created (none when it failed: they rolled back). */
export interface RowRun extends RowResult {
  made: RelatedItem[];
}

export interface Runner {
  runRow(row: TableRow): Promise<RowRun>;
  readonly related: RelatedItem[];
  readonly samples: Resource[];
}

class RowFailure extends Error {
  readonly errors: RowError[];
  constructor(errors: RowError[]) {
    super("row_failed");
    this.errors = errors;
  }
}

export function createRunner(o: RunnerOptions): Runner {
  const { tx, ctx, scope, event, mapping } = o;
  const target = mapping.target;
  const def = resourceDef(target);
  const source = refSource(scope, mapping);
  const fields = targetFields(target);
  const localized = new Set(
    fields
      .filter(
        (f) =>
          f.field.type === "links" ||
          f.field.type === "details" ||
          (f.field.type === "text" && f.field.translatable),
      )
      .map((f) => f.name),
  );
  /** Name lookups and items created, kept once their row commits. */
  const names = new Map<string, string>();
  const related: RelatedItem[] = [];
  const samples: Resource[] = [];

  /** The column a field's value came from, for errors the services report by field. */
  const columnOf = (field: string | undefined): string | undefined => {
    if (!field) return undefined;
    const top = field.split(".")[0]!;
    return sourcesOf(mapping.fields[top]).find((s) => s.column !== undefined)?.column;
  };

  async function lookup(
    services: Services,
    sp: Tx,
    need: RelationNeed,
    value: string,
    pending: Map<string, string>,
    made: RelatedItem[],
  ): Promise<string> {
    const resource = NAMED_TARGETS[need.target]!;
    const name = norm(value);
    const key = `${resource}\u0000${need.kind ?? ""}\u0000${name.toLowerCase()}`;
    const hit = pending.get(key) ?? names.get(key);
    if (hit) return hit;
    const where = scopeOf(resource, scope);
    if (!where)
      throw new RowFailure([{ code: "edition_required", field: need.field, column: need.column }]);
    const table = sql.raw(resourceDef(resource).tableName);
    const rows = (
      await sp.execute(sql`
        SELECT id FROM ${table} t
        WHERE t.${sql.raw(where.column)} = ${where.id} AND t.deleted_at IS NULL
          ${resource === "tags" ? sql`AND t.kind = ${need.kind ?? ""}` : sql``}
          AND EXISTS (SELECT 1 FROM jsonb_each_text(t.name) n
            WHERE lower(regexp_replace(btrim(n.value), '\\s+', ' ', 'g')) = lower(${name}))
        ORDER BY t.id LIMIT 2`)
    ).rows as { id: string }[];
    if (rows.length > 1) {
      throw new RowFailure([
        { code: "ambiguous_reference", field: need.field, column: need.column },
      ]);
    }
    let id = rows[0]?.id;
    if (!id) {
      if (!need.create) {
        throw new RowFailure([
          { code: "reference_not_found", field: need.field, column: need.column },
        ]);
      }
      const input: Record<string, unknown> = { name: { [need.locale]: name } };
      if (resourceDef(resource).parent?.field === "editionId") input.editionId = scope.editionId;
      else input.eventId = scope.eventId;
      if (resource === "activity-types") input.namePlural = { [need.locale]: name };
      if (resource === "places") input.kind = need.kind ?? "venue";
      if (resource === "participants") input.kind = need.kind ?? "person";
      if (resource === "tags") input.kind = need.kind;
      if (resourceDef(resource).hasStatus) input.status = mapping.status;
      try {
        id = (await services.resource(resource).create(ctx, input)).id as string;
      } catch (err) {
        if (err instanceof ServiceError) {
          throw new RowFailure([{ code: err.code, field: need.field, column: need.column }]);
        }
        throw err;
      }
      made.push({ resource, name, ...(need.kind ? { kind: need.kind } : {}), id });
    }
    pending.set(key, id);
    return id;
  }

  /**
   * The activity an earlier import recorded `key` for: a live activity of the event, in the
   * source the need names, else in any source.
   */
  async function lookupKey(sp: Tx, need: RelationNeed, key: string): Promise<string> {
    const rows = (
      await sp.execute(sql`
        SELECT DISTINCT r.entity_id AS id FROM import_refs r
        JOIN activities a ON a.id = r.entity_id
        WHERE r.entity_type = 'activity' AND r.external_id = ${key}
          ${need.source ? sql`AND r.source = ${need.source}` : sql``}
          AND a.event_id = ${scope.eventId} AND a.deleted_at IS NULL
        LIMIT 2`)
    ).rows as { id: string }[];
    if (rows.length > 1) {
      throw new RowFailure([
        { code: "ambiguous_reference", field: need.field, column: need.column },
      ]);
    }
    if (!rows[0]) {
      throw new RowFailure([
        { code: "reference_not_found", field: need.field, column: need.column },
      ]);
    }
    return rows[0].id;
  }

  /** Tag ids an update keeps: those of groups the row does not set. */
  async function keptTags(sp: Tx, existing: string[], set: string[], kinds: Set<string>) {
    if (!existing.length) return [];
    const rows = (
      await sp.execute(sql`
        SELECT id, kind FROM tags WHERE id = ANY(${pgArray([...existing, ...set])}::uuid[])`)
    ).rows as { id: string; kind: string }[];
    const kindOf = new Map(rows.map((r) => [r.id, r.kind]));
    for (const id of set) if (kindOf.has(id)) kinds.add(kindOf.get(id)!);
    return existing.filter((id) => !kinds.has(kindOf.get(id) ?? "") && !set.includes(id));
  }

  async function runRow(row: TableRow): Promise<RowRun> {
    const conv = convertRow(mapping, row, event);
    const ref = conv.ref ?? `row:${row.row}`;
    const base = {
      row: row.row,
      ...(mapping.key && conv.ref ? { ref } : {}),
      ...(row.warnings?.length ? { warnings: row.warnings } : {}),
    };
    if (o.duplicates.has(row.row))
      conv.errors.push({ code: "duplicate_key", column: mapping.key?.column });
    if (conv.errors.length) return { ...base, result: "error", errors: conv.errors, made: [] };
    const pending = new Map<string, string>();
    const made: RelatedItem[] = [];
    try {
      const out = await tx.transaction(async (sp) => {
        const services = createServices({ db: sp as unknown as Db });
        const values: Record<string, unknown> = { ...conv.values };
        const tagSets: { ids: string[]; kinds: Set<string> } = { ids: [], kinds: new Set() };
        for (const need of conv.relations) {
          const ids: string[] = [];
          for (const v of need.values) {
            ids.push(
              need.match === "id"
                ? v
                : need.match === "key"
                  ? await lookupKey(sp, need, v)
                  : await lookup(services, sp, need, v, pending, made),
            );
          }
          if (need.target === "tag") {
            for (const id of ids) if (!tagSets.ids.includes(id)) tagSets.ids.push(id);
            if (need.kind) tagSets.kinds.add(need.kind);
          } else if (need.item) {
            // Each source adds its participants to the list, with its billing or role.
            const { field, option, value } = need.item;
            const list = (values[need.field] as Record<string, string>[] | undefined) ?? [];
            const value_ = value ?? (option === "billing" ? "headliner" : undefined);
            for (const id of new Set(ids)) {
              const same = (o: Record<string, string>) =>
                o[field] === id && (option === "billing" || o[option] === value_);
              if (!list.some(same))
                list.push({ [field]: id, ...(value_ ? { [option]: value_ } : {}) });
            }
            values[need.field] = list;
          } else values[need.field] = need.many ? [...new Set(ids)] : ids[0];
        }
        const service = services.resource(target);
        const [found] = (
          await sp.execute(sql`
            SELECT entity_id FROM import_refs WHERE source = ${source}
              AND entity_type = ${def.entityType} AND external_id = ${ref}`)
        ).rows as { entity_id: string }[];
        let existing: Resource | null = null;
        if (found) {
          existing = await service.get(ctx, found.entity_id).catch((err: unknown) => {
            if (err instanceof ServiceError && err.code === "not_found") return null;
            throw err;
          });
        }
        const owner = def.parent?.kind === "edition" ? scope.editionId : scope.eventId;
        if (existing && def.parent && existing[def.parent.field] !== owner) {
          // The key names an item of another event or edition (a `source` shared between them).
          throw new RowFailure([{ code: "ref_other_scope", column: mapping.key?.column }]);
        }
        if (tagSets.ids.length) {
          const old = (existing?.tagIds as string[] | undefined) ?? [];
          const kept = existing ? await keptTags(sp, old, tagSets.ids, tagSets.kinds) : [];
          values.tagIds = [...kept, ...tagSets.ids];
        }
        const item: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(values)) {
          const prev = existing?.[k];
          item[k] =
            localized.has(k) && prev && typeof prev === "object"
              ? { ...(prev as object), ...(v as object) }
              : v;
        }
        if (target === "sessions" && existing) {
          if (item.startsAt !== undefined && existing.day !== undefined) item.day = null;
          if (item.day !== undefined && existing.startsAt !== undefined) {
            item.startsAt = null;
            item.endsAt = null;
          }
        }
        if (!existing) {
          if (def.parent) item[def.parent.field] = owner;
          if (def.hasStatus) item.status = mapping.status;
        }
        const r = await service.bulkUpsert(ctx, { source, items: [{ ref, ...item }] });
        const done = r.items[0]!;
        let result: RowOutcome =
          done.result === "created" ? "create" : done.result === "updated" ? "update" : "unchanged";
        const entries = ENTRIES[target];
        if (entries && scope.editionId) {
          // Not a related item (`made`): the row stands for the item's entry in the edition, and
          // the preview does not list entries either.
          const wrote = await entry(services, sp, entries, done.id, conv.rank);
          if (wrote && result === "unchanged") result = "update";
        }
        if (samples.length < (o.samples ?? 0) && result !== "unchanged") {
          samples.push(await service.get(ctx, done.id));
        }
        return { id: done.id, result };
      });
      for (const [k, v] of pending) names.set(k, v);
      related.push(...made);
      return { ...base, id: out.id, result: out.result, made };
    } catch (err) {
      if (err instanceof RowFailure) {
        return { ...base, result: "error", errors: err.errors, made: [] };
      }
      if (err instanceof ServiceError) {
        const field = typeof err.details.field === "string" ? err.details.field : undefined;
        const column = columnOf(field);
        return {
          ...base,
          result: "error",
          errors: [{ code: err.code, ...(field ? { field } : {}), ...(column ? { column } : {}) }],
          made: [],
        };
      }
      throw err;
    }
  }

  /**
   * Puts the item in the import's edition (a participant on its lineup, an activity in its list), or updates a
   * participant's rank there. True if it wrote.
   */
  async function entry(
    services: Services,
    sp: Tx,
    spec: EntrySpec,
    itemId: string,
    rank: number | undefined,
  ) {
    const table = sql.raw(resourceDef(spec.resource).tableName);
    const [found] = (
      await sp.execute(sql`
        SELECT id, ${spec.rank ? sql`rank` : sql`NULL::integer AS rank`} FROM ${table}
        WHERE edition_id = ${scope.editionId} AND ${sql.raw(spec.column)} = ${itemId}
          AND deleted_at IS NULL`)
    ).rows as { id: string; rank: number | null }[];
    const service = services.resource(spec.resource);
    const set = spec.rank && rank !== undefined ? { rank } : null;
    if (!found) {
      await service.create(ctx, {
        editionId: scope.editionId,
        [spec.field]: itemId,
        status: mapping.status,
        ...set,
      });
      return true;
    }
    if (set && found.rank !== set.rank) {
      await service.update(ctx, found.id, set);
      return true;
    }
    return false;
  }

  return { runRow, related, samples };
}
