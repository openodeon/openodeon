/**
 * A failure the caller can act on, with a machine-readable code and no prose. The HTTP layer turns
 * it into `{ error: { code, ...details } }` with `status`. `details` holds machine-readable values
 * only (a field name, a JSON Pointer, an index in a bulk request, ids, the fields of a form
 * submission with the code each failed on), never a sentence.
 */
export type ServiceStatus = 400 | 401 | 403 | 404 | 409 | 410 | 412 | 413 | 422 | 429 | 502 | 503;

export type ErrorDetails = Record<
  string,
  | string
  | number
  | boolean
  | string[]
  | number[]
  | { key: string; code: string }[]
  | { index: number; available: number }[]
  // An object of ids and instants, such as the booking a new one would overlap.
  | { [key: string]: string }
>;

export class ServiceError extends Error {
  readonly code: string;
  readonly status: ServiceStatus;
  readonly details: ErrorDetails;

  constructor(code: string, status: ServiceStatus, details: ErrorDetails = {}) {
    super(code);
    this.name = "ServiceError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}
