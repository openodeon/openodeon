/**
 * A real install for the end-to-end tests: Postgres 17 in Docker (a container named `adm-e2e-pg-*`
 * on a free loopback port), the migrate step, an owner and an organization written as `odeon init`
 * does, and a server process (`apps/server/src/main.ts`) serving the built admin at /admin.
 *
 * The run has one install: global-setup.ts starts it and puts its address in ADMIN_E2E_BASE_URL
 * and its log file in ADMIN_E2E_LOG_FILE. Each spec makes an event of its own in it.
 *
 * With ADMIN_E2E_BASE_URL set beforehand, the tests run against an install that is already up
 * (the Compose test), and read sign-in codes with the command in ADMIN_E2E_LOGS_CMD.
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createWriteStream, existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const repo = join(import.meta.dirname, "..", "..", "..");

export interface LocalStack {
  baseUrl: string;
  ownerEmail: string;
  orgSlug: string;
  /** Where the server writes its log. */
  logFile: string;
  stop: () => Promise<void>;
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

export async function startStack(): Promise<LocalStack> {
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
  try {
    const ownerUrl = `postgres://odeon_owner:${ownerPassword}@127.0.0.1:${pgPort}/openodeon`;
    execFileSync("bun", [join(repo, "packages/db/scripts/migrate.ts")], {
      env: {
        ...process.env,
        ODEON_MIGRATE_DATABASE_URL: ownerUrl,
        ODEON_APP_DB_USER: "odeon_server",
        ODEON_APP_DB_PASSWORD: appPassword,
      },
      stdio: "pipe",
    });
    const ids = { user: newId(), org: newId(), member: newId() };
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
        "openodeon",
      ],
      `BEGIN;
INSERT INTO users (id, name, email, email_verified) VALUES ('${ids.user}', 'owner', '${OWNER_EMAIL}', false);
INSERT INTO organizations (id, name, slug, created_at) VALUES ('${ids.org}', '${ORG_NAME}', '${ORG_SLUG}', now());
INSERT INTO members (id, organization_id, user_id, role, created_at) VALUES ('${ids.member}', '${ids.org}', '${ids.user}', 'owner', now());
INSERT INTO instance_admins (user_id) VALUES ('${ids.user}');
COMMIT;`,
    );
    const server = await startServer(
      `postgres://odeon_server:${appPassword}@127.0.0.1:${pgPort}/openodeon`,
    );
    return {
      ...server,
      stop: async () => {
        await server.stop();
        stopPg();
      },
    };
  } catch (e) {
    stopPg();
    throw e;
  }
}

const ORG_SLUG = "e2e-fest";
const ORG_NAME = "E2E Fest";
const OWNER_EMAIL = "owner@e2e.test";

/** The server process, on files and a port of its own. */
async function startServer(databaseUrl: string): Promise<LocalStack> {
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const dir = mkdtempSync(join(tmpdir(), "adm-e2e-"));
  const logFile = join(dir, "server.log");
  const log = createWriteStream(logFile);
  const server: ChildProcess = spawn(
    "bun",
    ["--no-env-file", join(repo, "apps/server/src/main.ts")],
    {
      env: {
        ...process.env,
        NODE_ENV: "test",
        ODEON_CONFIG_VERSION: "1",
        ODEON_DATABASE_URL: databaseUrl,
        ODEON_BASE_URL: baseUrl,
        ODEON_PORT: String(port),
        ODEON_AUTH_SECRET: randomBytes(24).toString("hex"),
        ODEON_SECRETS_KEY: randomBytes(32).toString("hex"),
        ODEON_FILES_DIR: join(dir, "files"),
        ODEON_SMTP_URL: "",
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
  return { baseUrl, ownerEmail: OWNER_EMAIL, orgSlug: ORG_SLUG, logFile, stop };
}

/** What the install's server logged so far. */
function serverLog(): string {
  if (process.env.ADMIN_E2E_LOGS_CMD) return sh("sh", ["-c", process.env.ADMIN_E2E_LOGS_CMD]);
  const logFile = process.env.ADMIN_E2E_LOG_FILE;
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

interface SiteProcess {
  /** The site's address: `http://127.0.0.1:{port}`. */
  url: string;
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
  const child: ChildProcess = spawn("bun", ["--no-env-file", join(repo, "apps/site/src/main.ts")], {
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
  return { url, stop };
}
