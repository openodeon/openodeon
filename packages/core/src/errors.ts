/**
 * `ServiceError` is the failure every service throws; the document model throws it too, so the
 * class is the one of `@openodeon/document`.
 */
export { ServiceError, type ErrorDetails, type ServiceStatus } from "@openodeon/document";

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
