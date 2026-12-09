import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import pg from "pg";
import { expect, it } from "vitest";
import { migrate } from "../src/runner.ts";
import * as schema from "../src/schema.ts";
import { freshDatabase } from "./helpers.ts";

// Fails when src/schema.ts drifts from what the SQL migrations create.
it("the Drizzle schema matches the migrated database", async () => {
  const url = await freshDatabase();
  await migrate(url);
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  const r = await c.query<{
    table_name: string;
    column_name: string;
    type: string;
    nullable: boolean;
  }>(`
    SELECT table_name, column_name, format_type(a.atttypid, a.atttypmod) AS type, NOT a.attnotnull AS nullable
    FROM information_schema.columns ic
    JOIN pg_attribute a ON a.attrelid = (quote_ident(ic.table_name))::regclass AND a.attname = ic.column_name
    WHERE ic.table_schema = 'public'`);
  await c.end();

  const db = new Map<string, Map<string, { type: string; nullable: boolean }>>();
  for (const row of r.rows) {
    if (!db.has(row.table_name)) db.set(row.table_name, new Map());
    db.get(row.table_name)!.set(row.column_name, { type: row.type, nullable: row.nullable });
  }

  const tables = (Object.values(schema) as unknown[]).filter(
    (v): v is PgTable =>
      typeof v === "object" && v !== null && Symbol.for("drizzle:IsDrizzleTable") in v,
  );
  expect(new Set(tables.map((t) => getTableConfig(t).name))).toEqual(new Set(db.keys()));

  for (const t of tables) {
    const cfg = getTableConfig(t);
    const actual = db.get(cfg.name)!;
    expect([...actual.keys()].sort(), cfg.name).toEqual(cfg.columns.map((col) => col.name).sort());
    for (const col of cfg.columns) {
      const a = actual.get(col.name)!;
      const label = `${cfg.name}.${col.name}`;
      expect(a.nullable, label).toBe(!col.notNull);
      expect(a.type, label).toBe(normalizeType(col.getSQLType()));
    }
  }
});

// Drizzle and format_type spell a few types differently.
function normalizeType(t: string): string {
  return t
    .replace(/^timestamp \(\d+\) with time zone$/, "timestamp with time zone")
    .replace(/^timestamp$/, "timestamp without time zone");
}
