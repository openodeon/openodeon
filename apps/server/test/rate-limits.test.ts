/**
 * The rate limiter in Postgres (`createSharedWindowLimiter`, `rate_limits`): limiters of several
 * server processes, each on its own pool, count the same windows; concurrent hits never pass the
 * limit; windows end.
 */
import { createSharedWindowLimiter } from "@openodeon/core";
import { createDb } from "@openodeon/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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
});
