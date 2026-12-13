/* oxlint-disable no-console -- the test prints what it measured */
// Fairness between organizations on one worker: real graphile-worker runs, two organizations,
// jobs that sleep for a known time. Each case enqueues a long job of organization A first, then a
// short job of B (or of A), and measures how long the short one waited.
import pg from "pg";
import { z } from "zod";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createJobs,
  defineTask,
  startWorker,
  type Jobs,
  type WorkerHandle,
} from "../../src/jobs/index.ts";
import { sliceServer, type SliceServer } from "../v1/helpers.ts";

const LONG_MS = 1500;
const SHORT_MS = 20;

interface Ran {
  label: string;
  orgId: string | null;
  start: number;
  end: number;
}
const ran: Ran[] = [];
const enqueuedAt = new Map<string, number>();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const payload = z.object({ label: z.string(), ms: z.number().int().min(0) });
async function work(p: z.output<typeof payload>, orgId: string | null) {
  const start = Date.now();
  await sleep(p.ms);
  ran.push({ label: p.label, orgId, start, end: Date.now() });
}

/** A bulk job of an organization (an import, a tile cut). */
const bulk = defineTask({
  name: "test.bulk",
  scope: "org",
  lane: "bulk",
  payload,
  run: (p, ctx) => work(p, ctx.orgId),
});
/** A prompt job of an organization (a scheduled publication, a push at its time). */
const prompt = defineTask({
  name: "test.prompt",
  scope: "org",
  payload,
  run: (p, ctx) => work(p, ctx.orgId),
});
/** An instance job working on one organization (an export). */
const instanceBulk = defineTask({
  name: "test.instance_bulk",
  scope: "instance",
  lane: "bulk",
  payload,
  run: (p) => work(p, null),
});
/** An instance job of the whole install (a cleanup). */
const instancePrompt = defineTask({
  name: "test.instance_prompt",
  scope: "instance",
  payload,
  run: (p) => work(p, null),
});

let s: SliceServer;
let owner: pg.Pool;
let jobs: Jobs;
let orgA: string;
let orgB: string;

beforeAll(async () => {
  s = await sliceServer("fair-a");
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  orgA = s.orgId;
  orgB = await s.createOrg(await s.signIn("fair-b@example.test"), "fair-b");
  jobs = createJobs({
    db: s.db,
    log: s.log,
    tasks: [bulk, prompt, instanceBulk, instancePrompt],
  });
});

afterAll(async () => {
  await owner?.end();
  await s?.close();
});

beforeEach(async () => {
  ran.length = 0;
  enqueuedAt.clear();
  await owner.query("DELETE FROM graphile_worker._private_jobs");
});

async function withWorker<T>(concurrency: number, fn: (w: WorkerHandle) => Promise<T>) {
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

async function add(
  task: typeof bulk | typeof prompt,
  orgId: string,
  label: string,
  ms: number,
): Promise<void> {
  enqueuedAt.set(label, Date.now());
  await jobs.enqueue(task, { label, ms }, { orgId });
}

async function until(labels: string[], ms = 30_000) {
  const deadline = Date.now() + ms;
  while (!labels.every((l) => ran.some((r) => r.label === l))) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${labels.join(", ")}`);
    await sleep(25);
  }
}

/** Waits until a job with the label has started: a worker holds it, or it already ran. */
async function started(label: string) {
  const deadline = Date.now() + 10_000;
  for (;;) {
    if (ran.some((r) => r.label === label)) return;
    const r = await owner.query(
      `SELECT 1 FROM graphile_worker._private_jobs
        WHERE payload->'data'->>'label' = $1 AND locked_at IS NOT NULL`,
      [label],
    );
    if (r.rows.length > 0) return;
    if (Date.now() > deadline) throw new Error(`${label} never started`);
    await sleep(10);
  }
}

/**
 * The jobs among `labels` that no worker has taken yet. Read after a job is enqueued, these are the
 * ones it must go before; on a loaded machine earlier ones may have started while it was enqueued.
 */
async function queued(labels: string[]): Promise<string[]> {
  const r = await owner.query<{ label: string }>(
    `SELECT payload->'data'->>'label' AS label FROM graphile_worker._private_jobs
      WHERE payload->'data'->>'label' = ANY($1) AND locked_at IS NULL ORDER BY 1`,
    [labels],
  );
  return r.rows.map((x) => x.label);
}

const job = (label: string) => ran.find((r) => r.label === label)!;
const waited = (label: string) => job(label).start - enqueuedAt.get(label)!;

describe("an organization's long jobs do not hold another's", () => {
  it("bulk: B's short job starts at once while A has four long ones (two bulk slots)", async () => {
    await withWorker(2, async () => {
      for (let i = 1; i <= 4; i++) await add(bulk, orgA, `a${i}`, LONG_MS);
      await started("a1");
      await add(bulk, orgB, "b1", SHORT_MS);
      await until(["a1", "a2", "a3", "a4", "b1"]);
    });
    const a = ["a1", "a2", "a3", "a4"].map(job);
    // A's bulk jobs ran one at a time (its named queue), never two at once.
    for (let i = 1; i < a.length; i++) expect(a[i]!.start).toBeGreaterThanOrEqual(a[i - 1]!.end);
    console.log(`fairness: bulk, 2 slots: B waited ${waited("b1")} ms (A's jobs: ${LONG_MS} ms)`);
    expect(waited("b1")).toBeLessThan(LONG_MS / 2);
  });

  it("bulk: with one slot, B's short job runs after A's first long one, before A's others", async () => {
    let backlog: string[] = [];
    await withWorker(1, async () => {
      for (let i = 1; i <= 3; i++) await add(bulk, orgA, `a${i}`, LONG_MS);
      await started("a1");
      await add(bulk, orgB, "b1", SHORT_MS);
      backlog = await queued(["a2", "a3"]);
      await until(["a1", "a2", "a3", "b1"]);
    });
    console.log(`fairness: bulk, 1 slot: B waited ${waited("b1")} ms (A's jobs: ${LONG_MS} ms)`);
    expect(job("b1").start).toBeGreaterThanOrEqual(job("a1").end);
    // B went before every job of A still queued when it came.
    expect(backlog.length).toBeGreaterThan(0);
    for (const l of backlog) expect(job("b1").end).toBeLessThanOrEqual(job(l).start);
    expect(waited("b1")).toBeLessThan(LONG_MS + 1000);
  });

  it("prompt: B's job runs after one of A's, before A's backlog", async () => {
    let backlog: string[] = [];
    await withWorker(2, async () => {
      for (let i = 1; i <= 6; i++) await add(prompt, orgA, `a${i}`, LONG_MS);
      await started("a1");
      await started("a2");
      await add(prompt, orgB, "b1", SHORT_MS);
      backlog = await queued(["a3", "a4", "a5", "a6"]);
      await until(["a1", "a2", "a3", "a4", "a5", "a6", "b1"]);
    });
    console.log(
      `fairness: prompt, 2 slots both held by A: B waited ${waited("b1")} ms (A's jobs: ${LONG_MS} ms, 4 more queued)`,
    );
    expect(waited("b1")).toBeLessThan(LONG_MS + 1000);
    // B waited for none of A's queued jobs: none still queued when it came ended before it started.
    // One may start beside it, when A's two running jobs end together and free both slots at once.
    expect(backlog.length).toBeGreaterThan(0);
    const before = backlog.filter((l) => job(l).end <= job("b1").start);
    expect(before).toEqual([]);
  });
});

describe("time-critical jobs are not starved by bulk ones", () => {
  it("A's own publication starts at once while both bulk slots are busy", async () => {
    await withWorker(2, async () => {
      for (let i = 1; i <= 3; i++) await add(bulk, orgA, `a${i}`, LONG_MS);
      for (let i = 1; i <= 3; i++) await add(bulk, orgB, `b${i}`, LONG_MS);
      await started("a1");
      await started("b1");
      await add(prompt, orgA, "publish", SHORT_MS);
      await until(["publish"]);
      // No bulk slot freed up for it: every bulk job done by now ended before it was enqueued.
      const freed = ran.filter((r) => r.label !== "publish" && r.end > enqueuedAt.get("publish")!);
      expect(freed).toEqual([]);
      await until(["a1", "a2", "a3", "b1", "b2", "b3"]);
    });
    console.log(
      `fairness: A's prompt job with both bulk slots busy waited ${waited("publish")} ms`,
    );
    expect(waited("publish")).toBeLessThan(LONG_MS / 2);
  });

  it("instance jobs run beside them, those working on one organization counted with it", async () => {
    await withWorker(2, async () => {
      for (let i = 1; i <= 2; i++) await add(bulk, orgA, `a${i}`, LONG_MS);
      await started("a1");
      enqueuedAt.set("export-a", Date.now());
      await jobs.enqueue(instanceBulk, { label: "export-a", ms: SHORT_MS }, { forOrg: orgA });
      const a1Done = ran.some((r) => r.label === "a1");
      enqueuedAt.set("cleanup", Date.now());
      await jobs.enqueue(instancePrompt, { label: "cleanup", ms: SHORT_MS });
      const q = await owner.query(
        `SELECT j.payload->'data'->>'label' AS label, q.queue_name, j.priority, j.flags
          FROM graphile_worker._private_jobs j
          LEFT JOIN graphile_worker._private_job_queues q ON q.id = j.job_queue_id
          WHERE j.payload->'data'->>'label' IN ('export-a', 'cleanup') ORDER BY 1`,
      );
      expect(q.rows).toMatchObject([
        { label: "cleanup", queue_name: null, priority: 0, flags: null },
        { label: "export-a", queue_name: `bulk:${orgA}`, flags: { [`org:${orgA}`]: true } },
      ]);
      // Counted with A: 2 while a1 runs and a2 waits, 1 when a1 finished before the enqueue.
      expect(a1Done ? [1, 2] : [2]).toContain(q.rows[1].priority);
      await until(["a1", "a2", "export-a", "cleanup"]);
    });
    // The export of A waits its turn in A's queue, after A's jobs; the cleanup waits for nothing.
    expect(job("export-a").start).toBeGreaterThanOrEqual(job("a2").end);
    expect(waited("cleanup")).toBeLessThan(LONG_MS / 2);
  });
});
