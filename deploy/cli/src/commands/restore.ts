import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { objectsFile, parseBackupFile, type BackupFile } from "../backup-format.ts";
import { CliError } from "../errors.ts";
import { auditOperator } from "../audit.ts";
import type { Install } from "../install.ts";
import { progress } from "../log.ts";
import { DROP_BACKUP_POLICIES_SQL } from "../owner-rls.ts";
import { installSecretsKeyIds } from "../secrets-key.ts";
import { compareVersions } from "../upgrade-path.ts";
import { listObjects, sha256File } from "./backup.ts";

/** Same statement as the schema's: the dump's grants name odeon_app, so it must exist first. */
const CREATE_APP_ROLE = `
DO $$
BEGIN
  CREATE ROLE odeon_app NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
EXCEPTION
  WHEN duplicate_object OR unique_violation THEN NULL;
END
$$;`;

/**
 * Feed rows store the ids of the transactions that wrote them, which belong to the cluster the
 * backup came from. odeon_feed_rebase() moves them below this cluster's and starts a
 * new feed epoch, so apps resync.
 */
const FEED_REBASE = "SELECT public.odeon_feed_rebase();";

/**
 * Jobs in the backup that a worker of the old install had locked would wait for graphile-worker's
 * stale-lock timeout (four hours). Those workers are gone, so release their locks.
 */
const UNLOCK_JOBS = `
SELECT graphile_worker.force_unlock_workers(array(
  SELECT DISTINCT locked_by FROM graphile_worker.jobs WHERE locked_by IS NOT NULL));`;

/** Reads backup.json and checks every part's size and sha256. */
export async function verifyBackup(dir: string): Promise<BackupFile> {
  const file = join(dir, "backup.json");
  if (!existsSync(file)) throw new CliError("bad_backup", `${dir} has no backup.json`);
  const b = parseBackupFile(JSON.parse(readFileSync(file, "utf8")), file);
  for (const [name, p] of Object.entries(b.parts)) {
    if (!p) continue;
    const f = join(dir, name);
    if (!existsSync(f)) throw new CliError("bad_backup", `${name} is missing from the backup`);
    if (statSync(f).size !== p.size || (await sha256File(f)) !== p.sha256) {
      throw new CliError(
        "bad_backup",
        `${name} does not match its sha256 in backup.json: the backup is damaged`,
      );
    }
  }
  return b;
}

export interface RestoreResult {
  from: string;
  createdAt: string;
  release: string | null;
  migrationHeadBefore: number;
  migrationHeadAfter: number;
  objects: number;
}

/**
 * Restores a backup directory into this install, then migrates it forward, rebases the feeds on
 * this cluster (odeon_feed_rebase) and starts the server.
 *
 * Refuses when the database is not empty (unless `force`, which drops and recreates it), when the
 * backup comes from a newer release or migration head than the install's image, when the backup's
 * owner role or file driver differ from this install's, when the install lacks a secrets key the
 * backup was made with (unless `otherSecretsKey`), when the file store lacks an object the backup
 * lists (unless `missingObjects`), or when any part fails its checksum.
 */
export async function restore(
  inst: Install,
  backupDir: string,
  o: { force: boolean; otherSecretsKey?: boolean; missingObjects?: boolean },
): Promise<RestoreResult> {
  const dir = resolve(backupDir);
  const b = await verifyBackup(dir);
  const objects = objectsFile.parse(JSON.parse(readFileSync(join(dir, "objects.json"), "utf8")));
  inst.env();

  if (b.database.owner !== inst.owner) {
    throw new CliError(
      "owner_mismatch",
      `the backup's database owner is ${b.database.owner}, this install's is ${inst.owner}: set ODEON_PG_OWNER_USER=${b.database.owner} in .env before the first start`,
    );
  }
  const held = new Set(installSecretsKeyIds(inst.env()));
  const lacking = b.secretsKeyIds.filter((id) => !held.has(id));
  if (lacking.length > 0 && !o.otherSecretsKey) {
    throw new CliError(
      "secrets_key_mismatch",
      `the backup was made with ${b.secretsKeyIds.length === 1 ? "a secrets key" : "secrets keys"} this install does not have: set ODEON_SECRETS_KEY (and ODEON_SECRETS_KEY_PREVIOUS) in .env to the backed-up install's, or pass --other-secrets-key to restore anyway. With another key, stored push and store credentials and OAuth client secrets cannot be read and are entered again, media URLs already handed out stop answering, and custom domains verified by a TXT record need their record changed`,
    );
  }
  if (b.files.driver !== inst.filesDriver) {
    throw new CliError(
      "driver_mismatch",
      `the backup uses the ${b.files.driver} file driver, this install ${inst.filesDriver}`,
    );
  }

  progress(inst.externalDb ? "connecting to the external database" : "starting postgres");
  await inst.startPostgres();
  await inst.waitPostgres();

  const mig = await inst.migrationStatus();
  if (b.migrationHead > mig.codeHead) {
    throw new CliError(
      "backup_too_new",
      `the backup is at migration ${b.migrationHead}, this install's image only knows up to ${mig.codeHead}: upgrade the install first`,
    );
  }
  if (b.release && inst.release && compareVersions(b.release, inst.release) > 0) {
    throw new CliError(
      "backup_too_new",
      `the backup is from ${b.release}, this install runs ${inst.release}: upgrade the install first`,
    );
  }

  /**
   * The file store against the backup's object list. A bucket is not in the backup: its objects
   * are checked before the database is touched, so a restore that would leave rows naming
   * missing files stops with the install as it was.
   */
  async function checkObjects(): Promise<void> {
    progress("checking the file store against the backup's object list");
    const now = new Map((await listObjects(inst)).objects.map((x) => [x.key, x.sha256]));
    const missing = objects.objects.filter((x) => now.get(x.key) !== x.sha256).map((x) => x.key);
    if (missing.length === 0) return;
    const what = `${missing.length} objects are missing or differ${b.files.driver === "s3" ? " in the bucket (S3 objects are not in the backup: restore the bucket to the backup's time first, from its versions)" : " after restore"}: ${missing.slice(0, 5).join(", ")}`;
    if (!o.missingObjects) throw new CliError("objects_missing", what);
    progress(`warning: ${what}`);
  }
  if (b.files.driver === "s3") await checkObjects();

  const tables = Number(
    await inst.psql(
      "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public'",
    ),
  );
  if (tables > 0 && !o.force) {
    throw new CliError(
      "database_not_empty",
      "the install's database is not empty: pass --force to replace it",
    );
  }
  progress("stopping the server");
  await inst.composeOk(["stop", "server"]);
  if (tables > 0) {
    progress(`dropping and recreating database ${inst.database}`);
    await inst.psql(
      `DROP DATABASE :"db" WITH (FORCE);\nCREATE DATABASE :"db" OWNER :"owner";`,
      { db: inst.database, owner: inst.owner },
      "postgres",
    );
  }

  progress("restoring the database");
  await inst.psql(CREATE_APP_ROLE);
  // An owner subject to row-level security can load every row: the dump enables row-level
  // security in its post-data section, so the data is in before any policy applies.
  await inst.pgTool(["pg_restore", "--exit-on-error", "--single-transaction"], {
    input: { file: join(dir, "database.dump") },
  });
  // A backup by an owner subject to row-level security holds the read policies of its dump.
  await inst.psql(DROP_BACKUP_POLICIES_SQL);

  if (b.files.driver === "local") {
    progress("restoring the files volume");
    await inst.composeOk(
      [
        "run",
        "--rm",
        "--no-deps",
        "-T",
        "--user",
        "root",
        "server",
        "sh",
        "-c",
        "find /data/files -mindepth 1 -delete && tar -xf - -C /data/files && chown -R node:node /data/files",
      ],
      { input: { file: join(dir, "files.tar") } },
    );
  }
  // The files volume is checked once it is restored; a bucket was checked before anything changed.
  if (b.files.driver === "local") await checkObjects();

  progress("migrating");
  await inst.composeOk(["run", "--rm", "migrate"]);
  // After migrate, which installs both functions.
  progress("rebasing the feeds on this cluster's transaction ids");
  await inst.psql(FEED_REBASE);
  progress("releasing job locks held by the old install's workers");
  await inst.psql(UNLOCK_JOBS);
  // Logged operator access. The data is restored by now, so a failure only warns.
  await auditOperator(inst, {
    action: "operator.restore",
    summary: { command: "restore", backupCreatedAt: b.createdAt, backupRelease: b.release },
  }).catch((err: Error) => progress(`warning: no audit entry for the restore: ${err.message}`));
  progress("starting the server");
  await inst.composeOk(["up", "-d"]);
  await inst.waitReady();
  const after = await inst.migrationStatus();
  return {
    from: dir,
    createdAt: b.createdAt,
    release: b.release,
    migrationHeadBefore: b.migrationHead,
    migrationHeadAfter: Math.max(0, ...after.applied.map((a) => a.version)),
    objects: objects.objects.length,
  };
}
