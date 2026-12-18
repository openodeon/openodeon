/**
 * Runs graphile-worker against the install's Postgres, as the server's app role. It never installs
 * or migrates graphile-worker's schema: the migrate step does that as the owner. When the
 * schema is missing or older than this code, the worker does not start and /readyz says so.
 *
 * Two sets of `concurrency` workers, one per lane: `prompt` runs what someone waits
 * for at a given time, `bulk` the long work. graphile-worker fetches only the tasks of the pool's
 * own task list, so a bulk job never takes a prompt slot. The scheduled tasks are added by the
 * prompt pool's scheduler; either pool runs them according to their lane.
 *
 * Both lanes share one Postgres pool for graphile-worker's own queries (take a job, record its
 * result, the schedule). graphile-worker records a result without anyone waiting for it, so one
 * that failed for good would be an unhandled rejection and a job left locked for hours: the pool
 * retries its connects, and sends the statement that records a result again when its connection
 * was cut (a restart or a failover of the database cuts them all). See `SENT_AGAIN`.
 *
 * graphile-worker hears of a new job by LISTEN on a connection of that pool. Through a
 * transaction pooler no notification arrives, so the process's direct listener (live/listener.ts)
 * hears them and calls `wake`; without either, a job waits for the next poll.
 */
import { workerSchemaStatus } from "@openodeon/db";
import { EventEmitter } from "node:events";
import {
  Logger as WorkerLogger,
  parseCronItems,
  run,
  type Runner,
  type WorkerEvents,
  type WorkerPool,
} from "graphile-worker";
import type pg from "pg";
import type { Logger } from "../log.ts";
import { openPool } from "../pools.ts";
import type { Jobs } from "./registry.ts";
import type { Lane } from "./task.ts";

export interface WorkerOptions {
  /** The app role's connection string, for the pool of graphile-worker's own queries. */
  connectionString: string;
  /** `connectionString` is a transaction pooler (pools.ts). */
  pooled?: boolean;
  /** The server's pool, for the schema check. */
  pool: pg.Pool;
  jobs: Jobs;
  log: Logger;
  /** Jobs run at once in each lane (so twice as many in all). */
  concurrency: number;
  /** How often to look for jobs scheduled in the future or retried (ms). New jobs arrive by NOTIFY. */
  pollInterval?: number;
}

export type WorkerState = "starting" | "running" | "stopping" | "stopped" | "failed";

export interface WorkerHandle {
  state(): WorkerState;
  /** `count` jobs were added: idle workers look for them now, not at the next poll. */
  wake(count: number): void;
  /** Stops taking jobs, waits for running ones (aborting their signal after 5 s), then resolves. */
  stop(): Promise<void>;
}

export class WorkerSchemaPending extends Error {
  readonly code = "jobs_schema_pending";
}

/**
 * graphile-worker's statements that the pool sends again when their connection was cut. Each
 * changes nothing when it runs a second time:
 *
 * - The two that record a result: the delete of a job that succeeded and the update of one that
 *   failed (its error, its next run, its lock taken off), each alone or ahead of the unlocking of
 *   the job's queue. They name the job by id, and the update only a job this worker still holds.
 * - The two a worker reads its tasks' ids with before its first job: the insert of the names
 *   that are missing, and the select. graphile-worker keeps their failure for good, and the
 *   worker would take no job until the process starts again.
 *
 * The statement that takes jobs is not one of them: sent twice, the jobs of the answer that was
 * lost stay locked.
 */
const SENT_AGAIN = [
  /^(with j as \(\s*)?delete from \S+\._private_jobs as jobs\s/,
  /^(with j as \(\s*)?update \S+\._private_jobs as jobs\s+set\s+last_error = /,
  /^insert into \S+\._private_tasks as tasks \(identifier\) select /,
  /^select id, identifier from \S+\._private_tasks as tasks where /,
];
const sentAgain = (text: string) => SENT_AGAIN.some((statement) => statement.test(text));

/** graphile-worker logs prose; our log lines are codes, so its messages go in a field. */
function workerLogger(log: Logger, lane: Lane) {
  return new WorkerLogger((scope) => (level, message) => {
    if (level === "error" || level === "warning") {
      log.error("jobs.worker", {
        level,
        message,
        lane,
        task: scope.taskIdentifier,
        jobId: scope.jobId,
      });
    }
  });
}

export async function startWorker(o: WorkerOptions): Promise<WorkerHandle> {
  const schema = await workerSchemaStatus(o.pool);
  if (!schema.upToDate) throw new WorkerSchemaPending("jobs_schema_pending");

  let state: WorkerState = "starting";
  const lanes = (["prompt", "bulk"] as const).filter(
    (lane) => Object.keys(o.jobs.lanes[lane]).length > 0,
  );
  const runners: Runner[] = [];
  // One connection per lane listens; the rest carry the short queries of both.
  const pgPool = openPool({
    name: "worker",
    connectionString: o.connectionString,
    log: o.log,
    pooled: o.pooled ?? false,
    max: lanes.length + Math.max(2, o.concurrency),
    retryConnect: true,
    resend: sentAgain,
  });
  const workerPools = new Set<WorkerPool>();
  const events: WorkerEvents = new EventEmitter();
  events.on("pool:create", ({ workerPool }) => workerPools.add(workerPool));
  events.on("pool:release", ({ workerPool }) => workerPools.delete(workerPool));
  try {
    for (const lane of lanes) {
      runners.push(
        await run({
          pgPool,
          events,
          // A pooler keeps no statement for a client between transactions.
          noPreparedStatements: true,
          concurrency: o.concurrency,
          pollInterval: o.pollInterval ?? 2000,
          noHandleSignals: true,
          taskList: o.jobs.lanes[lane],
          // The scheduled tasks, added once, by the first pool's scheduler. Never the
          // `crontab` file graphile-worker would look for.
          crontab: "",
          parsedCronItems: parseCronItems(runners.length === 0 ? [...o.jobs.cron] : []),
          logger: workerLogger(o.log, lane),
        }),
      );
    }
  } catch (err) {
    await Promise.allSettled(runners.map((r) => r.stop()));
    await pgPool.end().catch(() => {});
    throw err;
  }
  state = "running";
  o.log.info("jobs.worker_started", {
    tasks: o.jobs.names.length,
    concurrency: o.concurrency,
    lanes,
  });
  for (const runner of runners) {
    runner.promise.then(
      () => {
        if (state === "stopping" || state === "stopped") return;
        o.log.error("jobs.worker_exited");
        state = "failed";
      },
      (err: unknown) => {
        state = "failed";
        o.log.error("jobs.worker_failed", { error: String(err) });
      },
    );
  }
  return {
    state: () => state,
    wake(count) {
      if (state !== "running") return;
      for (const workerPool of workerPools) workerPool.nudge(count);
    },
    async stop() {
      if (state === "stopped") return;
      const failed = state === "failed";
      state = "stopping";
      if (!failed) {
        await Promise.all(
          runners.map((r) =>
            r.stop().catch((err: unknown) => {
              o.log.error("jobs.stop_failed", { error: String(err) });
            }),
          ),
        );
      }
      await pgPool.end().catch(() => {});
      state = "stopped";
      o.log.info("jobs.worker_stopped");
    },
  };
}

/**
 * Starts the worker, and keeps trying every `retryMs` while graphile-worker's schema is not
 * installed yet or the database is down, so a server started before the migrate step picks jobs up
 * once it has run. The handle's state is "starting" until then.
 */
export function startWorkerWhenReady(o: WorkerOptions & { retryMs?: number }): WorkerHandle {
  let handle: WorkerHandle | null = null;
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let lastEvent: string | null = null;
  const attempt = async () => {
    try {
      const h = await startWorker(o);
      if (stopped) await h.stop();
      else handle = h;
    } catch (err) {
      const event =
        err instanceof WorkerSchemaPending ? "jobs.schema_pending" : "jobs.start_failed";
      if (event !== lastEvent) o.log.error(event, { error: String(err) });
      lastEvent = event;
      if (!stopped) {
        timer = setTimeout(() => {
          current = attempt();
        }, o.retryMs ?? 5000);
      }
    }
  };
  let current = attempt();
  return {
    state: () => handle?.state() ?? (stopped ? "stopped" : "starting"),
    wake: (count) => handle?.wake(count),
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await current;
      await handle?.stop();
    },
  };
}
