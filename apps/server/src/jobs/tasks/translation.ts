/**
 * `translations.import`: applies a stored XLIFF or CSV import (translation_imports) in
 * batches, resumable. The payload holds the import's id only. Each batch applies the next
 * units in the batch's transaction, as the member who started the import with the role they hold
 * now, and adds the results to the import's report, so a batch and its cursor commit together.
 */
import { IMPORT_BATCH, runImportBatch, ServiceError } from "@openodeon/core";
import type { Tx } from "@openodeon/db";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { defineBatchTask, JobError } from "../task.ts";

export const translationImportTask = defineBatchTask({
  name: "translations.import",
  scope: "org",
  payload: z.object({ importId: z.uuid() }),
  maxAttempts: 5,
  cursor: z.object({ offset: z.int().min(0) }),
  start: () => ({ offset: 0 }),
  async total(p, tx) {
    const r = await tx.execute<{ n: number }>(
      sql`SELECT unit_count AS n FROM translation_imports WHERE id = ${p.importId}`,
    );
    return r.rows[0]?.n ?? null;
  },
  async batch(p, cursor, tx) {
    try {
      const r = await runImportBatch(
        tx,
        await currentOrg(tx),
        p.importId,
        cursor.offset,
        IMPORT_BATCH,
      );
      return {
        cursor: { offset: cursor.offset + r.processed },
        processed: r.processed,
        done: r.done,
      };
    } catch (err) {
      if (err instanceof ServiceError) throw new JobError(err.code, { cause: err });
      throw err;
    }
  },
});

async function currentOrg(tx: Tx): Promise<string> {
  const r = await tx.execute<{ org: string }>(
    sql`SELECT current_setting('odeon.org_id', true) AS org`,
  );
  return r.rows[0]!.org;
}
