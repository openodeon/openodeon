/**
 * CSV and ICS imports: upload and inspect, map, preview, apply.
 *
 * - `create` stores the file (or takes one already uploaded), reads it, and records an `imports`
 *   row in status `uploaded` with a suggested mapping.
 * - `updateMapping` replaces the mapping; the import goes back to `uploaded`.
 * - `preview` runs every row through the services in a transaction it rolls back, and stores the
 *   outcome on the row: status `previewed`.
 * - `apply` starts the resumable batch job (`import.apply`), which runs the same rows in batches
 *   that commit: status `applying`, then `applied`. A failed job shows as `failed`; applying again
 *   resumes it. Each batch records what its rows did in `import_items`.
 * - `listItems` pages through those records: the item each row created, updated or left alone,
 *   the rows that failed, and the related items rows created.
 *
 * Every operation needs `import:run`. Previewing and applying write content as the caller (the job
 * as the user who applied), so they also need what each write needs: `content:write`, and
 * `content:publish` when the mapping publishes.
 */
import { withOrg, type Db, type Tx } from "@openodeon/db";
import { canonicalJson, uuid } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import type { CallerContext } from "../access/context.ts";
import { can, requirePermission } from "../access/permissions.ts";
import { ServiceError } from "../errors.ts";
import { assertStorageRoom } from "../limits/index.ts";
import { summarizeValue } from "../write/summary.ts";
import { auditIn, runRead, runWrite } from "../write/path.ts";
import { valueHash } from "../write/hash.ts";
import { isoSql } from "../time.ts";
import { readCsv } from "./csv.ts";
import { readIcs } from "./ics.ts";
import {
  importMappingSchema,
  mappingProblems,
  type ImportMapping,
  type ImportTarget,
  type MappingProblem,
} from "./mapping.ts";
import {
  createRunner,
  duplicateKeys,
  loadEventInfo,
  type EventInfo,
  type ImportScope,
  type RelatedItem,
  type RowResult,
} from "./run.ts";
import { listItemsIn, recordItems, rowRecords } from "./items.ts";
import {
  importItemsQuerySchema,
  type ImportCreate,
  type ImportItemPage,
  type ImportItemsQuery,
  type ImportPreview,
  type ImportResource,
} from "./schemas.ts";
import { columnInfo, suggestMapping } from "./suggest.ts";
import type { Table } from "./table.ts";

/** Where file bytes live: the server's storage driver. */
export interface ImportFiles {
  /** Null when the object does not exist. */
  read(key: string): Promise<Uint8Array | null>;
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface ImportLimits {
  /** Largest file an import reads. */
  maxBytes: number;
  /**
   * Most data rows (or VEVENTs) in one file. It also bounds the preview, which runs inside the
   * request and holds one connection and one transaction for the whole file.
   */
  maxRows: number;
}

export const IMPORT_LIMITS_DEFAULT: ImportLimits = { maxBytes: 10 * 1024 * 1024, maxRows: 5000 };

/** Rows of an import applied per batch (one transaction each). */
export const IMPORT_BATCH_SIZE = 100;
/** Row results a stored preview keeps. */
export const PREVIEW_ROWS_MAX = 5000;
const PREVIEW_SAMPLES = 5;
const PREVIEW_RELATED_ITEMS = 50;

export interface ImportDeps {
  db: Db;
  files: ImportFiles;
  limits?: ImportLimits;
  /**
   * Enqueues the job that applies the import, inside `tx` (withOrg of the caller's organization).
   * Returns its job run's id. Starting it again for the same import resumes the same run.
   */
  enqueueApply?(
    tx: Tx,
    a: { orgId: string; importId: string; userId: string | null },
  ): Promise<string>;
}

type ImportRow = {
  id: string;
  org_id: string;
  event_id: string;
  edition_id: string | null;
  kind: "csv" | "ics";
  file_id: string;
  mapping: Record<string, unknown>;
  status: ImportResource["status"];
  preview: ImportPreview | null;
  counts: Record<string, number>;
  job_run_id: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
  file_key: string;
  file_size: string;
  file_sha256: string;
  run_status: "queued" | "running" | "succeeded" | "failed" | null;
  run_done: number | null;
  run_total: number | null;
  run_error: string | null;
};

const SELECT = sql`
  SELECT i.id, i.org_id, i.event_id, i.edition_id, i.kind, i.file_id, i.mapping, i.status, i.preview,
    i.counts, i.job_run_id, i.created_by,
    ${isoSql("i.created_at")} AS created_at, ${isoSql("i.updated_at")} AS updated_at,
    ${isoSql("i.finished_at")} AS finished_at,
    f.key AS file_key, f.size AS file_size, f.sha256 AS file_sha256,
    r.status AS run_status, r.done AS run_done, r.total AS run_total, r.error AS run_error
  FROM imports i JOIN files f ON f.id = i.file_id
  LEFT JOIN job_runs r ON r.id = i.job_run_id`;

async function loadRow(tx: Tx, id: string, lock = false): Promise<ImportRow> {
  if (!uuid.safeParse(id).success) throw new ServiceError("not_found", 404);
  const [row] = (
    await tx.execute(sql`${SELECT} WHERE i.id = ${id} ${lock ? sql`FOR UPDATE OF i` : sql``}`)
  ).rows as ImportRow[];
  if (!row) throw new ServiceError("not_found", 404);
  return row;
}

const scopeOf = (r: ImportRow): ImportScope => ({
  id: r.id,
  eventId: r.event_id,
  editionId: r.edition_id,
  kind: r.kind,
});

/** The stored mapping, or the error code when it does not parse. */
function mappingOf(r: ImportRow): ImportMapping {
  const m = importMappingSchema.safeParse(r.mapping);
  if (!m.success) throw new ServiceError("mapping_invalid", 409);
  return m.data;
}

/** A failed job shows its import as failed; applying again resumes it. */
function statusOf(r: ImportRow): ImportResource["status"] {
  return r.status === "applying" && r.run_status === "failed" ? "failed" : r.status;
}

/** Parsed files by content, so a preview, a get and each batch of a job do not parse them again. */
const tables = new Map<string, Table>();
const TABLES_KEPT = 4;

export async function readTable(
  files: ImportFiles,
  file: { key: string; sha256: string },
  kind: "csv" | "ics",
  maxRows: number,
): Promise<Table> {
  const id = `${file.sha256}:${kind}:${maxRows}`;
  const hit = tables.get(id);
  if (hit) return hit;
  const bytes = await files.read(file.key);
  if (!bytes) throw new ServiceError("file_missing", 409);
  const table = parse(bytes, kind, maxRows);
  tables.set(id, table);
  if (tables.size > TABLES_KEPT) tables.delete(tables.keys().next().value!);
  return table;
}

function parse(bytes: Uint8Array, kind: "csv" | "ics", maxRows: number): Table {
  return kind === "ics" ? readIcs(bytes, { maxRows }) : readCsv(bytes, { maxRows });
}

/** `ics` for a calendar (by content type or a `BEGIN:VCALENDAR` start), `csv` otherwise. */
function kindOf(bytes: Uint8Array, contentType: string | null): "csv" | "ics" {
  if (contentType === "text/calendar") return "ics";
  const head = new TextDecoder().decode(bytes.subarray(0, 64)).replace(/^﻿/, "").trimStart();
  return /^BEGIN:VCALENDAR/i.test(head) ? "ics" : "csv";
}

function resourceOf(
  r: ImportRow,
  extra: {
    problems: MappingProblem[];
    table?: Table;
    suggested?: ImportMapping;
    list?: boolean;
  },
): ImportResource {
  const status = statusOf(r);
  return {
    id: r.id,
    eventId: r.event_id,
    editionId: r.edition_id,
    kind: r.kind,
    fileId: r.file_id,
    status,
    mapping: r.mapping as ImportMapping,
    mappingProblems: extra.problems,
    ...(extra.table
      ? {
          inspection: {
            rows: extra.table.rows.length,
            columns: columnInfo(extra.table),
            ...(extra.table.dialect ? { dialect: extra.table.dialect } : {}),
          },
        }
      : {}),
    ...(extra.suggested ? { suggestedMapping: extra.suggested } : {}),
    preview: extra.list ? null : r.preview,
    counts: r.counts,
    job: r.job_run_id
      ? {
          id: r.job_run_id,
          status: r.run_status ?? "queued",
          done: Number(r.run_done ?? 0),
          total: r.run_total === null ? null : Number(r.run_total),
          error: r.run_error,
        }
      : null,
    error: status === "failed" ? (r.run_error ?? "internal") : null,
    createdBy: r.created_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    finishedAt: r.finished_at,
  };
}

/** The caller's context for the writes of an import: translation values come from `import`. */
const asImport = (ctx: CallerContext): CallerContext => ({ ...ctx, origin: "import" });

/** What applying a mapping needs on top of `import:run`. */
function requireWrites(ctx: CallerContext, mapping: ImportMapping) {
  requirePermission(ctx, "content:write");
  if (mapping.status === "published") requirePermission(ctx, "content:publish");
}

function decodeCursor(cursor: string): [string, string] {
  try {
    const v = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as unknown;
    if (
      Array.isArray(v) &&
      v.length === 2 &&
      typeof v[0] === "string" &&
      uuid.safeParse(v[1]).success
    ) {
      return v as [string, string];
    }
  } catch {
    // fall through
  }
  throw new ServiceError("invalid_cursor", 400);
}

export interface ImportService {
  create(ctx: CallerContext, input: ImportCreate): Promise<ImportResource>;
  get(ctx: CallerContext, id: string, opts?: { suggest?: ImportTarget }): Promise<ImportResource>;
  list(
    ctx: CallerContext,
    query?: { event?: string; cursor?: string; limit?: number },
  ): Promise<{ items: ImportResource[]; nextCursor: string | null }>;
  updateMapping(ctx: CallerContext, id: string, mapping: unknown): Promise<ImportResource>;
  preview(ctx: CallerContext, id: string): Promise<ImportResource>;
  apply(ctx: CallerContext, id: string): Promise<ImportResource>;
  /** What applying did, row by row, in row order. */
  listItems(ctx: CallerContext, id: string, query?: ImportItemsQuery): Promise<ImportItemPage>;
}

class Rollback<T> extends Error {
  readonly value: T;
  constructor(value: T) {
    super("rollback");
    this.value = value;
  }
}

export function createImportService(deps: ImportDeps): ImportService {
  const { db, files } = deps;
  const limits = deps.limits ?? IMPORT_LIMITS_DEFAULT;

  async function context(tx: Tx, r: ImportRow) {
    const [table, event] = await Promise.all([
      readTable(files, { key: r.file_key, sha256: r.file_sha256 }, r.kind, limits.maxRows),
      loadEventInfo(tx, r.event_id, r.edition_id),
    ]);
    return { table, event };
  }

  const problemsOf = (mapping: ImportMapping, table: Table, event: EventInfo, r: ImportRow) =>
    mappingProblems(mapping, {
      columns: table.columns,
      enabledLocales: event.enabledLocales,
      hasEdition: r.edition_id !== null,
    });

  async function full(tx: Tx, r: ImportRow, suggest?: ImportTarget): Promise<ImportResource> {
    const { table, event } = await context(tx, r);
    const m = importMappingSchema.safeParse(r.mapping);
    const problems = m.success
      ? problemsOf(m.data, table, event, r)
      : [{ code: "mapping_invalid" }];
    return resourceOf(r, {
      problems,
      table,
      ...(suggest ? { suggested: suggestMapping(suggest, table, event) } : {}),
    });
  }

  async function readInput(ctx: CallerContext, input: ImportCreate) {
    if (input.content !== undefined) {
      const bytes = new TextEncoder().encode(input.content);
      if (bytes.byteLength > limits.maxBytes) {
        throw new ServiceError("file_too_large", 422, { max: limits.maxBytes });
      }
      return { bytes, fileId: null, contentType: null };
    }
    const [file] = await runRead(
      db,
      ctx,
      async (tx) =>
        (
          await tx.execute(
            sql`SELECT id, key, size, content_type FROM files WHERE id = ${input.fileId!}`,
          )
        ).rows as { id: string; key: string; size: string; content_type: string }[],
      "import:run",
    );
    if (!file) throw new ServiceError("reference_not_found", 422, { field: "fileId" });
    if (Number(file.size) > limits.maxBytes) {
      throw new ServiceError("file_too_large", 422, { max: limits.maxBytes });
    }
    const bytes = await files.read(file.key);
    if (!bytes) throw new ServiceError("file_missing", 409);
    return { bytes, fileId: file.id, contentType: file.content_type };
  }

  return {
    async create(ctx, input) {
      requirePermission(ctx, "import:run");
      if (!uuid.safeParse(input.event).success) {
        throw new ServiceError("event_not_found", 422, { field: "event" });
      }
      const { bytes, fileId: existing, contentType } = await readInput(ctx, input);
      const kind = input.kind ?? kindOf(bytes, contentType);
      const table = parse(bytes, kind, limits.maxRows);
      let fileId = existing;
      let stored: string | null = null;
      if (!fileId) {
        // Checked before the bytes are stored, and again, under the limit's lock, with the record.
        await withOrg(db, ctx.orgId, (tx) => assertStorageRoom(tx, ctx.orgId, bytes.byteLength));
        fileId = crypto.randomUUID();
        stored = `${ctx.orgId}/${fileId}`;
        await files.put(stored, bytes, kind === "ics" ? "text/calendar" : "text/csv");
      }
      try {
        return await runWrite(db, ctx, "import:run", async (w) => {
          const [ev] = (
            await w.tx.execute(sql`
              SELECT e.id, ed.id AS edition_id FROM events e
              LEFT JOIN editions ed ON ed.id = ${input.editionId ?? null}::uuid
                AND ed.event_id = e.id AND ed.deleted_at IS NULL
              WHERE e.id = ${input.event} AND e.deleted_at IS NULL`)
          ).rows as { id: string; edition_id: string | null }[];
          if (!ev) throw new ServiceError("event_not_found", 422, { field: "event" });
          if (input.editionId && !ev.edition_id) {
            throw new ServiceError("edition_not_found", 422, { field: "editionId" });
          }
          const event = await loadEventInfo(w.tx, input.event, input.editionId ?? null);
          if (stored) {
            await assertStorageRoom(w.tx, ctx.orgId, bytes.byteLength);
            const sha = await crypto.subtle.digest("SHA-256", bytes);
            await w.tx.execute(sql`
              INSERT INTO files (id, org_id, key, content_type, size, sha256, created_by)
              VALUES (${fileId}, ${ctx.orgId}, ${stored}, ${kind === "ics" ? "text/calendar" : "text/csv"},
                ${bytes.byteLength}, ${Buffer.from(sha).toString("hex")}, ${ctx.userId})`);
          }
          const mapping = suggestMapping(input.target ?? "sessions", table, event);
          const id = crypto.randomUUID();
          await w.tx.execute(sql`
            INSERT INTO imports (id, org_id, event_id, edition_id, kind, file_id, mapping, created_by)
            VALUES (${id}, ${ctx.orgId}, ${input.event}, ${input.editionId ?? null}, ${kind},
              ${fileId}, ${JSON.stringify(mapping)}::jsonb, ${ctx.userId})`);
          w.audit({
            action: "import.create",
            entityType: "import",
            entityId: id,
            summary: { kind, fileId, rows: table.rows.length, target: mapping.target },
          });
          return full(w.tx, await loadRow(w.tx, id));
        });
      } catch (err) {
        if (stored) await files.delete(stored).catch(() => {});
        throw err;
      }
    },

    get(ctx, id, opts = {}) {
      return runRead(
        db,
        ctx,
        async (tx) => full(tx, await loadRow(tx, id), opts.suggest),
        "import:run",
      );
    },

    async list(ctx, query = {}) {
      const limit = query.limit ?? 100;
      const where = [sql`TRUE`];
      if (query.event !== undefined) {
        if (!uuid.safeParse(query.event).success) return { items: [], nextCursor: null };
        where.push(sql`i.event_id = ${query.event}`);
      }
      if (query.cursor !== undefined) {
        const [at, id] = decodeCursor(query.cursor);
        where.push(sql`(i.created_at, i.id) < (${at}::timestamptz, ${id}::uuid)`);
      }
      return runRead(
        db,
        ctx,
        async (tx) => {
          const rows = (
            await tx.execute(sql`${SELECT} WHERE ${sql.join(where, sql` AND `)}
              ORDER BY i.created_at DESC, i.id DESC LIMIT ${limit + 1}`)
          ).rows as ImportRow[];
          const page = rows.slice(0, limit);
          const last = page.at(-1);
          return {
            items: page.map((r) => resourceOf(r, { problems: [], list: true })),
            nextCursor:
              rows.length > limit && last
                ? Buffer.from(JSON.stringify([last.created_at, last.id])).toString("base64url")
                : null,
          };
        },
        "import:run",
      );
    },

    async updateMapping(ctx, id, input) {
      const parsed = importMappingSchema.safeParse(input);
      if (!parsed.success) {
        const path = parsed.error.issues[0]?.path ?? [];
        throw new ServiceError(
          "invalid_body",
          400,
          path.length ? { field: path.map(String).join(".") } : {},
        );
      }
      return runWrite(db, ctx, "import:run", async (w) => {
        const r = await loadRow(w.tx, id, true);
        // A run that resumes with another mapping would apply two different imports as one.
        if (r.status === "applying" || r.status === "applied") {
          throw new ServiceError("import_locked", 409);
        }
        await w.tx.execute(sql`
          UPDATE imports SET mapping = ${JSON.stringify(parsed.data)}::jsonb, status = 'uploaded',
            preview = NULL, updated_at = now()
          WHERE id = ${id}`);
        w.audit({
          action: "import.update_mapping",
          entityType: "import",
          entityId: id,
          summary: { target: parsed.data.target, fields: Object.keys(parsed.data.fields).length },
        });
        return full(w.tx, await loadRow(w.tx, id));
      });
    },

    async preview(ctx, id) {
      requirePermission(ctx, "import:run");
      const caller = asImport(ctx);
      // The dry run: every row, through the services, in a transaction rolled back at the end.
      type Dry = { row: ImportRow; mapping: ImportMapping; preview: ImportPreview };
      const dry = await runRead<Dry>(
        db,
        ctx,
        async (tx) => {
          const r = await loadRow(tx, id);
          if (r.status === "applying" || r.status === "applied") {
            throw new ServiceError("import_locked", 409);
          }
          const m = mappingOf(r);
          requireWrites(ctx, m);
          const { table, event } = await context(tx, r);
          const problems = problemsOf(m, table, event, r);
          if (problems.length) {
            const p = problems[0]!;
            throw new ServiceError("mapping_invalid", 409, {
              problem: p.code,
              ...(p.field ? { field: p.field } : {}),
            });
          }
          // Thrown, so the transaction rolls back with everything the rows wrote.
          throw new Rollback<Dry>({
            row: r,
            mapping: m,
            preview: await dryRun(tx, caller, r, m, table, event),
          });
        },
        "import:run",
      ).catch((err: unknown) => {
        if (err instanceof Rollback) return err.value as Dry;
        throw err;
      });
      const { row, mapping, preview } = dry;
      return runWrite(db, ctx, "import:run", async (w) => {
        const cur = await loadRow(w.tx, id, true);
        if (
          valueHash(cur.mapping) !== valueHash(row.mapping) ||
          cur.status === "applying" ||
          cur.status === "applied"
        ) {
          throw new ServiceError("mapping_changed", 409);
        }
        await w.tx.execute(sql`
          UPDATE imports SET preview = ${JSON.stringify(preview)}::jsonb, status = 'previewed',
            updated_at = now()
          WHERE id = ${id}`);
        w.audit({
          action: "import.preview",
          entityType: "import",
          entityId: id,
          summary: { target: mapping.target, totals: preview.totals },
        });
        return full(w.tx, await loadRow(w.tx, id));
      });
    },

    async apply(ctx, id) {
      requirePermission(ctx, "import:run");
      if (!deps.enqueueApply) throw new ServiceError("jobs_unavailable", 409);
      return runWrite(db, ctx, "import:run", async (w) => {
        const r = await loadRow(w.tx, id, true);
        const status = statusOf(r);
        if (status === "applied" || status === "applying") return full(w.tx, r);
        if (status !== "previewed" && status !== "failed") {
          throw new ServiceError("preview_required", 409);
        }
        const mapping = mappingOf(r);
        requireWrites(ctx, mapping);
        if (!r.preview || r.preview.mappingHash !== valueHash(mapping)) {
          throw new ServiceError("preview_required", 409);
        }
        const runId = await deps.enqueueApply!(w.tx, {
          orgId: ctx.orgId,
          importId: id,
          userId: ctx.userId,
        });
        await w.tx.execute(sql`
          UPDATE imports SET status = 'applying', job_run_id = ${runId}, updated_at = now()
          WHERE id = ${id}`);
        w.audit({
          action: "import.apply",
          entityType: "import",
          entityId: id,
          summary: { target: mapping.target, jobRunId: runId },
        });
        return full(w.tx, await loadRow(w.tx, id));
      });
    },

    async listItems(ctx, id, query = {}) {
      const parsed = importItemsQuerySchema.safeParse(query);
      if (!parsed.success) {
        const field = parsed.error.issues[0]?.path.map(String).join(".");
        throw new ServiceError("invalid_query", 400, field ? { field } : {});
      }
      return runRead(
        db,
        ctx,
        async (tx) => {
          const r = await loadRow(tx, id);
          const event = await loadEventInfo(tx, r.event_id, r.edition_id);
          return listItemsIn(tx, {
            orgId: ctx.orgId,
            importId: r.id,
            defaultLocale: event.defaultLocale,
            query: parsed.data,
          });
        },
        "import:run",
      );
    },
  };
}

/** Runs every row in `tx` and sums up what happened. The caller rolls `tx` back. */
async function dryRun(
  tx: Tx,
  ctx: CallerContext,
  r: ImportRow,
  mapping: ImportMapping,
  table: Table,
  event: EventInfo,
): Promise<ImportPreview> {
  const runner = createRunner({
    tx,
    ctx,
    scope: scopeOf(r),
    event,
    mapping,
    duplicates: duplicateKeys(table, mapping),
    samples: PREVIEW_SAMPLES,
  });
  const rows: RowResult[] = [];
  for (const row of table.rows) {
    const { made: _made, ...res } = await runner.runRow(row);
    // New items get a fresh id each run: a preview's would mean nothing.
    rows.push(res.result === "create" ? { ...res, id: undefined } : res);
  }
  const totals = { rows: rows.length, create: 0, update: 0, unchanged: 0, error: 0 };
  for (const x of rows) totals[x.result]++;
  const preview: ImportPreview = {
    mappingHash: valueHash(mapping),
    previewedAt: new Date().toISOString(),
    totals,
    rows: rows.slice(0, PREVIEW_ROWS_MAX).map((x) => JSON.parse(JSON.stringify(x)) as RowResult),
    rowsTruncated: rows.length > PREVIEW_ROWS_MAX,
    related: relatedSummary(runner.related),
    samples: runner.samples.map((d) => sampleOf(d)),
  };
  return preview;
}

function relatedSummary(items: RelatedItem[]): ImportPreview["related"] {
  const by = new Map<string, RelatedItem[]>();
  for (const i of items) by.set(i.resource, [...(by.get(i.resource) ?? []), i]);
  return [...by].map(([resource, list]) => ({
    resource,
    count: list.length,
    items: list
      .slice(0, PREVIEW_RELATED_ITEMS)
      .map((i) => ({ name: i.name, ...(i.kind ? { kind: i.kind } : {}) })),
  }));
}

/** A document for the preview: long strings and lists cut down, ids of new items dropped. */
function sampleOf(doc: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc)) {
    if (k === "id" || k === "createdAt" || k === "updatedAt") continue;
    out[k] = typeof v === "string" && v.length > 500 ? `${v.slice(0, 499)}…` : summarize(v);
  }
  return out;
}

const summarize = (v: unknown): unknown =>
  v && typeof v === "object" && canonicalJson(v).length > 2000 ? summarizeValue(v) : v;

/** What the job's batch step needs (apps/server/src/jobs/tasks/import.ts). */
export interface ApplyBatchInput {
  importId: string;
  userId: string | null;
  /** Index of the first row of this batch. */
  from: number;
  size?: number;
}

/**
 * One batch of applying an import, in `tx` (withOrg of the import's organization), which the job
 * commits together with its cursor: the rows' writes, the import's counts and, after the last
 * batch, its `applied` status happen exactly once. The writes run as the user who applied it, with
 * their current role, source `job` and request id `import:<id>`.
 */
export async function applyImportBatch(
  tx: Tx,
  deps: { files: ImportFiles; limits?: ImportLimits },
  input: ApplyBatchInput,
): Promise<{ next: number; processed: number; done: boolean; total: number }> {
  const limits = deps.limits ?? IMPORT_LIMITS_DEFAULT;
  const r = await loadRow(tx, input.importId, true);
  if (r.status !== "applying") return { next: input.from, processed: 0, done: true, total: 0 };
  const role = input.userId
    ? ((
        (
          await tx.execute(sql`
            SELECT role FROM members WHERE organization_id = ${r.org_id} AND user_id = ${input.userId}`)
        ).rows as { role: string }[]
      )[0]?.role ?? null)
    : "owner";
  if (role === null) throw new ServiceError("forbidden", 403, { permission: "import:run" });
  const ctx: CallerContext = {
    orgId: r.org_id,
    userId: input.userId,
    role,
    source: "job",
    requestId: `import:${r.id}`,
    origin: "import",
  };
  requirePermission(ctx, "import:run");
  const mapping = mappingOf(r);
  if (!can(ctx, "content:write"))
    throw new ServiceError("forbidden", 403, { permission: "content:write" });
  requireWrites(ctx, mapping);
  const table = await readTable(
    deps.files,
    { key: r.file_key, sha256: r.file_sha256 },
    r.kind,
    limits.maxRows,
  );
  const event = await loadEventInfo(tx, r.event_id, r.edition_id);
  const runner = createRunner({
    tx,
    ctx,
    scope: scopeOf(r),
    event,
    mapping,
    duplicates: duplicateKeys(table, mapping),
  });
  const rows = table.rows.slice(input.from, input.from + (input.size ?? IMPORT_BATCH_SIZE));
  const counts: Record<string, number> = { ...r.counts };
  const bump = (k: string) => void (counts[k] = (counts[k] ?? 0) + 1);
  const NAMES = { create: "created", update: "updated", unchanged: "unchanged", error: "failed" };
  const records: ReturnType<typeof rowRecords> = [];
  for (const row of rows) {
    const run = await runner.runRow(row);
    bump(NAMES[run.result]);
    records.push(...rowRecords(mapping.target, run));
  }
  for (const rel of runner.related) bump(`related.${rel.resource}`);
  // What each row did, committed with the rows' writes and the run's cursor.
  await recordItems(tx, { orgId: r.org_id, importId: r.id, records });
  const next = input.from + rows.length;
  const done = next >= table.rows.length;
  await tx.execute(sql`
    UPDATE imports SET counts = ${JSON.stringify(counts)}::jsonb, updated_at = now()
      ${done ? sql`, status = 'applied', finished_at = now()` : sql``}
    WHERE id = ${r.id}`);
  if (done) {
    await auditIn(tx, ctx, {
      action: "import.applied",
      entityType: "import",
      entityId: r.id,
      summary: { target: mapping.target, counts },
    });
  }
  return { next, processed: rows.length, done, total: table.rows.length };
}

/** Rows an import's job will go through, for its run's progress. */
export async function importRowCount(
  tx: Tx,
  deps: { files: ImportFiles; limits?: ImportLimits },
  importId: string,
): Promise<number | null> {
  const r = await loadRow(tx, importId).catch(() => null);
  if (!r) return null;
  const limits = deps.limits ?? IMPORT_LIMITS_DEFAULT;
  const table = await readTable(
    deps.files,
    { key: r.file_key, sha256: r.file_sha256 },
    r.kind,
    limits.maxRows,
  );
  return table.rows.length;
}
