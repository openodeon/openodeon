// A transaction on a connection that was cut: the connection goes back to the pool, which drops
// it. drizzle-orm does this with patches/drizzle-orm.patch.
import { sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createDb, withOrg, type Db } from "../src/client.ts";
import { freshDatabase } from "./helpers.ts";

const MAX = 3;
/** The pool's connections in pg_stat_activity. */
const NAME = "t_cut_" + Math.random().toString(36).slice(2, 10);

let owner: pg.Pool;
let pool: pg.Pool;
let db: Db;

beforeAll(async () => {
  const url = await freshDatabase();
  owner = new pg.Pool({ connectionString: url, max: 1 });
  pool = new pg.Pool({
    connectionString: url,
    max: MAX,
    application_name: NAME,
    connectionTimeoutMillis: 2_000,
  });
  // A connection that is cut says so, idle or in use: without a listener the process would end.
  pool.on("error", () => {});
  pool.on("connect", (client) => client.on("error", () => {}));
  db = createDb(pool);
});

afterAll(async () => {
  await pool?.end();
  await owner?.end();
});

it("a transaction whose begin fails on a cut connection gives it back to the pool", async () => {
  const failures: unknown[] = [];
  // A transaction started as the connections are cut finds, some of the times, one the pool
  // has not dropped yet. Far more of them fail than the pool has connections.
  for (let round = 0; failures.length < MAX * 4; round++) {
    expect(round).toBeLessThan(400);
    await Promise.all(Array.from({ length: MAX }, () => pool.query("SELECT pg_sleep(0.01)")));
    await owner.query(
      "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = $1",
      [NAME],
    );
    const settled = await Promise.allSettled(
      Array.from({ length: MAX }, () =>
        withOrg(db, "org", async (tx) => (await tx.execute(sql`SELECT 1 AS one`)).rows),
      ),
    );
    for (const r of settled) {
      if (r.status === "rejected") failures.push(r.reason);
      else expect(r.value).toEqual([{ one: 1 }]);
    }
  }
  // The caller is told of the `begin` that failed, not of the rollback after it.
  for (const failure of failures) expect(String(failure)).toContain("Failed query: begin");

  expect(pool.waitingCount).toBe(0);
  expect(pool.totalCount).toBe(pool.idleCount);
  const orgs = await Promise.all(
    Array.from({ length: MAX * 2 }, (_, i) =>
      withOrg(db, `org-${i}`, async (tx) => {
        const r = await tx.execute<{ s: string }>(sql`SELECT current_setting('odeon.org_id') AS s`);
        return r.rows[0]!.s;
      }),
    ),
  );
  expect(orgs).toEqual(Array.from({ length: MAX * 2 }, (_, i) => `org-${i}`));
  expect(pool.waitingCount).toBe(0);
  expect(pool.totalCount).toBe(pool.idleCount);
  expect(pool.totalCount).toBeLessThanOrEqual(MAX);
});
