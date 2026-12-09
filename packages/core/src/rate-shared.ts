/**
 * Rate limits in Postgres (`rate_limits`), shared by every server process: sign-in.
 * Fixed windows, as `createWindowLimiter`: a window starts with its first hit and ends `ms` later.
 * A hit is one statement that inserts or updates the key's row and returns its count, so
 * concurrent hits from any number of processes are counted one after the other and never pass
 * the limit together. A release, one statement too, gives a hit back: a caller counts an attempt
 * before acting and releases it when the attempt does not count. Keys are stored as an HMAC under
 * a key derived from the server's secret, never as the email or address they name. Expired rows are removed by `deleteExpiredRateLimits`.
 *
 * A query that fails throws `RateLimitUnavailable`: the caller refuses the request (503) rather
 * than let it through unlimited.
 */
import { createHmac, hkdfSync } from "node:crypto";
import type { Db } from "@openodeon/db";
import { sql } from "drizzle-orm";
import type { WindowDecision } from "./rate.ts";

/** The limiter's query failed: the request is refused, not let through. */
export class RateLimitUnavailable extends Error {
  constructor(cause: unknown) {
    super("rate limit store unavailable", { cause });
    this.name = "RateLimitUnavailable";
  }
}

export interface SharedWindowLimiter {
  /** Counts one hit on `key` and decides on it: at most `limit` hits in `ms`. */
  hit(key: string, limit: number, ms: number): Promise<WindowDecision>;
  /** Decides as the next hit on `key` would, without counting it. */
  peek(key: string, limit: number): Promise<WindowDecision>;
  /** Takes back one hit on `key` in its current window; a window without hits ends. */
  release(key: string): Promise<void>;
}

export interface SharedWindowLimiterOptions {
  db: Db;
  /** The server's secret; the key of the stored hashes is derived from it. */
  secret: string;
  now?: () => number;
}

type Row = {
  count: number;
  expires_ms: string;
};

export function createSharedWindowLimiter(o: SharedWindowLimiterOptions): SharedWindowLimiter {
  const now = o.now ?? Date.now;
  const hmacKey = Buffer.from(
    hkdfSync("sha256", o.secret, Buffer.alloc(0), "openodeon rate limits v1", 32),
  );
  const hash = (key: string) => createHmac("sha256", hmacKey).update(key).digest("hex");

  async function query(q: ReturnType<typeof sql>): Promise<Row | undefined> {
    try {
      return (await o.db.execute<Row>(q)).rows[0];
    } catch (e) {
      throw new RateLimitUnavailable(e);
    }
  }

  const decide = (row: Row, t: number, count: number, limit: number): WindowDecision =>
    count <= limit
      ? { ok: true }
      : {
          ok: false,
          retryAfter: Math.max(1, Math.ceil((Number(row.expires_ms) - t) / 1000)),
          first: count === limit + 1,
        };

  return {
    async hit(key, limit, ms) {
      const t = now();
      const at = new Date(t).toISOString();
      const ends = new Date(t + ms).toISOString();
      const row = await query(sql`
        INSERT INTO rate_limits AS r (key, window_start, count, expires_at)
        VALUES (${hash(key)}, ${at}::timestamptz, 1, ${ends}::timestamptz)
        ON CONFLICT (key) DO UPDATE SET
          window_start = CASE WHEN r.expires_at <= ${at}::timestamptz
            THEN excluded.window_start ELSE r.window_start END,
          count = CASE WHEN r.expires_at <= ${at}::timestamptz
            THEN 1 ELSE least(r.count + 1, 2147483647) END,
          expires_at = CASE WHEN r.expires_at <= ${at}::timestamptz
            THEN excluded.expires_at ELSE r.expires_at END
        RETURNING r.count, (extract(epoch FROM r.expires_at) * 1000)::bigint::text AS expires_ms`);
      return decide(row!, t, row!.count, limit);
    },
    async peek(key, limit) {
      const t = now();
      const row = await query(sql`
        SELECT count, (extract(epoch FROM expires_at) * 1000)::bigint::text AS expires_ms
        FROM rate_limits
        WHERE key = ${hash(key)} AND expires_at > ${new Date(t).toISOString()}::timestamptz`);
      if (!row || row.count < limit) return { ok: true };
      return decide(row, t, row.count + 1, limit);
    },
    async release(key) {
      const k = hash(key);
      const at = new Date(now()).toISOString();
      // A window without hits is no window: its row goes.
      await query(sql`
        WITH gone AS (
          DELETE FROM rate_limits
          WHERE key = ${k} AND expires_at > ${at}::timestamptz AND count <= 1
        )
        UPDATE rate_limits SET count = count - 1
        WHERE key = ${k} AND expires_at > ${at}::timestamptz AND count > 1`);
    },
  };
}

/** Removes the windows that ended. Returns how many. */
export async function deleteExpiredRateLimits(db: Db): Promise<number> {
  const r = await db.execute(sql`DELETE FROM rate_limits WHERE expires_at <= now()`);
  return r.rowCount ?? 0;
}
