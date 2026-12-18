import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AGENT_TOKEN_PREFIX, agentTokenHash } from "@openodeon/core";
import { ensureAppRole, migrate, migrateWorkerSchema } from "@openodeon/db";
import pg from "pg";
import { inject } from "vitest";
import { freshDatabase, asUser } from "../../../packages/db/test/helpers.ts";
import { createApp } from "../src/app.ts";
import { createAuth } from "../src/auth.ts";
import { loadConfig, type Config } from "../src/config.ts";
import { createContainer, type Container, type ContainerOverrides } from "../src/container.ts";
import { createLogger } from "../src/log.ts";
import { createMailer } from "../src/mail.ts";

export { freshDatabase };

export const BASE_URL = "http://localhost:3000";

export function localFiles(maxBytes = 1024 * 1024): Config["files"] {
  return { driver: "local", dir: mkdtempSync(join(tmpdir(), "odeon-files-")), maxBytes };
}

export function s3Files(maxBytes = 1024 * 1024): Config["files"] {
  const s3 = inject("s3");
  return { driver: "s3", maxBytes, region: "us-east-1", forcePathStyle: true, ...s3 };
}

/** Changes to the test configuration: a group (`site`, `push`, `forms`) takes the keys given. */
export type ConfigChanges = { [K in keyof Config]?: Config[K] | Partial<Config[K]> };

/**
 * The configuration tests run with: the environment's defaults, a secrets key of its own, mail
 * to the log and pushes to the fake transport, with `changes` on top.
 */
export function testConfig(
  o: { databaseUrl: string; baseUrl?: string; files?: Config["files"] },
  changes: ConfigChanges = {},
): Config {
  const config: Config = {
    ...loadConfig({
      ODEON_CONFIG_VERSION: "1",
      ODEON_DATABASE_URL: o.databaseUrl,
      ODEON_BASE_URL: o.baseUrl ?? BASE_URL,
      ODEON_AUTH_SECRET: "test-secret-test-secret-test-secret-0123456789",
      ODEON_SECRETS_KEY: randomBytes(32).toString("hex"),
      ODEON_PUSH_TRANSPORT: "fake",
      ODEON_SIGN_IN_LIMITS: "false",
      ODEON_CORE_BINDING: process.env.ODEON_CORE_BINDING,
    }),
    files: o.files ?? localFiles(),
  };
  const merged = { ...config } as Record<string, unknown>;
  for (const [key, value] of Object.entries(changes)) {
    const current = merged[key];
    merged[key] =
      current !== null && typeof current === "object" && !Array.isArray(current)
        ? { ...current, ...(value as object) }
        : value;
  }
  return merged as unknown as Config;
}

/** What a test gives a container: parts replaced, and changes to the test configuration. */
export type TestContainerOptions = ContainerOverrides & {
  baseUrl?: string;
  files?: Config["files"];
  config?: ConfigChanges;
};

/**
 * A container on `pool`, as `testServer` makes its own: for a second app on the same database.
 * Media has no public origin unless `media` is given.
 */
export function testContainer(o: TestContainerOptions & { pool: pg.Pool }): Container {
  const { baseUrl, files, config, ...overrides } = o;
  return createContainer(
    testConfig({ databaseUrl: String(o.pool.options.connectionString), baseUrl, files }, config),
    { media: null, ...overrides },
  );
}

/** A migrated database, the app role, and the app wired to it. Log lines are kept in `logs`. */
export async function testServer(
  files: Config["files"] = localFiles(),
  extra: Omit<TestContainerOptions, "files" | "pool" | "log" | "auth"> & {
    /**
     * The database's owner is a login role without SUPERUSER or BYPASSRLS, as on a managed
     * Postgres, so row-level security applies to what `ownerUrl` does.
     */
    restrictedOwner?: boolean;
    /** The rate limits of /api/auth and sign-in, off in tests unless asked for. */
    signInLimits?: boolean;
  } = {},
) {
  const {
    restrictedOwner,
    signInLimits,
    baseUrl = BASE_URL,
    config: changes,
    ...overrides
  } = extra;
  let url = await freshDatabase();
  if (restrictedOwner) {
    const admin = new pg.Client({ connectionString: url });
    await admin.connect();
    const role = "odeon_t_owner_" + Math.random().toString(36).slice(2, 10);
    await admin.query(
      `CREATE ROLE ${role} LOGIN CREATEROLE NOSUPERUSER NOBYPASSRLS PASSWORD 'owner-pw'`,
    );
    await admin.query(`CREATE DATABASE t_${role} OWNER ${role}`);
    await admin.end();
    const owned = new URL(asUser(url, role, "owner-pw"));
    owned.pathname = `/t_${role}`;
    const adminOwned = new URL(url);
    adminOwned.pathname = `/t_${role}`;
    url = owned.toString();
    await migrate(url);
    await migrateWorkerSchema(url);
    // odeon_app may come from another test database; only a superuser may grant it then.
    await ensureAppRole(adminOwned.toString(), {
      user: "odeon_test_server",
      password: "server-pw",
    });
  } else {
    await migrate(url);
    await migrateWorkerSchema(url);
    await ensureAppRole(url, { user: "odeon_test_server", password: "server-pw" });
  }
  const appUrl = asUser(url, "odeon_test_server", "server-pw");
  const pool = new pg.Pool({ connectionString: appUrl });
  const logs: Record<string, unknown>[] = [];
  const log = createLogger((line) => logs.push(JSON.parse(line)));
  const config = testConfig({ databaseUrl: appUrl, baseUrl, files }, changes);
  const container = createContainer(config, {
    media: null,
    ...overrides,
    pool,
    log,
    ...(signInLimits !== undefined
      ? {
          auth: createAuth({
            pool,
            baseUrl,
            secret: config.authSecret,
            secrets: config.secrets,
            trustedOrigins: [],
            sendSignInCode: createMailer({ kind: "log" }, log).sendSignInCode,
            signInLimits,
          }),
        }
      : {}),
  });
  const { auth, jobs } = container;
  const secrets = config.secrets;
  const app = createApp(container);

  /** Sends a request to the app, with the session cookie when given. */
  const request = (path: string, init: RequestInit & { cookie?: string; json?: unknown } = {}) => {
    const headers = new Headers(init.headers);
    if (init.cookie) headers.set("cookie", init.cookie);
    let body = init.body;
    if (init.json !== undefined) {
      headers.set("content-type", "application/json");
      body = JSON.stringify(init.json);
    }
    headers.set("origin", baseUrl);
    return app.request(baseUrl + path, { ...init, headers, body });
  };

  /**
   * Gives `email` an account when it has none, as `odeon admin add` does: sign-in makes
   * accounts for invited addresses only.
   */
  const account = async (email: string): Promise<void> => {
    await pool.query(
      `INSERT INTO users (id, name, email, email_verified) VALUES ($1, '', $2, false)
       ON CONFLICT (email) DO NOTHING`,
      [randomBytes(16).toString("hex"), email.toLowerCase()],
    );
  };

  /**
   * Email OTP sign-in, reading the code from the dev logger. Returns the session cookie. The
   * address gets an account first (`account`), unless `account: false` leaves that to the sign-in.
   */
  const signIn = async (email: string, o: { account?: boolean } = {}): Promise<string> => {
    if (o.account !== false) await account(email);
    const sent = await request("/api/auth/email-otp/send-verification-otp", {
      method: "POST",
      json: { email, type: "sign-in" },
    });
    if (sent.status !== 200) throw new Error(`send otp: ${sent.status} ${await sent.text()}`);
    const line = logs.findLast((l) => l.event === "auth.otp" && l.email === email);
    if (!line) throw new Error("no otp logged");
    const res = await request("/api/auth/sign-in/email-otp", {
      method: "POST",
      json: { email, otp: line.otp },
    });
    if (res.status !== 200) throw new Error(`sign in: ${res.status} ${await res.text()}`);
    return cookieFrom(res);
  };

  /** Makes the user an instance admin, as `odeon init` does: with owner rights, not through the API. */
  const makeInstanceAdmin = async (email: string): Promise<void> => {
    const c = new pg.Client({ connectionString: url });
    await c.connect();
    try {
      await c.query(
        "INSERT INTO instance_admins (user_id) SELECT id FROM users WHERE email = $1 ON CONFLICT DO NOTHING",
        [email],
      );
    } finally {
      await c.end();
    }
  };

  /** Raw organization create request. Only instance admins may create organizations. */
  const requestCreateOrg = (cookie: string, slug: string) =>
    request("/api/auth/organization/create", {
      method: "POST",
      cookie,
      json: { name: slug, slug },
    });

  /**
   * Makes the signed-in user an instance admin, then creates an organization, which also makes it
   * the session's active organization.
   */
  const createOrg = async (cookie: string, slug: string): Promise<string> => {
    const me = await request("/api/auth/get-session", { cookie });
    await makeInstanceAdmin(((await me.json()) as { user: { email: string } }).user.email);
    const res = await request("/api/auth/organization/create", {
      method: "POST",
      cookie,
      json: { name: slug, slug },
    });
    if (res.status !== 200) throw new Error(`create org: ${res.status} ${await res.text()}`);
    return ((await res.json()) as { id: string }).id;
  };

  /**
   * Signs a new user in, adds them to `orgId` with `role` (as an owner would, with owner rights
   * here), and makes it their active organization. Returns their session cookie.
   */
  const memberWithRole = async (email: string, orgId: string, role: string): Promise<string> => {
    const cookie = await signIn(email);
    const c = new pg.Client({ connectionString: url });
    await c.connect();
    try {
      await c.query(
        `INSERT INTO members (id, organization_id, user_id, role, created_at)
         SELECT $1, $2, id, $3, now() FROM users WHERE email = $4`,
        [`m-${Math.random().toString(36).slice(2)}`, orgId, role, email],
      );
    } finally {
      await c.end();
    }
    const res = await request("/api/auth/organization/set-active", {
      method: "POST",
      cookie,
      json: { organizationId: orgId },
    });
    if (res.status !== 200) throw new Error(`set active: ${res.status} ${await res.text()}`);
    return cookie;
  };

  return {
    app,
    /** What the app is built from: its services, its queue and what its tasks work with. */
    container,
    auth,
    /** The secrets keyring the app and Better Auth share. */
    secrets,
    pool,
    jobs,
    memberWithRole,
    account,
    /** The migration owner's URL, for what `odeon` does with owner rights. */
    ownerUrl: url,
    /** The server role's URL. */
    appUrl,
    log,
    logs,
    request,
    signIn,
    makeInstanceAdmin,
    requestCreateOrg,
    createOrg,
    close: () => pool.end(),
  };
}

export function cookieFrom(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
}

/**
 * A build agent of the install, as `odeon build-agents add` makes one: its row with the sha256
 * of a new token. Answers the token.
 */
export async function addBuildAgent(
  pool: pg.Pool,
  name: string,
  platforms: string[] = ["ios", "android"],
): Promise<string> {
  const token = AGENT_TOKEN_PREFIX + randomBytes(32).toString("base64url");
  await pool.query("INSERT INTO build_agents (name, token_hash, platforms) VALUES ($1, $2, $3)", [
    name,
    agentTokenHash(token),
    platforms,
  ]);
  return token;
}
