import { auditOperator } from "../audit.ts";
import { CliError } from "../errors.ts";
import { runOk } from "../exec.ts";
import { localImageId, type Install } from "../install.ts";
import { progress } from "../log.ts";
import type { ReleaseManifest } from "../manifest.ts";
import { writeKeyring } from "../release-keys.ts";
import { verifyReleaseSource } from "./release.ts";
import { upgradePath, type Channel } from "../upgrade-path.ts";
import { backup } from "./backup.ts";
import { doctor, type Check, type DoctorOptions } from "./doctor.ts";

export interface UpgradeOptions extends DoctorOptions {
  to?: string;
  channel: Channel;
}

export interface UpgradeStep {
  version: string;
  image: string;
  /** The site image now running, when the release pins one. */
  siteImage?: string;
  /** The Caddy image now running, when the release pins another than the running one. */
  caddyImage?: string;
  backup: string;
  migrationsApplied: number;
  /** From stopping the old server to the new one answering /readyz. */
  downtimeMs: number;
  dataMigrations: string[];
}

export interface UpgradeResult {
  /** Release keys added to the pinned keyring by the release source's rotation statements. */
  keysAdded: string[];
  from: string;
  to: string;
  path: string[];
  steps: UpgradeStep[];
}

/** Doctor failed: the checks travel with the error so `--json` shows them. */
export class DoctorFailed extends CliError {
  constructor(checks: Check[]) {
    const failed = checks.filter((c) => c.status === "fail");
    super(
      "doctor_failed",
      `doctor found problems: ${failed.map((c) => `${c.name}: ${c.detail}`).join("; ")}`,
      { checks },
    );
  }
}

/**
 * Hook for data migrations: resumable background jobs a release ships to rewrite stored documents
 * (VERSIONING.md, "Database changes"). None exist yet. When the first one lands, this enqueues the
 * release's jobs and returns their names; the admin shows their progress.
 */
async function startDataMigrations(_inst: Install, _m: ReleaseManifest): Promise<string[]> {
  return [];
}

/** Makes one of the release's images present locally and returns its image id. */
async function prepareImage(ref: string): Promise<string> {
  if (ref.startsWith("sha256:")) {
    // A local image id (docker load, or a test build): never pulled, must already be here.
    const id = await localImageId(ref);
    if (id !== ref)
      throw new CliError(
        "image_missing",
        `image ${ref} is not on this Docker host (load it first)`,
      );
    return id;
  }
  progress(`pulling ${ref}`);
  // By digest: Docker checks the content against it.
  await runOk("docker", ["pull", ref]);
  const id = await localImageId(ref);
  if (!id) throw new CliError("image_missing", `pulled ${ref} but cannot find it locally`);
  return id;
}

/**
 * Upgrades the install along the supported path, one release at a time. Each step: doctor, backup,
 * pull, check the image's migrations against the manifest, migrate with the new image, recreate the
 * server on the new image and wait for /readyz, then the site on its new image and wait for its
 * health check, write the new images into .env, and last recreate Caddy when the release pins
 * another image of it. The server goes first: the old site works against
 * the new server, which serves the protocols before its own, and a new site never meets an old
 * server.
 *
 * A failed migrate step changes nothing else: the runner rolled a failing file back, the files
 * before it stay applied (expand/contract keeps the running release working on them), and the old
 * server never stopped. The error names the file the runner reports as failed, if any, the files
 * that applied, the backup and the command that restores it, for an operator who wants the
 * database as it was. A server or site that does not come up gets the previous images back, server
 * and site both, on the migrated database. A Caddy that does not come up gets its previous image
 * back; the server and the site stay on the release.
 */
export async function upgrade(
  inst: Install,
  o: UpgradeOptions & { backupDir: string },
): Promise<UpgradeResult> {
  const from = inst.release;
  if (!from) {
    throw new CliError(
      "dev_build",
      "this install runs a development build (ODEON_RELEASE is empty): upgrades start from a release",
    );
  }
  // The pinned keyring, with the rotations the release source carries that a trusted key signed,
  // and every manifest verified against it: what `odeon release verify` checks.
  const { keyring, added, releases } = await verifyReleaseSource(o);
  if (added.length) {
    writeKeyring(o.keyringFile, keyring);
    progress(`release keys added to ${o.keyringFile}: ${added.join(", ")}`);
  }
  const manifests = new Map<string, ReleaseManifest>(
    releases.map((r) => [r.manifest.version, r.manifest]),
  );
  const path = upgradePath(from, [...manifests.values()], { to: o.to, channel: o.channel });
  const result: UpgradeResult = {
    keysAdded: added,
    from,
    to: path.at(-1) ?? from,
    path,
    steps: [],
  };
  if (path.length === 0) {
    progress(`already at ${from}`);
    return result;
  }
  progress(`upgrade path: ${[from, ...path].join(" -> ")}`);

  for (const version of path) {
    result.steps.push(await step(inst, manifests.get(version)!, o));
  }
  return result;
}

async function step(
  inst: Install,
  m: ReleaseManifest,
  o: DoctorOptions & { backupDir: string },
): Promise<UpgradeStep> {
  const prev = { image: inst.image, release: inst.release };
  progress(`--- ${prev.release} -> ${m.version}`);

  progress("running doctor");
  const d = await doctor(inst, o);
  if (!d.ok) throw new DoctorFailed(d.checks);

  progress("taking a backup");
  const b = await backup(inst, o.backupDir);
  progress(`backup written to ${b.dir}`);

  const ref = m.images.server;
  const newId = await prepareImage(ref);
  // Every image is here before anything changes. Caddy only where it runs (the caddy profile).
  const siteRef = m.images.site;
  const siteId = siteRef ? await prepareImage(siteRef) : null;
  const caddyRunning = (await inst.container("caddy"))?.State === "running";
  const caddyRef = caddyRunning ? m.images.caddy : undefined;
  const caddyId = caddyRef ? await prepareImage(caddyRef) : null;

  // Read-only check of the new image's migrations against the signed manifest, before anything runs.
  const before = await inst.migrationStatus(ref);
  if (before.codeHead !== m.migrations.head) {
    throw new CliError(
      "manifest_mismatch",
      `image ${ref} ships migrations up to ${before.codeHead}, manifest says ${m.migrations.head}`,
    );
  }
  for (const [v, sum] of Object.entries(m.migrations.checksums ?? {})) {
    if (before.checksums[v] !== sum) {
      throw new CliError(
        "manifest_mismatch",
        `migration ${v} in ${ref} does not match the manifest checksum`,
      );
    }
  }
  const newEnv: Record<string, string> = {
    ODEON_IMAGE: ref,
    ODEON_RELEASE: m.version,
    ...(siteRef ? { ODEON_SITE_IMAGE: siteRef } : {}),
  };

  progress(`migrating with ${m.version}`);
  const mig = await inst.compose(["run", "--rm", "migrate"], { env: newEnv });
  if (mig.code !== 0) {
    progress(`migration failed; the database and ${prev.release} stay as they are`);
    const failure = migrateFailure(mig.stdout, mig.stderr);
    throw await migrationFailed(inst, m, ref, before.pending, prev.release, b.dir, failure);
  }

  await auditOperator(inst, {
    action: "operator.upgrade",
    summary: { command: "upgrade", from: prev.release, to: m.version },
  }).catch((err: Error) => progress(`warning: no audit entry for the upgrade: ${err.message}`));

  // Compose stops the old container and starts the new one. Behind Caddy visitors do not see it:
  // `lb_try_duration` holds their requests until the new container accepts connections, and the
  // site serves from memory meanwhile. Starting the new version next to the old one stays open.
  progress(`starting the ${m.version} server`);
  const t0 = Date.now();
  let downtimeMs = 0;
  try {
    await inst.composeOk(["up", "-d", "--no-deps", "server"], { env: newEnv });
    await inst.waitReady(120_000);
    const running = await inst.serverImageId();
    if (running !== newId)
      throw new CliError("wrong_image", `server runs ${running}, expected ${newId}`);
    downtimeMs = Date.now() - t0;
    if (siteRef) {
      progress(`starting the ${m.version} site`);
      await inst.composeOk(["up", "-d", "--no-deps", "site"], { env: newEnv });
      await inst.waitHealthy("site");
      const site = await inst.imageIdOf("site");
      if (site !== siteId)
        throw new CliError("wrong_image", `site runs ${site}, expected ${siteId}`);
    }
  } catch (err) {
    progress(`${m.version} did not come up, putting ${prev.release} back`);
    // The database stays migrated: expand/contract keeps it usable by the previous release.
    try {
      await inst.composeOk(["up", "-d", "--no-deps", "server"]);
      await inst.waitReady(120_000);
      if (siteRef) {
        await inst.composeOk(["up", "-d", "--no-deps", "site"]);
        await inst.waitHealthy("site");
      }
    } catch (again) {
      throw new CliError(
        "rollback_failed",
        `${m.version} did not start and the previous images did not come back: ${(again as Error).message}\nbackup: ${b.dir}`,
      );
    }
    throw new CliError(
      "start_failed",
      `${m.version} did not start (${(err as Error).message.split("\n")[0]}); ${prev.release} is running again`,
    );
  }
  inst.setEnv(newEnv);
  progress(`now running ${m.version}`);

  // Caddy last, and only when the release pins another image than the running one. Listening
  // stops for about a second.
  let caddyImage: string | undefined;
  if (caddyRef && caddyId !== (await inst.imageIdOf("caddy"))) {
    progress(`starting Caddy of ${m.version}`);
    const caddyEnv = { ...newEnv, ODEON_CADDY_IMAGE: caddyRef };
    try {
      await inst.composeOk(["up", "-d", "--no-deps", "caddy"], { env: caddyEnv });
      await inst.waitHealthy("caddy", 60_000);
      const running = await inst.imageIdOf("caddy");
      if (running !== caddyId)
        throw new CliError("wrong_image", `caddy runs ${running}, expected ${caddyId}`);
    } catch (err) {
      progress(`Caddy of ${m.version} did not come up, putting the previous one back`);
      await inst.composeOk(["up", "-d", "--no-deps", "caddy"]).catch(() => {});
      throw new CliError(
        "caddy_failed",
        `${m.version} runs, but its Caddy did not start (${(err as Error).message.split("\n")[0]}); the previous Caddy image is back`,
      );
    }
    inst.setEnv({ ODEON_CADDY_IMAGE: caddyRef });
    caddyImage = caddyRef;
  }

  return {
    version: m.version,
    image: ref,
    ...(siteRef ? { siteImage: siteRef } : {}),
    ...(caddyImage ? { caddyImage } : {}),
    backup: b.dir,
    migrationsApplied: before.pending.length,
    downtimeMs,
    dataMigrations: await startDataMigrations(inst, m),
  };
}

/** Quotes `s` for a POSIX shell when it holds anything but safe characters. */
function shellArg(s: string): string {
  return /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replaceAll("'", `'\\''`)}'`;
}

/** What a failed migrate step reported about itself. */
export interface MigrateFailure {
  /** The file the runner ran and rolled back (`9003_name`); null when no file failed. */
  file: string | null;
  /** The step's own error. */
  reason: string;
}

/**
 * Reads the `db.migrate_failed` line the migrate step prints when the runner fails. Without it
 * (the step failed before the runner or after it, or the container did not start) no file failed,
 * and the reason is the error line of stderr, or its tail.
 */
export function migrateFailure(stdout: string, stderr: string): MigrateFailure {
  const line = stdout
    .trim()
    .split("\n")
    .findLast((l) => l.includes('"db.migrate_failed"'));
  if (line) {
    try {
      const j = JSON.parse(line) as { file?: string | null; message?: string };
      return {
        file: j.file ? j.file.replace(/\.sql$/, "") : null,
        reason: j.message ?? "migrate failed",
      };
    } catch {
      // Not ours after all: fall through to stderr.
    }
  }
  const lines = stderr.trim().split("\n");
  return {
    file: null,
    reason: lines.find((l) => /^\w*Error: /.test(l)) ?? lines.slice(-5).join("\n"),
  };
}

/**
 * The error for a failed migrate step. Names the failed file only when the runner reported it.
 * Reads the migration status again for the files of this upgrade that applied and the first still
 * pending; the status read failing only leaves them out.
 */
export async function migrationFailed(
  inst: Install,
  m: ReleaseManifest,
  ref: string,
  pending: string[],
  running: string | null,
  backupDir: string,
  failure: MigrateFailure,
): Promise<CliError> {
  let applied: string[] | undefined;
  let firstPending: string | null | undefined;
  try {
    const after = await inst.migrationStatus(ref);
    applied = pending.filter((f) => !after.pending.includes(f));
    firstPending = after.pending[0] ?? null;
  } catch (err) {
    progress(`warning: cannot read the migration status: ${(err as Error).message}`);
  }
  const { file: failed, reason } = failure;
  const restoreCmd = `odeon restore ${shellArg(backupDir)} --force --dir ${shellArg(inst.dir)}`;
  const parts = [
    failed
      ? `migration ${failed} of ${m.version} failed and was rolled back`
      : `migrating to ${m.version} failed`,
    applied === undefined
      ? `the migrations of ${m.version} that ran before the failure stay applied`
      : applied.length > 0
        ? `${applied.join(", ")} of ${m.version} stay applied`
        : `no migration of ${m.version} was applied`,
  ];
  if (firstPending && firstPending !== failed)
    parts.push(`${firstPending} is the first still pending`);
  return new CliError(
    "migration_failed",
    `${parts.join("; ")}; ${running} keeps running on the database as it is.\n` +
      `${reason}\n` +
      `To put the database back as it was before the upgrade, discarding everything written since: ${restoreCmd}`,
    {
      failed,
      applied: applied ?? null,
      firstPending: firstPending ?? null,
      backup: backupDir,
      restore: restoreCmd,
    },
  );
}
