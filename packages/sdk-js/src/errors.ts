import type { ErrorSchema } from "./generated/api.ts";

/** The `{ error: { code, ...details } }` body of a failed request. */
export type ErrorBody = ErrorSchema;

/**
 * A response with a status of 400 or more. `code` is the body's `error.code`, or `http_<status>`
 * when the body is not the API's error format (a proxy's error page, for example).
 */
export class OdeonApiError extends Error {
  override readonly name = "OdeonApiError";
  readonly status: number;
  readonly code: string;
  /** The parsed error body, when the response carried one. */
  readonly body: ErrorBody | undefined;
  /** The server's `X-Request-Id`, to find the request in its logs. */
  readonly requestId: string | undefined;
  readonly method: string;
  readonly url: string;

  constructor(init: {
    status: number;
    body: ErrorBody | undefined;
    requestId?: string | undefined;
    method: string;
    url: string;
  }) {
    const code = init.body?.error.code ?? `http_${init.status}`;
    super(`${init.method} ${init.url}: ${init.status} ${code}`);
    this.status = init.status;
    this.code = code;
    this.body = init.body;
    this.requestId = init.requestId;
    this.method = init.method;
    this.url = init.url;
  }

  /** The error's details next to `code` (`field`, `path`, `index`, `permission`, `ids`, ...). */
  get details(): Record<string, unknown> {
    const { code: _code, ...rest } = this.body?.error ?? { code: this.code };
    return rest;
  }
}

/** True when `body` has the API's error shape. */
export function isErrorBody(body: unknown): body is ErrorBody {
  if (typeof body !== "object" || body === null) return false;
  const e = (body as { error?: unknown }).error;
  return typeof e === "object" && e !== null && typeof (e as { code?: unknown }).code === "string";
}
