/**
 * The translation services: the per-locale view, progress, bulk writes, XLIFF and CSV
 * export and import. Reads need `content:read`; writes and imports `translations:write`, through
 * `runWrite`, so they are audited and their values tracked like any other write.
 *
 * An import of up to `IMPORT_SYNC_MAX` units is applied at once and answered with its report. A
 * larger one is stored in translation_imports and applied by the `translations.import` batch job
 *, which the host enqueues (`hooks.enqueueImport`); its report is read with `getImport`.
 */
import type { Db, Tx } from "@openodeon/db";
import { uuid } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import type { z } from "zod";
import type { CallerContext } from "../access/context.ts";
import { ServiceError } from "../errors.ts";
import { pgArray } from "../resources/store.ts";
import { isoSql } from "../time.ts";
import { runRead, runWrite } from "../write/path.ts";
import { parseCsvImport, parseXliff, toCsv, toXliff, type ParsedImport } from "./exchange.ts";
import { allTerms } from "./glossary.ts";
import {
  commaList,
  exportQuerySchema,
  importQuerySchema,
  progressQuerySchema,
  unitQuerySchema,
  UNITS_LIMIT_DEFAULT,
  writeInputSchema,
  type importReportSchema,
  type importResultSchema,
  type importStatusSchema,
  type progressSchema,
  type unitPageSchema,
  type UnitResult,
  type writeResultSchema,
} from "./schemas.ts";
import type { UnitState } from "./units.ts";
import { applyUnits, inScope, type UnitWrite } from "./write.ts";
import {
  allUnits,
  checkFilter,
  checkTargetLocale,
  listUnits,
  loadEvent,
  progress,
  type EventInfo,
} from "./view.ts";

/** Imports of up to this many units are applied in the request. */
export const IMPORT_SYNC_MAX = 500;
/** Units the job applies per batch (one transaction each). */
export const IMPORT_BATCH = 200;
/** Units listed in a report (the counts cover all). */
const REPORT_UNITS_MAX = 10_000;

export type ImportReport = z.infer<typeof importReportSchema>;
export type ImportStatus = z.infer<typeof importStatusSchema>;

export interface TranslationHooks {
  /**
   * Enqueues the job that applies a stored import, in `tx` (withOrg of `orgId`). Returns the job
   * run's id.
   */
  enqueueImport?(tx: Tx, orgId: string, importId: string): Promise<string | null>;
}

export interface TranslationService {
  units(ctx: CallerContext, query: unknown): Promise<z.infer<typeof unitPageSchema>>;
  progress(ctx: CallerContext, query: unknown): Promise<z.infer<typeof progressSchema>>;
  write(ctx: CallerContext, input: unknown): Promise<z.infer<typeof writeResultSchema>>;
  export(
    ctx: CallerContext,
    query: unknown,
  ): Promise<{ body: string; contentType: string; filename: string }>;
  import(
    ctx: CallerContext,
    query: unknown,
    content: string,
  ): Promise<z.infer<typeof importResultSchema>>;
  getImport(ctx: CallerContext, id: string): Promise<ImportStatus>;
}

const invalid = (err: z.ZodError, code = "invalid_query") => {
  const path = err.issues[0]?.path ?? [];
  return new ServiceError(code, 400, path.length ? { field: path.join(".") } : {});
};

function parseWith<T extends z.ZodType>(schema: T, input: unknown, code?: string): z.output<T> {
  const r = schema.safeParse(input);
  if (!r.success) throw invalid(r.error, code);
  return r.data;
}

/** Adds results to a report. */
function addToReport(report: ImportReport, results: readonly UnitResult[]): ImportReport {
  const counts = { ...report.counts };
  const units = [...report.units];
  for (const r of results) {
    counts[r.result] = (counts[r.result] ?? 0) + 1;
    if (r.result !== "written" && r.result !== "unchanged" && units.length < REPORT_UNITS_MAX) {
      units.push(r);
    }
  }
  return { total: report.total + results.length, counts, units };
}

const emptyReport = (): ImportReport => ({ total: 0, counts: {}, units: [] });

/** The file must be of the event's source locale and the import's target locale. */
function checkFileLocales(parsed: ParsedImport, event: EventInfo, locale: string) {
  if (parsed.trgLang !== null && parsed.trgLang !== locale) {
    throw new ServiceError("locale_mismatch", 400, { field: "trgLang" });
  }
  if (parsed.srcLang !== null && parsed.srcLang !== event.defaultLocale) {
    throw new ServiceError("source_locale_mismatch", 400, { field: "srcLang" });
  }
}

type ImportRow = {
  id: string;
  event_id: string;
  locale: string;
  format: "xliff" | "csv";
  units: UnitWrite[];
  unit_count: number;
  report: ImportReport;
  job_run_id: string | null;
  created_by: string | null;
  source: "admin" | "api" | "mcp";
  scopes: string[] | null;
  created_at: string;
  finished_at: string | null;
  run_status: ImportStatus["status"] | null;
  run_error: string | null;
};

const IMPORT_COLUMNS = sql`i.id, i.event_id, i.locale, i.format, i.unit_count, i.report,
  i.job_run_id, i.created_by, i.source, i.scopes, ${isoSql("i.created_at")} AS created_at,
  ${isoSql("i.finished_at")} AS finished_at, r.status AS run_status, r.error AS run_error`;

function statusOf(r: ImportRow): ImportStatus {
  const report = { ...emptyReport(), ...r.report };
  return {
    id: r.id,
    eventId: r.event_id,
    locale: r.locale,
    format: r.format,
    status: r.run_status ?? (r.finished_at ? "succeeded" : "queued"),
    jobRunId: r.job_run_id,
    error: r.run_error,
    progress: { done: report.total, total: r.unit_count },
    report,
    createdAt: r.created_at,
    finishedAt: r.finished_at,
  };
}

async function readImport(tx: Tx, id: string, lock = false): Promise<ImportRow | undefined> {
  if (!uuid.safeParse(id).success) return undefined;
  const rows = (
    await tx.execute(sql`SELECT ${IMPORT_COLUMNS} ${lock ? sql`, i.units` : sql``}
      FROM translation_imports i LEFT JOIN job_runs r ON r.id = i.job_run_id
      WHERE i.id = ${id} ${lock ? sql`FOR UPDATE OF i` : sql``}`)
  ).rows as ImportRow[];
  return rows[0];
}

export function createTranslationService(db: Db, hooks: TranslationHooks = {}): TranslationService {
  return {
    async units(ctx, query) {
      const q = parseWith(unitQuerySchema, query);
      const filter = {
        states: commaList(q.state) as UnitState[] | undefined,
        entityTypes: commaList(q.entityType),
        entityId: q.entity,
      };
      checkFilter(filter);
      return runRead(db, ctx, async (tx) => {
        const event = await loadEvent(tx, q.event);
        checkTargetLocale(event, q.locale);
        return listUnits(
          tx,
          event,
          q.locale,
          filter,
          { cursor: q.cursor, limit: q.limit ?? UNITS_LIMIT_DEFAULT },
          await allTerms(tx),
        );
      });
    },

    async progress(ctx, query) {
      const q = parseWith(progressQuerySchema, query);
      return runRead(db, ctx, async (tx) => {
        const event = await loadEvent(tx, q.event);
        if (q.locale !== undefined) checkTargetLocale(event, q.locale);
        const locales =
          q.locale !== undefined
            ? [q.locale]
            : event.enabledLocales.filter((l) => l !== event.defaultLocale);
        return { sourceLocale: event.defaultLocale, locales: await progress(tx, event, locales) };
      });
    },

    async write(ctx, input) {
      const q = parseWith(writeInputSchema, input, "invalid_body");
      return runWrite(db, ctx, "translations:write", async (w) => {
        const event = await loadEvent(w.tx, q.event);
        checkTargetLocale(event, q.locale);
        return { results: await applyUnits(w, event, q.locale, q.units, "write") };
      });
    },

    async export(ctx, query) {
      const q = parseWith(exportQuerySchema, query);
      return runRead(db, ctx, async (tx) => {
        const event = await loadEvent(tx, q.event);
        checkTargetLocale(event, q.locale);
        const units = await allUnits(
          tx,
          event,
          q.locale,
          { states: q.scope === "todo" ? ["missing", "outdated"] : undefined },
          await allTerms(tx),
        );
        const name = `${event.id}.${q.locale}`;
        return q.format === "xliff"
          ? {
              body: toXliff(event.defaultLocale, q.locale, units),
              contentType: "application/xliff+xml; charset=utf-8",
              filename: `${name}.xlf`,
            }
          : {
              body: toCsv(units, { bom: q.bom === "true" }),
              contentType: "text/csv; charset=utf-8",
              filename: `${name}.csv`,
            };
      });
    },

    async import(ctx, query, content) {
      const q = parseWith(importQuerySchema, query);
      const parsed = q.format === "xliff" ? parseXliff(content) : parseCsvImport(content, q.locale);
      const ictx: CallerContext = { ...ctx, origin: "import" };
      if (parsed.units.length <= IMPORT_SYNC_MAX) {
        return runWrite(db, ictx, "translations:write", async (w) => {
          const event = await loadEvent(w.tx, q.event);
          checkTargetLocale(event, q.locale);
          checkFileLocales(parsed, event, q.locale);
          const results = await applyUnits(w, event, q.locale, parsed.units, "import");
          const report = addToReport(emptyReport(), results);
          w.audit({
            action: "translation.import",
            entityType: "event",
            entityId: event.id,
            summary: { locale: q.locale, format: q.format, counts: report.counts },
          });
          return { mode: "sync" as const, report };
        });
      }
      const enqueue = hooks.enqueueImport;
      if (!enqueue) throw new ServiceError("jobs_unavailable", 409);
      return runWrite(db, ictx, "translations:write", async (w) => {
        const event = await loadEvent(w.tx, q.event);
        checkTargetLocale(event, q.locale);
        checkFileLocales(parsed, event, q.locale);
        const units = parsed.units.map((u) => ({
          id: String(u.id),
          target: u.target,
          ...(u.source !== undefined ? { source: u.source } : {}),
          ...(u.error ? { error: u.error } : {}),
        }));
        const [row] = (
          await w.tx.execute(sql`
            INSERT INTO translation_imports (org_id, event_id, locale, format, units, unit_count,
              created_by, source, scopes)
            VALUES (${ctx.orgId}, ${event.id}, ${q.locale}, ${q.format},
              ${JSON.stringify(units)}::jsonb, ${units.length}, ${ctx.userId},
              ${ctx.source === "job" ? "api" : ctx.source},
              ${ctx.scopes ? pgArray(ctx.scopes) : null}::text[])
            RETURNING id`)
        ).rows as { id: string }[];
        const runId = await enqueue(w.tx, ctx.orgId, row!.id);
        await w.tx.execute(
          sql`UPDATE translation_imports SET job_run_id = ${runId} WHERE id = ${row!.id}`,
        );
        w.audit({
          action: "translation.import",
          entityType: "event",
          entityId: event.id,
          summary: { locale: q.locale, format: q.format, units: units.length, importId: row!.id },
        });
        return { mode: "job" as const, import: statusOf((await readImport(w.tx, row!.id))!) };
      });
    },

    async getImport(ctx, id) {
      return runRead(db, ctx, async (tx) => {
        const row = await readImport(tx, id);
        if (!row) throw new ServiceError("not_found", 404);
        return statusOf(row);
      });
    },
  };
}

/**
 * One batch of a stored import, for the `translations.import` job: applies the next units in
 * `tx` (the job's transaction, scoped to the organization) as the member who started the import,
 * with the role they hold now, and adds the results to the report. Returns how many units it
 * handled and whether the import is done; when done, the stored units are cleared.
 */
export async function runImportBatch(
  tx: Tx,
  orgId: string,
  importId: string,
  offset: number,
  size = IMPORT_BATCH,
): Promise<{ processed: number; done: boolean }> {
  const row = await readImport(tx, importId, true);
  if (!row) throw new ServiceError("not_found", 404);
  if (row.finished_at) return { processed: 0, done: true };
  const [member] = row.created_by
    ? ((
        await tx.execute(sql`SELECT role FROM members
          WHERE organization_id = ${orgId} AND user_id = ${row.created_by}`)
      ).rows as { role: string }[])
    : [];
  if (!member) throw new ServiceError("forbidden", 403, { permission: "translations:write" });
  const ctx: CallerContext = {
    orgId,
    userId: row.created_by,
    role: member.role,
    ...(row.scopes ? { scopes: row.scopes } : {}),
    source: row.source,
    origin: "import",
    requestId: `translations.import:${importId}`,
  };
  const slice = row.units.slice(offset, offset + size);
  const results = await inScope(tx, ctx, async (w) => {
    const event = await loadEvent(tx, row.event_id);
    checkTargetLocale(event, row.locale);
    return applyUnits(w, event, row.locale, slice, "import");
  });
  const report = addToReport({ ...emptyReport(), ...row.report }, results);
  const done = offset + slice.length >= row.unit_count;
  await tx.execute(sql`UPDATE translation_imports SET report = ${JSON.stringify(report)}::jsonb,
    updated_at = now()
    ${done ? sql`, units = '[]'::jsonb, finished_at = now()` : sql``}
    WHERE id = ${importId}`);
  return { processed: slice.length, done };
}
