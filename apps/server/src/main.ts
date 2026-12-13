import { describeLicense } from "@openodeon/core";
import { ZodError } from "zod";
import { createApp } from "./app.ts";
import { loadConfig, type Config } from "./config.ts";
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

let config: Config;
try {
  config = loadConfig();
} catch (err) {
  if (!(err instanceof ZodError)) throw err;
  log.error("config.invalid", {
    issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
  });
  process.exit(1);
}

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

// The kernel caps the backlog at net.core.somaxconn; the effective value is logged.
const maxBacklog = await somaxconn();
const { server, close, acceptors } = listen(
  app.fetch,
  { port: config.port, backlog: config.listenBacklog },
  (info) =>
    log.info("server.listening", {
      port: info.port,
      // What the kernel grants: a self-hoster whose somaxconn is lower sees it here.
      backlog:
        maxBacklog === null ? config.listenBacklog : Math.min(config.listenBacklog, maxBacklog),
      somaxconn: maxBacklog,
      acceptors,
      files: config.files.driver,
      core: config.coreBinding,
      mail: config.mail.kind,
      worker: config.worker.enabled,
      push: config.push.transport,
      // Whether maps can have streets; the source itself may carry credentials.
      mapTiles: config.mapTiles.source ? "source" : "none",
      // Whether the website counts its visitors' countries.
      countryDb: config.countryDb ? "file" : "none",
    }),
);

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
    const done = () => {
      clearInterval(idle);
      clearTimeout(cut);
      resolve();
    };
    // Stop accepting connections; the callback runs once the last one has closed.
    const http = server;
    close(() => done());
    // Keep-alive connections that finish their request become idle: close them as they do.
    const idle = setInterval(() => http.closeIdleConnections(), 100);
    const cut = setTimeout(() => {
      http.closeAllConnections();
      done();
    }, ms);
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
