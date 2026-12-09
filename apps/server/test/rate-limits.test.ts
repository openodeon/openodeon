/**
 * The rate limiter in Postgres (`createSharedWindowLimiter`, `rate_limits`): limiters of several
 * server processes, each on its own pool, count the same windows; concurrent hits never pass the
 * limit; hits are given back; windows end; keys are stored as hashes; a failing query refuses.
 */
import {
  createSharedWindowLimiter,
  deleteExpiredRateLimits,
  RateLimitUnavailable,
} from "@openodeon/core";
import { createDb } from "@openodeon/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rateLimitsCleanupTask } from "../src/jobs/tasks/rate-limits.ts";
import { testServer } from "./helpers.ts";

const SECRET = "test-secret-test-secret-test-secret-0123456789";

let s: Awaited<ReturnType<typeof testServer>>;
let owner: pg.Pool;
/** A second server process: its own pool on the same database. */
let other: pg.Pool;

beforeAll(async () => {
  s = await testServer();
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  other = new pg.Pool({ connectionString: s.appUrl });
});
afterAll(async () => {
  await other?.end();
  await owner?.end();
  await s?.close();
});

const limiterOn = (pool: pg.Pool, now?: () => number) =>
  createSharedWindowLimiter({ db: createDb(pool), secret: SECRET, ...(now ? { now } : {}) });

describe("the shared window limiter", () => {
  it("counts hits of two processes in one window", async () => {
    const a = limiterOn(s.pool);
    const b = limiterOn(other);
    expect(await a.hit("shared", 3, 60_000)).toEqual({ ok: true });
    expect(await b.hit("shared", 3, 60_000)).toEqual({ ok: true });
    expect(await a.hit("shared", 3, 60_000)).toEqual({ ok: true });
    expect(await b.peek("shared", 3)).toMatchObject({ ok: false });
    const refused = await b.hit("shared", 3, 60_000);
    expect(refused).toMatchObject({ ok: false, first: true });
    expect(refused.ok || refused.retryAfter).toBeGreaterThan(0);
    expect(await a.hit("shared", 3, 60_000)).toMatchObject({ ok: false, first: false });
    expect(await a.hit("another", 3, 60_000)).toEqual({ ok: true });
  });

  it("lets no more than the limit through when hits race from two processes", async () => {
    const a = limiterOn(s.pool);
    const b = limiterOn(other);
    const hits = await Promise.all(
      Array.from({ length: 60 }, (_, i) => (i % 2 ? a : b).hit("race", 10, 60_000)),
    );
    expect(hits.filter((d) => d.ok)).toHaveLength(10);
    expect(hits.filter((d) => !d.ok && d.first)).toHaveLength(1);
  });

  it("starts a new window once the last one ended, and peeks without counting", async () => {
    let t = Date.parse("2026-01-01T00:00:00Z");
    const a = limiterOn(s.pool, () => t);
    expect(await a.hit("window", 1, 10_000)).toEqual({ ok: true });
    expect(await a.peek("window", 1)).toMatchObject({ ok: false, retryAfter: 10 });
    t += 4_000;
    expect(await a.hit("window", 1, 10_000)).toMatchObject({ ok: false, retryAfter: 6 });
    t += 6_000;
    expect(await a.peek("window", 1)).toEqual({ ok: true });
    expect(await a.peek("window", 1)).toEqual({ ok: true });
    expect(await a.hit("window", 1, 10_000)).toEqual({ ok: true });
    expect(await a.hit("window", 1, 10_000)).toMatchObject({ ok: false });
  });

  it("gives a hit back in the current window, never below zero", async () => {
    const a = limiterOn(s.pool);
    const b = limiterOn(other);
    expect(await a.hit("release", 1, 60_000)).toEqual({ ok: true });
    expect(await b.hit("release", 1, 60_000)).toMatchObject({ ok: false });
    await b.release("release");
    await a.release("release");
    await a.release("release");
    expect(await b.hit("release", 1, 60_000)).toEqual({ ok: true });
    expect(await a.hit("release", 1, 60_000)).toMatchObject({ ok: false });
  });

  it("stores a keyed hash of the key, never the key", async () => {
    await limiterOn(s.pool).hit("e someone@example.test", 5, 60_000);
    const r = await owner.query<{ key: string }>("SELECT key FROM rate_limits");
    expect(r.rows.length).toBeGreaterThan(0);
    for (const { key } of r.rows) expect(key).toMatch(/^[0-9a-f]{64}$/);
    const hashed = createSharedWindowLimiter({ db: createDb(s.pool), secret: "another-secret" });
    // Another secret derives another key: its count starts afresh.
    expect(await hashed.hit("shared", 3, 60_000)).toEqual({ ok: true });
  });

  it("removes ended windows, with the cleanup job", async () => {
    const past = limiterOn(s.pool, () => Date.parse("2020-01-01T00:00:00Z"));
    await past.hit("old", 5, 60_000);
    const current = limiterOn(s.pool);
    await current.hit("current", 1, 60_000);
    const count = async (where: string) =>
      (
        await owner.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM rate_limits WHERE ${where}`,
        )
      ).rows[0]!.n;
    const ended = await count("expires_at <= now()");
    expect(ended).toBeGreaterThan(0);
    const live = await count("expires_at > now()");
    expect(await deleteExpiredRateLimits(createDb(s.pool))).toBe(ended);
    expect(await count("true")).toBe(live);
    expect(await current.peek("current", 1)).toMatchObject({ ok: false });
    expect(s.jobs.names).toContain(rateLimitsCleanupTask.name);
    expect(rateLimitsCleanupTask.cron).toBeDefined();
  });

  it("throws RateLimitUnavailable when its query fails", async () => {
    const dead = new pg.Pool({
      connectionString: "postgres://nobody:nothing@127.0.0.1:1/none",
      connectionTimeoutMillis: 500,
    });
    try {
      const a = limiterOn(dead);
      await expect(a.hit("down", 5, 60_000)).rejects.toBeInstanceOf(RateLimitUnavailable);
      await expect(a.peek("down", 5)).rejects.toBeInstanceOf(RateLimitUnavailable);
      await expect(a.release("down")).rejects.toBeInstanceOf(RateLimitUnavailable);
    } finally {
      await dead.end();
    }
  });
});
