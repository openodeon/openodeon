/**
 * `auth.cleanup`: expired sessions, sign-in codes and OAuth tokens go, and so do OAuth clients
 * nobody authorized within `UNUSED_CLIENT_DAYS`; what is still usable stays. It runs as the
 * server's role.
 */
import { createDb } from "@openodeon/db";
import pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { authCleanupTask, UNUSED_CLIENT_DAYS } from "../src/jobs/tasks/auth.ts";
import { testServer } from "./helpers.ts";

let s: Awaited<ReturnType<typeof testServer>>;
let owner: pg.Pool;

beforeAll(async () => {
  s = await testServer();
  owner = new pg.Pool({ connectionString: s.ownerUrl });
});
afterAll(async () => {
  await owner?.end();
  await s?.close();
});

it("deletes what expired and the clients nobody authorized, and keeps the rest", async () => {
  await s.account("u@cleanup.test");
  const user = (await owner.query("SELECT id FROM users WHERE email = 'u@cleanup.test'")).rows[0]
    .id as string;
  const PAST = "now() - interval '1 minute'";
  const FUTURE = "now() + interval '1 hour'";
  const OLD = `now() - interval '${UNUSED_CLIENT_DAYS + 1} days'`;

  for (const [id, at] of [
    ["s-expired", PAST],
    ["s-live", FUTURE],
  ]) {
    await owner.query(
      `INSERT INTO auth_sessions (id, expires_at, token, updated_at, user_id)
       VALUES ($1, ${at}, $1, now(), $2)`,
      [id, user],
    );
    await owner.query(
      `INSERT INTO verifications (id, identifier, value, expires_at) VALUES ($1, $1, 'x', ${at})`,
      [`v-${id}`],
    );
    await owner.query(`INSERT INTO oauth_client_assertions (id, expires_at) VALUES ($1, ${at})`, [
      `a-${id}`,
    ]);
  }

  const client = (id: string, createdAt: string) =>
    owner.query(
      `INSERT INTO oauth_clients (id, client_id, redirect_uris, created_at)
       VALUES ($1, $1, '[]', ${createdAt})`,
      [id],
    );
  await client("c-old-unused", OLD);
  await client("c-new-unused", "now()");
  await client("c-old-consented", OLD);
  await client("c-old-token", OLD);
  await client("c-old-expired-token", OLD);
  await owner.query(
    `INSERT INTO oauth_consents (id, client_id, user_id, scopes, created_at, updated_at)
     VALUES ('k1', 'c-old-consented', $1, '[]', now(), now())`,
    [user],
  );
  const refresh = (id: string, clientId: string, at: string) =>
    owner.query(
      `INSERT INTO oauth_refresh_tokens (id, token, client_id, user_id, expires_at, created_at, scopes)
       VALUES ($1, $1, $2, $3, ${at}, now(), '[]')`,
      [id, clientId, user],
    );
  const access = (id: string, clientId: string, at: string, refreshId: string | null = null) =>
    owner.query(
      `INSERT INTO oauth_access_tokens
         (id, token, client_id, user_id, refresh_id, expires_at, created_at, scopes)
       VALUES ($1, $1, $2, $3, $4, ${at}, now(), '[]')`,
      [id, clientId, user, refreshId],
    );
  await refresh("r-live", "c-old-token", FUTURE);
  await access("t-expired", "c-old-token", PAST, "r-live");
  await access("t-live", "c-old-token", FUTURE, "r-live");
  await refresh("r-expired", "c-old-expired-token", PAST);
  await access("t-of-expired", "c-old-expired-token", PAST, "r-expired");

  await authCleanupTask.run({}, { db: createDb(s.pool), log: s.log } as never);

  const ids = async (table: string, column = "id") =>
    (await owner.query(`SELECT ${column} AS id FROM ${table} ORDER BY 1`)).rows.map((r) => r.id);
  expect(await ids("auth_sessions")).toEqual(["s-live"]);
  expect(await ids("verifications WHERE id LIKE 'v-s-%'")).toEqual(["v-s-live"]);
  expect(await ids("oauth_client_assertions")).toEqual(["a-s-live"]);
  expect(await ids("oauth_access_tokens")).toEqual(["t-live"]);
  expect(await ids("oauth_refresh_tokens")).toEqual(["r-live"]);
  // The client whose every token expired was never consented to, so it goes with them.
  expect(await ids("oauth_clients")).toEqual(["c-new-unused", "c-old-consented", "c-old-token"]);
  expect(await ids("users WHERE email = 'u@cleanup.test'", "email")).toHaveLength(1);

  expect(s.jobs.names).toContain(authCleanupTask.name);
  expect(authCleanupTask.cron).toBeDefined();
});
