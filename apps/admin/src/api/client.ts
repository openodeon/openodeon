import { createClient, OdeonApiError, PROTO, type Client } from "@openodeon/sdk";

/** The admin names itself in `X-Odeon-Client`, so the server records its writes with source `admin`. */
export const ADMIN_CLIENT_HEADER = `admin/${import.meta.env.VITE_ODEON_VERSION ?? "0.0.0"} (proto ${PROTO})`;

/**
 * Every API call goes through the SDK, on the page's origin: the server serves the admin at /admin,
 * so the session cookie is first-party.
 */
export function createApi(baseUrl: string = window.location.origin): Client {
  return createClient({
    baseUrl,
    credentials: "include",
    headers: { "x-odeon-client": ADMIN_CLIENT_HEADER },
  });
}

export const api: Client = createApi();

export { OdeonApiError };

/** The error code of anything a call can throw: the API's `error.code`, or `network`. */
export function errorCode(err: unknown): string {
  if (err instanceof OdeonApiError) return err.code;
  if (err instanceof AuthError) return err.code;
  if (err instanceof TypeError) return "network";
  return "internal";
}

/** A failed call to Better Auth's `/api/auth`, which answers `{ code, message }`. */
export class AuthError extends Error {
  override readonly name = "AuthError";
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string) {
    super(`${status} ${code}`);
    this.status = status;
    this.code = code;
  }
}
