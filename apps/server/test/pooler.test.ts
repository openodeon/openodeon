// The server behind a transaction pooler (a real PgBouncer), and a database that refuses
// connections.
import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { createDb, ensureAppRole, withOrg } from "@openodeon/db";
import { sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { asUser } from "../../../packages/db/test/helpers.ts";
import { createApp } from "../src/app.ts";
import { createContainer, type Container } from "../src/container.ts";
import { createJobs, defineTask, startWorker } from "../src/jobs/index.ts";
import { startFeedListener, type FeedListener } from "../src/live/listener.ts";
import { createLogger } from "../src/log.ts";
import { checkPooledTimeouts, openPool } from "../src/pools.ts";
import { testConfig } from "./helpers.ts";
import { startPgBouncer, type PgBouncer } from "./pgbouncer.ts";
import { sliceServer, type SliceServer } from "./v1/helpers.ts";

/** Postgres connections the pooler holds at most for the server's role. */
const POOL_SIZE = 4;

let s: SliceServer;
let owner: pg.Pool;
let bouncer: PgBouncer;
/** The server's role in this file, its own: what it holds in Postgres is counted. */
const role = "odeon_t_pooled_" + Math.random().toString(36).slice(2, 10);
/** A role the tests of a refusing database take every connection from. */
const refused = "odeon_t_refused_" + Math.random().toString(36).slice(2, 10);
let directUrl: string;
let pooledUrl: string;
let refusedUrl: string;
const logs: Record<string, unknown>[] = [];
const log = createLogger((line) => logs.push(JSON.parse(line)));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor<T>(fn: () => Promise<T | undefined | null | false>, ms = 20_000) {
  const until = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > until) throw new Error("timed out");
    await sleep(25);
  }
}

/** The role's connections in Postgres now. */
const backends = async (name: string) =>
  Number(
    (await owner.query("SELECT count(*) FROM pg_stat_activity WHERE usename = $1", [name])).rows[0]
      .count,
  );

/** Runs `fn` while counting `name`'s connections in Postgres; returns the most seen. */
async function mostBackends(name: string, fn: () => Promise<unknown>): Promise<number> {
  let most = 0;
  let done = false;
  const watch = (async () => {
    while (!done) {
      most = Math.max(most, await backends(name));
      await sleep(10);
    }
  })();
  try {
    await fn();
  } finally {
    done = true;
    await watch;
  }
  return most;
}

const queued = async () =>
  Number((await owner.query("SELECT count(*) FROM graphile_worker.jobs")).rows[0].count);

beforeAll(async () => {
  s = await sliceServer("org-pooler");
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  for (const user of [role, refused]) await ensureAppRole(s.ownerUrl, { user, password: "pw" });
  bouncer = await startPgBouncer({
    postgresUrl: s.ownerUrl,
    users: [{ user: role, password: "pw" }],
    poolSize: POOL_SIZE,
  });
  directUrl = asUser(s.ownerUrl, role, "pw");
  pooledUrl = bouncer.url(s.ownerUrl, role, "pw");
  refusedUrl = asUser(s.ownerUrl, refused, "pw");
});

afterAll(async () => {
  await owner?.end();
  await bouncer?.stop();
  await s?.close();
});

describe("behind a transaction pooler", () => {
  let container: Container;
  let listener: FeedListener;
  let wake: (count: number) => void = () => {};
  const ran: string[] = [];
  const note = defineTask({
    name: "test.pooled_note",
    scope: "org",
    payload: z.object({ id: z.string() }),
    async run(payload, ctx) {
      const org = await ctx.withOrg(async (tx) => {
        const r = await tx.execute<{ s: string }>(sql`SELECT current_setting('odeon.org_id') AS s`);
        return r.rows[0]!.s;
      });
      ran.push(`${payload.id}:${org}`);
    },
  });

  beforeAll(() => {
    container = createContainer(
      testConfig(
        { databaseUrl: pooledUrl },
        { databaseDirectUrl: directUrl, database: { pooled: true } },
      ),
      { media: null, log },
    );
    listener = startFeedListener({
      connectionString: directUrl,
      log,
      onChange: () => {},
      onRestored: () => {},
      onJobs: (count) => wake(count),
    });
  });

  afterAll(async () => {
    await listener?.close();
    await container?.close();
  });

  it("the pooler takes no session settings at connect, and a pooled pool sends none", async () => {
    const o = { name: "t", connectionString: pooledUrl, log, max: 1, statementTimeoutMs: 1000 };
    const direct = openPool({ ...o, pooled: false });
    await expect(direct.query("SELECT 1")).rejects.toThrow(/unsupported startup parameter/);
    await direct.end();
    const pooled = openPool({ ...o, pooled: true });
    expect((await pooled.query("SELECT 1 AS one")).rows).toEqual([{ one: 1 }]);
    await pooled.end();
  });

  it("says which statement gives the role its timeouts, until it has them", async () => {
    logs.length = 0;
    await checkPooledTimeouts(container.pool, log, 30_000);
    const line = logs.find((l) => l.event === "db.pooled_without_timeouts");
    expect(line?.fix).toContain(`ALTER ROLE "${role}" SET statement_timeout = '30000ms'`);
    await owner.query(String(line!.fix));
    // The pooler's connections were opened before the role had its settings.
    await owner.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = $1", [
      role,
    ]);
    await listener.ready;
    await waitFor(async () => {
      logs.length = 0;
      await checkPooledTimeouts(container.pool, log, 30_000);
      return logs.every((l) => l.event !== "db.pooled_without_timeouts");
    });
    await expect(container.pool.query("SELECT pg_sleep(40)")).rejects.toMatchObject({
      code: "57014",
    });
  }, 60_000);

  it("answers requests: readiness, sessions and an organization's rows", async () => {
    const app = createApp(container);
    const get = (path: string) =>
      app.request("http://localhost:3000" + path, {
        headers: { cookie: s.cookie, origin: "http://localhost:3000" },
      });
    expect((await get("/readyz")).status).toBe(200);
    const session = await get("/api/auth/get-session");
    expect(session.status).toBe(200);
    expect(((await session.json()) as { user?: unknown } | null)?.user).toBeTruthy();
    expect((await get("/v1/job-runs")).status).toBe(200);
  });

  it("keeps each transaction's organization its own, on a few shared connections", async () => {
    const db = createDb(container.pool);
    const orgs = Array.from({ length: 60 }, (_, i) => `org-${i}`);
    let seen: string[] = [];
    const most = await mostBackends(role, async () => {
      seen = await Promise.all(
        orgs.map((org) =>
          withOrg(db, org, async (tx) => {
            await tx.execute(sql`SELECT pg_sleep(0.03)`);
            const r = await tx.execute<{ s: string }>(
              sql`SELECT current_setting('odeon.org_id') AS s`,
            );
            return r.rows[0]!.s;
          }),
        ),
      );
    });
    expect(seen).toEqual(orgs);
    // Outside a transaction the setting is gone, whichever connection answers.
    const after = await Promise.all(
      orgs.map(() =>
        container.pool.query<{ s: string | null }>(
          "SELECT nullif(current_setting('odeon.org_id', true), '') AS s",
        ),
      ),
    );
    expect(after.every((r) => r.rows[0]!.s === null)).toBe(true);
    // The pooler's connections, and the listener's own.
    expect(most).toBeGreaterThanOrEqual(POOL_SIZE);
    expect(most).toBeLessThanOrEqual(POOL_SIZE + 1);
  });

  it("runs jobs, woken by the direct listener and not by a poll", async () => {
    const jobs = createJobs({ db: container.db, log, tasks: [note] });
    const w = await startWorker({
      connectionString: pooledUrl,
      pooled: true,
      pool: container.jobsPool,
      jobs,
      log,
      concurrency: 2,
      // Far longer than the test: a job that runs was announced.
      pollInterval: 600_000,
    });
    wake = w.wake;
    try {
      await listener.ready;
      // The first poll, at start, finds nothing.
      await sleep(500);
      const most = await mostBackends(role, async () => {
        for (let i = 0; i < 20; i++) await jobs.enqueue(note, { id: `n${i}` }, { orgId: s.orgId });
        await waitFor(async () => ran.length === 20 && (await queued()) === 0, 10_000);
      });
      expect(new Set(ran)).toEqual(
        new Set(Array.from({ length: 20 }, (_, i) => `n${i}:${s.orgId}`)),
      );
      expect(most).toBeLessThanOrEqual(POOL_SIZE + 1);
    } finally {
      wake = () => {};
      await w.stop();
    }
  });
});

describe("a database that refuses connections", () => {
  it("fails a request's checkout at once, and retries a job's until it is let in", async () => {
    await owner.query(`ALTER ROLE ${refused} CONNECTION LIMIT 0`);
    const o = { connectionString: refusedUrl, log, max: 2, pooled: false };
    const requests = openPool({ ...o, name: "t-requests" });
    const jobs = openPool({ ...o, name: "t-jobs", retryConnect: true });
    try {
      await expect(requests.query("SELECT 1")).rejects.toMatchObject({ code: "53300" });
      logs.length = 0;
      const pending = jobs.query("SELECT 1 AS one");
      await waitFor(async () => logs.some((l) => l.event === "db.connect_retrying"));
      await owner.query(`ALTER ROLE ${refused} CONNECTION LIMIT -1`);
      expect((await pending).rows).toEqual([{ one: 1 }]);
    } finally {
      await owner.query(`ALTER ROLE ${refused} CONNECTION LIMIT -1`);
      await requests.end();
      await jobs.end();
    }
  });

  it("answers a request 503 database_unavailable", async () => {
    await owner.query(`ALTER ROLE ${refused} CONNECTION LIMIT 0`);
    const pool = new pg.Pool({ connectionString: refusedUrl, max: 1 });
    try {
      const container = createContainer(testConfig({ databaseUrl: refusedUrl }), {
        media: null,
        pool,
        log: createLogger(() => {}),
      });
      const res = await createApp(container).request("/internal/tls/ask?domain=fest.example.org");
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: { code: "database_unavailable" } });
    } finally {
      await owner.query(`ALTER ROLE ${refused} CONNECTION LIMIT -1`);
      await pool.end();
    }
  });

  it("the worker records a job's result once it is let in again, with no rejection unhandled", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    let started = false;
    let finish!: () => void;
    const gate = new Promise<void>((r) => (finish = r));
    const held = defineTask({
      name: "test.held",
      scope: "instance",
      payload: z.object({}),
      async run() {
        started = true;
        await gate;
      },
    });
    const jobs = createJobs({ db: s.db, log, tasks: [held] });
    const w = await startWorker({
      connectionString: refusedUrl,
      pool: s.pool,
      jobs,
      log,
      concurrency: 1,
      pollInterval: 100,
    });
    try {
      await jobs.enqueue(held, {});
      await waitFor(async () => started);
      // As when the database is full: the worker's connections are gone and no new one is let in.
      await owner.query(`ALTER ROLE ${refused} CONNECTION LIMIT 0`);
      await owner.query(
        "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = $1",
        [refused],
      );
      await waitFor(async () => (await backends(refused)) === 0);
      logs.length = 0;
      finish();
      await waitFor(async () =>
        logs.some((l) => l.event === "db.connect_retrying" && l.pool === "worker"),
      );
      expect(await queued()).toBe(1);
      await owner.query(`ALTER ROLE ${refused} CONNECTION LIMIT -1`);
      await waitFor(async () => (await queued()) === 0);
      expect(w.state()).toBe("running");
      expect(unhandled).toEqual([]);
    } finally {
      await owner.query(`ALTER ROLE ${refused} CONNECTION LIMIT -1`);
      await w.stop();
      process.off("unhandledRejection", onUnhandled);
    }
  }, 60_000);

  it("the worker records every job's result while its connections are cut", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    const JOBS = 200;
    const ran = new Set<number>();
    // One job in five fails: graphile-worker deletes a job that succeeded and keeps one that
    // failed, with its error and without its lock.
    const fails = (id: number) => id % 5 === 0;
    const short = defineTask({
      name: "test.short",
      scope: "instance",
      payload: z.object({ id: z.number() }),
      async run({ id }) {
        ran.add(id);
        await sleep(1 + (id % 4));
        if (fails(id)) throw new Error("failed");
      },
    });
    const jobs = createJobs({ db: s.db, log, tasks: [short] });
    const w = await startWorker({
      connectionString: refusedUrl,
      pool: s.pool,
      jobs,
      log,
      concurrency: 4,
      pollInterval: 50,
    });
    // From the worker's first statements on, which read its tasks' ids.
    let cutting = true;
    const cutter = (async () => {
      const until = Date.now() + 3_000;
      while (cutting && Date.now() < until) {
        await owner.query(
          "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = $1",
          [refused],
        );
        await sleep(40);
      }
    })();
    try {
      logs.length = 0;
      for (let id = 0; id < JOBS; id++) await jobs.enqueue(short, { id });
      await waitFor(async () => ran.size === JOBS);
      cutting = false;
      await cutter;
      const failed = Array.from({ length: JOBS }, (_, id) => id).filter(fails).length;
      await waitFor(async () => {
        const { rows } = await owner.query<{ locked: boolean; error: string | null }>(
          "SELECT locked_at IS NOT NULL AS locked, last_error AS error FROM graphile_worker.jobs",
        );
        return rows.length === failed && rows.every((row) => !row.locked && row.error === "failed");
      });
      // Some of the results were written on a connection that had just been cut.
      expect(logs.some((l) => l.event === "db.query_resent" && l.pool === "worker")).toBe(true);
      expect(w.state()).toBe("running");
      expect(unhandled).toEqual([]);
    } finally {
      cutting = false;
      await cutter;
      await w.stop();
      await owner.query("DELETE FROM graphile_worker._private_jobs");
      process.off("unhandledRejection", onUnhandled);
    }
  }, 60_000);

  it("a rejection nobody handles is logged and the process goes on", async () => {
    // A rejection nobody handles, then a line that only a process still running prints.
    const child = `
      import { createLogger } from "./src/log.ts";
      import { logUnhandledRejections } from "./src/unhandled.ts";
      logUnhandledRejections(createLogger());
      void Promise.reject(Object.assign(new Error("no connection"), { code: "53300" }));
      setTimeout(() => process.stdout.write('{"event":"test.still_running"}\\n'), 200);`;
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ["--input-type=module", "-e", child],
      { cwd: join(import.meta.dirname, "..") },
    );
    const events = stdout
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { event: string; code?: string });
    expect(events.map((e) => e.event)).toEqual([
      "process.unhandled_rejection",
      "test.still_running",
    ]);
    expect(events[0]!.code).toBe("53300");
  });
});
