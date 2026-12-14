/**
 * `ServiceError` is the failure every service throws; the document model throws it too, so the
 * class is the one of `@openodeon/document`.
 */
import type { Tx } from "@openodeon/db";
import { ServiceError } from "@openodeon/document";
import type { SQL } from "drizzle-orm";
import type { z } from "zod";

export { ServiceError, type ErrorDetails, type ServiceStatus } from "@openodeon/document";

/** A failed parse as a 400 `code` (`invalid_body` by default) naming the first issue's field. */
export function invalid(err: z.ZodError, code = "invalid_body"): ServiceError {
  const path = err.issues[0]?.path ?? [];
  return new ServiceError(code, 400, path.length ? { field: path.map(String).join(".") } : {});
}

/** `input` (absent: `{}`) parsed with `schema`, else 400 `invalid_body` naming the first field. */
export function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const r = schema.safeParse(input ?? {});
  if (!r.success) throw invalid(r.error);
  return r.data;
}

/** 409 `in_use` when `query` finds a row. */
export async function refuseInUse(tx: Tx, query: SQL): Promise<void> {
  if ((await tx.execute(query)).rows.length) throw new ServiceError("in_use", 409);
}

/** Postgres error code of a failed query (Drizzle wraps the pg error in `cause`). */
export function pgErrorCode(err: unknown): string | undefined {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return e?.cause?.code ?? e?.code;
}

/** Name of the constraint a failed query broke, when Postgres reports one. */
export function pgConstraint(err: unknown): string | undefined {
  const e = err as { constraint?: string; cause?: { constraint?: string } } | null;
  return e?.cause?.constraint ?? e?.constraint;
}
