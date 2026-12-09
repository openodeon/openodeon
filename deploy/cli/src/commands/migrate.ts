import { CliError } from "../errors.ts";
import type { Install, MigrationState } from "../install.ts";

/**
 * Applies pending migrations as the owner role through the Compose `migrate` service, which runs
 * the migration runner of the install's own image and then creates or updates the server's login
 * role. Compose starts Postgres first when needed.
 */
export async function migrate(inst: Install): Promise<{ applied: string[]; current: number }> {
  inst.env();
  const r = await inst.composeOk(["run", "--rm", "migrate"]);
  const line = r.stdout
    .trim()
    .split("\n")
    .findLast((l) => l.includes('"db.migrated"'));
  if (!line)
    throw new CliError("bad_output", `unexpected output from migrate: ${r.stdout.slice(0, 300)}`);
  const { applied, current } = JSON.parse(line) as { applied: string[]; current: number };
  return { applied, current };
}

/** Applied and pending migrations, as the install's image sees them. Read-only. */
export async function migrateStatus(inst: Install): Promise<MigrationState> {
  inst.env();
  if (!(await inst.postgresHealthy())) {
    throw new CliError(
      "postgres_unhealthy",
      "postgres is not running: start the install with `docker compose up -d`",
    );
  }
  return inst.migrationStatus();
}
