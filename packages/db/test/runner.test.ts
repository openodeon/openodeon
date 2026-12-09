import { cpSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { migrate, migrationsDir, readMigrations, status } from "../src/runner.ts";
import { freshDatabase } from "./helpers.ts";

function copyMigrations(): string {
  const dir = mkdtempSync(join(tmpdir(), "odeon-migrations-"));
  cpSync(migrationsDir, dir, { recursive: true });
  return dir;
}

async function query<T extends pg.QueryResultRow>(url: string, text: string): Promise<T[]> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return (await c.query<T>(text)).rows;
  } finally {
    await c.end();
  }
}

describe("migration runner", () => {
  it("applies every file once and stamps version, name, checksum and release", async () => {
    const url = await freshDatabase();
    const before = await status(url);
    expect(before.applied).toEqual([]);
    expect(before.upToDate).toBe(false);

    const first = await migrate(url, { release: "0.1.0" });
    const files = readMigrations();
    expect(first.applied.map((f) => f.version)).toEqual(files.map((f) => f.version));

    const rows = await query<{ version: number; name: string; sha256: string; release: string }>(
      url,
      "SELECT version, name, sha256, release FROM odeon_migrations ORDER BY version",
    );
    expect(rows).toEqual(
      files.map((f) => ({ version: f.version, name: f.name, sha256: f.sha256, release: "0.1.0" })),
    );

    const second = await migrate(url, { release: "0.1.1" });
    expect(second.applied).toEqual([]);
    expect((await status(url)).upToDate).toBe(true);
  });

  it("serializes concurrent runners with the advisory lock", async () => {
    const url = await freshDatabase();
    const results = await Promise.all([migrate(url), migrate(url), migrate(url)]);
    const total = results.reduce((n, r) => n + r.applied.length, 0);
    expect(total).toBe(readMigrations().length);
  });

  it("refuses to run when an applied file changed", async () => {
    const url = await freshDatabase();
    const dir = copyMigrations();
    await migrate(url, { dir });
    writeFileSync(join(dir, "0001_baseline.sql"), "-- edited after it ran\nSELECT 1;\n");
    const s = await status(url, { dir });
    expect(s.changed.map((c) => c.version)).toEqual([1]);
    expect(s.upToDate).toBe(false);
    await expect(migrate(url, { dir })).rejects.toMatchObject({ code: "checksum_mismatch" });
  });

  it("rolls back a failing file and its stamp", async () => {
    const url = await freshDatabase();
    const dir = copyMigrations();
    await migrate(url, { dir });
    writeFileSync(
      join(dir, "0900_broken.sql"),
      "CREATE TABLE half_done (id int);\nSELECT no_such_function();\n",
    );
    await expect(migrate(url, { dir })).rejects.toMatchObject({
      code: "migration_failed",
      file: "0900_broken.sql",
    });
    const rows = await query<{ t: string | null }>(
      url,
      "SELECT to_regclass('half_done')::text AS t",
    );
    expect(rows[0]!.t).toBeNull();
    expect((await status(url, { dir })).pending.map((p) => p.version)).toEqual([900]);
  });

  it("refuses a pending file older than the newest applied one", async () => {
    const url = await freshDatabase();
    const dir = copyMigrations();
    writeFileSync(join(dir, "0900_later.sql"), "SELECT 1;\n");
    await migrate(url, { dir });
    writeFileSync(join(dir, "0899_late.sql"), "SELECT 1;\n");
    await expect(migrate(url, { dir })).rejects.toMatchObject({ code: "out_of_order" });
  });

  it("reports migrations from a newer release as unknown but still up to date", async () => {
    const url = await freshDatabase();
    const dir = copyMigrations();
    writeFileSync(join(dir, "0900_newer.sql"), "SELECT 1;\n");
    await migrate(url, { dir });
    const s = await status(url);
    expect(s.unknown.map((u) => u.version)).toEqual([900]);
    expect(s.upToDate).toBe(true);
  });
});
