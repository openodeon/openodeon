// One-shot migrate step for the Compose install (and anyone without the odeon CLI yet):
// applies pending migrations as the owner role, installs or upgrades graphile-worker's schema and
// grants the app role its privileges there, then creates or updates the server's login
// role.
//
//   ODEON_MIGRATE_DATABASE_URL  owner connection string (required)
//   ODEON_APP_DB_USER           server login role (default odeon_server)
//   ODEON_APP_DB_PASSWORD       its password (required)
//   ODEON_RELEASE               release stamped on applied migrations (optional)
//
// Prints one JSON line on stdout: `db.migrated` on success; `db.migrate_failed` when the runner
// fails, with the file it rolled back (`file`, null when it failed before or outside a file).
import { ensureAppRole } from "../src/roles.ts";
import { migrate, MigrationError, status } from "../src/runner.ts";
import { migrateWorkerSchema } from "../src/worker-schema.ts";

const url = process.env.ODEON_MIGRATE_DATABASE_URL;
const password = process.env.ODEON_APP_DB_PASSWORD;
if (!url || !password) {
  process.stderr.write("ODEON_MIGRATE_DATABASE_URL and ODEON_APP_DB_PASSWORD are required\n");
  process.exit(2);
}

const { applied } = await migrate(url, { release: process.env.ODEON_RELEASE || undefined }).catch(
  (err: Error) => {
    const known = err instanceof MigrationError;
    const fail = {
      event: "db.migrate_failed",
      code: known ? err.code : null,
      file: known ? (err.file ?? null) : null,
      message: err.message,
    };
    process.stdout.write(JSON.stringify(fail) + "\n");
    throw err;
  },
);
const worker = await migrateWorkerSchema(url);
await ensureAppRole(url, { user: process.env.ODEON_APP_DB_USER || "odeon_server", password });
const s = await status(url);
const out = {
  applied: applied.map((m) => m.file),
  current: Math.max(0, ...s.applied.map((a) => a.version)),
  workerSchema: worker.applied,
};
process.stdout.write(JSON.stringify({ event: "db.migrated", ...out }) + "\n");
