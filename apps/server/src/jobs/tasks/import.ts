/**
 * `import.apply`: applies a previewed import, `IMPORT_BATCH_SIZE` rows per batch. Each
 * batch's writes, the import's counts and the run's cursor commit together, so a worker killed in
 * the middle of a batch redoes that batch from scratch and no row is written twice. Rows are
 * matched by `import_refs` too, so applying the same import again changes nothing.
 *
 * The file is read from the storage in the job's context (outside the database, which is safe to
 * repeat).
 */
import { applyImportBatch, importRowCount, ServiceError, type ImportFiles } from "@openodeon/core";
import { z } from "zod";
import type { Storage } from "../../storage/index.ts";
import { defineBatchTask, JobError, type JobContext } from "../task.ts";

async function readAll(body: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  return new Uint8Array(await new Response(body).arrayBuffer());
}

/** Storage as the import service reads and writes it. */
export function importFiles(s: Storage): ImportFiles {
  return {
    async read(key) {
      const obj = await s.get(key);
      return obj ? readAll(obj.body) : null;
    },
    put: (key, body, contentType) => s.put(key, body, contentType),
    delete: (key) => s.delete(key),
  };
}

/** The file was measured when it was uploaded: applying it only bounds its rows. */
function deps({ deps }: JobContext) {
  return {
    files: importFiles(deps.storage),
    limits: { maxBytes: Number.MAX_SAFE_INTEGER, maxRows: deps.imports.maxRows },
  };
}

/** Service errors become job error codes (job_runs.error, and the import's `error`). */
async function asJob<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ServiceError) throw new JobError(err.code, { cause: err });
    throw err;
  }
}

export const importApplyTask = defineBatchTask({
  name: "import.apply",
  scope: "org",
  payload: z.object({ importId: z.uuid(), userId: z.string().min(1).nullable() }),
  maxAttempts: 5,
  cursor: z.object({ next: z.int().min(0) }),
  start: () => ({ next: 0 }),
  total: (payload, tx, ctx) => asJob(() => importRowCount(tx, deps(ctx), payload.importId)),
  async batch(payload, cursor, tx, ctx) {
    const r = await asJob(() =>
      applyImportBatch(tx, deps(ctx), {
        importId: payload.importId,
        userId: payload.userId,
        from: cursor.next,
      }),
    );
    return { cursor: { next: r.next }, processed: r.processed, done: r.done };
  },
});
