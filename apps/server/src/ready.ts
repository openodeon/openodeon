import { status, workerSchemaStatus } from "@openodeon/db";
import type pg from "pg";
import type { WorkerState } from "./jobs/worker.ts";

/**
 * What /readyz checks, in the server and in a worker-only process: the database answers, every
 * migration is applied, graphile-worker's schema is installed and current (the migrate step does
 * that), and the worker, when this process runs one, has not stopped. Returns null when ready,
 * else the error code.
 */
export async function notReady(pool: pg.Pool, worker?: () => WorkerState): Promise<string | null> {
  try {
    if (!(await status(pool)).upToDate) return "migrations_pending";
    if (!(await workerSchemaStatus(pool)).upToDate) return "jobs_schema_pending";
  } catch {
    return "database_unavailable";
  }
  const w = worker?.();
  if (w === "failed" || w === "stopped") return "jobs_worker_stopped";
  return null;
}

/**
 * What /livez checks: the process has been ready once, and its worker has not stopped since. A
 * supervisor that restarts on this (ECS) replaces a process that never came up or lost its worker,
 * and leaves one alone while the database is away: a restart cures nothing then, and it would cut
 * every live stream. Returns a function that answers null when live, else the error code.
 */
export function liveness(ready: () => Promise<string | null>, worker?: () => WorkerState) {
  let wasReady = false;
  return async (): Promise<string | null> => {
    if (!wasReady) {
      const code = await ready();
      if (code) return code;
      wasReady = true;
    }
    const w = worker?.();
    return w === "failed" || w === "stopped" ? "jobs_worker_stopped" : null;
  };
}
