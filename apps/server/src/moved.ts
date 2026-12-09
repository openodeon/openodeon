/**
 * The moved answer. An app request for an event of an organization this install
 * deleted after it moved is answered `308 Permanent Redirect` to the same path and query on the
 * deletion's `moved_to`, with `{ "error": { "code": "event_moved", "apiUrl" } }` as the body.
 *
 * Apps name their event in `X-Odeon-Event` on every request of their own; feeds and the live
 * channel name its edition (`edition=`) and the pointer the event (`event=`), which count too.
 * Only the paths an app calls are answered so (`APP_API_PATHS`).
 *
 * A `308` and not a `410`: URLSession and OkHttp follow it for the GETs of sync, the live channel,
 * media and map files with no code of their own, and it keeps method and body for a client that
 * follows it for a POST. The body is for a client that does not follow redirects.
 *
 * The ids are held in memory, read again at most every `ttlMs`: a request never waits on the
 * database for them once they are loaded, and an install with no moved event holds an empty map.
 */
import { movedAddresses } from "@openodeon/core";
import type { Db } from "@openodeon/db";
import { EVENT_HEADER, isAppApiPath, MOVED_ERROR, uuid } from "@openodeon/schema";
import type { MiddlewareHandler } from "hono";

export interface MovedOptions {
  /** How long the ids are used before they are read again. Default 30 s. */
  ttlMs?: number;
  /** Read failures. The last ids read stay in use. */
  onError?: (err: unknown) => void;
}

/** A lookup of the address an event or edition id moved to, refreshed in the background. */
export function movedIndex(db: Db, o: MovedOptions = {}) {
  const ttl = o.ttlMs ?? 30_000;
  let ids = new Map<string, string>();
  let readAt = 0;
  let reading: Promise<void> | null = null;
  const refresh = () =>
    (reading ??= movedAddresses(db)
      .then((m) => {
        ids = m;
      })
      .catch((err: unknown) => o.onError?.(err))
      .finally(() => {
        readAt = Date.now();
        reading = null;
      }));
  return {
    /** Reads the ids again before the next lookup: this process changed them. */
    forget(): void {
      readAt = 0;
    },
    async find(keys: readonly string[]): Promise<string | null> {
      if (readAt === 0) await refresh();
      else if (Date.now() - readAt > ttl) void refresh();
      for (const k of keys) {
        const to = ids.get(k);
        if (to) return to;
      }
      return null;
    },
  };
}

export function movedAnswer(index: ReturnType<typeof movedIndex>): MiddlewareHandler {
  return async (c, next) => {
    if (!isAppApiPath(c.req.path)) return next();
    const keys = [c.req.header(EVENT_HEADER), c.req.query("event"), c.req.query("edition")]
      .filter((k): k is string => typeof k === "string")
      .map((k) => k.toLowerCase())
      .filter((k) => uuid.safeParse(k).success);
    if (keys.length === 0) return next();
    const to = await index.find(keys);
    if (!to) return next();
    const url = new URL(c.req.url);
    const location = `${to}${url.pathname}${url.search}`;
    return c.json({ error: { code: MOVED_ERROR, apiUrl: to } }, 308, {
      location,
      "cache-control": "no-store",
    });
  };
}
