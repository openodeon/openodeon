import type { Logger } from "./log.ts";

/**
 * A promise that rejects with nobody waiting for it is logged, and the process goes on. Node
 * would exit: one query a library started without awaiting it (graphile-worker records a job's
 * result that way), failing while the database refuses connections, would take every request
 * and stream of the process with it.
 */
export function logUnhandledRejections(log: Logger): void {
  process.on("unhandledRejection", (reason) => {
    const err = reason as { code?: unknown; stack?: unknown } | null | undefined;
    log.error("process.unhandled_rejection", {
      error: String(reason),
      ...(typeof err?.code === "string" ? { code: err.code } : {}),
      ...(typeof err?.stack === "string" ? { stack: err.stack } : {}),
    });
  });
}
