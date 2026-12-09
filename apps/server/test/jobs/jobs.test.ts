import { spawn } from "node:child_process";
import { join } from "node:path";
import { withOrg } from "@openodeon/db";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createJobs,
  JobError,
  startWorker,
  type Jobs,
  type WorkerHandle,
} from "../../src/jobs/index.ts";
import { freshDatabase } from "../helpers.ts";
import { json, sliceServer, type SliceServer } from "../v1/helpers.ts";
import { count, failing, greet, instanceBatch, ping, seen, testTasks } from "./tasks.ts";

let s: SliceServer;
let owner: pg.Pool;
let jobs: Jobs;

beforeAll(async () => {
  s = await sliceServer("org-jobs");
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  // A plain table the test batch task writes to (the app role gets its privileges by default).
  await owner.query("CREATE TABLE job_test_items (org_id text NOT NULL, item integer NOT NULL)");
  jobs = createJobs({ db: s.db, log: s.log, tasks: testTasks });
});

afterAll(async () => {
  await owner?.end();
  await s?.close();
});

beforeEach(() => {
  seen.length = 0;
});

async function waitFor<T>(fn: () => Promise<T | undefined | null | false>, ms = 20_000) {
  const until = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > until) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 50));
  }
}

const queued = async () =>
  Number((await owner.query("SELECT count(*) FROM graphile_worker.jobs")).rows[0].count);

const runRow = async (id: string) =>
  (await owner.query("SELECT * FROM job_runs WHERE id = $1", [id])).rows[0];

async function withWorker<T>(fn: (w: WorkerHandle) => Promise<T>): Promise<T> {
  const w = await startWorker({
    connectionString: s.appUrl,
    pool: s.pool,
    jobs,
    log: s.log,
    concurrency: 2,
    pollInterval: 100,
  });
  try {
    return await fn(w);
  } finally {
    await w.stop();
  }
}

describe("enqueue and run", () => {
  it("runs an organization's task through withOrg and an instance task without", async () => {
    await jobs.enqueue(greet, { name: "ada" }, { orgId: s.orgId });
    await jobs.enqueue(ping, {});
    await withWorker(() => waitFor(async () => seen.length === 2 && (await queued()) === 0));
    expect(seen).toContainEqual({
      task: "test.greet",
      orgId: s.orgId,
      setting: s.orgId,
      name: "ada",
    });
    expect(seen).toContainEqual({ task: "test.ping", orgId: null, setting: "" });
  });

  it("enqueues inside a transaction, so a rolled-back transaction adds no job", async () => {
    await expect(
      withOrg(s.db, s.orgId, async (tx) => {
        await jobs.enqueue(greet, { name: "rolled-back" }, { orgId: s.orgId, tx });
        throw new Error("rollback");
      }),
    ).rejects.toThrow("rollback");
    expect(await queued()).toBe(0);
    await withOrg(s.db, s.orgId, (tx) =>
      jobs.enqueue(greet, { name: "committed" }, { orgId: s.orgId, tx }),
    );
    expect(await queued()).toBe(1);
    await withWorker(() => waitFor(async () => (await queued()) === 0));
    expect(seen.map((x) => x.name)).toEqual(["committed"]);
  });

  it("keeps a job that failed its last attempt, with the error code", async () => {
    await jobs.enqueue(failing, {});
    await withWorker(() =>
      waitFor(async () => {
        const r = await owner.query(
          "SELECT attempts, max_attempts, last_error FROM graphile_worker.jobs WHERE task_identifier = 'test.failing'",
        );
        return r.rows[0]?.attempts === 1 && r.rows[0];
      }),
    );
    const line = s.logs.findLast((l) => l.event === "jobs.task_failed");
    expect(line).toMatchObject({ task: "test.failing", code: "test_failed" });
    await owner.query("DELETE FROM graphile_worker._private_jobs");
  });
});

describe("payload validation", () => {
  it("refuses an invalid payload when enqueuing", async () => {
    const err = await jobs.enqueue(greet, { name: "" }, { orgId: s.orgId }).catch((e) => e);
    expect(err).toBeInstanceOf(JobError);
    expect(err.code).toBe("invalid_payload");
    // @ts-expect-error: name must be a string
    await expect(jobs.enqueue(greet, { name: 1 }, { orgId: s.orgId })).rejects.toThrow(
      "invalid_payload",
    );
    expect(await queued()).toBe(0);
  });

  it("type-checks the organization and the task", async () => {
    // @ts-expect-error: an organization's task needs orgId
    await expect(jobs.enqueue(greet, { name: "x" })).rejects.toThrow(/needs an orgId/);
    // @ts-expect-error: an instance task takes no orgId
    await jobs.enqueue(ping, {}, { orgId: s.orgId }).catch(() => {});
    const other = createJobs({ db: s.db, log: s.log, tasks: [ping] });
    await expect(other.enqueue(greet, { name: "x" }, { orgId: s.orgId })).rejects.toThrow(
      /not registered/,
    );
    await owner.query("DELETE FROM graphile_worker._private_jobs");
  });

  it("drops a queued job whose payload does not validate, without retrying it", async () => {
    await owner.query(`SELECT graphile_worker.add_job('test.greet', $1::json)`, [
      JSON.stringify({ orgId: s.orgId, runId: null, data: { name: 42 } }),
    ]);
    await withWorker(() => waitFor(async () => (await queued()) === 0));
    expect(seen).toEqual([]);
    expect(s.logs.findLast((l) => l.event === "jobs.invalid_payload")).toMatchObject({
      task: "test.greet",
    });
  });
});

describe("batch jobs", () => {
  beforeEach(async () => {
    await owner.query("TRUNCATE job_test_items");
  });

  const items = async () =>
    (
      await owner.query<{ item: number; n: number }>(
        "SELECT item, count(*)::int AS n FROM job_test_items GROUP BY item ORDER BY item",
      )
    ).rows;
  const once = (n: number) => Array.from({ length: n }, (_, i) => ({ item: i + 1, n: 1 }));

  it("runs to the end and records progress", async () => {
    const { run } = await jobs.enqueue(
      count,
      { count: 7, size: 3 },
      { orgId: s.orgId, key: "plain" },
    );
    expect(run).toMatchObject({ status: "queued", kind: "test.count", key: "plain", done: 0 });
    await withWorker(() => waitFor(async () => (await runRow(run!.id)).status === "succeeded"));
    expect(await runRow(run!.id)).toMatchObject({
      done: "7",
      total: "7",
      cursor: { next: 8 },
      error: null,
      attempts: 1,
    });
    expect(await items()).toEqual(once(7));
  });

  it("starts a run once per key, and does nothing for a finished run", async () => {
    const again = await jobs.enqueue(
      count,
      { count: 7, size: 3 },
      { orgId: s.orgId, key: "plain" },
    );
    expect(again.jobId).toBeNull();
    expect(again.run?.status).toBe("succeeded");
    expect(await queued()).toBe(0);
  });

  it("resumes from its cursor after a batch crashes, processing each item once", async () => {
    const { run } = await jobs.enqueue(
      count,
      { count: 10, size: 3, failAt: 4 },
      { orgId: s.orgId, key: "crash" },
    );
    await withWorker(() =>
      waitFor(async () => (await runRow(run!.id)).status === "succeeded", 30_000),
    );
    const row = await runRow(run!.id);
    expect(row).toMatchObject({ done: "10", attempts: 2, error: null });
    // The failed batch (4..6) rolled back with its cursor and ran again on the retry.
    expect(await items()).toEqual(once(10));
    expect(s.logs.find((l) => l.event === "jobs.run_failed" && l.runId === run!.id)).toMatchObject({
      code: "internal",
      lastAttempt: false,
    });
  });

  it("resumes from its cursor after the worker process is killed", async () => {
    const { run } = await jobs.enqueue(
      count,
      { count: 12, size: 2, sleepMs: 150 },
      { orgId: s.orgId, key: "kill" },
    );
    const child = spawn(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        "const m = await import(process.argv[1]); await m.runChildWorker(process.argv[2]);",
        join(import.meta.dirname, "tasks.ts"),
        s.appUrl,
      ],
      { stdio: "ignore" },
    );
    try {
      await waitFor(async () => Number((await runRow(run!.id)).done) >= 4);
    } finally {
      child.kill("SIGKILL");
    }
    await new Promise((r) => child.once("exit", r));
    const killed = await runRow(run!.id);
    expect(killed.status).toBe("running");
    expect(Number(killed.done)).toBeGreaterThanOrEqual(4);
    expect(Number(killed.done)).toBeLessThan(12);

    // The dead worker still holds the job's lock. graphile-worker frees such locks after four
    // hours; here we free it at once, as a restore does.
    await owner.query(
      "SELECT graphile_worker.force_unlock_workers(array(SELECT DISTINCT locked_by FROM graphile_worker.jobs WHERE locked_by IS NOT NULL))",
    );
    await withWorker(() =>
      waitFor(async () => (await runRow(run!.id)).status === "succeeded", 30_000),
    );
    expect(await runRow(run!.id)).toMatchObject({ done: "12", attempts: 2, cursor: { next: 13 } });
    expect(await items()).toEqual(once(12));
  });

  it("starting a failed run again resumes it", async () => {
    const { run } = await jobs.enqueue(
      count,
      { count: 4, size: 2 },
      { orgId: s.orgId, key: "failed" },
    );
    await owner.query("DELETE FROM graphile_worker._private_jobs");
    await owner.query(
      "UPDATE job_runs SET status = 'failed', error = 'internal', cursor = '{\"next\": 3}', done = 2 WHERE id = $1",
      [run!.id],
    );
    const again = await jobs.enqueue(
      count,
      { count: 4, size: 2 },
      { orgId: s.orgId, key: "failed" },
    );
    expect(again.run).toMatchObject({ id: run!.id, status: "queued" });
    await withWorker(() => waitFor(async () => (await runRow(run!.id)).status === "succeeded"));
    expect(await runRow(run!.id)).toMatchObject({ done: "4", error: null });
    expect(await items()).toEqual([
      { item: 3, n: 1 },
      { item: 4, n: 1 },
    ]);
  });

  it("runs an instance batch outside any organization", async () => {
    const { run } = await jobs.enqueue(instanceBatch, { count: 5 }, { key: "i" });
    expect(run?.orgId).toBeNull();
    await withWorker(() => waitFor(async () => (await runRow(run!.id)).status === "succeeded"));
    expect(await runRow(run!.id)).toMatchObject({ done: "5", cursor: 5 });
  });
});

describe("GET /v1/job-runs", () => {
  it("lists and gets the active organization's runs only", async () => {
    const cookieB = await s.signIn("b@example.test");
    const orgB = await s.createOrg(cookieB, "org-b-jobs");
    const { run: runB } = await jobs.enqueue(
      count,
      { count: 1, size: 1 },
      { orgId: orgB, key: "b" },
    );

    const listA = await json<{ items: { id: string; kind: string }[] }>(
      await s.request("/v1/job-runs", { cookie: s.cookie }),
    );
    expect(listA.items.length).toBeGreaterThan(0);
    expect(listA.items.map((r) => r.id)).not.toContain(runB!.id);
    // Instance runs are never listed for an organization.
    const instanceRuns = await owner.query("SELECT id FROM job_runs WHERE org_id IS NULL");
    for (const r of instanceRuns.rows) expect(listA.items.map((x) => x.id)).not.toContain(r.id);

    const listB = await json<{ items: { id: string; status: string; progress: unknown }[] }>(
      await s.request("/v1/job-runs", { cookie: cookieB }),
    );
    expect(listB.items).toHaveLength(1);
    expect(listB.items[0]).toMatchObject({
      id: runB!.id,
      kind: "test.count",
      status: "queued",
      progress: { done: 0, total: null },
      error: null,
    });
    expect(listB.items[0]).not.toHaveProperty("cursor");

    const got = await s.request(`/v1/job-runs/${runB!.id}`, { cookie: cookieB });
    expect(got.status).toBe(200);
    const asA = await s.request(`/v1/job-runs/${runB!.id}`, { cookie: s.cookie });
    expect(asA.status).toBe(404);
    expect(await asA.json()).toEqual({ error: { code: "not_found" } });
    expect((await s.request("/v1/job-runs/nope", { cookie: cookieB })).status).toBe(404);
    expect((await s.request("/v1/job-runs?limit=0", { cookie: cookieB })).status).toBe(400);
    await owner.query("DELETE FROM graphile_worker._private_jobs");
  });

  it("pages with a cursor, newest first, like every list", async () => {
    const cookie = await s.signIn("pages@example.test");
    const orgId = await s.createOrg(cookie, "org-pages-jobs");
    const made: string[] = [];
    for (const key of ["p1", "p2", "p3", "p4", "p5"]) {
      const { run } = await jobs.enqueue(count, { count: 1, size: 1 }, { orgId, key });
      made.push(run!.id);
    }
    // Two runs created in the same microsecond still page in a stable order (by id).
    await owner.query("UPDATE job_runs SET created_at = $1 WHERE id = ANY($2::uuid[])", [
      "2030-01-01T00:00:00.123456Z",
      made.slice(1, 3),
    ]);
    const all = await json<{ items: { id: string }[]; nextCursor: string | null }>(
      await s.request("/v1/job-runs", { cookie }),
    );
    expect(all.items).toHaveLength(5);
    expect(all.nextCursor).toBeNull();
    const seenIds: string[] = [];
    let cursor: string | null = null;
    do {
      const page: { items: { id: string }[]; nextCursor: string | null } = await json(
        await s.request(
          `/v1/job-runs?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
          { cookie },
        ),
      );
      expect(page.items.length).toBeLessThanOrEqual(2);
      seenIds.push(...page.items.map((r) => r.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seenIds).toEqual(all.items.map((r) => r.id));
    expect(new Set(seenIds)).toEqual(new Set(made));
    const bad = await s.request("/v1/job-runs?cursor=nope", { cookie });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: { code: "invalid_cursor" } });
    await owner.query("DELETE FROM graphile_worker._private_jobs");
  });
});

describe("worker", () => {
  it("never needs DDL: the server role owns nothing in graphile_worker", async () => {
    const r = await s.pool.query(`
      SELECT has_schema_privilege(current_user, 'graphile_worker', 'CREATE') AS create_worker,
        has_schema_privilege(current_user, 'public', 'CREATE') AS create_public,
        has_database_privilege(current_user, current_database(), 'CREATE') AS create_db`);
    expect(r.rows[0]).toEqual({ create_worker: false, create_public: false, create_db: false });
  });

  it("stops gracefully and reports its state", async () => {
    const w = await startWorker({
      connectionString: s.appUrl,
      pool: s.pool,
      jobs,
      log: s.log,
      concurrency: 1,
    });
    expect(w.state()).toBe("running");
    await w.stop();
    expect(w.state()).toBe("stopped");
  });

  it("refuses to start before the migrate step installed its schema", async () => {
    const bare = await freshDatabase();
    const pool = new pg.Pool({ connectionString: bare });
    try {
      await expect(
        startWorker({ connectionString: bare, pool, jobs, log: s.log, concurrency: 1 }),
      ).rejects.toMatchObject({ code: "jobs_schema_pending" });
    } finally {
      await pool.end();
    }
  });
});

describe("worker-only process", () => {
  it("runs from the same image with ODEON_WORKER_ENABLED=false on the server", async () => {
    const port = 20_000 + Math.floor(Math.random() * 20_000);
    const child = spawn(process.execPath, [join(import.meta.dirname, "../../src/worker.ts")], {
      env: {
        ...process.env,
        ODEON_CONFIG_VERSION: "1",
        ODEON_DATABASE_URL: s.appUrl,
        ODEON_BASE_URL: "http://localhost:3000",
        ODEON_AUTH_SECRET: "x".repeat(40),
        ODEON_SECRETS_KEY: "y".repeat(40),
        ODEON_PORT: String(port),
      },
      stdio: "ignore",
    });
    const exited = new Promise<number | null>((r) => child.once("exit", (code) => r(code)));
    try {
      await waitFor(async () => {
        const r = await fetch(`http://127.0.0.1:${port}/readyz`).catch(() => null);
        return r?.status === 200;
      });
    } finally {
      child.kill("SIGTERM");
    }
    expect(await exited).toBe(0);
  });
});
