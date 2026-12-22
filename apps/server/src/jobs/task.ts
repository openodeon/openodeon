/**
 * Task definitions. A task is a name, a zod schema for its payload and a handler. It is
 * either an organization's task, whose database work runs through withOrg, or an instance task.
 * A batch task is a task whose handler is a resumable loop over batches, recorded in job_runs.
 */
import type {
  CoreBinding,
  ImportLimits,
  PaymentDeps,
  PushTransport,
  SecretBox,
  SiteDomainOptions,
} from "@openodeon/core";
import type { Db, Tx } from "@openodeon/db";
import type { z } from "zod";
import type { BuildWake } from "../build-wake.ts";
import type { Logger } from "../log.ts";
import type { Mailer } from "../mail.ts";
import type { Storage } from "../storage/index.ts";
import type { Jobs } from "./registry.ts";

/** `org`: the job belongs to one organization. `instance`: it works on the whole install. */
export type Scope = "org" | "instance";

/**
 * Which of the worker's two pools runs a task, for fairness. `prompt`: work someone waits
 * for at a given time (a scheduled publication, a push at its time, a domain check that issues a
 * certificate, a mail); `bulk`: work whose length depends on the organization's size (imports,
 * tile cuts, exports, deletions, nightly cleanups). Bulk jobs never take a prompt
 * slot, and an organization runs one bulk job at a time.
 */
export type Lane = "prompt" | "bulk";

/**
 * A failure a job reports by code. The code is what job_runs.error and the API show, so it is a
 * machine code (`[a-z][a-z0-9_.]*`), never a sentence. Any other error is recorded as `internal`.
 */
export class JobError extends Error {
  readonly code: string;
  constructor(code: string, options?: { cause?: unknown }) {
    super(code, options);
    this.name = "JobError";
    this.code = code;
  }
}

/** Task names are dotted lowercase words, like `import.csv` or `media.cleanup`. */
export const TASK_NAME = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;

/** Maps' tile files: where they are cut from, and how the jobs that cut and remove them run. */
export interface MapTilesOptions {
  /** `ODEON_MAP_TILES_SOURCE`, or null: nothing is fetched. */
  source: string | null;
  /** Where extracts are written before they are stored; the system's temporary directory. */
  tmpDir?: string;
  /** How long after the last change a build starts; `MAP_TILES_DELAY_MS` by default. */
  delayMs?: number;
  /** How long a file a map let go stays served; `MAP_TILES_GRACE_MS` by default. */
  graceMs?: number;
  /** The largest file; `MAP_TILES_MAX_BYTES` by default. */
  maxBytes?: number;
  /** For the source's requests; `fetch` by default. */
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
}

/**
 * What the tasks work with besides the database, built once by the container (container.ts) and
 * handed to every job in its context.
 */
export interface TaskDeps {
  /** The file store: imports, map tile files, exports and deletions. */
  storage: Storage;
  /** Form notifications and invitations. */
  mailer: Mailer;
  /** The server's public URL, for the links in mail. */
  baseUrl: string;
  /** How pushes go out, the box their credentials are sealed in, and the Rust core. */
  push: { transport: PushTransport; box: SecretBox; core: Pick<CoreBinding, "localeChain"> };
  /** What a custom domain's DNS is checked against. */
  siteDomains: SiteDomainOptions;
  mapTiles: MapTilesOptions;
  /** Native app builds: what starts a build machine, null on an install without one. */
  builds: { wake: BuildWake | null };
  /** The most rows an import applies. */
  imports: Pick<ImportLimits, "maxRows">;
  /**
   * Ticketing: what settles payments, sweeps holds and refunds (on the jobs pool), and how the
   * install addresses the website, for the links in buyers' mails.
   */
  tickets: {
    payments: PaymentDeps;
    site: { baseDomain: string | null; siteUrl: string | null };
  };
}

export interface JobContext {
  log: Logger;
  /** What the task works with besides the database. */
  deps: TaskDeps;
  /** The queue the job came from, for a task that enqueues its next run or another task. */
  jobs: Jobs;
  /** graphile-worker's job: its id and how many attempts it has had, this one included. */
  job: { id: string; attempts: number; maxAttempts: number };
  /** Aborts when the worker shuts down. Long handlers should stop and throw when it fires. */
  signal: AbortSignal;
}

export interface OrgTaskContext extends JobContext {
  orgId: string;
  /** Runs `fn` in a transaction scoped to the job's organization. */
  withOrg<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
}

export interface InstanceTaskContext extends JobContext {
  /** The server's database, as its app role. Tenant tables show no rows without withOrg. */
  db: Db;
}

export type ContextOf<Sc extends Scope> = Sc extends "org" ? OrgTaskContext : InstanceTaskContext;

/** What one batch did. `processed` adds to the run's `done`; `done: true` finishes the run. */
export interface BatchStep<C> {
  cursor: C;
  processed: number;
  done: boolean;
}

export interface BatchSpec<P, C> {
  /** Validates the cursor read back from job_runs. */
  cursor: z.ZodType<C>;
  /** The cursor of a run that has not done any batch yet. */
  start(payload: P): C;
  /** How many items the run will process, when that is cheap to know. Asked once per run. */
  total?(payload: P, tx: Tx, ctx: JobContext): Promise<number | null>;
  /**
   * Processes one batch from `cursor` in `tx`. The step's cursor is stored in the same
   * transaction, so database work done through `tx` happens exactly once even when the worker is
   * killed: a batch either commits with its cursor or not at all. Work outside the database (files,
   * mail) must be safe to repeat.
   */
  batch(payload: P, cursor: C, tx: Tx, ctx: JobContext): Promise<BatchStep<C>>;
}

interface TaskBase<S extends z.ZodType, Sc extends Scope> {
  readonly name: string;
  readonly scope: Sc;
  readonly payload: S;
  /** graphile-worker's attempts before a job is given up (its default is 25). */
  readonly maxAttempts?: number;
  /**
   * When the worker starts the task by itself: a crontab pattern in UTC (`0 * * * *`), for an
   * instance task with an empty payload. The worker schedules these (registry.ts).
   */
  readonly cron?: string;
  /** The worker pool that runs it. */
  readonly lane: Lane;
  /**
   * Its jobs run after every waiting job of the lane whose task does not yield, whatever the
   * organization, and do not count towards the priority of those (registry.ts). For work queued
   * many jobs at a time, such as a mail to each buyer of a session.
   */
  readonly yields?: boolean;
}

/** Runs its handler once per job; graphile-worker retries it when it throws. */
export interface PlainTask<
  S extends z.ZodType = z.ZodType,
  Sc extends Scope = Scope,
> extends TaskBase<S, Sc> {
  readonly run: (payload: z.output<S>, ctx: ContextOf<Sc>) => Promise<void>;
}

/** Works through batches of a job_runs row (batch.ts). */
export interface BatchTask<
  S extends z.ZodType = z.ZodType,
  Sc extends Scope = Scope,
  C = unknown,
> extends TaskBase<S, Sc> {
  readonly batch: BatchSpec<z.output<S>, C>;
}

export type AnyTask = PlainTask<any, Scope> | BatchTask<any, Scope, any>;

function checkName(name: string) {
  if (!TASK_NAME.test(name)) throw new Error(`task name must match ${TASK_NAME}: ${name}`);
}

/** A task that runs its handler once per job (retried by graphile-worker when it throws). */
export function defineTask<S extends z.ZodType, Sc extends Scope>(def: {
  name: string;
  scope: Sc;
  payload: S;
  maxAttempts?: number;
  cron?: string;
  /** Default `prompt`: a plain task that is bulk work says so. */
  lane?: Lane;
  yields?: boolean;
  run(payload: z.output<S>, ctx: ContextOf<Sc>): Promise<void>;
}): PlainTask<S, Sc> {
  checkName(def.name);
  if (def.cron !== undefined && def.scope !== "instance") {
    throw new Error(`task ${def.name}: only an instance task can have a cron pattern`);
  }
  return { ...def, lane: def.lane ?? "prompt" };
}

/**
 * A resumable batch task. Enqueuing it starts a run in job_runs (once per organization, task and
 * key); the handler then works through batches, storing the cursor and progress after each, and
 * after a crash or restart continues from the last stored cursor (see batch.ts).
 */
export function defineBatchTask<S extends z.ZodType, Sc extends Scope, C>(
  def: {
    name: string;
    scope: Sc;
    payload: S;
    maxAttempts?: number;
    /** Default `bulk`: a batch task works through an organization's rows. */
    lane?: Lane;
  } & BatchSpec<z.output<S>, C>,
): BatchTask<S, Sc, C> {
  checkName(def.name);
  const { name, scope, payload, maxAttempts, lane, ...batch } = def;
  return { name, scope, payload, maxAttempts, lane: lane ?? "bulk", batch };
}
