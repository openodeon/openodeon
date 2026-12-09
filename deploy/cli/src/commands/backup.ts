import { createHash } from "node:crypto";
import { createReadStream, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import {
  parseBackupFile,
  objectsFile,
  type BackupFile,
  type ObjectsFile,
} from "../backup-format.ts";
import { CliError } from "../errors.ts";
import { auditOperator } from "../audit.ts";
import { OBJECTS_JS } from "../in-container.ts";
import type { Install } from "../install.ts";
import { progress } from "../log.ts";
import { backupPolicies, OWNER_BYPASSES_RLS_SQL } from "../owner-rls.ts";
import { SECRETS_KEY_IDS_SQL } from "../secrets-key.ts";

export async function sha256File(file: string): Promise<string> {
  const h = createHash("sha256");
  await pipeline(createReadStream(file), h);
  return h.digest("hex");
}

/** Every object in the install's file store, read by the server image. */
export async function listObjects(inst: Install): Promise<ObjectsFile> {
  return objectsFile.parse(await inst.runJs("server", OBJECTS_JS));
}

/**
 * `pg_dump -Fc` of the install's database as the owner. An owner that does not bypass row-level
 * security (a managed Postgres has no superuser) reads the tenant tables through read policies
 * that exist only for the length of the dump (`backupPolicies`).
 */
async function dumpDatabase(inst: Install, file: string): Promise<void> {
  if ((await inst.psql(OWNER_BYPASSES_RLS_SQL)) === "t") {
    await inst.pgTool(["pg_dump", "-Fc"], { stdoutFile: file });
    return;
  }
  const p = backupPolicies();
  progress("the owner is subject to row-level security: adding read policies for the dump");
  try {
    await inst.psql(p.create, p.vars);
    await inst.pgTool(["pg_dump", "-Fc", "--enable-row-security"], {
      stdoutFile: file,
      pgOptions: p.pgOptions,
    });
  } finally {
    await inst.psql(p.drop, p.vars);
  }
}

/**
 * Writes `<parent>/odeon-backup-<timestamp>/`: database.dump, objects.json, files.tar (local driver)
 * and backup.json. Refuses when Postgres is unhealthy or migrations are pending or changed, since a
 * backup of a half-migrated database is not one you want to restore. Removes the directory again
 * when any step fails.
 */
export async function backup(
  inst: Install,
  parent: string,
): Promise<{ dir: string; backup: BackupFile }> {
  inst.env();
  if (!(await inst.postgresHealthy())) {
    throw new CliError(
      "postgres_unhealthy",
      inst.externalDb
        ? "the external database does not answer: refusing to back up"
        : "postgres is not running and healthy: refusing to back up",
    );
  }
  const mig = await inst.migrationStatus();
  if (!mig.upToDate) {
    const what = [
      ...mig.pending.map((p) => `pending ${p}`),
      ...mig.changed.map((c) => `changed ${c}`),
    ];
    throw new CliError(
      "migrations_unhealthy",
      `migrations are not healthy (${what.join(", ")}): refusing to back up`,
    );
  }

  const createdAt = new Date();
  const dir = resolve(parent, `odeon-backup-${createdAt.toISOString().replace(/[:.]/g, "-")}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    // Logged operator access, recorded in the backup itself.
    await auditOperator(inst, { action: "operator.backup", summary: { command: "backup" } });
    progress(`backing up the database to ${dir}`);
    await dumpDatabase(inst, join(dir, "database.dump"));
    const pgMajor = Math.floor(
      Number(await inst.psql("SELECT current_setting('server_version_num')")) / 10000,
    );

    // The object list before the archive: an upload in between is in the archive but unlisted.
    // A file the server deletes in between (an organization's on its deletion, a map tile file
    // no map names) is listed and not archived; the dump, taken first, may still name it.
    progress("listing the file store");
    const objects = await listObjects(inst);
    writeFileSync(join(dir, "objects.json"), JSON.stringify(objects, null, 2) + "\n");
    if (inst.filesDriver === "local") {
      progress("archiving the files volume");
      await inst.composeOk(
        [
          "run",
          "--rm",
          "--no-deps",
          "-T",
          "server",
          "tar",
          "-C",
          "/data/files",
          // Rendered media variants: the server renders them again.
          "--exclude=./media-variants",
          "-cf",
          "-",
          ".",
        ],
        {
          stdoutFile: join(dir, "files.tar"),
        },
      );
    }

    const part = async (name: string) => ({
      sha256: await sha256File(join(dir, name)),
      size: statSync(join(dir, name)).size,
    });
    const b = parseBackupFile({
      backupVersion: 1,
      createdAt: createdAt.toISOString(),
      release: inst.release,
      image: inst.image,
      migrationHead: Math.max(0, ...mig.applied.map((a) => a.version)),
      database: { name: inst.database, owner: inst.owner, postgresMajor: pgMajor },
      secretsKeyIds: JSON.parse(await inst.psql(SECRETS_KEY_IDS_SQL)),
      files: {
        driver: inst.filesDriver,
        count: objects.objects.length,
        bytes: objects.objects.reduce((n, x) => n + x.size, 0),
      },
      parts: {
        "database.dump": await part("database.dump"),
        "objects.json": await part("objects.json"),
        ...(inst.filesDriver === "local" ? { "files.tar": await part("files.tar") } : {}),
      },
    });
    writeFileSync(join(dir, "backup.json"), JSON.stringify(b, null, 2) + "\n");
    return { dir, backup: b };
  } catch (err) {
    rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}
