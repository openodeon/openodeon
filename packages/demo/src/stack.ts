/**
 * The demo install: Postgres 17 in Docker (container `openodeon-demo-pg`, data in the volume
 * `openodeon-demo-pgdata`, or `ODEON_DEMO_CONTAINER` and `ODEON_DEMO_VOLUME`), the migrate step, and the server and one website per event as
 * processes of this checkout. Its passwords, uploaded files and server log are in `.demo/` at the
 * repository root, so the install is the same one every time until `reset()`.
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createConnection } from "node:net";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { codesFrom, ensureInbox, type Inbox } from "./inbox.ts";

export const repo = join(import.meta.dirname, "..", "..", "..");
// ODEON_DEMO_DIR, with another container, volume and ports, runs a second install beside the first.
const dir = process.env.ODEON_DEMO_DIR || join(repo, ".demo");
const stateFile = join(dir, "state.json");
const CONTAINER = process.env.ODEON_DEMO_CONTAINER || "openodeon-demo-pg";
const VOLUME = process.env.ODEON_DEMO_VOLUME || "openodeon-demo-pgdata";

export const ORG_SLUG = "demo";
/** One member per role (packages/core/src/access/permissions.ts). The first is the owner. */
export const PEOPLE = ["owner", "admin", "editor", "translator", "viewer"].map((role) => ({
  role,
  email: `${role}@demo.test`,
  name: `${role[0]!.toUpperCase()}${role.slice(1)} Demo`,
}));

const port = (name: string, fallback: number) => Number(process.env[name] || fallback);
export const PORTS = {
  postgres: port("ODEON_DEMO_PG_PORT", 55440),
  server: port("ODEON_DEMO_PORT", 3000),
  /** The first website; the next events follow on the next ports. */
  site: port("ODEON_DEMO_SITE_PORT", 3001),
};

/** Where this machine reaches the server. The demo's own requests and the admin use it. */
const LOCAL_URL = `http://localhost:${PORTS.server}`;
/**
 * The address the server gives out in the links it makes (ODEON_BASE_URL): an app preview link and
 * its QR code, a website preview link. ODEON_DEMO_BASE_URL sets it to this machine's address on the
 * network (http://192.168.1.20:3000), so a phone on the same Wi-Fi can open them; `lanUrl()` finds
 * that address.
 */
export function publicUrl(value = process.env.ODEON_DEMO_BASE_URL): string {
  if (!value) return LOCAL_URL;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`ODEON_DEMO_BASE_URL is not an address: ${value}`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`ODEON_DEMO_BASE_URL must start with http:// or https://: ${value}`);
  }
  return value.replace(/\/+$/, "");
}

/**
 * The server at this machine's address on the local network, which `--lan` gives out in the links:
 * the first IPv4 address of an interface that is neither the loopback nor link-local (169.254.x.x,
 * what an interface without a network gives itself).
 */
export function lanUrl(interfaces = networkInterfaces()): string {
  for (const addresses of Object.values(interfaces)) {
    for (const a of addresses ?? []) {
      if (a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254.")) {
        return `http://${a.address}:${PORTS.server}`;
      }
    }
  }
  throw new Error(
    "--lan found no address on a local network: join one, or set ODEON_DEMO_BASE_URL",
  );
}

/**
 * The first website's address in the links the server makes (ODEON_SITE_URL): on the host of
 * ODEON_DEMO_BASE_URL when it names one, so a phone opens it too, else on localhost.
 */
export function siteUrl(links: string, value = process.env.ODEON_DEMO_BASE_URL): string {
  const host = value ? new URL(links).hostname : "localhost";
  return `http://${host}:${PORTS.site}`;
}

interface State {
  ownerPassword: string;
  appPassword: string;
  authSecret: string;
  /** ODEON_SECRETS_KEY: what the server seals stored credentials and signs media URLs with. */
  secretsKey: string;
  /** The operator API's token. Absent in a state file from before it existed. */
  operatorToken?: string;
}

/**
 * portless (https://github.com/vercel-labs/portless) gives each local server a name instead of a
 * port: `https://odeon-demo.localhost`, or whatever top-level domain its proxy serves. The demo
 * keeps its ports and registers each as a static route, so nothing changes without the option.
 */
const PORTLESS_NAME = process.env.ODEON_DEMO_PORTLESS_NAME || "odeon-demo";

/** Registers `name` for a local port with portless and returns the address it serves it at. */
function portlessRoute(name: string, p: number): string {
  let list: string;
  try {
    sh("portless", ["alias", name, String(p), "--force"]);
    list = sh("portless", ["list"]);
  } catch (e) {
    const detail = ((e as { stderr?: string }).stderr || (e as Error).message).trim();
    throw new Error(
      `portless could not register ${name}: ${detail}\nInstall it with \`npm install -g portless\` and start its proxy once with \`portless proxy start\`.`,
      { cause: e },
    );
  }
  // "  https://odeon-demo.localhost  ->  localhost:3000  (alias)"
  for (const line of list.split("\n")) {
    const m = /^\s*(https?:\/\/(\S+))\s+->\s+\S+:(\d+)/.exec(line);
    if (m && Number(m[3]) === p && m[2]!.startsWith(`${name}.`)) return m[1]!;
  }
  throw new Error(`portless registered ${name} but does not list it: run \`portless list\``);
}

const sh = (cmd: string, args: string[], input?: string) =>
  execFileSync(cmd, args, { encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"] });

const quiet = (cmd: string, args: string[]): string | undefined => {
  try {
    return sh(cmd, args).trim();
  } catch {
    return undefined;
  }
};

/**
 * Until `check` holds. `child` is the process it waits on: when that one has exited there is
 * nothing to wait for, and this throws at once.
 */
async function waitFor(
  check: () => boolean | Promise<boolean>,
  what: string,
  ms = 90_000,
  child?: ChildProcess,
) {
  const end = Date.now() + ms;
  for (;;) {
    if (child && child.exitCode !== null) throw new Error(`${what} stopped`);
    try {
      if (await check()) return;
    } catch {
      // not yet
    }
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

const inUse = (p: number) =>
  new Promise<boolean>((resolve) => {
    const s = createConnection({ port: p, host: "127.0.0.1" });
    s.once("connect", () => {
      s.destroy();
      resolve(true);
    });
    s.once("error", () => resolve(false));
  });

/** Better Auth's id format: 32 random letters and digits. */
const newId = () =>
  [...randomBytes(32)]
    .map((b) => "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"[b % 62])
    .join("");

/** Removes the demo install: the database, its files and its passwords. */
export function reset(): void {
  quiet("docker", ["rm", "-f", CONTAINER]);
  quiet("docker", ["volume", "rm", VOLUME]);
  rmSync(dir, { recursive: true, force: true });
}

export interface Stack {
  /** The server from this machine: `http://localhost:<port>`. */
  baseUrl: string;
  /** Where to open the admin: `publicUrl` behind portless, else `baseUrl`. */
  adminUrl: string;
  /** A token of the operator API (`/v1/instance`), the same one at every start. */
  operatorToken: string;
  /** The server in the links it makes; `baseUrl` unless ODEON_DEMO_BASE_URL or `lan` names another. */
  publicUrl: string;
  logFile: string;
  /** The inbox the install's mail goes to (`mail`); without it the install sends none. */
  inbox?: Inbox;
  /**
   * The newest sign-in code for `email`. The server logs it when it has no SMTP; with the inbox it
   * mails it, and the stack copies each code from the inbox to the log, where the scripts that
   * sign in read it (`session.ts`).
   */
  code(email: string): Promise<string>;
  /** Called for every sign-in code from now on. */
  onCode(listener: (email: string, code: string) => void): void;
  /** Runs SQL as the database's owner (`psql`), for what no API writes: the insights' counters. */
  sql(text: string): void;
  /** Starts the website of each event, in order, and returns their addresses. */
  startSites(slugs: string[]): Promise<string[]>;
  stop(): Promise<void>;
}

export async function startStack(
  log: (s: string) => void,
  options: { portless?: boolean; lan?: boolean; mail?: boolean } = {},
): Promise<Stack> {
  // Before anything starts, so a mistyped address stops here. ODEON_DEMO_BASE_URL comes before `lan`.
  const named = process.env.ODEON_DEMO_BASE_URL || (options.lan ? lanUrl() : undefined);
  let linksUrl = publicUrl(named);
  const binding = join(repo, "crates", "bindings-node");
  if (!readdirSync(binding).some((f) => f.endsWith(".node"))) {
    throw new Error("the Rust core is not built: run `pnpm build` first");
  }
  // What the websites serve; a build from before the site existed does not have it.
  if (!existsSync(join(repo, "packages", "renderer-web", "dist", "client-assets.js"))) {
    throw new Error("the website's renderer is not built: run `pnpm build` first");
  }
  if (!existsSync(join(repo, "apps", "admin", "dist", "index.html"))) {
    log("building the admin");
    sh("pnpm", ["--dir", repo, "--filter", "@openodeon/admin", "build"]);
  }
  for (const p of [PORTS.server, PORTS.site]) {
    if (await inUse(p)) {
      throw new Error(
        `port ${p} is in use: stop what listens there, or set ODEON_DEMO_PORT / ODEON_DEMO_SITE_PORT`,
      );
    }
  }

  const running = quiet("docker", ["inspect", "-f", "{{.State.Running}}", CONTAINER]);
  const hasData = quiet("docker", ["volume", "inspect", VOLUME]) !== undefined;
  if (!existsSync(stateFile) && (running !== undefined || hasData)) {
    throw new Error(
      "a demo database exists but .demo/state.json (its passwords) does not: run with --reset",
    );
  }
  mkdirSync(dir, { recursive: true });
  if (!existsSync(stateFile)) {
    const fresh: State = {
      ownerPassword: randomBytes(12).toString("hex"),
      appPassword: randomBytes(12).toString("hex"),
      authSecret: randomBytes(24).toString("hex"),
      secretsKey: randomBytes(32).toString("hex"),
    };
    writeFileSync(stateFile, JSON.stringify(fresh, null, 2), { mode: 0o600 });
  }
  const state = JSON.parse(readFileSync(stateFile, "utf8")) as State;
  if (!state.operatorToken) {
    state.operatorToken = `odeon_op_${randomBytes(32).toString("base64url")}`;
    writeFileSync(stateFile, JSON.stringify(state, null, 2), { mode: 0o600 });
  }
  const operatorToken = state.operatorToken;

  if (running === undefined) {
    log("starting Postgres");
    sh("docker", [
      "run",
      "-d",
      "--name",
      CONTAINER,
      "--label",
      "openodeon.demo=1",
      "-e",
      "POSTGRES_USER=odeon_owner",
      "-e",
      `POSTGRES_PASSWORD=${state.ownerPassword}`,
      "-e",
      "POSTGRES_DB=openodeon",
      "-v",
      `${VOLUME}:/var/lib/postgresql/data`,
      "-p",
      `127.0.0.1:${PORTS.postgres}:5432`,
      "postgres:17",
    ]);
  } else if (running !== "true") {
    log("starting Postgres");
    sh("docker", ["start", CONTAINER]);
  }
  const psql = (sql: string) =>
    sh(
      "docker",
      [
        "exec",
        "-i",
        CONTAINER,
        "psql",
        "-v",
        "ON_ERROR_STOP=1",
        "-U",
        "odeon_owner",
        "-d",
        "openodeon",
      ],
      sql,
    );
  await waitFor(() => {
    // pg_isready answers before the init scripts finish; a query tells the server is really up.
    psql("SELECT 1");
    return true;
  }, "postgres");

  log("applying migrations");
  const pgPort = sh("docker", ["port", CONTAINER, "5432/tcp"])
    .trim()
    .split("\n")[0]!
    .split(":")
    .at(-1)!;
  execFileSync("bun", [join(repo, "packages/db/scripts/migrate.ts")], {
    env: {
      ...process.env,
      ODEON_MIGRATE_DATABASE_URL: `postgres://odeon_owner:${state.ownerPassword}@127.0.0.1:${pgPort}/openodeon`,
      ODEON_APP_DB_USER: "odeon_server",
      ODEON_APP_DB_PASSWORD: state.appPassword,
    },
    stdio: "pipe",
  });

  // The organization and its members, written with owner rights as `odeon init` does: nobody can
  // sign in yet. Each statement does nothing when its row is already there.
  psql(
    [
      "BEGIN;",
      `INSERT INTO organizations (id, name, slug, created_at)
         SELECT '${newId()}', 'Demo', '${ORG_SLUG}', now()
         WHERE NOT EXISTS (SELECT 1 FROM organizations WHERE slug = '${ORG_SLUG}');`,
      ...PEOPLE.flatMap((p) => [
        `INSERT INTO users (id, name, email, email_verified)
           SELECT '${newId()}', '${p.name}', '${p.email}', true
           WHERE NOT EXISTS (SELECT 1 FROM users WHERE email = '${p.email}');`,
        `INSERT INTO members (id, organization_id, user_id, role, created_at)
           SELECT '${newId()}', o.id, u.id, '${p.role}', now() FROM organizations o, users u
           WHERE o.slug = '${ORG_SLUG}' AND u.email = '${p.email}' AND NOT EXISTS
             (SELECT 1 FROM members m WHERE m.organization_id = o.id AND m.user_id = u.id);`,
      ]),
      `INSERT INTO instance_admins (user_id)
         SELECT u.id FROM users u WHERE u.email = '${PEOPLE[0]!.email}'
           AND NOT EXISTS (SELECT 1 FROM instance_admins a WHERE a.user_id = u.id);`,
      // What `odeon operator token create` writes: the token's sha256.
      `INSERT INTO operator_tokens (name, token_hash)
         VALUES ('demo', '${createHash("sha256").update(operatorToken).digest("hex")}')
         ON CONFLICT (token_hash) DO NOTHING;`,
      "COMMIT;",
    ].join("\n"),
  );

  const baseUrl = LOCAL_URL;
  const logFile = join(dir, "server.log");
  const codes: { email: string; code: string }[] = [];
  const listeners: ((email: string, code: string) => void)[] = [];
  const children: ChildProcess[] = [];
  const found = (email: string, code: string) => {
    codes.push({ email, code });
    for (const l of listeners) l(email, code);
  };
  // With the inbox the install sends its mail there, from an address of its own (the inbox is
  // shared), and each code it mails is copied to the log, as the line the server writes without
  // SMTP.
  const inbox = options.mail ? await ensureInbox(log) : undefined;
  const mailFrom = `demo-${PORTS.server}@demo.test`;
  const seen = new Set<string>();
  let reading = false;
  const readInbox = async () => {
    if (!inbox || reading) return;
    reading = true;
    try {
      for (const c of await codesFrom(inbox, mailFrom)) {
        if (seen.has(c.id)) continue;
        seen.add(c.id);
        appendFileSync(
          logFile,
          `inbox ${JSON.stringify({ msg: "auth.otp", email: c.email, otp: c.code })}\n`,
        );
        found(c.email, c.code);
      }
    } catch {
      // The inbox was stopped: the next read finds it again.
    } finally {
      reading = false;
    }
  };
  // The codes of an earlier run are not this run's.
  if (inbox) for (const c of await codesFrom(inbox, mailFrom)) seen.add(c.id);
  const inboxTimer = inbox ? setInterval(() => void readInbox(), 500) : undefined;
  const start = (name: string, script: string, env: Record<string, string>) => {
    // Without Bun's reading of a `.env` in the working directory: the install is what is set here.
    const child = spawn("bun", ["--no-env-file", join(repo, script)], {
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    children.push(child);
    for (const stream of [child.stdout!, child.stderr!]) {
      createInterface({ input: stream }).on("line", (line) => {
        appendFileSync(logFile, `${name} ${line}\n`);
        if (!line.includes('"auth.otp"')) return;
        const email = /"email":"([^"]+)"/.exec(line)?.[1];
        const code = /"otp":"(\d+)"/.exec(line)?.[1];
        if (email && code) found(email, code);
      });
    }
    return child;
  };

  /** The last lines `name` logged, for the error of a process that did not start. */
  const tail = (name: string) =>
    existsSync(logFile)
      ? readFileSync(logFile, "utf8")
          .split("\n")
          .filter((line) => line.startsWith(`${name} `))
          .slice(-30)
          .join("\n")
      : "";

  const routes: string[] = [];
  const route = (name: string, p: number) => {
    const url = portlessRoute(name, p);
    routes.push(name);
    return url;
  };
  const stop = async () => {
    clearInterval(inboxTimer);
    for (const name of routes) quiet("portless", ["alias", "--remove", name]);
    for (const c of children) c.kill("SIGTERM");
    await new Promise((r) => setTimeout(r, 500));
    for (const c of children) if (c.exitCode === null) c.kill("SIGKILL");
    // The data stays in the volume.
    quiet("docker", ["stop", CONTAINER]);
  };

  // The links the server makes name its portless address, unless ODEON_DEMO_BASE_URL or `lan`
  // names one.
  if (options.portless) {
    const url = route(PORTLESS_NAME, PORTS.server);
    if (!named) linksUrl = url;
  }
  log("starting the server");
  const server = start("server", "apps/server/src/main.ts", {
    ODEON_CONFIG_VERSION: "1",
    ODEON_DATABASE_URL: `postgres://odeon_server:${state.appPassword}@127.0.0.1:${pgPort}/openodeon`,
    ODEON_BASE_URL: linksUrl,
    // The events have no hostname, so a form's own page is shared as
    // `{ODEON_SITE_URL}/form/{eventId}/{key}`: the first website, which answers that path for
    // every event. Website preview links and an app's links to the website are made on it too.
    ODEON_SITE_URL: siteUrl(linksUrl, named),
    // The admin stays on localhost, where the browser gives it a secure context, so the server
    // accepts sign-ins from there when its links name another address.
    ODEON_TRUSTED_ORIGINS: linksUrl === baseUrl ? "" : baseUrl,
    ODEON_PORT: String(PORTS.server),
    ODEON_AUTH_SECRET: state.authSecret,
    ODEON_SECRETS_KEY: state.secretsKey,
    ODEON_FILES_DIR: join(dir, "files"),
    ODEON_SMTP_URL: inbox?.smtpUrl ?? "",
    ODEON_MAIL_FROM: inbox ? `openodeon demo <${mailFrom}>` : "",
    // Pushes go nowhere and need no credentials: each is logged as push.fake_send.
    ODEON_PUSH_TRANSPORT: "fake",
    ODEON_SIGN_IN_LIMITS: "false",
  });
  try {
    await waitFor(async () => (await fetch(`${baseUrl}/readyz`)).ok, "the server", 90_000, server);
  } catch (e) {
    await stop();
    throw new Error(`${(e as Error).message}\n${tail("server")}`, { cause: e });
  }

  return {
    baseUrl,
    adminUrl: options.portless ? linksUrl : baseUrl,
    operatorToken,
    publicUrl: linksUrl,
    logFile,
    ...(inbox ? { inbox } : {}),
    async code(email) {
      let found: string | undefined;
      await waitFor(
        () => {
          found = codes.findLast((c) => c.email === email)?.code;
          return found !== undefined;
        },
        `a sign-in code for ${email}`,
        20_000,
      );
      return found!;
    },
    onCode(listener) {
      listeners.push(listener);
    },
    sql(text) {
      psql(text);
    },
    async startSites(slugs) {
      const urls: string[] = [];
      for (const [i, slug] of slugs.entries()) {
        const p = PORTS.site + i;
        const name = `site:${slug}`;
        const site = start(name, "apps/site/src/main.ts", {
          ODEON_API_URL: baseUrl,
          ODEON_SITE_EVENT: slug,
          ODEON_SITE_PORT: String(p),
        });
        await waitFor(
          async () => (await fetch(`http://localhost:${p}/healthz`)).ok,
          `the site of ${slug}`,
          90_000,
          site,
        ).catch((e: Error) => {
          throw new Error(`${e.message}\n${tail(name)}`, { cause: e });
        });
        urls.push(
          options.portless ? route(`${slug}.${PORTLESS_NAME}`, p) : `http://localhost:${p}`,
        );
      }
      return urls;
    },
    stop,
  };
}
