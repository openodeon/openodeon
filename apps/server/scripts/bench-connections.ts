// Load test of the server's use of Postgres connections: `pnpm bench:connections`.
//
// Starts a Postgres that allows as few connections as a small managed database (25), a PgBouncer
// in transaction mode in front of it, and several server processes, then sends requests and jobs
// at them while counting the server role's connections in Postgres. It fails when the count
// passes the bound (the pooler's pool, and two direct connections per process: the listener, and
// its replacement while it rotates), when a process exits, or when a job is left over.
//
//   --tasks <n>       server processes (default 3)
//   --clients <n>     requests in flight at once (default 200)
//   --seconds <n>     how long (default 20)
//   --pool <n>        Postgres connections the pooler holds (default 12)
//   --direct          without the pooler: every process connects to Postgres itself. Requests
//                     and jobs fail when Postgres is full; no process may exit.
//
// Needs Docker. Everything it starts is removed when it ends.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import pg from "pg";

const PGBOUNCER_IMAGE =
  "edoburu/pgbouncer@sha256:8638aa563607256d3c7440437534195f1066a92b68015d89ae9d6b935b444a6d";
const MAX_CONNECTIONS = 25;
const ROLE = "odeon_server";
const BASE_URL = "http://localhost:3000";

const { values: args } = parseArgs({
  options: {
    tasks: { type: "string", default: "3" },
    clients: { type: "string", default: "200" },
    seconds: { type: "string", default: "20" },
    pool: { type: "string", default: "12" },
    direct: { type: "boolean", default: false },
  },
});
const tasks = Number(args.tasks);
const clients = Number(args.clients);
const seconds = Number(args.seconds);
const poolSize = Number(args.pool);
const pooled = !args.direct;

const repo = join(import.meta.dirname, "../../..");
const id = randomBytes(4).toString("hex");
const network = `odeon-bench-${id}`;
const pgName = `odeon-bench-pg-${id}`;
const bouncerName = `odeon-bench-pgbouncer-${id}`;
const dir = mkdtempSync(join(tmpdir(), "odeon-bench-"));
const ownerPassword = randomBytes(12).toString("hex");
const appPassword = randomBytes(12).toString("hex");

const sh = (cmd: string, argv: string[], input?: string) =>
  execFileSync(cmd, argv, { encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"] });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const say = (line: string) => process.stdout.write(line + "\n");

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
}

const hostPort = (container: string, port: number) =>
  sh("docker", ["port", container, `${port}/tcp`])
    .trim()
    .split("\n")[0]!
    .split(":")
    .at(-1)!;

async function until(what: string, fn: () => Promise<boolean>, ms = 60_000) {
  const end = Date.now() + ms;
  for (;;) {
    if (await fn().catch(() => false)) return;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await sleep(200);
  }
}

const servers: { port: number; child: ChildProcess; output: string[]; exit: number | null }[] = [];
let owner: pg.Pool | undefined;

async function cleanup() {
  for (const s of servers) s.child.kill("SIGKILL");
  await owner?.end().catch(() => {});
  for (const name of [bouncerName, pgName]) {
    try {
      sh("docker", ["rm", "-f", "-v", name]);
    } catch {
      // Not started.
    }
  }
  try {
    sh("docker", ["network", "rm", network]);
  } catch {
    // Not made.
  }
  rmSync(dir, { recursive: true, force: true });
}

async function main(): Promise<boolean> {
  say(
    `${tasks} server processes, ${clients} requests at once, ${seconds} s, Postgres max_connections ${MAX_CONNECTIONS}, ` +
      (pooled ? `PgBouncer pool ${poolSize}` : "no pooler"),
  );
  sh("docker", ["network", "create", network]);
  sh("docker", [
    "run", "-d", "--name", pgName, "--network", network, "--network-alias", "pg",
    "-e", "POSTGRES_USER=odeon_owner", "-e", `POSTGRES_PASSWORD=${ownerPassword}`,
    "-e", "POSTGRES_DB=openodeon", "-p", "127.0.0.1::5432",
    "postgres:17", "postgres", "-c", `max_connections=${MAX_CONNECTIONS}`, "-c", "fsync=off",
  ]); // prettier-ignore
  const pgPort = hostPort(pgName, 5432);
  const ownerUrl = `postgres://odeon_owner:${ownerPassword}@127.0.0.1:${pgPort}/openodeon`;
  owner = new pg.Pool({ connectionString: ownerUrl, max: 2 });
  owner.on("error", () => {});
  const db = owner;
  await until("Postgres", async () => (await db.query("SELECT 1")).rowCount === 1);

  execFileSync("node", [join(repo, "packages/db/scripts/migrate.ts")], {
    env: {
      ...process.env,
      ODEON_MIGRATE_DATABASE_URL: ownerUrl,
      ODEON_APP_DB_USER: ROLE,
      ODEON_APP_DB_PASSWORD: appPassword,
    },
    stdio: "pipe",
  });
  const directUrl = `postgres://${ROLE}:${appPassword}@127.0.0.1:${pgPort}/openodeon`;
  let serverUrl = directUrl;
  if (pooled) {
    // What a pooled install's operator sets once (deploy/cli/README.md).
    await db.query(`ALTER ROLE ${ROLE} SET statement_timeout = '30s'`);
    await db.query(`ALTER ROLE ${ROLE} SET idle_in_transaction_session_timeout = '60s'`);
    sh("docker", [
      "create", "--name", bouncerName, "--network", network, "-p", "127.0.0.1::6432",
      PGBOUNCER_IMAGE,
    ]); // prettier-ignore
    const ini = `[databases]
* = host=pg port=5432

[pgbouncer]
listen_addr = 0.0.0.0
listen_port = 6432
unix_socket_dir =
auth_type = scram-sha-256
auth_file = /etc/pgbouncer/userlist.txt
pool_mode = transaction
default_pool_size = ${poolSize}
max_client_conn = 2000
max_prepared_statements = 200
ignore_startup_parameters = extra_float_digits
`;
    for (const [name, content] of [
      ["pgbouncer.ini", ini],
      ["userlist.txt", `"${ROLE}" "${appPassword}"\n`],
    ] as const) {
      // `docker cp -` takes a tar: the file is made in the container instead.
      sh("docker", ["run", "--rm", "-i", "-v", `${dir}:/out`, "postgres:17", "sh", "-c", `cat > /out/${name} && chmod 644 /out/${name}`], content); // prettier-ignore
      sh("docker", ["cp", join(dir, name), `${bouncerName}:/etc/pgbouncer/${name}`]);
    }
    sh("docker", ["start", bouncerName]);
    serverUrl = `postgres://${ROLE}:${appPassword}@127.0.0.1:${hostPort(bouncerName, 6432)}/openodeon`;
  }

  const authSecret = randomBytes(24).toString("hex");
  const secretsKey = randomBytes(32).toString("hex");
  for (let i = 0; i < tasks; i++) {
    const port = await freePort();
    const child = spawn("bun", ["--no-env-file", join(repo, "apps/server/src/main.ts")], {
      env: {
        ...process.env,
        ODEON_CONFIG_VERSION: "1",
        ODEON_DATABASE_URL: serverUrl,
        ...(pooled ? { ODEON_DATABASE_DIRECT_URL: directUrl } : {}),
        ODEON_BASE_URL: BASE_URL,
        ODEON_PORT: String(port),
        ODEON_SERVER_TASKS: String(tasks),
        ODEON_AUTH_SECRET: authSecret,
        ODEON_SECRETS_KEY: secretsKey,
        ODEON_FILES_DIR: join(dir, "files"),
        ODEON_PUSH_TRANSPORT: "fake",
        ODEON_SIGN_IN_LIMITS: "false",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const server = { port, child, output: [] as string[], exit: null as number | null };
    const keep = (chunk: Buffer) => server.output.push(...chunk.toString().split("\n"));
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    child.on("exit", (code) => (server.exit = code ?? -1));
    servers.push(server);
    // One at a time: without a pooler, three starting at once already fill Postgres.
    await until(`server ${i} ready`, async () => {
      if (server.exit !== null) throw new Error(`server exited:\n${server.output.join("\n")}`);
      return (await fetch(`http://127.0.0.1:${port}/readyz`)).status === 200;
    });
  }

  // A user in an organization, as the admin's requests come from.
  const call = (port: number, path: string, init: RequestInit & { cookie?: string } = {}) =>
    fetch(`http://127.0.0.1:${port}${path}`, {
      ...init,
      headers: {
        origin: BASE_URL,
        ...(init.body ? { "content-type": "application/json" } : {}),
        ...(init.cookie ? { cookie: init.cookie } : {}),
      },
    });
  const cookieOf = (res: Response) =>
    res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; "); // prettier-ignore
  const email = "bench@example.test";
  const first = servers[0]!;
  await db.query("INSERT INTO users (id, name, email, email_verified) VALUES ($1, '', $2, false)", [
    randomBytes(16).toString("hex"),
    email,
  ]);
  await db.query("INSERT INTO instance_admins (user_id) SELECT id FROM users WHERE email = $1", [
    email,
  ]);
  await call(first.port, "/api/auth/email-otp/send-verification-otp", {
    method: "POST",
    body: JSON.stringify({ email, type: "sign-in" }),
  });
  const otpLine = first.output.find((l) => l.includes('"auth.otp"'));
  if (!otpLine) throw new Error("no sign-in code logged");
  const signedIn = await call(first.port, "/api/auth/sign-in/email-otp", {
    method: "POST",
    body: JSON.stringify({ email, otp: (JSON.parse(otpLine) as { otp: string }).otp }),
  });
  let cookie = cookieOf(signedIn);
  const made = await call(first.port, "/api/auth/organization/create", {
    method: "POST",
    cookie,
    body: JSON.stringify({ name: "bench", slug: "bench" }),
  });
  if (made.status !== 200) throw new Error(`create organization: ${made.status}`);
  cookie = cookieOf(made) || cookie;

  // The load: a session read and an organization's rows (a transaction under row-level security)
  // by turns, on every process; and jobs, added as the server adds them.
  let most = 0;
  let mostTotal = 0;
  let samples = 0;
  let refusedSamples = 0;
  const statuses = new Map<string, number>();
  let jobsAdded = 0;
  const end = Date.now() + seconds * 1000;
  const watch = (async () => {
    while (Date.now() < end) {
      try {
        const r = await db.query<{ role: number; total: number }>(
          `SELECT count(*) FILTER (WHERE usename = $1)::int AS role, count(*)::int AS total
             FROM pg_stat_activity WHERE backend_type = 'client backend'`,
          [ROLE],
        );
        samples++;
        most = Math.max(most, r.rows[0]!.role);
        mostTotal = Math.max(mostTotal, r.rows[0]!.total);
      } catch {
        refusedSamples++;
      }
      await sleep(50);
    }
  })();
  const adder = (async () => {
    const envelope = JSON.stringify({ orgId: null, runId: null, data: {} });
    while (Date.now() < end) {
      try {
        await db.query(
          "SELECT graphile_worker.add_job('app_links.cleanup', $1::json) FROM generate_series(1, 5)",
          [envelope],
        );
        jobsAdded += 5;
      } catch {
        // Postgres is full (without a pooler): the job is not added.
      }
      await sleep(100);
    }
  })();
  const client = async (n: number) => {
    for (let i = 0; Date.now() < end; i++) {
      const server = servers[(n + i) % servers.length]!;
      const path = i % 2 === 0 ? "/api/auth/get-session" : "/v1/job-runs";
      let key: string;
      try {
        const res = await call(server.port, path, { cookie });
        await res.arrayBuffer();
        key = String(res.status);
      } catch {
        key = "failed";
      }
      statuses.set(key, (statuses.get(key) ?? 0) + 1);
    }
  };
  await Promise.all([watch, adder, ...Array.from({ length: clients }, (_, n) => client(n))]);

  // What was added runs to the end.
  let left = -1;
  await until(
    "jobs done",
    async () => {
      left = (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM graphile_worker.jobs"))
        .rows[0]!.n;
      return left === 0;
    },
    60_000,
  ).catch(() => {});

  const requests = [...statuses.values()].reduce((a, b) => a + b, 0);
  const ok = statuses.get("200") ?? 0;
  const exited = servers.filter((s) => s.exit !== null).length;
  const logged = (event: string) =>
    servers.reduce((n, s) => n + s.output.filter((l) => l.includes(`"${event}"`)).length, 0);
  const bound = poolSize + 2 * tasks;
  say("");
  say(`requests            ${requests} (${Math.round(requests / seconds)}/s), ${ok} answered 200`);
  say(`other answers       ${[...statuses].filter(([k]) => k !== "200").map(([k, v]) => `${k}: ${v}`).join(", ") || "none"}`); // prettier-ignore
  say(`jobs                ${jobsAdded} added, ${left} left`);
  say(`server connections  ${most} at most in Postgres` + (pooled ? ` (bound ${bound})` : ""));
  say(`all connections     ${mostTotal} at most of ${MAX_CONNECTIONS} (${samples} samples, ${refusedSamples} refused)`); // prettier-ignore
  say(`processes exited    ${exited} of ${tasks}`);
  say(`unhandled rejections logged  ${logged("process.unhandled_rejection")}`);
  say(`connect retries logged       ${logged("db.connect_retrying")}`);

  const failures: string[] = [];
  if (exited > 0) failures.push("a server process exited");
  if (pooled) {
    if (most > bound) failures.push(`the server held ${most} connections, over the bound ${bound}`);
    if (ok !== requests) failures.push(`${requests - ok} requests were not answered 200`);
    if (left !== 0) failures.push(`${left} jobs were left`);
    if (refusedSamples > 0) failures.push("Postgres refused the test's own connection");
  }
  for (const f of failures) say(`FAILED: ${f}`);
  if (failures.length === 0) say("ok");
  return failures.length === 0;
}

let passed = false;
try {
  passed = await main();
} finally {
  await cleanup();
}
process.exit(passed ? 0 : 1);
