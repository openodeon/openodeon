// The server behind a transaction pooler (a real PgBouncer), as the hosted install's database is
// reached.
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
import { openPool } from "../src/pools.ts";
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
let directUrl: string;
let pooledUrl: string;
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
  await ensureAppRole(s.ownerUrl, { user: role, password: "pw" });
  bouncer = await startPgBouncer({
    postgresUrl: s.ownerUrl,
    users: [{ user: role, password: "pw" }],
    poolSize: POOL_SIZE,
  });
  directUrl = asUser(s.ownerUrl, role, "pw");
  pooledUrl = bouncer.url(s.ownerUrl, role, "pw");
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
