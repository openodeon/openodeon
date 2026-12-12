// Worker-only process: runs background jobs without the API, for setups that set
// ODEON_WORKER_ENABLED=false on the server and run this in a separate container from the same
// image: `node apps/server/src/worker.ts`. It reads the same environment as the server and answers
// /healthz and /readyz on ODEON_PORT, so the image's health check works unchanged.
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { ZodError } from "zod";
import { loadConfig, type Config } from "./config.ts";
import { createContainer } from "./container.ts";
import { startWorkerWhenReady } from "./jobs/index.ts";
import { startFeedListener } from "./live/listener.ts";
import { createLogger } from "./log.ts";
import { checkPooledTimeouts } from "./pools.ts";
import { liveness, notReady } from "./ready.ts";
import { logUnhandledRejections } from "./unhandled.ts";
import { fail } from "./v1/errors.ts";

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

// The same container as the server's: the jobs work with the storage, mailer, push transport and
// options the environment names.
const container = createContainer(config, { log });
const { readyPool } = container;
const pooled = config.database.pooled;
if (pooled) void checkPooledTimeouts(container.jobsPool, log, config.database.statementTimeoutMs);
const worker = startWorkerWhenReady({
  connectionString: config.databaseUrl,
  pooled,
  pool: container.jobsPool,
  jobs: container.jobs,
  log,
  concurrency: config.worker.concurrency,
});
// Behind a pooler the worker cannot hear of new jobs: one direct connection listens for it.
const listener = pooled
  ? startFeedListener({
      connectionString: config.databaseDirectUrl,
      log,
      onChange: () => {},
      onRestored: () => {},
      onJobs: worker.wake,
    })
  : null;

const app = new Hono();
app.get("/healthz", (c) => c.json({ status: "ok" }));
app.get("/readyz", async (c) => {
  const code = await notReady(readyPool, worker.state);
  if (code) return fail(c, 503, code);
  // Ready only once the worker runs: a worker-only process exists for nothing else.
  if (worker.state() !== "running") return fail(c, 503, "jobs_worker_starting");
  return c.json({ status: "ready" });
});
const live = liveness(async () => {
  const code = await notReady(readyPool, worker.state);
  return code ?? (worker.state() === "running" ? null : "jobs_worker_starting");
}, worker.state);
app.get("/livez", async (c) => {
  const code = await live();
  return code ? fail(c, 503, code) : c.json({ status: "live" });
});
app.notFound((c) => fail(c, 404, "not_found"));

const server = serve({ fetch: app.fetch, port: config.port }, (info) =>
  log.info("worker.listening", { port: info.port, concurrency: config.worker.concurrency }),
);

/**
 * How long running jobs get to finish on shutdown: graphile-worker aborts them after 5 s, and Docker
 * kills after 10 s by default.
 */
const STOP_MS = 8_000;

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    log.info("worker.stopping", { signal });
    setTimeout(() => {
      log.error("worker.stop_timeout", { ms: STOP_MS });
      process.exit(1);
    }, STOP_MS).unref();
    server.close();
    void worker
      .stop()
      .then(() => listener?.close())
      .then(() => container.close())
      .then(() => process.exit(0));
  });
}
