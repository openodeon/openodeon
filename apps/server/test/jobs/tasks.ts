// Tasks for the job tests, and the worker the kill test runs in a child process.
import { createDb } from "@openodeon/db";
import { sql } from "drizzle-orm";
import { z } from "zod";
import pg from "pg";
import {
  createJobs,
  defineBatchTask,
  defineTask,
  JobError,
  startWorker,
} from "../../src/jobs/index.ts";
import { createLogger } from "../../src/log.ts";

/** Calls the tasks saw, for assertions in the same process. */
export const seen: { task: string; orgId: string | null; setting?: string; name?: string }[] = [];

export const greet = defineTask({
  name: "test.greet",
  scope: "org",
  payload: z.object({ name: z.string().min(1) }),
  async run(payload, ctx) {
    const setting = await ctx.withOrg(async (tx) => {
      const r = await tx.execute<{ s: string }>(sql`SELECT current_setting('odeon.org_id') AS s`);
      return r.rows[0]!.s;
    });
    seen.push({ task: "test.greet", orgId: ctx.orgId, setting, name: payload.name });
  },
});

export const ping = defineTask({
  name: "test.ping",
  scope: "instance",
  payload: z.object({}),
  async run(_payload, ctx) {
    const r = await ctx.db.execute<{ s: string | null }>(
      sql`SELECT current_setting('odeon.org_id', true) AS s`,
    );
    seen.push({ task: "test.ping", orgId: null, setting: r.rows[0]!.s ?? "" });
  },
});

export const failing = defineTask({
  name: "test.failing",
  scope: "instance",
  payload: z.object({}),
  maxAttempts: 1,
  async run() {
    throw new JobError("test_failed");
  },
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Writes items 1..count into job_test_items, `size` per batch, through the batch's transaction.
 * `sleepMs` holds each batch open after its writes (so a kill lands mid-batch); `failAt` throws
 * once, after the writes, in the batch that starts at that item.
 */
export const count = defineBatchTask({
  name: "test.count",
  scope: "org",
  payload: z.object({
    count: z.number().int().min(1),
    size: z.number().int().min(1),
    sleepMs: z.number().int().min(0).default(0),
    failAt: z.number().int().optional(),
  }),
  maxAttempts: 5,
  cursor: z.object({ next: z.number().int() }),
  start: () => ({ next: 1 }),
  total: async (p) => p.count,
  async batch(p, cursor, tx, ctx) {
    const last = Math.min(cursor.next + p.size - 1, p.count);
    for (let i = cursor.next; i <= last; i++) {
      await tx.execute(
        sql`INSERT INTO job_test_items (org_id, item) VALUES (current_setting('odeon.org_id'), ${i})`,
      );
    }
    if (p.sleepMs) await sleep(p.sleepMs);
    if (p.failAt === cursor.next && ctx.job.attempts === 1) throw new Error("simulated crash");
    return { cursor: { next: last + 1 }, processed: last - cursor.next + 1, done: last >= p.count };
  },
});

export const instanceBatch = defineBatchTask({
  name: "test.instance_batch",
  scope: "instance",
  payload: z.object({ count: z.number().int() }),
  cursor: z.number().int(),
  start: () => 0,
  async batch(p, cursor) {
    const next = Math.min(cursor + 2, p.count);
    return { cursor: next, processed: next - cursor, done: next >= p.count };
  },
});

export const testTasks = [greet, ping, failing, count, instanceBatch];

/**
 * Runs a worker with the test tasks until the process is killed. Entry point of the kill test's
 * child process (`node -e`), so nothing imports it.
 * @public
 */
export async function runChildWorker(url: string) {
  const pool = new pg.Pool({ connectionString: url });
  const log = createLogger(() => {});
  await startWorker({
    connectionString: url,
    pool,
    jobs: createJobs({ db: createDb(pool), log, tasks: testTasks }),
    log,
    concurrency: 1,
    pollInterval: 100,
  });
}
