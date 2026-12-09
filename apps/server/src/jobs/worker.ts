/**
 * Runs graphile-worker against the install's Postgres, as the server's app role. It never installs
 * or migrates graphile-worker's schema: the migrate step does that as the owner. When the
 * schema is missing or older than this code, the worker does not start and /readyz says so.
 *
 * Two pools of `concurrency` workers each, one per lane: `prompt` runs what someone waits
 * for at a given time, `bulk` the long work. graphile-worker fetches only the tasks of the pool's
 * own task list, so a bulk job never takes a prompt slot. The scheduled tasks are added by the
 * prompt pool's scheduler; either pool runs them according to their lane.
 */
import { workerSchemaStatus } from "@openodeon/db";
import { Logger as WorkerLogger, parseCronItems, run, type Runner } from "graphile-worker";
import type pg from "pg";
import type { Logger } from "../log.ts";
import type { Jobs } from "./registry.ts";
import type { Lane } from "./task.ts";

export interface WorkerOptions {
  /** The app role's connection string. graphile-worker keeps its own small pool. */
  connectionString: string;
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
  /** Stops taking jobs, waits for running ones (aborting their signal after 5 s), then resolves. */
  stop(): Promise<void>;
}

export class WorkerSchemaPending extends Error {
  readonly code = "jobs_schema_pending";
}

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
  try {
    for (const lane of lanes) {
      runners.push(
        await run({
          connectionString: o.connectionString,
          maxPoolSize: Math.max(2, o.concurrency + 2),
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
    async stop() {
      if (state === "stopped" || state === "failed") return;
      state = "stopping";
      await Promise.all(
        runners.map((r) =>
          r.stop().catch((err: unknown) => {
            o.log.error("jobs.stop_failed", { error: String(err) });
          }),
        ),
      );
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
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await current;
      await handle?.stop();
    },
  };
}
