import { existsSync, statfsSync } from "node:fs";
import { dirname, join } from "node:path";
import { localImageId, type Install, type MigrationState } from "../install.ts";
import { findManifests, verifyManifest, type VerifiedManifest } from "../manifest.ts";
import { readKeyring, validAt, type ReleaseKeyring } from "../release-keys.ts";
import { acrossOrgsSql } from "../owner-rls.ts";
import { externalPostgresCheck } from "./doctor-external.ts";

export type CheckStatus = "ok" | "warn" | "fail" | "skip";

export interface Check {
  name: string;
  status: CheckStatus;
  detail: string;
}

export interface DoctorOptions {
  /** Where backups go, for the disk space check. */
  backupDir: string;
  releasesDir: string;
  /** Manifest files given with --manifest; otherwise found in releasesDir. */
  manifests: string[];
  /** The pinned release keyring (`<dir>/release-keys.json`). */
  keyringFile: string;
  /**
   * `--offline`: require no transparency log entry. Otherwise the signatures of keys with
   * `transparencyLog` need theirs.
   */
  offline: boolean;
}

/** Config file versions this CLI and the server understand (ODEON_CONFIG_VERSION). */
export const KNOWN_CONFIG_VERSIONS = ["1"];
export const POSTGRES_MAJOR = 17;
/** Below this much free space on a data volume or the backup directory, doctor fails. */
export const MIN_FREE_BYTES = 1024 ** 3;

const gib = (n: number) => `${(n / 1024 ** 3).toFixed(1)} GiB`;

/** Parses the second line of `df -Pk <path>`: available bytes. */
function dfAvailable(out: string): number | null {
  const cols = out.trim().split("\n")[1]?.trim().split(/\s+/);
  const kb = Number(cols?.[3]);
  return Number.isFinite(kb) ? kb * 1024 : null;
}

function diskCheck(name: string, free: number | null, where: string): Check {
  if (free === null)
    return { name, status: "fail", detail: `could not read free space of ${where}` };
  return {
    name,
    status: free < MIN_FREE_BYTES ? "fail" : "ok",
    detail: `${gib(free)} free on ${where}${free < MIN_FREE_BYTES ? ` (needs at least ${gib(MIN_FREE_BYTES)})` : ""}`,
  };
}

/**
 * Checks an install before an upgrade, or on demand. Never changes anything. Every check runs even
 * when an earlier one fails, so the operator sees the whole picture at once.
 */
export async function doctor(
  inst: Install,
  o: DoctorOptions,
): Promise<{ ok: boolean; checks: Check[] }> {
  const checks: Check[] = [];
  const add = (c: Check) => checks.push(c);
  const guard = async (name: string, fn: () => Promise<Check>) => {
    try {
      add(await fn());
    } catch (err) {
      add({ name, status: "fail", detail: (err as Error).message.split("\n")[0]! });
    }
  };

  const env = inst.env();
  const cv = env.get("ODEON_CONFIG_VERSION") ?? "";
  add({
    name: "config",
    status: KNOWN_CONFIG_VERSIONS.includes(cv) ? "ok" : "fail",
    detail: KNOWN_CONFIG_VERSIONS.includes(cv)
      ? `ODEON_CONFIG_VERSION ${cv}`
      : `ODEON_CONFIG_VERSION "${cv}" is not one this CLI knows (${KNOWN_CONFIG_VERSIONS.join(", ")})`,
  });

  add(secretsCheck(env));
  add(apiHostCheck(env));
  add(proxyCheck(env));

  const pgUp = await inst.postgresHealthy().catch(() => false);
  if (env.get("ODEON_PG_HOST")) {
    // An external database: its own checks, and no volume to measure.
    add(await externalPostgresCheck(inst, pgUp));
    add({ name: "disk.database", status: "skip", detail: "the database is external" });
  } else if (!pgUp) {
    add({
      name: "postgres",
      status: "fail",
      detail: "postgres container is not running and healthy",
    });
  } else {
    await guard("postgres", async () => {
      const num = Number(await inst.psql("SELECT current_setting('server_version_num')"));
      const major = Math.floor(num / 10000);
      return {
        name: "postgres",
        status: major === POSTGRES_MAJOR ? "ok" : "fail",
        detail:
          major === POSTGRES_MAJOR
            ? `Postgres ${major}`
            : `Postgres ${major}, expected ${POSTGRES_MAJOR}`,
      };
    });
    await guard("disk.database", async () => {
      const r = await inst.composeOk([
        "exec",
        "-T",
        "postgres",
        "df",
        "-Pk",
        "/var/lib/postgresql/data",
      ]);
      return diskCheck("disk.database", dfAvailable(r.stdout), "the database volume");
    });
  }

  if (inst.filesDriver === "local") {
    await guard("disk.files", async () => {
      const r = await inst.composeOk([
        "run",
        "--rm",
        "--no-deps",
        "-T",
        "server",
        "df",
        "-Pk",
        "/data/files",
      ]);
      return diskCheck("disk.files", dfAvailable(r.stdout), "the files volume");
    });
  } else {
    add({ name: "disk.files", status: "skip", detail: "files are in S3" });
  }

  await guard("disk.backups", async () => {
    let d = o.backupDir;
    while (!existsSync(d) && dirname(d) !== d) d = dirname(d);
    const s = statfsSync(d);
    return diskCheck("disk.backups", s.bavail * s.bsize, o.backupDir);
  });

  let mig: MigrationState | undefined;
  if (pgUp) {
    await guard("migrations", async () => {
      const s = await inst.migrationStatus();
      mig = s;
      if (s.changed.length > 0) {
        return {
          name: "migrations",
          status: "fail",
          detail: `applied migrations changed since they ran: ${s.changed.join(", ")}`,
        };
      }
      if (s.pending.length > 0) {
        return {
          name: "migrations",
          status: "fail",
          detail: `pending: ${s.pending.join(", ")} (run \`odeon migrate\`)`,
        };
      }
      if (s.unknown.length > 0) {
        return {
          name: "migrations",
          status: "warn",
          detail: `database is ahead of the code (from a newer release): ${s.unknown.join(", ")}`,
        };
      }
      return { name: "migrations", status: "ok", detail: `up to date at ${s.codeHead}` };
    });
  } else {
    add({ name: "migrations", status: "skip", detail: "postgres is not running" });
  }

  if (pgUp) {
    await guard("site-event", () => siteEventCheck(inst, env));
  } else {
    add({ name: "site-event", status: "skip", detail: "postgres is not running" });
  }

  if (pgUp && mig) {
    const m = mig;
    await guard("jobs", () => jobsCheck(inst, m));
  } else {
    add({ name: "jobs", status: "skip", detail: "postgres or migration status unavailable" });
  }
  // Data migrations run as background jobs (VERSIONING.md). None exist yet; when the first one
  // lands, this reads its runs from job_runs.
  add({ name: "data-migrations", status: "ok", detail: "none" });
  // Plugins are not built. Once they are, this checks each one's `engines` range.
  add({ name: "plugins", status: "ok", detail: "none installed" });

  await guard("server", async () => {
    const r = await inst.readyz();
    return r.status === 200
      ? { name: "server", status: "ok", detail: "/readyz 200" }
      : {
          name: "server",
          status: "fail",
          detail: `/readyz ${r.status || "unreachable"} ${r.body}`.trim(),
        };
  });

  let keyring: ReleaseKeyring | undefined;
  await guard("release-keys", async () => {
    if (!existsSync(o.keyringFile)) {
      return {
        name: "release-keys",
        status: "warn",
        detail: `no pinned release keyring at ${o.keyringFile}: \`odeon upgrade\` refuses to run without one`,
      };
    }
    keyring = readKeyring(o.keyringFile);
    const now = new Date().toISOString();
    const current = keyring.keys.filter((k) => validAt(k, now)).map((k) => k.id);
    return {
      name: "release-keys",
      status: current.length ? "ok" : "warn",
      detail: `${o.keyringFile}: ${current.length ? `current ${current.join(", ")}` : "no key is valid now"}${
        o.offline ? "; --offline: transparency log not checked" : ""
      }`,
    };
  });

  if (keyring) {
    const ring = keyring;
    await guard("release", () => releaseCheck(inst, o, ring));
  } else {
    add({ name: "release", status: "skip", detail: "no pinned release keyring" });
  }

  return { ok: !checks.some((c) => c.status === "fail"), checks };
}

/** The shortest secret the server accepts (apps/server/src/config.ts). */
export const MIN_SECRET_LENGTH = 32;

/**
 * The server's two secrets (deploy/compose/README.md, "Secrets"): both set, long enough, and not
 * the same, since rotating the auth secret must not touch what the secrets key sealed. The keys of
 * `ODEON_SECRETS_KEY_PREVIOUS` are as long, and none is the current one or the auth secret.
 */
export function secretsCheck(env: Map<string, string>): Check {
  const name = "secrets";
  const auth = env.get("ODEON_AUTH_SECRET") ?? "";
  const key = env.get("ODEON_SECRETS_KEY") ?? "";
  const previous = (env.get("ODEON_SECRETS_KEY_PREVIOUS") ?? "")
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);
  const problems: string[] = [];
  for (const [k, v] of [
    ["ODEON_AUTH_SECRET", auth],
    ["ODEON_SECRETS_KEY", key],
  ] as const) {
    if (!v) problems.push(`${k} is not set`);
    else if (v.length < MIN_SECRET_LENGTH)
      problems.push(`${k} is shorter than ${MIN_SECRET_LENGTH} characters`);
  }
  if (key && key === auth) problems.push("ODEON_SECRETS_KEY is the same as ODEON_AUTH_SECRET");
  if (previous.some((k) => k.length < MIN_SECRET_LENGTH))
    problems.push(
      `a key of ODEON_SECRETS_KEY_PREVIOUS is shorter than ${MIN_SECRET_LENGTH} characters`,
    );
  if (previous.includes(key)) problems.push("ODEON_SECRETS_KEY_PREVIOUS lists the current key");
  if (auth && previous.includes(auth))
    problems.push("ODEON_SECRETS_KEY_PREVIOUS lists ODEON_AUTH_SECRET");
  if (problems.length) return { name, status: "fail", detail: problems.join("; ") };
  return {
    name,
    status: "ok",
    detail: `ODEON_AUTH_SECRET and ODEON_SECRETS_KEY are set and differ${
      previous.length
        ? `; ${previous.length} previous secrets key${previous.length > 1 ? "s" : ""}`
        : ""
    }`,
  };
}

/**
 * `ODEON_API_HOST` is the hostname of `ODEON_BASE_URL`: the proxy sends that host to the
 * server, and the server issues links and cookies for the base URL. An install without a proxy
 * sets no API host.
 */
export function apiHostCheck(env: Map<string, string>): Check {
  const name = "api-host";
  const apiHost = env.get("ODEON_API_HOST") ?? "";
  if (!apiHost) return { name, status: "skip", detail: "ODEON_API_HOST is not set" };
  let host: string | null = null;
  try {
    host = new URL(env.get("ODEON_BASE_URL") ?? "").hostname;
  } catch {
    // An unreadable base URL disagrees with any host.
  }
  return host === apiHost.toLowerCase()
    ? { name, status: "ok", detail: `ODEON_API_HOST is the host of ODEON_BASE_URL (${host})` }
    : {
        name,
        status: "fail",
        detail: `ODEON_API_HOST is ${apiHost}, but ODEON_BASE_URL is ${env.get("ODEON_BASE_URL") || "not set"}: they must name the same host`,
      };
}

/** The Compose profiles `.env` turns on (`COMPOSE_PROFILES`, comma-separated). */
export const profilesOf = (env: Map<string, string>): string[] =>
  (env.get("COMPOSE_PROFILES") ?? "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);

/**
 * With the `caddy` profile, Caddy does not start without an ACME contact, and sends only
 * `ODEON_API_HOST` to the server: without it the admin and the API answer at `localhost` only.
 */
export function proxyCheck(env: Map<string, string>): Check {
  const name = "proxy";
  if (!profilesOf(env).includes("caddy"))
    return { name, status: "skip", detail: "the caddy profile is off (COMPOSE_PROFILES)" };
  if (!env.get("ODEON_ACME_EMAIL"))
    return {
      name,
      status: "fail",
      detail:
        "the caddy profile is on and ODEON_ACME_EMAIL is empty: Caddy does not start without it",
    };
  if (!env.get("ODEON_API_HOST"))
    return {
      name,
      status: "warn",
      detail: "ODEON_API_HOST is not set: Caddy sends only localhost to the server",
    };
  const issuer = env.get("ODEON_TLS_ISSUER") || "acme";
  if (issuer !== "acme" && issuer !== "internal")
    return { name, status: "fail", detail: `ODEON_TLS_ISSUER is ${issuer}: acme or internal` };
  return {
    name,
    status: "ok",
    detail: `Caddy, API host ${env.get("ODEON_API_HOST")}, certificates from ${issuer === "acme" ? "Let's Encrypt" : "Caddy's internal CA"}`,
  };
}

/**
 * `ODEON_SITE_EVENT` is the slug of the event the site serves on a host that resolves to no event
 *. There is no lookup from slug to event id, so the site asks for the slug on every
 * check of its pointer, and a slug that events of several organizations use serves nothing.
 */
export async function siteEventCheck(inst: Install, env: Map<string, string>): Promise<Check> {
  const name = "site-event";
  const slug = env.get("ODEON_SITE_EVENT") ?? "";
  if (!slug) return { name, status: "skip", detail: "ODEON_SITE_EVENT is not set" };
  const q = acrossOrgsSql(
    `SELECT o.slug FROM events e JOIN organizations o ON o.id = e.org_id
WHERE e.slug = current_setting('odeon.arg_slug') AND e.deleted_at IS NULL`,
    { slug },
  );
  const rows = JSON.parse(await inst.psql(q.sql, q.vars)) as { slug: string }[];
  const orgs = rows.map((r) => r.slug).sort();
  return siteEventResult(slug, orgs);
}

export function siteEventResult(slug: string, orgs: string[]): Check {
  const name = "site-event";
  if (orgs.length === 1)
    return { name, status: "ok", detail: `ODEON_SITE_EVENT ${slug} is an event of ${orgs[0]}` };
  if (orgs.length === 0)
    return {
      name,
      status: "warn",
      detail: `ODEON_SITE_EVENT ${slug} names no event: hosts without a domain of their own get 404`,
    };
  // A warning, not a failure: hosts with a domain still route, and an upgrade need not wait.
  return {
    name,
    status: "warn",
    detail: `ODEON_SITE_EVENT ${slug} is ambiguous: organizations ${orgs.join(", ")} each have an event with that slug, so the site serves none of them on hosts without a domain. Rename the slug in all but one, or give the event a domain and unset ODEON_SITE_EVENT`,
  };
}

/**
 * graphile-worker's schema is installed and current (the migrate step does it), and how
 * many job runs are unfinished or failed, and how many jobs graphile-worker gave up on. Runs as the
 * owner, counting each organization's runs (job_runs forces row-level security on an owner that
 * is not a superuser).
 */
async function jobsCheck(inst: Install, mig: MigrationState): Promise<Check> {
  const name = "jobs";
  const w = mig.workerSchema;
  if (!w.upToDate) {
    return {
      name,
      status: "fail",
      detail: `graphile-worker schema ${w.applied === null ? "not installed" : `at ${w.applied}`}, the image needs ${w.head} (run \`odeon migrate\`)`,
    };
  }
  const runs = acrossOrgsSql(`SELECT
  (SELECT count(*) FROM job_runs WHERE status IN ('queued', 'running')) AS unfinished,
  (SELECT count(*) FROM job_runs WHERE status = 'failed') AS failed`);
  const perOrg = JSON.parse(await inst.psql(runs.sql, runs.vars)) as {
    unfinished: number;
    failed: number;
  }[];
  const unfinished = perOrg.reduce((n, r) => n + Number(r.unfinished), 0);
  const failedRuns = perOrg.reduce((n, r) => n + Number(r.failed), 0);
  const failedJobs = Number(
    await inst.psql("SELECT count(*) FROM graphile_worker.jobs WHERE attempts >= max_attempts"),
  );
  const detail = `graphile-worker schema at ${w.applied}; job runs: ${unfinished} unfinished, ${failedRuns} failed; ${failedJobs} jobs out of attempts`;
  return { name, status: failedRuns || failedJobs ? "warn" : "ok", detail };
}

/** The running image against the signed manifest of the install's release, when there is one. */
async function releaseCheck(
  inst: Install,
  o: DoctorOptions,
  keyring: ReleaseKeyring,
): Promise<Check> {
  const name = "release";
  const release = inst.release;
  if (!release)
    return { name, status: "skip", detail: "development build (ODEON_RELEASE is empty)" };
  const files = o.manifests.length > 0 ? o.manifests : findManifests(o.releasesDir);
  let verified: VerifiedManifest | undefined;
  for (const f of files) {
    if (f.split(/[/\\]/).at(-2) !== release && !o.manifests.includes(f)) continue;
    const v = await verifyManifest(f, { keyring, offline: o.offline });
    if (v.manifest.version === release) verified = v;
  }
  const manifest = verified?.manifest;
  if (!verified || !manifest)
    return { name, status: "warn", detail: `no manifest for ${release} found in ${o.releasesDir}` };

  const ref = manifest.images.server;
  const want = ref.startsWith("sha256:") ? ref : await localImageId(ref);
  const running = await inst.serverImageId();
  if (!running) return { name, status: "fail", detail: "server is not running" };
  if (want !== running) {
    return {
      name,
      status: "fail",
      detail: `server runs ${running}, manifest ${release} pins ${ref}`,
    };
  }
  // The signed manifest pins the image by its digest, which names its content: an image with a
  // signature of its own would prove nothing more.
  const detail = `${release}: manifest signature verified, server runs the pinned image`;
  return { name, status: "ok", detail };
}

export function backupDirOf(inst: Install, out?: string): string {
  return out ?? join(inst.dir, "backups");
}
