/**
 * graphile-worker's schema. graphile-worker keeps its tables in its own schema,
 * `graphile_worker`, and ships its own migrations. Nothing creates tables at runtime and the
 * server's role has no DDL rights, so the migrate step installs and upgrades that schema as the
 * owner, right after our SQL files, and grants the app role what the worker needs. The server only
 * checks the schema is current before it starts a worker.
 */
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Logger, runMigrations } from "graphile-worker";
import pg from "pg";

export const WORKER_SCHEMA = "graphile_worker";

/** graphile-worker logs through its own Logger; the migrate step prints one JSON line instead. */
const quiet = new Logger(() => () => {});

/** The newest graphile-worker migration the installed package ships (its `sql/NNNNNN.sql` files). */
export function workerSchemaHead(): number {
  const dir = join(dirname(fileURLToPath(import.meta.resolve("graphile-worker"))), "..", "sql");
  const ids = readdirSync(dir)
    .map((f) => /^(\d{6})\.sql$/.exec(f)?.[1])
    .filter((x): x is string => x !== undefined)
    .map(Number);
  return Math.max(0, ...ids);
}

export interface WorkerSchemaStatus {
  /** Newest graphile-worker migration applied to the database, or null when not installed. */
  applied: number | null;
  /** Newest graphile-worker migration this code ships. */
  head: number;
  /** Installed, and at or ahead of the code (a newer release may have migrated it further). */
  upToDate: boolean;
}

/** Read-only. Works with the app role, which may read graphile_worker.migrations. */
export async function workerSchemaStatus(
  db: string | pg.Pool | pg.ClientBase,
): Promise<WorkerSchemaStatus> {
  const head = workerSchemaHead();
  const query = async (c: pg.ClientBase | pg.Pool) => {
    const r = await c.query<{ t: string | null }>(
      `SELECT to_regclass('${WORKER_SCHEMA}.migrations')::text AS t`,
    );
    if (!r.rows[0]?.t) return null;
    const m = await c.query<{ id: number | null }>(
      `SELECT max(id) AS id FROM ${WORKER_SCHEMA}.migrations`,
    );
    return m.rows[0]?.id ?? null;
  };
  let applied: number | null;
  if (typeof db === "string") {
    const c = new pg.Client({ connectionString: db });
    await c.connect();
    try {
      applied = await query(c);
    } finally {
      await c.end();
    }
  } else applied = await query(db);
  return { applied, head, upToDate: applied !== null && applied >= head };
}

/**
 * Privileges the server's role needs to add, take, complete and fail jobs. No DDL, no ownership.
 *
 * graphile-worker enables row-level security on its tables without any policy, so that only their
 * owner can use them. Our server is not the owner and must not bypass RLS, so each of
 * those tables gets one policy that lets odeon_app use every row. Job rows are queue entries, not
 * an organization's content: a tenant job's payload carries its organization id and the ids it
 * works on, and the work itself goes through withOrg. Restated every run, so a table a newer
 * graphile-worker adds gets its policy too.
 */
const GRANTS = `
GRANT USAGE ON SCHEMA ${WORKER_SCHEMA} TO odeon_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${WORKER_SCHEMA} TO odeon_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA ${WORKER_SCHEMA} TO odeon_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA ${WORKER_SCHEMA} TO odeon_app;
REVOKE INSERT, UPDATE, DELETE ON ${WORKER_SCHEMA}.migrations FROM odeon_app;
DO $$
DECLARE t regclass;
BEGIN
  FOR t IN
    SELECT c.oid::regclass FROM pg_class c
    WHERE c.relnamespace = '${WORKER_SCHEMA}'::regnamespace AND c.relkind = 'r' AND c.relrowsecurity
      AND NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND p.polname = 'odeon_app')
  LOOP
    EXECUTE format('CREATE POLICY odeon_app ON %s TO odeon_app USING (true) WITH CHECK (true)', t);
  END LOOP;
END
$$;
`;

/**
 * Installs or upgrades graphile-worker's schema, then grants the app role its data privileges on
 * it. Run as the owner role, after `migrate` (which creates odeon_app). Idempotent: a current schema
 * runs no DDL, and the grants are restated every time so tables a newer graphile-worker adds are
 * covered too.
 */
export async function migrateWorkerSchema(ownerUrl: string): Promise<WorkerSchemaStatus> {
  await runMigrations({ connectionString: ownerUrl, logger: quiet });
  const c = new pg.Client({ connectionString: ownerUrl });
  await c.connect();
  try {
    await c.query(GRANTS);
    return await workerSchemaStatus(c);
  } finally {
    await c.end();
  }
}
