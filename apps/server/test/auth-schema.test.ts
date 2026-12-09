import { migrate } from "@openodeon/db";
import { createKeyring } from "@openodeon/core";
import { getMigrations } from "better-auth/db/migration";
import pg from "pg";
import { expect, it } from "vitest";
import { createAuth } from "../src/auth.ts";
import { BASE_URL, freshDatabase } from "./helpers.ts";

// Fails when Better Auth (after an upgrade, or a new plugin) expects tables or columns that the
// SQL migrations do not create. The fix is a new migration, generated the same way.
it("the migrations hold every table and column Better Auth expects", async () => {
  const url = await freshDatabase();
  await migrate(url);
  const pool = new pg.Pool({ connectionString: url });
  const auth = createAuth({
    pool,
    baseUrl: BASE_URL,
    secret: "x".repeat(40),
    secrets: createKeyring("s".repeat(40)),
    trustedOrigins: [],
    sendSignInCode: async () => {},
  });
  const plan = await getMigrations(auth.options);
  await pool.end();
  expect(plan.toBeCreated.map((t) => t.table)).toEqual([]);
  expect(plan.toBeAdded.map((t) => [t.table, Object.keys(t.fields)])).toEqual([]);
  expect(plan.toBeAddedIndexes.map((i) => i.name)).toEqual([]);
});
