/**
 * The task registry: the tasks this server knows, typed enqueueing, and the graphile-worker task
 * lists that run them. Enqueueing writes to graphile-worker's queue with plain SQL
 * (graphile_worker.add_job), so it works inside any transaction, including a withOrg one, and the
 * job only exists if that transaction commits.
 *
 * Fairness between organizations on a shared install:
 *
 * - Each task has a lane, `prompt` or `bulk`, and each lane has its own pool of workers
 *   (worker.ts), so bulk work never holds the slots a scheduled publication or a push needs.
 * - A job is counted against an organization (its `group`): an organization's task's own, or the
 *   one an instance task works on (`forOrg`). The job carries it as the graphile-worker flag
 *   `org:<organization>`, which its public `jobs` view shows.
 * - Its priority is how many unfinished jobs that organization already has in the lane, so the
 *   next free slot goes to the organization with the fewest waiting, not to the oldest job:
 *   one organization's backlog runs between other organizations' jobs instead of before them.
 * - The jobs of a task that `yields` (a mailing's) come after all the others of the lane: their
 *   priorities start past the highest one of those, and they are not counted in them. Among
 *   themselves they are counted the same way, so a small mailing does not wait for another
 *   organization's large one.
 * - A bulk job of an organization goes into the named queue `bulk:<organization>`, which
 *   graphile-worker runs one job at a time: an organization holds at most one bulk slot.
 */
import { randomUUID } from "node:crypto";
import { isSuspended } from "@openodeon/core";
import { schema, withOrg, type Db, type Tx } from "@openodeon/db";
import { and, eq, sql } from "drizzle-orm";
import type { CronItem, JobHelpers, TaskList } from "graphile-worker";
import { z } from "zod";
import type { Logger } from "../log.ts";
import { unbuilt } from "../unbuilt.ts";
import { errorCode, inScope, runBatches, type JobRun } from "./batch.ts";
import {
  JobError,
  type AnyTask,
  type BatchTask,
  type InstanceTaskContext,
  type JobContext,
  type Lane,
  type OrgTaskContext,
  type PlainTask,
  type Scope,
  type TaskDeps,
} from "./task.ts";

async function organizationExists(db: Db, orgId: string): Promise<boolean> {
  const r = await db.execute(sql`SELECT 1 FROM organizations WHERE id = ${orgId}`);
  return r.rows.length > 0;
}

/** How long a suspended organization's job waits before it looks again. */
export const SUSPENDED_RETRY_MS = 5 * 60_000;

/** What graphile-worker stores as a job's payload. `data` is the task's own payload. */
const envelope = z.object({
  orgId: z.string().min(1).nullable(),
  runId: z.uuid().nullable(),
  data: z.unknown(),
  /** The organization the job is counted against for fairness. A job of the whole install has none. */
  group: z.string().min(1).nullable().optional(),
});
type Envelope = z.infer<typeof envelope>;

export interface EnqueueOptions {
  /** Run no earlier than this. */
  runAt?: Date;
  /** Overrides the task's maxAttempts. */
  maxAttempts?: number;
  /**
   * graphile-worker job key: a pending job with the same key is replaced instead of added twice.
   * Batch tasks key their job on the run and ignore this.
   */
  jobKey?: string;
  /** Enqueue inside this transaction. For an organization's task it must be withOrg of `orgId`. */
  tx?: Tx;
}

/**
 * The most jobs counted for a priority: ordinary jobs have 0 to 10,000, those of tasks that yield
 * 10,001 to 20,001. Both stay in graphile-worker's smallint.
 */
export const MAX_PRIORITY = 10_000;
const YIELDING = MAX_PRIORITY + 1;

/** Jobs added per statement by `enqueueAll`. */
const ADD_CHUNK = 500;

/** The named queue of an organization's bulk jobs, which run one at a time. */
export const bulkQueue = (group: string) => `bulk:${group}`;

/** The flag that counts a job against its organization. */
const groupFlag = (group: string) => `org:${group}`;

type OptionsFor<T extends AnyTask> = EnqueueOptions &
  (T extends { scope: "org" }
    ? { orgId: string; forOrg?: never }
    : {
        orgId?: never;
        /** The organization an instance task works on, which its job is counted against. */
        forOrg?: string;
      }) &
  (T extends BatchTask<any, Scope, any>
    ? {
        /** Starting the same (organization, task, key) again returns the existing run. */
        key?: string;
      }
    : { key?: never });

type EnqueueArgs<T extends AnyTask> = T extends { scope: "org" }
  ? [payload: z.input<T["payload"]>, options: OptionsFor<T>]
  : [payload: z.input<T["payload"]>, options?: OptionsFor<T>];

export interface Enqueued {
  /** graphile-worker's job id, or null when a batch run had already succeeded. */
  jobId: string | null;
  /** The job_runs row of a batch task, null for other tasks. */
  run: JobRun | null;
}

export interface Jobs {
  /** Validates the payload with the task's schema and adds a job. Throws JobError("invalid_payload"). */
  enqueue<T extends AnyTask>(task: T, ...args: EnqueueArgs<T>): Promise<Enqueued>;
  /**
   * Adds one job per payload, all or none, as `enqueue` would one by one: the organization's
   * waiting jobs are counted once, and each job after the first counts the ones before it.
   */
  enqueueAll<S extends z.ZodType>(
    task: PlainTask<S, "org">,
    payloads: readonly z.input<S>[],
    options: { orgId: string; tx?: Tx },
  ): Promise<void>;
  /** graphile-worker's task list for these tasks. */
  readonly taskList: TaskList;
  /** The same tasks by lane: each lane runs in its own pool of workers. */
  readonly lanes: Readonly<Record<Lane, TaskList>>;
  /**
   * What the worker starts by itself: one item per task with a `cron` pattern, for
   * graphile-worker's scheduler (`parsedCronItems`), which schedules each once however many
   * workers run.
   */
  readonly cron: readonly CronItem[];
  readonly names: readonly string[];
}

export interface JobsDeps {
  db: Db;
  log: Logger;
  tasks: readonly AnyTask[];
  /**
   * What the tasks work with (`ctx.deps`). A queue made without it enqueues, and runs only tasks
   * that read none.
   */
  deps?: TaskDeps;
}

/** A job as graphile-worker's `add_jobs` takes it (its type `job_spec`). */
interface JobSpec {
  identifier: string;
  payload: Envelope;
  queue_name: string | null;
  run_at: string | null;
  max_attempts: number | null;
  job_key: string | null;
  priority: number;
  flags: string[] | null;
}

/** Adds jobs in one statement. Returns their ids, in no particular order. */
async function addJobs(tx: Tx, specs: readonly JobSpec[]): Promise<string[]> {
  const r = await tx.execute<{ id: string }>(sql`
    SELECT id::text FROM graphile_worker.add_jobs(ARRAY(
      SELECT s FROM json_populate_recordset(
        NULL::graphile_worker.job_spec, ${JSON.stringify(specs)}::json) AS s))`);
  return r.rows.map((x) => x.id);
}

/** An enqueue inside the caller's transaction must be in withOrg of the job's organization. */
async function assertOrgTx(tx: Tx, orgId: string) {
  const r = await tx.execute<{ org: string | null }>(
    sql`SELECT current_setting('odeon.org_id', true) AS org`,
  );
  if (r.rows[0]?.org !== orgId) throw new Error("enqueue: tx is not withOrg of orgId");
}

/**
 * The keyed jobs of an organization's task that a worker took more than `seconds` ago and still
 * holds: long ones, and those of a worker that died. graphile-worker gives the latter back only
 * after four hours. A job added again under its key while held has given the key up, so it is not
 * among them.
 */
export async function heldJobs(
  db: Db,
  task: AnyTask,
  seconds: number,
): Promise<{ orgId: string; key: string }[]> {
  const r = await db.execute<{ orgId: string; key: string }>(sql`
    SELECT substr(f.flag, ${groupFlag("").length + 1}::int) AS "orgId", j.key
    FROM graphile_worker.jobs j, jsonb_object_keys(j.flags) AS f(flag)
    WHERE j.task_identifier = ${task.name} AND j.key IS NOT NULL
      AND j.locked_at < now() - make_interval(secs => ${seconds})
      AND starts_with(f.flag, ${groupFlag("")})
    ORDER BY j.locked_at`);
  return r.rows;
}

export function createJobs({ db, log, tasks, deps: given }: JobsDeps): Jobs {
  const deps = given ?? unbuilt<TaskDeps>("this queue was made without task dependencies");
  const byName = new Map<string, AnyTask>();
  for (const t of tasks) {
    if (byName.has(t.name)) throw new Error(`task registered twice: ${t.name}`);
    byName.set(t.name, t);
  }

  /** The tasks whose jobs are counted together: those of a lane that yield, or that do not. */
  const countedWith = (task: AnyTask) =>
    tasks
      .filter((t) => t.lane === task.lane && Boolean(t.yields) === Boolean(task.yields))
      .map((t) => t.name);

  /**
   * The organization's unfinished jobs (waiting, running, or failed and to be retried) of the
   * tasks counted with this one: what the priority of its next job is made from. One read of
   * graphile-worker's queue, where a finished job is deleted. The priority is fixed when the job
   * is added and never recomputed. So an organization with nothing queued goes ahead of
   * another's backlog, while a job added behind its own organization's backlog waits for the jobs
   * of a lower priority in it: work queued in large numbers belongs in a task that `yields`.
   */
  async function waiting(tx: Tx, task: AnyTask, group: string): Promise<number> {
    const r = await tx.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM graphile_worker.jobs
      WHERE task_identifier = ANY(${`{${countedWith(task).join(",")}}`}::text[])
        AND flags ? ${groupFlag(group)}
        AND (locked_at IS NOT NULL OR attempts < max_attempts)`);
    return r.rows[0]?.n ?? 0;
  }

  /** The payload as the task's schema reads it. Throws JobError("invalid_payload"). */
  function dataOf(task: AnyTask, payload: unknown): unknown {
    if (byName.get(task.name) !== task) throw new Error(`task not registered: ${task.name}`);
    const parsed = task.payload.safeParse(payload);
    if (!parsed.success) throw new JobError("invalid_payload", { cause: parsed.error });
    return parsed.data;
  }

  /** The job that runs `env` for a task, `ahead` of whose organization's jobs were counted. */
  function specOf(
    task: AnyTask,
    env: Envelope,
    ahead: number,
    o: Pick<EnqueueOptions, "runAt" | "maxAttempts" | "jobKey"> = {},
  ): JobSpec {
    const group = env.group ?? null;
    return {
      identifier: task.name,
      payload: env,
      queue_name: group && task.lane === "bulk" ? bulkQueue(group) : null,
      run_at: o.runAt?.toISOString() ?? null,
      max_attempts: o.maxAttempts ?? task.maxAttempts ?? null,
      job_key: o.jobKey ?? null,
      priority: (task.yields ? YIELDING : 0) + Math.min(ahead, MAX_PRIORITY),
      flags: group ? [groupFlag(group)] : null,
    };
  }

  async function enqueueAll(
    task: AnyTask,
    payloads: readonly unknown[],
    { orgId, tx: given }: { orgId: string; tx?: Tx },
  ): Promise<void> {
    const data = payloads.map((p) => dataOf(task, p));
    if (!data.length) return;
    const work = async (tx: Tx) => {
      if (given) await assertOrgTx(tx, orgId);
      const ahead = await waiting(tx, task, orgId);
      for (let from = 0; from < data.length; from += ADD_CHUNK) {
        const chunk = data.slice(from, from + ADD_CHUNK);
        await addJobs(
          tx,
          chunk.map((d, i) =>
            specOf(task, { orgId, runId: null, data: d, group: orgId }, ahead + from + i),
          ),
        );
      }
    };
    await (given ? work(given) : withOrg(db, orgId, work));
  }

  async function enqueue(
    task: AnyTask,
    payload: unknown,
    opts: EnqueueOptions & { orgId?: string; forOrg?: string; key?: string } = {},
  ) {
    const data = dataOf(task, payload);
    const orgId = task.scope === "org" ? opts.orgId : null;
    if (task.scope === "org" && !orgId) throw new Error(`task ${task.name} needs an orgId`);
    const group = orgId ?? opts.forOrg ?? null;

    const work = async (tx: Tx): Promise<Enqueued> => {
      if (opts.tx && orgId) await assertOrgTx(tx, orgId);
      let run: JobRun | null = null;
      if ("batch" in task) {
        const key = opts.key ?? randomUUID();
        const [inserted] = await tx
          .insert(schema.jobRuns)
          .values({ orgId, kind: task.name, key })
          .onConflictDoNothing()
          .returning();
        run =
          inserted ??
          (
            await tx
              .select()
              .from(schema.jobRuns)
              .where(
                and(
                  sql`${schema.jobRuns.orgId} IS NOT DISTINCT FROM ${orgId}`,
                  eq(schema.jobRuns.kind, task.name),
                  eq(schema.jobRuns.key, key),
                ),
              )
          )[0]!;
        if (run.status === "succeeded") return { jobId: null, run };
        if (run.status === "failed") {
          // Starting a failed run again resumes it from its cursor.
          run = (
            await tx
              .update(schema.jobRuns)
              .set({ status: "queued", finishedAt: null, updatedAt: sql`now()` })
              .where(eq(schema.jobRuns.id, run.id))
              .returning()
          )[0]!;
        }
      }
      const env: Envelope = {
        orgId: orgId ?? null,
        runId: run?.id ?? null,
        data,
        group,
      };
      const ahead = group ? await waiting(tx, task, group) : 0;
      const [jobId] = await addJobs(tx, [
        specOf(task, env, ahead, { ...opts, jobKey: run ? `run:${run.id}` : opts.jobKey }),
      ]);
      return { jobId: jobId!, run };
    };
    if (opts.tx) return work(opts.tx);
    return orgId ? withOrg(db, orgId, work) : db.transaction(work);
  }

  const taskList: TaskList = {};
  const lanes: Record<Lane, TaskList> = { prompt: {}, bulk: {} };
  for (const task of tasks) {
    lanes[task.lane][task.name] = taskList[task.name] = async (
      payload: unknown,
      helpers: JobHelpers,
    ) => {
      const job = {
        id: helpers.job.id,
        attempts: helpers.job.attempts,
        maxAttempts: helpers.job.max_attempts,
      };
      const env = envelope.safeParse(payload);
      if (!env.success) {
        // Not retried: the same payload would fail again.
        log.error("jobs.invalid_payload", { task: task.name, jobId: job.id });
        return;
      }
      const { orgId, runId } = env.data;
      const data = task.payload.safeParse(env.data.data);
      if (!data.success || (task.scope === "org") !== (orgId !== null)) {
        log.error("jobs.invalid_payload", { task: task.name, jobId: job.id, runId });
        if (runId) {
          await inScope(db, orgId, (tx) =>
            tx
              .update(schema.jobRuns)
              .set({ status: "failed", error: "invalid_payload", finishedAt: sql`now()` })
              .where(eq(schema.jobRuns.id, runId)),
          );
        }
        return;
      }
      // A deleted organization's jobs that were still queued do nothing.
      if (orgId && !(await organizationExists(db, orgId))) {
        log.info("jobs.dropped_deleted", { task: task.name, jobId: job.id, orgId });
        return;
      }
      // A suspended organization's jobs wait: each is added again for later, with its
      // key, and runs once the organization is resumed. A batch run stays queued meanwhile. One
      // being deleted is suspended too, so its jobs wait until the deletion drops them.
      if (orgId && (await isSuspended(db, orgId))) {
        log.info("jobs.deferred_suspended", { task: task.name, jobId: job.id, orgId });
        const group = env.data.group ?? orgId;
        await helpers.addJob(task.name, payload as Envelope, {
          runAt: new Date(Date.now() + SUSPENDED_RETRY_MS),
          maxAttempts: job.maxAttempts,
          priority: helpers.job.priority,
          flags: [groupFlag(group)],
          ...(task.lane === "bulk" ? { queueName: bulkQueue(group) } : {}),
          ...(helpers.job.key ? { jobKey: helpers.job.key } : {}),
        });
        return;
      }
      const ctx: JobContext = { log, deps, jobs, job, signal: helpers.abortSignal };
      if ("batch" in task) {
        if (!runId) {
          log.error("jobs.invalid_payload", { task: task.name, jobId: job.id });
          return;
        }
        const b = task.batch;
        await runBatches({
          db,
          log,
          runId,
          orgId,
          ctx,
          cursor: b.cursor,
          start: () => b.start(data.data),
          total: b.total ? (tx) => b.total!(data.data, tx, ctx) : undefined,
          batch: (cursor, tx) => b.batch(data.data, cursor, tx, ctx),
        });
        return;
      }
      try {
        if (orgId) {
          const orgCtx: OrgTaskContext = { ...ctx, orgId, withOrg: (fn) => withOrg(db, orgId, fn) };
          await (task as PlainTask<z.ZodType, "org">).run(data.data, orgCtx);
        } else {
          const instanceCtx: InstanceTaskContext = { ...ctx, db };
          await (task as PlainTask<z.ZodType, "instance">).run(data.data, instanceCtx);
        }
      } catch (err) {
        log.error("jobs.task_failed", {
          task: task.name,
          jobId: job.id,
          orgId,
          code: errorCode(err),
          attempts: job.attempts,
          error: err instanceof JobError ? undefined : String(err),
        });
        throw err;
      }
    };
  }

  // A scheduled job carries the envelope of an instance task with an empty payload.
  // graphile-worker adds `_cron` to it, which the envelope's schema drops.
  const cron: CronItem[] = tasks
    .filter((t) => t.cron !== undefined)
    .map((t) => ({
      task: t.name,
      match: t.cron!,
      options: { maxAttempts: t.maxAttempts ?? 1 },
      payload: { orgId: null, runId: null, data: {} } satisfies Envelope,
    }));

  const jobs: Jobs = {
    enqueue: enqueue as Jobs["enqueue"],
    enqueueAll,
    taskList,
    lanes,
    cron,
    names: [...byName.keys()],
  };
  return jobs;
}
