/**
 * Resumable batch jobs. A run's row in job_runs holds its status, progress and cursor.
 * Each batch runs in one transaction that also stores the new cursor and progress, under a row lock
 * on the run, so:
 *
 * - a killed worker loses at most the batch in flight, which rolls back with its cursor;
 * - the next attempt (graphile-worker retries the job) starts from the last stored cursor;
 * - two attempts that overlap (a stale lock released while the first still runs) take turns on the
 *   row lock and each reads the other's cursor, so no batch runs twice;
 * - a finished run does nothing when its job runs again.
 */
import { schema, withOrg, type Db, type Tx } from "@openodeon/db";
import { and, eq, ne, sql } from "drizzle-orm";
import type { JobRunStatus } from "@openodeon/db";
import type { z } from "zod";
import type { Logger } from "../log.ts";
import { JobError, type BatchStep, type JobContext } from "./task.ts";

export type JobRun = typeof schema.jobRuns.$inferSelect;

/** A transaction in the run's scope: withOrg for an organization's run, plain for an instance run. */
export function inScope<T>(db: Db, orgId: string | null, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return orgId ? withOrg(db, orgId, fn) : db.transaction(fn);
}

/** The code an error is recorded as. Only JobError codes reach job_runs; anything else is internal. */
export function errorCode(err: unknown): string {
  return err instanceof JobError && /^[a-z][a-z0-9_.]*$/.test(err.code) ? err.code : "internal";
}

export interface RunBatchesOptions<C> {
  db: Db;
  log: Logger;
  runId: string;
  orgId: string | null;
  ctx: JobContext;
  cursor: z.ZodType<C>;
  start(): C;
  total?(tx: Tx): Promise<number | null>;
  batch(cursor: C, tx: Tx): Promise<BatchStep<C>>;
}

const lockRun = async (tx: Tx, id: string) =>
  (await tx.select().from(schema.jobRuns).where(eq(schema.jobRuns.id, id)).for("update"))[0];

/**
 * Runs a job_runs row to the end, one batch per transaction, from its stored cursor. Returns the
 * finished row. On an error, records its code on the run (and marks the run failed on the job's
 * last attempt), then rethrows so graphile-worker retries the job.
 */
export async function runBatches<C>(o: RunBatchesOptions<C>): Promise<JobRun> {
  const { db, orgId, runId } = o;
  const lastAttempt = o.ctx.job.attempts >= o.ctx.job.maxAttempts;
  try {
    const started = await inScope(db, orgId, async (tx) => {
      const run = await lockRun(tx, runId);
      if (!run) throw new JobError("run_not_found");
      if (run.status === "succeeded") return run;
      const total = run.total ?? (o.total ? await o.total(tx) : null);
      const [row] = await tx
        .update(schema.jobRuns)
        .set({
          status: "running",
          attempts: sql`${schema.jobRuns.attempts} + 1`,
          total,
          error: null,
          startedAt: run.startedAt ?? sql`now()`,
          finishedAt: null,
          updatedAt: sql`now()`,
        })
        .where(eq(schema.jobRuns.id, runId))
        .returning();
      return row!;
    });
    if (started.status === "succeeded") return started;

    for (;;) {
      if (o.ctx.signal.aborted) throw new JobError("interrupted");
      const row = await inScope(db, orgId, async (tx) => {
        const run = await lockRun(tx, runId);
        if (!run) throw new JobError("run_not_found");
        if (run.status === "succeeded") return run;
        const cursor = run.cursor === null ? o.start() : o.cursor.parse(run.cursor);
        const step = await o.batch(cursor, tx);
        if (!Number.isInteger(step.processed) || step.processed < 0) {
          throw new JobError("bad_batch_step");
        }
        const status: JobRunStatus = step.done ? "succeeded" : "running";
        const [updated] = await tx
          .update(schema.jobRuns)
          .set({
            cursor: step.cursor as unknown,
            done: sql`${schema.jobRuns.done} + ${step.processed}`,
            status,
            updatedAt: sql`now()`,
            finishedAt: step.done ? sql`now()` : null,
          })
          .where(eq(schema.jobRuns.id, runId))
          .returning();
        return updated!;
      });
      if (row.status === "succeeded") return row;
    }
  } catch (err) {
    const code = errorCode(err);
    o.log.error("jobs.run_failed", {
      runId,
      orgId,
      code,
      lastAttempt,
      error: err instanceof JobError ? undefined : String(err),
    });
    await inScope(db, orgId, (tx) =>
      tx
        .update(schema.jobRuns)
        .set({
          error: code,
          status: lastAttempt ? "failed" : "running",
          finishedAt: lastAttempt ? sql`now()` : null,
          updatedAt: sql`now()`,
        })
        .where(and(eq(schema.jobRuns.id, runId), ne(schema.jobRuns.status, "succeeded"))),
    ).catch((e: unknown) => o.log.error("jobs.run_record_failed", { runId, error: String(e) }));
    throw err;
  }
}
