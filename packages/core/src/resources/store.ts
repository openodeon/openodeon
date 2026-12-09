/**
 * Reading and writing a resource's rows from its definition: the select list, a row back to its
 * document (then checked against its entity), and the column values of a document. An empty
 * translation map, an empty id list and null all mean "not set", so a document reads back exactly
 * as it was written.
 */
import type { Tx } from "@openodeon/db";
import { sql, type SQL } from "drizzle-orm";
import { getTableColumns } from "drizzle-orm";
import { z } from "zod";
import { isoSql, trimInstant } from "../time.ts";
import { ident, type Doc, type FieldColumn, type ResourceDef, type Row } from "./define.ts";

/** Owner columns a table may have, besides `org_id`. */
const OWNER_COLUMNS = ["event_id", "edition_id", "collection_id"] as const;

export function ownerColumns(def: ResourceDef): string[] {
  const names = new Set(Object.values(getTableColumns(def.table)).map((c) => c.name));
  return OWNER_COLUMNS.filter((c) => names.has(c));
}

function selectField(c: FieldColumn): SQL {
  const col = `t.${c.column}`;
  const as = ident(c.field);
  switch (c.kind) {
    case "instant":
      return sql`${isoSql(col)} AS ${as}`;
    case "date":
      return sql`${sql.raw(col)}::text AS ${as}`;
    case "uuidArray":
    case "textArray":
      return sql`to_jsonb(${sql.raw(col)}) AS ${as}`;
    case "bigint":
      return sql`${sql.raw(col)}::float8 AS ${as}`;
    default:
      return sql`${sql.raw(col)} AS ${as}`;
  }
}

/** The select list of a resource's rows, on the table aliased `t`. */
export function selectList(def: ResourceDef): SQL {
  const parts: SQL[] = [
    sql`t.id`,
    sql`t.org_id AS _org_id`,
    sql`t.schema_version AS _schema_version`,
    sql`${isoSql("t.updated_at")} AS _updated_at`,
    sql`${isoSql("t.created_at")} AS _created_at`,
    sql`${isoSql("t.deleted_at")} AS _deleted_at`,
    ...ownerColumns(def).map((c) => sql`t.${sql.raw(c)} AS ${sql.raw("_" + c)}`),
    ...def.columns.map(selectField),
  ];
  if (def.hooks?.select) parts.push(def.hooks.select);
  return sql.join(parts, sql`, `);
}

const isEmptyObject = (v: unknown) =>
  typeof v === "object" && v !== null && !Array.isArray(v) && Object.keys(v).length === 0;

/**
 * The stored document of a row as written, before fields kept in other tables are added
 * (`readMany`) and before `parseDoc`.
 */
export function rawDocFromRow(def: ResourceDef, row: Row): Doc {
  const doc: Doc = { id: row.id };
  for (const c of def.columns) {
    const v = row[c.field];
    if (v === null || v === undefined) continue;
    if (c.kind === "translatable" && isEmptyObject(v)) continue;
    if ((c.kind === "uuidArray" || c.kind === "textArray") && Array.isArray(v) && !v.length) {
      continue;
    }
    doc[c.field] = c.kind === "instant" ? trimInstant(v as string) : v;
  }
  def.hooks?.read?.(row, doc);
  doc.schemaVersion = row._schema_version;
  return doc;
}

const shapes = new WeakMap<ResourceDef, z.ZodObject>();

/**
 * A raw document checked against its entity. Throws on a broken row. A row can come to break a
 * rule across its fields through a write of another row, the rule's own fields being valid: a
 * session whose only activity is deleted names nothing. It is read as stored, every field
 * checked; a write of it must keep the rule again.
 */
export function parseDoc(def: ResourceDef, raw: Doc): Doc {
  const r = def.entity.schema.safeParse(raw);
  if (r.success) return r.data as Doc;
  if (!r.error.issues.every((i) => i.code === "custom")) throw r.error;
  let shape = shapes.get(def);
  if (!shape) shapes.set(def, (shape = z.object(def.entity.schema.shape)));
  return shape.parse(raw) as Doc;
}

/** A Postgres array literal: every element quoted, so any text is safe. */
export function pgArray(list: readonly string[]): string {
  return `{${list.map((s) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`).join(",")}}`;
}

function value(c: FieldColumn, v: unknown): SQL {
  const cast = sql.raw(c.sqlType);
  switch (c.kind) {
    case "translatable":
      return sql`${JSON.stringify(v ?? {})}::jsonb`;
    case "json":
      return sql`${v === undefined ? null : JSON.stringify(v)}::jsonb`;
    case "uuidArray":
    case "textArray":
      return sql`${pgArray((v as string[] | undefined) ?? [])}::${cast}`;
    default:
      return sql`${v ?? null}::${cast}`;
  }
}

/** `{ column: value }` for every field of a document, plain columns and custom ones. */
export function columnValues(def: ResourceDef, doc: Doc): Map<string, SQL> {
  const out = new Map<string, SQL>();
  for (const c of def.columns) out.set(c.column, value(c, doc[c.field]));
  for (const [k, v] of Object.entries(def.hooks?.columns?.(doc) ?? {})) out.set(k, v);
  return out;
}

export async function insertRow(
  tx: Tx,
  def: ResourceDef,
  doc: Doc,
  extra: Record<string, unknown>,
): Promise<void> {
  const values = columnValues(def, doc);
  values.set("id", sql`${doc.id}::uuid`);
  values.set("schema_version", sql`${def.entity.schemaVersion}::integer`);
  const names = new Set(Object.values(getTableColumns(def.table)).map((c) => c.name));
  for (const [k, v] of Object.entries(extra)) {
    if (!values.has(k) && names.has(k)) values.set(k, sql`${v}`);
  }
  const cols = [...values.keys()];
  await tx.execute(
    sql`INSERT INTO ${ident(def.tableName)} (${sql.join(cols.map(ident), sql`, `)})
      VALUES (${sql.join(
        cols.map((k) => values.get(k)!),
        sql`, `,
      )})`,
  );
}

export async function updateRow(tx: Tx, def: ResourceDef, doc: Doc): Promise<void> {
  const values = columnValues(def, doc);
  values.set("schema_version", sql`${def.entity.schemaVersion}::integer`);
  // Tables without the touch trigger (events, editions) keep updated_at growing by hand.
  if (!def.feedTable)
    values.set(
      "updated_at",
      sql`greatest(clock_timestamp(), t.updated_at + interval '1 microsecond')`,
    );
  await tx.execute(
    sql`UPDATE ${ident(def.tableName)} AS t SET ${sql.join(
      [...values].map(([k, v]) => sql`${ident(k)} = ${v}`),
      sql`, `,
    )} WHERE t.id = ${doc.id}`,
  );
}
