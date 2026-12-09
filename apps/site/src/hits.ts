/**
 * The site's half of the website's hits. The insights module of a page posts one hit per
 * page view, impression, click, ticket click and map open to the site, same origin, which is what
 * `connect-src 'self'` allows:
 *
 *   POST /_/hit      { v, m, k?, id?, view?, ref? }, answered 204 with no body
 *
 * The site names the event of the host and passes the hit to the server
 * (`POST /v1/hits?event=`) with the visitor's address added to `X-Forwarded-For` and the user
 * agent, as it forwards form posts. The server checks the hit and counts it. A site whose live
 * version does not measure sends nothing. The answer is the same whatever happens next: the
 * module does not read it.
 */
import type { LayoutSnapshot } from "@openodeon/schema";
import { ApiError, type ApiClient } from "./api.ts";

/** A hit larger than this is refused unread. */
export const HIT_BODY_MAX = 1024;

/** The hit the module posted, as an object, or null when the body is not one. */
export function hitOf(text: string): Record<string, unknown> | null {
  try {
    const hit = JSON.parse(text) as unknown;
    return hit && typeof hit === "object" && !Array.isArray(hit)
      ? (hit as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * Passes a hit to the server for the event of `snapshot`. Nothing goes when the site does not
 * measure. A server that does not answer is logged; a refusal (a bad hit, a rate limit) is not.
 */
export async function forwardHit(
  api: ApiClient,
  snapshot: LayoutSnapshot,
  hit: Record<string, unknown>,
  visitor: { forwardedFor?: string; userAgent?: string },
  log: (event: string, fields: Record<string, unknown>) => void,
): Promise<void> {
  if (!snapshot.site?.measurement) return;
  try {
    await api.hit(snapshot.event.id, hit, visitor);
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    if (err.unavailable) log("site.hit_failed", { status: err.status, code: err.code });
  }
}
