import { withOrg } from "@openodeon/db";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MAX_PRIORITY } from "../../src/jobs/registry.ts";
import { createJobs, startWorker, type Jobs, type WorkerHandle } from "../../src/jobs/index.ts";
import { freshDatabase } from "../helpers.ts";
import { json, sliceServer, type SliceServer } from "../v1/helpers.ts";
import { count, greet, mailing, ping, seen, testTasks } from "./tasks.ts";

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

async function withWorker<T>(fn: (w: WorkerHandle) => Promise<T>, concurrency = 2): Promise<T> {
  const w = await startWorker({
    connectionString: s.appUrl,
    pool: s.pool,
    jobs,
    log: s.log,
    concurrency,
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
});

describe("a task that yields", () => {
  const names = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `m${i}` }));
  const priorities = async () =>
    (
      await owner.query<{ task: string; org: string; priority: number; max: number }>(
        `SELECT task_identifier AS task, priority, max_attempts AS max,
           (SELECT substr(f, 5) FROM jsonb_object_keys(flags) f) AS org
         FROM graphile_worker.jobs ORDER BY priority, run_at`,
      )
    ).rows;

  it("gets one job per payload behind every other job, and does not count towards them", async () => {
    const orgB = await s.createOrg(await s.signIn("yields@example.test"), "org-yields");
    await withOrg(s.db, s.orgId, async (tx) => {
      await jobs.enqueueAll(mailing, names(1200), { orgId: s.orgId, tx });
      await expect(jobs.enqueueAll(mailing, names(1), { orgId: orgB, tx })).rejects.toThrow(
        "tx is not withOrg of orgId",
      );
    });
    await expect(
      jobs.enqueueAll(mailing, [{ name: "ok" }, { name: "" }], { orgId: s.orgId }),
    ).rejects.toMatchObject({ code: "invalid_payload" });
    await jobs.enqueueAll(mailing, [{ name: "b" }], { orgId: orgB });
    await jobs.enqueue(greet, { name: "announcement" }, { orgId: s.orgId });

    const all = await priorities();
    expect(all).toHaveLength(1202);
    expect(all[0]).toMatchObject({ task: "test.greet", priority: 0 });
    const mine = all.filter((j) => j.task === "test.mailing" && j.org === s.orgId);
    expect(mine.map((j) => j.priority)).toEqual(
      Array.from({ length: 1200 }, (_, i) => MAX_PRIORITY + 1 + i),
    );
    expect(new Set(mine.map((j) => j.max))).toEqual(new Set([5]));
    // Another organization's small mailing is not behind the whole of the large one.
    expect(all.find((j) => j.org === orgB)!.priority).toBe(MAX_PRIORITY + 1);

    // One worker, so that jobs start in their order.
    await withWorker(() => waitFor(async () => (await queued()) === 0), 1);
    expect(seen).toHaveLength(1202);
    expect(seen[0]!.name).toBe("announcement");
    expect(seen.slice(0, 4).map((x) => x.name)).toContain("b");
    expect(new Set(seen.map((x) => x.name)).size).toBe(1202);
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
});

describe("worker", () => {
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
