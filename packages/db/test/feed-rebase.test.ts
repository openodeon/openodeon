import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureAppRole } from "../src/roles.ts";
import { migrate } from "../src/runner.ts";
import { asUser, freshDatabase } from "./helpers.ts";

// A managed-Postgres-like owner: not a superuser, so row-level security applies to it.
let admin: pg.Client;
let owner: pg.Client;
let app: pg.Client;
let role = "";

const servable = `SELECT count(*)::int AS n FROM sessions
  WHERE xid < pg_snapshot_xmin(pg_current_snapshot())`;
/** Every column but xid, by id. */
const rowsWithoutXid = `SELECT id, org_id, edition_id, label, starts_at, ends_at,
  schema_version, created_at, updated_at, deleted_at, seq::text AS seq
  FROM sessions ORDER BY id`;

async function asOrgs<T>(fn: () => Promise<T>): Promise<T[]> {
  const out: T[] = [];
  for (const org of ["org_a", "org_b"]) {
    await owner.query("SELECT set_config('odeon.org_id', $1, false)", [org]);
    out.push(await fn());
  }
  await owner.query("RESET odeon.org_id");
  return out;
}

beforeAll(async () => {
  const adminUrl = await freshDatabase();
  admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  role = "odeon_t_owner_" + Math.random().toString(36).slice(2, 8);
  await admin.query(`CREATE ROLE ${role} LOGIN CREATEROLE PASSWORD 'owner-pw'`);
  await admin.query(`CREATE DATABASE t_${role} OWNER ${role}`);
  const ownerUrl = new URL(asUser(adminUrl, role, "owner-pw"));
  ownerUrl.pathname = `/t_${role}`;
  await migrate(ownerUrl.toString());
  // odeon_app may come from another test database; only a superuser may grant it then.
  const adminDb = new URL(adminUrl);
  adminDb.pathname = `/t_${role}`;
  await ensureAppRole(adminDb.toString(), { user: "odeon_t_rebase_app", password: "app-pw" });
  owner = new pg.Client({ connectionString: ownerUrl.toString() });
  await owner.connect();
  app = new pg.Client({
    connectionString: asUser(ownerUrl.toString(), "odeon_t_rebase_app", "app-pw"),
  });
  await app.connect();

  await owner.query(`INSERT INTO organizations (id, name, slug, created_at) VALUES
    ('org_a', 'A', 'a', now()), ('org_b', 'B', 'b', now())`);
  await asOrgs(async () => {
    const org = (await owner.query("SELECT current_setting('odeon.org_id') AS o")).rows[0].o;
    const ev = await owner.query(
      `INSERT INTO events (org_id, slug, perpetual, default_locale, enabled_locales, schema_version)
       VALUES ($1, 'fest', false, 'en', '{en}', 1) RETURNING id`,
      [org],
    );
    const ed = await owner.query(
      "INSERT INTO editions (org_id, event_id, time_zone, schema_version) VALUES ($1, $2, 'UTC', 1) RETURNING id",
      [org, ev.rows[0].id],
    );
    for (let i = 0; i < 3; i++) {
      await owner.query(
        `INSERT INTO sessions (org_id, event_id, edition_id, label, position, status, schema_version)
         VALUES ($1, (SELECT event_id FROM editions WHERE id = $2), $2, $3, 0, 'published', 1)`,
        [org, ed.rows[0].id, { en: `Talk ${i}` }],
      );
    }
    await owner.query(
      "UPDATE sessions SET deleted_at = now() WHERE label->>'en' = 'Talk 2' AND org_id = $1",
      [org],
    );
    // A festival pack feed table, with a row whose write touches other rows.
    const p = await owner.query(
      `INSERT INTO participants (org_id, event_id, kind, name, schema_version)
       VALUES ($1, $2, 'person', '{"en":"P"}', 1) RETURNING id`,
      [org, ev.rows[0].id],
    );
    await owner.query(
      `INSERT INTO lineup_entries (org_id, event_id, edition_id, participant_id, position, status, schema_version)
       VALUES ($1, $2, $3, $4, 0, 'published', 1)`,
      [org, ev.rows[0].id, ed.rows[0].id, p.rows[0].id],
    );
  });
  // What a restore into a younger cluster leaves: rows written by transactions this cluster has
  // not reached yet.
  await owner.query("BEGIN");
  for (const t of ["sessions", "participants", "lineup_entries"]) {
    await owner.query(`ALTER TABLE ${t} DISABLE TRIGGER USER`);
    await asOrgs(() =>
      owner.query(
        `UPDATE ${t} SET xid = (pg_current_xact_id()::text::numeric + 1000000000)::text::xid8`,
      ),
    );
    await owner.query(`ALTER TABLE ${t} ENABLE TRIGGER USER`);
  }
  await owner.query("COMMIT");
});

afterAll(async () => {
  await app?.end();
  await owner?.end();
  await admin?.end();
});

describe("odeon_feed_rebase()", () => {
  it("makes every row servable and leaves updated_at, seq and the content alone", async () => {
    expect((await asOrgs(() => owner.query(servable))).map((r) => r.rows[0].n)).toEqual([0, 0]);
    const before = await asOrgs(async () => (await owner.query(rowsWithoutXid)).rows);
    expect(before.flat()).toHaveLength(6);

    const epoch = BigInt((await owner.query("SELECT odeon_feed_rebase() AS e")).rows[0].e);
    expect(epoch).toBeGreaterThanOrEqual(BigInt(Math.floor(Date.now() / 1000) - 60));

    expect((await asOrgs(() => owner.query(servable))).map((r) => r.rows[0].n)).toEqual([3, 3]);
    expect(await asOrgs(async () => (await owner.query(rowsWithoutXid)).rows)).toEqual(before);
    // The owner's rebase policies are off again.
    expect((await owner.query("SELECT count(*)::int AS n FROM sessions")).rows[0].n).toBe(0);
  });

  it("is the owner's alone", async () => {
    await expect(app.query("SELECT odeon_feed_rebase()")).rejects.toThrow(/permission denied/);
  });
});
