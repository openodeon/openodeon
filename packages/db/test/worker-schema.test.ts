import pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { ensureAppRole } from "../src/roles.ts";
import { migrate } from "../src/runner.ts";
import { migrateWorkerSchema, workerSchemaHead, workerSchemaStatus } from "../src/worker-schema.ts";
import { asUser, freshDatabase } from "./helpers.ts";

let url: string;
let app: pg.Pool;

beforeAll(async () => {
  url = await freshDatabase();
  await migrate(url);
  await ensureAppRole(url, { user: "odeon_test_worker", password: "app-pw" });
  app = new pg.Pool({ connectionString: asUser(url, "odeon_test_worker", "app-pw") });
});

afterAll(async () => {
  await app?.end();
});

it("reports the worker schema as missing until the migrate step installs it", async () => {
  expect(await workerSchemaStatus(app)).toEqual({
    applied: null,
    head: workerSchemaHead(),
    upToDate: false,
  });
  const s = await migrateWorkerSchema(url);
  expect(s.upToDate).toBe(true);
  expect(s.applied).toBe(workerSchemaHead());
  expect(await workerSchemaStatus(app)).toEqual(s);
});

it("is idempotent", async () => {
  const s = await migrateWorkerSchema(url);
  expect(s.upToDate).toBe(true);
});

it("lets the app role add and read jobs, but not change the schema", async () => {
  await app.query("SELECT graphile_worker.add_job('test.task', '{}'::json)");
  const r = await app.query("SELECT task_identifier FROM graphile_worker.jobs");
  expect(r.rows).toEqual([{ task_identifier: "test.task" }]);
  await expect(app.query("CREATE TABLE graphile_worker.x (id int)")).rejects.toThrow(
    /permission denied/,
  );
  await expect(
    app.query("INSERT INTO graphile_worker.migrations (id) VALUES (999)"),
  ).rejects.toThrow(/permission denied/);
  const owned = await app.query(
    "SELECT count(*)::int AS n FROM pg_class c JOIN pg_roles r ON r.oid = c.relowner WHERE r.rolname = current_user",
  );
  expect(owned.rows[0]).toEqual({ n: 0 });
});
