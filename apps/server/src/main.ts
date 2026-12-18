import { describeLicense } from "@openodeon/core";
import { createApp } from "./app.ts";
import { loadConfigOrExit } from "./config.ts";
import { createContainer } from "./container.ts";
import { startWorkerWhenReady } from "./jobs/index.ts";
import { mediaThumbhashesTask } from "./jobs/tasks/media.ts";
import { startLive } from "./live/index.ts";
import { listen, somaxconn } from "./listen.ts";
import { createLogger } from "./log.ts";
import { checkPooledTimeouts } from "./pools.ts";
import { recordSecretsKeyIds } from "./secrets-key-ids.ts";
import { logUnhandledRejections } from "./unhandled.ts";

const log = createLogger();
logUnhandledRejections(log);

const config = loadConfigOrExit(log);

// One Postgres connection listens for feed changes and fans them out to SSE clients.
// The same listener keeps identical feed reads sharing one computation honest. It is the
// process's one connection to the database itself when the rest go through a pooler, so it
// also hears of new jobs for the worker, which then cannot.
const pooled = config.database.pooled;
let wakeWorker: (count: number) => void = () => {};
const live = startLive({
  connectionString: config.databaseDirectUrl,
  log,
  ...config.live,
  ...(config.feedCache ? { feeds: config.feedCache } : {}),
  ...(pooled && config.worker.enabled ? { onJobs: (count: number) => wakeWorker(count) } : {}),
});
const container = createContainer(config, { log, live: live.hub, feeds: live.feeds });
if (pooled) void checkPooledTimeouts(container.pool, log, config.database.statementTimeoutMs);
// A license that gives nothing is the operator's to know: every organization then carries the
// "Built with openodeon" attribution, whatever its white-label switch says.
const license = describeLicense(config.license, new Date());
if (license) {
  if (license.valid) log.info("license.valid", { ...license });
  else log.error("license.invalid", { reason: license.reason });
}
// What a backup records of the secrets keys this server runs with.
const stopRecordingKeyIds = recordSecretsKeyIds(container.readyPool, config.secrets, log);
// Background jobs run in this process unless ODEON_WORKER_ENABLED=false. Enqueueing works either
// way.
const worker = config.worker.enabled
  ? startWorkerWhenReady({
      connectionString: config.databaseUrl,
      pooled,
      pool: container.jobsPool,
      jobs: container.jobs,
      log,
      concurrency: config.worker.concurrency,
    })
  : null;
if (worker) wakeWorker = worker.wake;
// The image files stored before files had a ThumbHash get theirs (jobs/tasks/media.ts). One job
// however many servers start. Tried again until the queue takes it: the database may not answer
// yet, and the migrate step may not have made the queue.
const enqueueThumbhashes = () =>
  void container.jobs
    .enqueue(mediaThumbhashesTask, {}, { jobKey: mediaThumbhashesTask.name })
    .catch((err: unknown) => {
      log.error("media.thumbhashes_not_enqueued", { error: String(err) });
      setTimeout(enqueueThumbhashes, 30_000).unref();
    });
enqueueThumbhashes();
const app = createApp(container, { worker: worker?.state });

/**
 * The largest request body the server reads: Bun refuses a larger one before any route sees it
 * (its default is 128 MiB). The routes' own limits are below it: an upload's is
 * `ODEON_FILES_MAX_BYTES`, an import's twice `ODEON_IMPORT_MAX_BYTES`.
 */
const MAX_BODY_BYTES =
  Math.max(config.files.maxBytes, config.imports.maxBytes * 2, 128 * 1024 * 1024) + 1024 * 1024;

// The kernel caps each listening socket's backlog at net.core.somaxconn.
const maxBacklog = await somaxconn();
const listening = listen(app.fetch, {
  port: config.port,
  backlog: config.listenBacklog,
  maxBacklog,
  maxBodyBytes: MAX_BODY_BYTES,
});
log.info("server.listening", {
  port: listening.port,
  // What the kernel holds over every socket: a self-hoster whose somaxconn is lower sees it here.
  backlog: listening.backlog,
  somaxconn: maxBacklog,
  listeners: listening.listeners,
  files: config.files.driver,
  core: config.coreBinding,
  mail: config.mail.kind,
  worker: config.worker.enabled,
  push: config.push.transport,
  // Whether maps can have streets; the source itself may carry credentials.
  mapTiles: config.mapTiles.source ? "source" : "none",
  // Whether the website counts its visitors' countries.
  countryDb: config.countryDb ? "file" : "none",
});

/**
 * How long running requests and jobs get to finish on shutdown. Docker kills after 10 s by default
 * (deploy/compose sets no other grace period); graphile-worker aborts running jobs after 5 s.
 */
const DRAIN_MS = 8_000;
/** The process exits by then, whatever has not finished. */
const STOP_MS = 9_500;

/** Resolves once every connection has closed, or after `ms`, when the rest are cut. */
function drain(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const cut = setTimeout(() => {
      listening.cut();
      resolve();
    }, ms);
    // Stops accepting and closes idle connections; a connection with a request closes once it
    // is answered.
    void listening.stop().then(() => {
      clearTimeout(cut);
      resolve();
    });
  });
}

/** Resolves once `p` settles, or after `ms`, when `event` is logged. */
function within(p: Promise<unknown> | undefined, ms: number, event: string): Promise<void> {
  return new Promise((resolve) => {
    const cut = setTimeout(() => {
      log.error(event, { ms });
      resolve();
    }, ms);
    const done = () => {
      clearTimeout(cut);
      resolve();
    };
    void Promise.resolve(p).then(done, done);
  });
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    log.info("server.stopping", { signal });
    setTimeout(() => {
      log.error("server.stop_timeout", { ms: STOP_MS });
      process.exit(1);
    }, STOP_MS).unref();
    // Stop taking requests and end the event streams (which would otherwise keep connections
    // open), let running requests finish, then stop the worker (running jobs get 5 s before their
    // abort signal fires) and only then close the pools both use.
    live.hub.close();
    stopRecordingKeyIds();
    void Promise.allSettled([
      drain(DRAIN_MS),
      within(worker?.stop(), DRAIN_MS, "jobs.stop_timeout"),
    ])
      .then(() => live.close())
      .then(() => app.flushHits())
      .then(() => container.close())
      .then(() => process.exit(0));
  });
}
