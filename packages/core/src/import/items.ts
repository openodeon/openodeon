/**
 * What each row of an applied import did: the `import_items` rows the apply job records in each
 * batch's transaction, and the page of them the API lists.
 *
 * Recording happens only in `applyImportBatch`, inside the transaction that commits the batch's
 * writes and its cursor, so a batch that is redone records nothing twice (the primary key would
 * refuse it). The preview runs in a transaction it rolls back and never records.
 */
import type { Tx } from "@openodeon/db";
import { sql, type SQL } from "drizzle-orm";
import { entityLabels } from "../audit/index.ts";
import { ServiceError } from "../errors.ts";
import { resourceDef, resourceDefs } from "../resources/defs.ts";
import { LIST_LIMIT_DEFAULT } from "../resources/schemas.ts";
import type { RowRun } from "./run.ts";
import type { ImportItem, ImportItemPage, ImportItemsQuery } from "./schemas.ts";

type Outcome = ImportItem["outcome"];

const OUTCOMES: Record<RowRun["result"], Outcome> = {
  create: "created",
  update: "updated",
  unchanged: "unchanged",
  error: "failed",
};

/** Version of the `errors` document of a failed row. */
const ERRORS_VERSION = 1;

interface ItemRecord {
  row_number: number;
  seq: number;
  kind: "row" | "related";
  outcome: Outcome;
  entity_type: string;
  entity_id: string | null;
  ref: string | null;
  errors: { version: number; items: ImportItem["errors"] } | null;
}

/** The records of one row: its own item, then the related items it created. */
export function rowRecords(target: string, run: RowRun): ItemRecord[] {
  const outcome = OUTCOMES[run.result];
  const failed = outcome === "failed";
  const out: ItemRecord[] = [
    {
      row_number: run.row,
      seq: 0,
      kind: "row",
      outcome,
      entity_type: resourceDef(target).entityType,
      entity_id: failed ? null : (run.id ?? null),
      ref: run.ref ?? null,
      errors: failed ? { version: ERRORS_VERSION, items: run.errors ?? [] } : null,
    },
  ];
  run.made.forEach((m, i) =>
    out.push({
      row_number: run.row,
      seq: i + 1,
      kind: "related",
      outcome: "created",
      entity_type: resourceDef(m.resource).entityType,
      entity_id: m.id,
      ref: null,
      errors: null,
    }),
  );
  return out;
}

/** Writes a batch's records in `tx`, the batch's transaction. One statement. */
export async function recordItems(
  tx: Tx,
  a: { orgId: string; importId: string; records: ItemRecord[] },
): Promise<void> {
  if (!a.records.length) return;
  await tx.execute(sql`
    INSERT INTO import_items (org_id, import_id, row_number, seq, kind, outcome, entity_type,
      entity_id, ref, errors)
    SELECT ${a.orgId}, ${a.importId}, x.row_number, x.seq, x.kind, x.outcome, x.entity_type,
      x.entity_id, x.ref, x.errors
    FROM jsonb_to_recordset(${JSON.stringify(a.records)}::jsonb) AS x(row_number integer,
      seq integer, kind text, outcome text, entity_type text, entity_id uuid, ref text,
      errors jsonb)`);
}

function encodeCursor(row: number, seq: number): string {
  return Buffer.from(JSON.stringify([row, seq])).toString("base64url");
}

function decodeCursor(cursor: string): [number, number] {
  try {
    const v = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as unknown;
    if (Array.isArray(v) && v.length === 2 && v.every((n) => Number.isSafeInteger(n) && n >= 0)) {
      return v as [number, number];
    }
  } catch {
    // fall through
  }
  throw new ServiceError("invalid_cursor", 400);
}

let byEntityType: Map<string, string> | null = null;
const resourceOfType = (type: string) => {
  byEntityType ??= new Map(resourceDefs.map((d) => [d.entityType, d.name]));
  return byEntityType.get(type) ?? type;
};

interface Row {
  row_number: number;
  seq: number;
  kind: ImportItem["kind"];
  outcome: Outcome;
  entity_type: string;
  entity_id: string | null;
  ref: string | null;
  errors: { items?: ImportItem["errors"] } | null;
}

/**
 * One page of an import's items in row order, in `tx` (a read of the caller's organization, the
 * import already found). Labels follow the audit log: `locale`, its prefixes, then
 * the first locale the value holds.
 */
export async function listItemsIn(
  tx: Tx,
  a: {
    orgId: string;
    importId: string;
    defaultLocale: string;
    query: ImportItemsQuery;
  },
): Promise<ImportItemPage> {
  const q = a.query;
  const limit = q.limit ?? LIST_LIMIT_DEFAULT;
  const where: SQL[] = [sql`i.import_id = ${a.importId}`];
  if (q.outcome !== undefined) where.push(sql`i.outcome = ${q.outcome}`);
  if (q.kind !== undefined) where.push(sql`i.kind = ${q.kind}`);
  if (q.resource !== undefined) {
    const def = resourceDefs.find((d) => d.name === q.resource);
    if (!def) throw new ServiceError("invalid_query", 400, { field: "resource" });
    where.push(sql`i.entity_type = ${def.entityType}`);
  }
  if (q.cursor !== undefined) {
    const [row, seq] = decodeCursor(q.cursor);
    where.push(sql`(i.row_number, i.seq) > (${row}::integer, ${seq}::integer)`);
  }
  const rows = (
    await tx.execute(sql`
      SELECT i.row_number, i.seq, i.kind, i.outcome, i.entity_type, i.entity_id::text AS entity_id,
        i.ref, i.errors
      FROM import_items i WHERE ${sql.join(where, sql` AND `)}
      ORDER BY i.row_number, i.seq LIMIT ${limit + 1}`)
  ).rows as unknown as Row[];
  const page = rows.slice(0, limit);
  const labels = await entityLabels(
    tx,
    a.orgId,
    page.filter((r) => r.entity_id).map((r) => ({ type: r.entity_type, id: r.entity_id! })),
    q.locale ?? a.defaultLocale,
  );
  const last = page.at(-1);
  return {
    items: page.map((r): ImportItem => {
      const l = r.entity_id ? labels.get(`${r.entity_type}\n${r.entity_id}`) : undefined;
      return {
        row: r.row_number,
        kind: r.kind,
        outcome: r.outcome,
        resource: resourceOfType(r.entity_type),
        id: r.entity_id,
        ref: r.ref,
        label: l?.label ?? null,
        exists: l !== undefined,
        deleted: l?.deleted ?? false,
        errors: r.errors?.items ?? [],
      };
    }),
    nextCursor: rows.length > limit && last ? encodeCursor(last.row_number, last.seq) : null,
  };
}
