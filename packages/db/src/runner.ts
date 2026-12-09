import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

/** Where this package's migrations live. */
export const migrationsDir = join(import.meta.dirname, "..", "migrations");

const FILE_NAME = /^(\d{4})_([a-z0-9_]+)\.sql$/;

// Arbitrary constant shared by every runner, so two runners never migrate the same database at once.
const LOCK_KEY = 4_221_337_001;

export interface MigrationFile {
  version: number;
  name: string;
  file: string;
  sql: string;
  sha256: string;
}

export interface AppliedMigration {
  version: number;
  name: string;
  sha256: string;
  appliedAt: Date;
  release: string | null;
}

export interface MigrationStatus {
  applied: AppliedMigration[];
  /** Files not applied yet. */
  pending: MigrationFile[];
  /** Applied migrations whose file content changed since. The runner refuses to run while any exist. */
  changed: { version: number; name: string; applied: string; file: string }[];
  /** Applied migrations this code has no file for: the database was migrated by a newer release. */
  unknown: AppliedMigration[];
  /**
   * Every file is applied and none changed. A database ahead of the code still counts as up to
   * date: the previous release keeps serving on the next one's schema while an upgrade switches
   * servers, and after the code alone is rolled back.
   */
  upToDate: boolean;
}

export class MigrationError extends Error {
  readonly code: string;
  /** The file that failed and was rolled back, for `migration_failed`. */
  readonly file?: string;
  constructor(code: string, message: string, file?: string) {
    super(message);
    this.code = code;
    if (file) this.file = file;
  }
}

/** Reads `NNNN_snake_name.sql` files in version order. Rejects bad names and duplicate versions. */
export function readMigrations(dir: string = migrationsDir): MigrationFile[] {
  const out: MigrationFile[] = [];
  for (const file of readdirSync(dir).sort()) {
    if (!file.endsWith(".sql")) continue;
    const m = FILE_NAME.exec(file);
    if (!m) throw new MigrationError("bad_file_name", `${file}: expected NNNN_snake_name.sql`);
    const sql = readFileSync(join(dir, file), "utf8");
    const version = Number(m[1]);
    if (out.some((f) => f.version === version)) {
      throw new MigrationError("duplicate_version", `${file}: version ${version} is used twice`);
    }
    out.push({
      version,
      name: m[2]!,
      file,
      sql,
      sha256: createHash("sha256").update(sql).digest("hex"),
    });
  }
  return out;
}

type Db = string | pg.Pool | pg.ClientBase;

async function withClient<T>(db: Db, fn: (c: pg.ClientBase) => Promise<T>): Promise<T> {
  if (typeof db === "string") {
    const c = new pg.Client({ connectionString: db });
    await c.connect();
    try {
      return await fn(c);
    } finally {
      await c.end();
    }
  }
  if (db instanceof pg.Pool) {
    const c = await db.connect();
    try {
      return await fn(c);
    } finally {
      c.release();
    }
  }
  return fn(db);
}

const CREATE_TABLE = `
  CREATE TABLE IF NOT EXISTS odeon_migrations (
    version integer PRIMARY KEY,
    name text NOT NULL,
    sha256 text NOT NULL,
    applied_at timestamptz NOT NULL DEFAULT now(),
    release text
  )`;

async function readApplied(c: pg.ClientBase): Promise<AppliedMigration[] | null> {
  const exists = await c.query<{ t: string | null }>(
    `SELECT to_regclass('odeon_migrations')::text AS t`,
  );
  if (!exists.rows[0]?.t) return null;
  const r = await c.query<{
    version: number;
    name: string;
    sha256: string;
    applied_at: Date;
    release: string | null;
  }>(`SELECT version, name, sha256, applied_at, release FROM odeon_migrations ORDER BY version`);
  return r.rows.map((row) => ({
    version: row.version,
    name: row.name,
    sha256: row.sha256,
    appliedAt: row.applied_at,
    release: row.release,
  }));
}

function compare(applied: AppliedMigration[], files: MigrationFile[]): MigrationStatus {
  const byVersion = new Map(applied.map((a) => [a.version, a]));
  const fileVersions = new Set(files.map((f) => f.version));
  const changed: MigrationStatus["changed"] = [];
  const pending: MigrationFile[] = [];
  for (const f of files) {
    const a = byVersion.get(f.version);
    if (!a) pending.push(f);
    else if (a.sha256 !== f.sha256)
      changed.push({ version: f.version, name: f.name, applied: a.sha256, file: f.sha256 });
  }
  const unknown = applied.filter((a) => !fileVersions.has(a.version));
  return {
    applied,
    pending,
    changed,
    unknown,
    upToDate: pending.length === 0 && changed.length === 0,
  };
}

/**
 * Compares the database with the migration files. Read-only: works with the app role, which can
 * read odeon_migrations but not write it.
 */
export async function status(db: Db, opts: { dir?: string } = {}): Promise<MigrationStatus> {
  const files = readMigrations(opts.dir);
  return withClient(db, async (c) => compare((await readApplied(c)) ?? [], files));
}

export interface MigrateOptions {
  /** Release that applied the migrations, e.g. "0.1.0". Stamped on each row. */
  release?: string;
  dir?: string;
}

/**
 * Applies pending migrations in version order. Run as the owner role.
 *
 * Takes a session advisory lock, so concurrent runners wait for each other. Each file runs in its
 * own transaction together with its stamp in odeon_migrations, so a failed file leaves nothing behind.
 * Refuses to run if an applied file changed since it was applied, or if a pending file is older
 * than the newest applied one.
 */
export async function migrate(
  db: Db,
  opts: MigrateOptions = {},
): Promise<{ applied: MigrationFile[] }> {
  const files = readMigrations(opts.dir);
  return withClient(db, async (c) => {
    await c.query("SELECT pg_advisory_lock($1)", [LOCK_KEY]);
    try {
      await c.query(CREATE_TABLE);
      const s = compare((await readApplied(c)) ?? [], files);
      if (s.changed.length > 0) {
        const list = s.changed.map((x) => `${x.version}_${x.name}`).join(", ");
        throw new MigrationError(
          "checksum_mismatch",
          `applied migrations changed since they ran: ${list}`,
        );
      }
      const newest = Math.max(0, ...s.applied.map((a) => a.version));
      const late = s.pending.filter((p) => p.version < newest);
      if (late.length > 0) {
        const list = late.map((x) => x.file).join(", ");
        throw new MigrationError(
          "out_of_order",
          `pending migrations are older than applied ones: ${list}`,
        );
      }
      const done: MigrationFile[] = [];
      for (const f of s.pending) {
        // Every file runs in a transaction, so a statement that cannot (CREATE INDEX
        // CONCURRENTLY) is not supported: there is no marker that opts a file out.
        await c.query("BEGIN");
        try {
          await c.query(f.sql);
          await c.query(
            "INSERT INTO odeon_migrations (version, name, sha256, release) VALUES ($1, $2, $3, $4)",
            [f.version, f.name, f.sha256, opts.release ?? null],
          );
          await c.query("COMMIT");
        } catch (err) {
          await c.query("ROLLBACK");
          throw new MigrationError(
            "migration_failed",
            `${f.file}: ${(err as Error).message}`,
            f.file,
          );
        }
        done.push(f);
      }
      return { applied: done };
    } finally {
      await c.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]);
    }
  });
}
