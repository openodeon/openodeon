/**
 * Real installs for the end-to-end tests: Postgres 17 in Docker (a container named `adm-e2e-pg-*`
 * on a free loopback port), the migrate step, an owner and an organization written as `odeon init`
 * does, and a server process (`apps/server/src/main.ts`) serving the built admin at /admin.
 *
 * There are several installs, so that spec files run side by side without reading each other's
 * rows or sign-in codes: one database each in the one Postgres, copied from the migrated first,
 * and one server each. A worker has its own, and the specs that build on each other's data
 * (CHAIN) share one more, which they use one after the other.
 *
 * With ADMIN_E2E_BASE_URL set, the tests run against an install that is already up (the Compose
 * test), and read sign-in codes with the command in ADMIN_E2E_LOGS_CMD.
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createWriteStream, existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "@playwright/test";

export const repo = join(import.meta.dirname, "..", "..", "..");

export interface StackInfo {
  baseUrl: string;
  ownerEmail: string;
  orgSlug: string;
  orgName: string;
  /** Where the server writes its log (local stack only). */
  logFile?: string;
  /** The Postgres container (local stack only). */
  container?: string;
}

const sh = (cmd: string, args: string[], input?: string) =>
  execFileSync(cmd, args, { encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"] });

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.unref();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const a = s.address();
      s.close(() => (typeof a === "object" && a ? resolve(a.port) : reject(new Error("no port"))));
    });
  });
}

/** Better Auth's id format: 32 random letters and digits. */
const newId = () =>
  [...randomBytes(32)]
    .map((b) => "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"[b % 62])
    .join("");

async function waitFor(check: () => boolean | Promise<boolean>, what: string, ms = 60_000) {
  const end = Date.now() + ms;
  for (;;) {
    try {
      if (await check()) return;
    } catch {
      // not yet
    }
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

export interface LocalStack extends StackInfo {
  stop: () => Promise<void>;
}

/**
 * The spec files that build on each other's data, in the order they run (playwright.config.ts
 * makes each a project that depends on the one before): admin.spec.ts makes summer-fest, the next
 * two fill it, and the last two read every screen of it.
 */
export const CHAIN = ["admin", "organizer", "program", "pseudo", "screens"];

/** The install the running test uses: its address, and where its server logs. */
export function install(): { baseUrl: string; logFile?: string } {
  const stacks = process.env.ADMIN_E2E_STACKS;
  if (!stacks) return { baseUrl: process.env.ADMIN_E2E_BASE_URL! };
  const all = JSON.parse(stacks) as { baseUrl: string; logFile: string }[];
  const info = test.info();
  // The chain's install is the last one; a worker's is the one of its number.
  return all[CHAIN.includes(info.project.name) ? all.length - 1 : info.parallelIndex]!;
}

export async function startStack(): Promise<LocalStack> {
  const { stacks, stop } = await startStacks(1);
  return { ...stacks[0]!, stop };
}

/** `count` installs on one Postgres, and what stops them all. */
export async function startStacks(
  count: number,
): Promise<{ stacks: StackInfo[]; stop: () => Promise<void> }> {
  const tag = randomBytes(3).toString("hex");
  // ADMIN_E2E_PREFIX names the container when several worktrees share one Docker.
  const container = `${process.env.ADMIN_E2E_PREFIX ?? "adm"}-e2e-pg-${tag}`;
  const ownerPassword = randomBytes(12).toString("hex");
  const appPassword = randomBytes(12).toString("hex");
  sh("docker", [
    "run",
    "-d",
    "--rm",
    "--name",
    container,
    "--label",
    "openodeon.test=admin-e2e",
    "-e",
    "POSTGRES_USER=odeon_owner",
    "-e",
    `POSTGRES_PASSWORD=${ownerPassword}`,
    "-e",
    "POSTGRES_DB=openodeon",
    "-p",
    "127.0.0.1::5432",
    "postgres:17",
    // Every install's server keeps a pool of its own.
    "-c",
    "max_connections=500",
  ]);
  const stopPg = () => {
    try {
      sh("docker", ["rm", "-f", container]);
    } catch {
      // already gone
    }
  };
  try {
    await waitFor(() => {
      sh("docker", ["exec", container, "pg_isready", "-U", "odeon_owner", "-d", "openodeon"]);
      // pg_isready answers before the init scripts finish; a query tells the server is really up.
      sh("docker", [
        "exec",
        container,
        "psql",
        "-U",
        "odeon_owner",
        "-d",
        "openodeon",
        "-c",
        "SELECT 1",
      ]);
      return true;
    }, "postgres");
  } catch (e) {
    stopPg();
    throw e;
  }
  const pgPort = sh("docker", ["port", container, "5432/tcp"])
    .trim()
    .split("\n")[0]!
    .split(":")
    .at(-1)!;
  const psql = (database: string, sql: string) =>
    sh(
      "docker",
      [
        "exec",
        "-i",
        container,
        "psql",
        "-v",
        "ON_ERROR_STOP=1",
        "-U",
        "odeon_owner",
        "-d",
        database,
      ],
      sql,
    );
  const started: LocalStack[] = [];
  const stop = async () => {
    await Promise.all(started.map((s) => s.stop()));
    stopPg();
  };
  try {
    const ownerUrl = `postgres://odeon_owner:${ownerPassword}@127.0.0.1:${pgPort}/openodeon`;
    execFileSync("node", [join(repo, "packages/db/scripts/migrate.ts")], {
      env: {
        ...process.env,
        ODEON_MIGRATE_DATABASE_URL: ownerUrl,
        ODEON_APP_DB_USER: "odeon_server",
        ODEON_APP_DB_PASSWORD: appPassword,
      },
      stdio: "pipe",
    });
    const ids = { user: newId(), org: newId(), member: newId() };
    psql(
      "openodeon",
      `BEGIN;
INSERT INTO users (id, name, email, email_verified) VALUES ('${ids.user}', 'owner', '${OWNER_EMAIL}', false);
INSERT INTO organizations (id, name, slug, created_at) VALUES ('${ids.org}', '${ORG_NAME}', '${ORG_SLUG}', now());
INSERT INTO members (id, organization_id, user_id, role, created_at) VALUES ('${ids.member}', '${ids.org}', '${ids.user}', 'owner', now());
INSERT INTO instance_admins (user_id) VALUES ('${ids.user}');
COMMIT;`,
    );
    // The other installs' databases are copies of the first, made before any server connects.
    const databases = ["openodeon"];
    for (let i = 1; i < count; i++) {
      databases.push(`openodeon_${i}`);
      psql("postgres", `CREATE DATABASE openodeon_${i} TEMPLATE openodeon;`);
    }
    const servers = await Promise.allSettled(
      databases.map((database) =>
        startServer({
          container,
          databaseUrl: `postgres://odeon_server:${appPassword}@127.0.0.1:${pgPort}/${database}`,
        }),
      ),
    );
    for (const s of servers) if (s.status === "fulfilled") started.push(s.value);
    const failed = servers.find((s) => s.status === "rejected");
    if (failed) throw failed.reason;
  } catch (e) {
    await stop();
    throw e;
  }
  return { stacks: started.map(({ stop: _, ...info }) => info), stop };
}

const ORG_SLUG = "e2e-fest";
const ORG_NAME = "E2E Fest";
const OWNER_EMAIL = "owner@e2e.test";

/** A server process on its own database, files and port. */
async function startServer(o: { container: string; databaseUrl: string }): Promise<LocalStack> {
  const { container } = o;
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const dir = mkdtempSync(join(tmpdir(), "adm-e2e-"));
  const logFile = join(dir, "server.log");
  const log = createWriteStream(logFile);
  // The URL import test fetches from a server on this machine, which the server refuses.
  const allowLocal = join(import.meta.dirname, "allow-local-fetch.ts");
  const server: ChildProcess = spawn(
    "node",
    ["--import", pathToFileURL(allowLocal).href, join(repo, "apps/server/src/main.ts")],
    {
      env: {
        ...process.env,
        NODE_ENV: "test",
        ODEON_CONFIG_VERSION: "1",
        ODEON_DATABASE_URL: o.databaseUrl,
        ODEON_BASE_URL: baseUrl,
        ODEON_PORT: String(port),
        ODEON_AUTH_SECRET: randomBytes(24).toString("hex"),
        ODEON_SECRETS_KEY: randomBytes(32).toString("hex"),
        ODEON_FILES_DIR: join(dir, "files"),
        ODEON_SMTP_URL: "",
        // Where preview links point: the journey spec opens their path on startSite().
        ODEON_SITE_URL: "http://site.e2e.test",
        // Push notifications complete without APNs or FCM credentials (the fake transport).
        ODEON_PUSH_TRANSPORT: "fake",
        ODEON_SIGN_IN_LIMITS: "false",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  server.stdout!.pipe(log);
  server.stderr!.pipe(log);
  const stop = async () => {
    server.kill("SIGTERM");
    await new Promise((r) => setTimeout(r, 500));
    if (server.exitCode === null) server.kill("SIGKILL");
  };
  try {
    await waitFor(async () => (await fetch(`${baseUrl}/readyz`)).ok, "the server", 90_000);
  } catch (e) {
    await stop();
    throw new Error(
      `${(e as Error).message}\n${existsSync(logFile) ? readFileSync(logFile, "utf8") : ""}`,
    );
  }
  return {
    baseUrl,
    ownerEmail: OWNER_EMAIL,
    orgSlug: ORG_SLUG,
    orgName: ORG_NAME,
    logFile,
    container,
    stop,
  };
}

/** What the server of the running test's install logged so far. */
function serverLog(): string {
  if (process.env.ADMIN_E2E_LOGS_CMD) return sh("sh", ["-c", process.env.ADMIN_E2E_LOGS_CMD]);
  const { logFile } = install();
  return logFile && existsSync(logFile) ? readFileSync(logFile, "utf8") : "";
}

/** The last sign-in code logged for `email` (without SMTP, codes go to the log). */
export async function codeFor(email: string, after = 0): Promise<string> {
  let found: string | undefined;
  await waitFor(
    () => {
      const lines = serverLog()
        .split("\n")
        .filter((l) => l.includes('"auth.otp"') && l.includes(`"${email}"`));
      if (lines.length <= after) return false;
      found = /"otp":"(\d{6})"/.exec(lines.at(-1)!)?.[1];
      return Boolean(found);
    },
    `a code for ${email}`,
    20_000,
  );
  return found!;
}

/** How many codes were logged for `email` so far. */
export function codesSent(email: string): number {
  return serverLog()
    .split("\n")
    .filter((l) => l.includes('"auth.otp"') && l.includes(`"${email}"`)).length;
}

export interface SiteProcess {
  /** The site's address: `http://127.0.0.1:{port}`. */
  url: string;
  logFile: string;
  stop: () => Promise<void>;
}

/**
 * The public site (`apps/site/src/main.ts`) against the stack's server, for the spec that reads a
 * published page. The site finds the event by host; `127.0.0.1` resolves to none, so it
 * serves `ODEON_SITE_EVENT` (the event's slug), its single-site fallback. It answers `/healthz`
 * once it listens, and exits at start without the renderer's client build (`pnpm build`), which
 * this reports at once with the site's log.
 */
export async function startSite(o: { apiUrl: string; event: string }): Promise<SiteProcess> {
  const port = await freePort();
  const dir = mkdtempSync(join(tmpdir(), "adm-e2e-site-"));
  const logFile = join(dir, "site.log");
  const log = createWriteStream(logFile);
  const child: ChildProcess = spawn("node", [join(repo, "apps/site/src/main.ts")], {
    env: {
      ...process.env,
      NODE_ENV: "test",
      ODEON_API_URL: o.apiUrl,
      ODEON_SITE_PORT: String(port),
      ODEON_SITE_EVENT: o.event,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout!.pipe(log);
  child.stderr!.pipe(log);
  const url = `http://127.0.0.1:${port}`;
  const stop = async () => {
    child.kill("SIGTERM");
    await new Promise((r) => setTimeout(r, 300));
    if (child.exitCode === null) child.kill("SIGKILL");
  };
  // A site that exits at start (no client build, a bad variable) is reported at once.
  const exited = new Promise<never>((_, reject) =>
    child.once("exit", (code) => reject(new Error(`the site exited with code ${code}`))),
  );
  exited.catch(() => {});
  try {
    await Promise.race([
      waitFor(async () => (await fetch(`${url}/healthz`)).ok, "the site", 30_000),
      exited,
    ]);
  } catch (e) {
    await stop();
    throw new Error(`${(e as Error).message}\n${readFileSync(logFile, "utf8")}`);
  }
  return { url, logFile, stop };
}
