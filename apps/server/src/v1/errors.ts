import { z } from "@hono/zod-openapi";
import { ServiceError, type ErrorDetails } from "@openodeon/core";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

/**
 * Every API error is `{ error: { code } }` with a machine-readable code and no prose, plus
 * machine-readable details when there are any (`field`, `path`, `index`, `ids`).
 */
export const fail = (
  c: Context,
  status: ContentfulStatusCode,
  code: string,
  details: ErrorDetails = {},
) => c.json({ error: { ...details, code } }, status);

/** `fn`'s answer; a refusal with `retryAfter` also sets `Retry-After`. */
export async function retrying<T>(c: Context, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ServiceError && typeof err.details.retryAfter === "number") {
      c.header("retry-after", String(err.details.retryAfter));
    }
    throw err;
  }
}

export const errorSchema = z
  .object({
    error: z
      .object({
        code: z.string(),
        field: z.string().optional().describe("The input field the error is about"),
        path: z.string().optional().describe("JSON Pointer inside the field"),
        index: z.number().int().optional().describe("Item of a bulk or reorder request"),
        permission: z.string().optional().describe("The permission the caller lacks"),
        ids: z
          .array(z.string())
          .optional()
          .describe("Items the error is about (up to 20), e.g. those a schema change would break"),
        fields: z
          .array(z.object({ key: z.string(), code: z.string() }))
          .optional()
          .describe("The fields of a form submission that failed, each with why (422)"),
        retryAfter: z
          .number()
          .int()
          .optional()
          .describe("Seconds until the caller may ask again (429 `rate_limited`, 503 `sync_busy`)"),
      })
      .catchall(z.unknown()),
  })
  .openapi("Error");

const errorResponse = (description: string) => ({
  description,
  content: { "application/json": { schema: errorSchema } },
});

export type ErrorStatus = 400 | 401 | 403 | 404 | 409 | 410 | 412 | 413 | 422 | 429 | 502 | 503;

/** OpenAPI descriptions of the error responses a route can give. */
export function errors(...statuses: ErrorStatus[]) {
  const text: Record<number, string> = {
    400: "Invalid request",
    401: "Not signed in",
    403: "No active organization, not a member of it, missing a permission (`forbidden`), or refused by the operator's terms (`limit_reached`, `product_disabled`)",
    404: "Not found",
    409: "Conflict",
    410: "Gone: what the request names has expired",
    412: "The item changed since the version in If-Match (`version_mismatch`)",
    413: "Body too large",
    422: "A referenced resource does not exist, or what was sent failed a check",
    429: "Too many requests (`rate_limited`, with `Retry-After`)",
    502: "A service the server called failed (`payment_provider_unavailable`)",
    503: "The organization is suspended (`organization_suspended`), or the server has too many feed or pointer responses to compute (`sync_busy`, with `Retry-After`)",
  };
  return Object.fromEntries(statuses.map((s) => [s, errorResponse(text[s]!)]));
}
