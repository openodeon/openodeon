import { eq } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, withOrg, type Db } from "../src/client.ts";
import { ensureAppRole } from "../src/roles.ts";
import { migrate } from "../src/runner.ts";
import { editions, events } from "../src/schema.ts";
import { asUser, freshDatabase, migratedDatabase } from "./helpers.ts";

let owner: pg.Pool;
let app: pg.Pool;
let db: Db;

/** Postgres error code of a rejected query (Drizzle wraps the pg error in `cause`). */
async function pgCode(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (err) {
    const e = err as { code?: string; cause?: { code?: string } };
    return e.cause?.code ?? e.code;
  }
  return undefined;
}
const RLS_VIOLATION = "42501";
const FK_VIOLATION = "23503";

const event = (orgId: string, slug: string) => ({
  orgId,
  slug,
  perpetual: false,
  defaultLocale: "fr",
  enabledLocales: ["fr", "en"],
  schemaVersion: 1,
});

beforeAll(async () => {
  const url = await migratedDatabase();
  await ensureAppRole(url, { user: "odeon_test_app", password: "app-pw" });
  owner = new pg.Pool({ connectionString: url });
  await owner.query(`
    INSERT INTO organizations (id, name, slug, created_at) VALUES
      ('org_a', 'A', 'a', now()), ('org_b', 'B', 'b', now())`);
  app = new pg.Pool({ connectionString: asUser(url, "odeon_test_app", "app-pw") });
  db = createDb(app);
  await withOrg(db, "org_a", (tx) => tx.insert(events).values(event("org_a", "fest-a")));
  await withOrg(db, "org_b", (tx) => tx.insert(events).values(event("org_b", "fest-b")));
});

afterAll(async () => {
  await app?.end();
  await owner?.end();
});

describe("tenant isolation", () => {
  it("the app role cannot bypass RLS and owns nothing", async () => {
    const r = await app.query(`
      SELECT r.rolsuper, r.rolbypassrls,
        (SELECT count(*) FROM pg_class c WHERE c.relowner = r.oid)::int AS owned
      FROM pg_roles r WHERE r.rolname = current_user`);
    expect(r.rows[0]).toEqual({ rolsuper: false, rolbypassrls: false, owned: 0 });
  });

  it("every table with org_id has RLS enabled, forced, and a policy", async () => {
    const r = await owner.query<{
      table: string;
      enabled: boolean;
      forced: boolean;
      policies: number;
    }>(`
      SELECT c.relname AS table, c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced,
        (SELECT count(*) FROM pg_policies p WHERE p.tablename = c.relname)::int AS policies
      FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
      WHERE a.attname = 'org_id' AND c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace`);
    expect(r.rows.map((x) => x.table).sort()).toEqual([
      "activities",
      "activity_entries",
      "activity_participants",
      "activity_types",
      "allocations",
      "app_identities",
      "app_link_taps",
      "app_store_credentials",
      "app_versions",
      "apps",
      "articles",
      "audit_log",
      "build_artifacts",
      "build_files",
      "build_logs",
      "builds",
      "categories",
      "checkin_devices",
      "checkin_lists",
      "checkin_pairings",
      "checkin_scans",
      "codes",
      "collection_items",
      "collections",
      "device_checkouts",
      "device_email_codes",
      "device_emails",
      "device_favorites",
      "device_orders",
      "device_tickets",
      "devices",
      "edition_signing_keys",
      "edition_signing_private_keys",
      "editions",
      "event_products",
      "events",
      "faqs",
      "feed_tombstones",
      "files",
      "form_challenges",
      "form_settings",
      "form_submissions",
      "forms",
      "glossary_terms",
      "import_items",
      "import_refs",
      "imports",
      "job_runs",
      "layout_snapshot_index",
      "layout_snapshots",
      "lineup_entries",
      "map_features",
      "map_styles",
      "maps",
      "mcp_confirmations",
      "media",
      "order_disputes",
      "order_lines",
      "order_payments",
      "order_refunds",
      "orders",
      "org_counters",
      "organization_limits",
      "organization_mail",
      "pages",
      "participants",
      "partner_entries",
      "partners",
      "payment_account_credentials",
      "payment_accounts",
      "payment_attempts",
      "payment_events",
      "place_entries",
      "places",
      "price_lists",
      "promo_entries",
      "promos",
      "push_credentials",
      "push_deliveries",
      "push_notifications",
      "search_terms",
      "seasons",
      "session_activities",
      "session_participants",
      "session_tickets",
      "sessions",
      "site_domains",
      "site_versions",
      "sites",
      "slugs",
      "stat_hours",
      "stat_visitors",
      "string_overrides",
      "tags",
      "ticket_ledger",
      "ticket_revocations",
      "ticket_settings",
      "ticket_types",
      "tickets",
      "translation_imports",
      "translation_state",
    ]);
    for (const row of r.rows) expect(row, row.table).toMatchObject({ enabled: true, forced: true });
    for (const row of r.rows) expect(row.policies, row.table).toBeGreaterThan(0);
  });

  it("shows no rows without the org setting", async () => {
    expect((await db.select().from(events)).length).toBe(0);
    expect((await app.query("SELECT * FROM events")).rowCount).toBe(0);
  });

  it("shows each org only its own rows", async () => {
    const a = await withOrg(db, "org_a", (tx) => tx.select({ slug: events.slug }).from(events));
    const b = await withOrg(db, "org_b", (tx) => tx.select({ slug: events.slug }).from(events));
    expect(a).toEqual([{ slug: "fest-a" }]);
    expect(b).toEqual([{ slug: "fest-b" }]);
  });

  it("does not let org A write org B's rows", async () => {
    expect(
      await pgCode(
        withOrg(db, "org_a", (tx) => tx.insert(events).values(event("org_b", "sneaky"))),
      ),
    ).toBe(RLS_VIOLATION);
    const updated = await withOrg(db, "org_a", (tx) =>
      tx.update(events).set({ slug: "taken" }).where(eq(events.slug, "fest-b")).returning(),
    );
    expect(updated).toEqual([]);
    const deleted = await withOrg(db, "org_a", (tx) =>
      tx.delete(events).where(eq(events.orgId, "org_b")).returning(),
    );
    expect(deleted).toEqual([]);
    expect(
      await pgCode(
        withOrg(db, "org_a", (tx) =>
          tx.update(events).set({ orgId: "org_b" }).where(eq(events.slug, "fest-a")),
        ),
      ),
    ).toBe(RLS_VIOLATION);
    const b = await withOrg(db, "org_b", (tx) => tx.select({ slug: events.slug }).from(events));
    expect(b).toEqual([{ slug: "fest-b" }]);
  });

  it("does not let a row reference another org's row", async () => {
    const [bEvent] = await withOrg(db, "org_b", (tx) => tx.select({ id: events.id }).from(events));
    expect(
      await pgCode(
        withOrg(db, "org_a", (tx) =>
          tx.insert(editions).values({
            orgId: "org_a",
            eventId: bEvent!.id,
            name: { fr: "x" },
            timeZone: "Europe/Paris",
            schemaVersion: 1,
          }),
        ),
      ),
    ).toBe(FK_VIOLATION);
  });

  it("does not leak the setting to the next transaction on the same connection", async () => {
    const c = await app.connect();
    try {
      const pooled = createDb(c as unknown as pg.Pool);
      await withOrg(pooled, "org_a", async () => {});
      const r = await c.query(
        "SELECT current_setting('odeon.org_id', true) AS v, (SELECT count(*) FROM events)::int AS n",
      );
      expect(r.rows[0]).toEqual({ v: "", n: 0 });
    } finally {
      c.release();
    }
  });
});

/** Runs one statement as the app role inside a transaction scoped to `org`. */
async function asOrg<T extends pg.QueryResultRow = Record<string, unknown>>(
  org: string,
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const c = await app.connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('odeon.org_id', $1, true)", [org]);
    const r = await c.query<T>(text, params);
    await c.query("COMMIT");
    return r.rows;
  } catch (err) {
    await c.query("ROLLBACK");
    throw err;
  } finally {
    c.release();
  }
}

describe("festival pack tables", () => {
  /** One row of each kind per organization, ids by org. */
  const ids: Record<string, Record<string, string>> = {};

  beforeAll(async () => {
    for (const org of ["org_a", "org_b"]) {
      const one = async (text: string, params: unknown[] = []) =>
        (await asOrg<{ id: string }>(org, text, params))[0]!.id;
      const ev = await one("SELECT id FROM events");
      const ed = await one(
        "INSERT INTO editions (org_id, event_id, time_zone, schema_version) VALUES ($1, $2, 'UTC', 1) RETURNING id",
        [org, ev],
      );
      const file = await one(
        `INSERT INTO files (org_id, key, content_type, size, sha256)
         VALUES ($1, $1 || '/media', 'image/png', 1, 'x') RETURNING id`,
        [org],
      );
      const media = await one(
        `INSERT INTO media (org_id, file_id, content_type, size, schema_version)
         VALUES ($1, $2, 'image/png', 1, 1) RETURNING id`,
        [org, file],
      );
      const participant = await one(
        `INSERT INTO participants (org_id, event_id, kind, name, schema_version)
         VALUES ($1, $2, 'person', '{"fr":"P"}', 1) RETURNING id`,
        [org, ev],
      );
      const place = await one(
        `INSERT INTO places (org_id, event_id, kind, name, schema_version)
         VALUES ($1, $2, 'stage', '{"fr":"S"}', 1) RETURNING id`,
        [org, ev],
      );
      const session = await one(
        `INSERT INTO sessions (org_id, event_id, edition_id, label, position, status, schema_version)
         VALUES ($1, (SELECT event_id FROM editions WHERE id = $2), $2, '{"fr":"T"}', 0, 'published', 1) RETURNING id`,
        [org, ed],
      );
      const activity = await one(
        `INSERT INTO activities (org_id, event_id, title, schema_version)
         VALUES ($1, $2, '{"fr":"A"}', 1) RETURNING id`,
        [org, ev],
      );
      const collection = await one(
        `INSERT INTO collections (org_id, event_id, key, json_schema, schema_version)
         VALUES ($1, $2, 'exhibitors', '{"type":"object"}', 1) RETURNING id`,
        [org, ev],
      );
      const run = await one(
        "INSERT INTO job_runs (org_id, kind, key) VALUES ($1, 'import.apply', 'r') RETURNING id",
        [org],
      );
      ids[org] = { ev, ed, file, media, participant, place, session, activity, collection, run };
    }
  });

  it("refuses references to another organization's rows", async () => {
    const a = ids.org_a!;
    const b = ids.org_b!;
    const refused: [string, unknown[]][] = [
      [
        `INSERT INTO media (org_id, file_id, content_type, size, schema_version)
         VALUES ('org_a', $1, 'image/png', 1, 1)`,
        [b.file],
      ],
      [
        `INSERT INTO lineup_entries (org_id, event_id, edition_id, participant_id, position, status, schema_version)
         VALUES ('org_a', $1, $2, $3, 0, 'published', 1)`,
        [a.ev, a.ed, b.participant],
      ],
      [
        "INSERT INTO session_participants (org_id, event_id, session_id, participant_id, billing, position) VALUES ('org_a', (SELECT event_id FROM sessions WHERE id = $1), $1, $2, 'headliner', 0)",
        [a.session, b.participant],
      ],
      [
        "INSERT INTO session_activities (org_id, event_id, session_id, activity_id, position) VALUES ('org_a', (SELECT event_id FROM sessions WHERE id = $1), $1, $2, 0)",
        [a.session, b.activity],
      ],
      [
        `INSERT INTO activity_entries (org_id, event_id, edition_id, activity_id, position, status, schema_version)
         VALUES ('org_a', $1, $2, $3, 0, 'published', 1)`,
        [a.ev, a.ed, b.activity],
      ],
      ["UPDATE sessions SET place_id = $1 WHERE id = $2", [b.place, a.session]],
      ["UPDATE activities SET image_id = $1 WHERE id = $2", [b.media, a.activity]],
      [
        `INSERT INTO collection_items (org_id, event_id, collection_id, data, position, status, schema_version)
         VALUES ('org_a', $1, $2, '{}', 0, 'published', 1)`,
        [a.ev, b.collection],
      ],
      [
        `INSERT INTO imports (org_id, event_id, kind, file_id, job_run_id)
         VALUES ('org_a', $1, 'csv', $2, $3)`,
        [a.ev, a.file, b.run],
      ],
      [
        `INSERT INTO maps (org_id, event_id, edition_id, name, place_id, basemap, position, status, schema_version)
         VALUES ('org_a', (SELECT event_id FROM editions WHERE id = $1), $1, '{}', $2, 'none', 0, 'draft', 1)`,
        [a.ed, b.place],
      ],
      [
        `INSERT INTO string_overrides (org_id, event_id, catalog, locale, message_id, value)
         VALUES ('org_a', $1, 'site', 'fr', 'x', 'y')`,
        [b.ev],
      ],
    ];
    for (const [text, params] of refused) {
      expect(await pgCode(asOrg("org_a", text, params)), text).toBe(FK_VIOLATION);
    }
    // The same references inside org_a are accepted.
    await asOrg("org_a", "UPDATE sessions SET place_id = $1 WHERE id = $2", [a.place, a.session]);
    await asOrg("org_a", "UPDATE activities SET image_id = $1 WHERE id = $2", [
      a.media,
      a.activity,
    ]);
    await asOrg(
      "org_a",
      `INSERT INTO imports (org_id, event_id, kind, file_id, job_run_id) VALUES ('org_a', $1, 'csv', $2, $3)`,
      [a.ev, a.file, a.run],
    );
  });
});

describe("audit log", () => {
  const entry = (org: string) =>
    asOrg(
      org,
      `INSERT INTO audit_log (org_id, actor_user_id, source, client_name, action, entity_type, entity_id, summary)
       VALUES ($1, 'u1', 'mcp', 'Claude', 'session.update', 'session', 'abc', '{"title":"x"}') RETURNING id`,
      [org],
    );

  it("never lets the server's role change or remove an entry", async () => {
    await entry("org_a");
    for (const text of [
      "UPDATE audit_log SET action = 'forged'",
      "DELETE FROM audit_log",
      "TRUNCATE audit_log",
    ]) {
      await expect(asOrg("org_a", text), text).rejects.toThrow(
        /permission denied for table audit_log/,
      );
    }
    expect((await asOrg("org_a", "SELECT id FROM audit_log")).length).toBe(1);
  });
});

describe("public lookups", () => {
  it("map a slug or an edition to its organization, and nothing more", async () => {
    const r = await app.query("SELECT org_id FROM odeon_public_event('fest-b')");
    expect(r.rows).toEqual([{ org_id: "org_b" }]);
    expect((await app.query("SELECT * FROM odeon_public_event('nope')")).rowCount).toBe(0);
    // The lookup's policy is for the owner only: the app role still sees nothing without withOrg.
    const c = await app.connect();
    try {
      await c.query("SET odeon.public_lookup = 'on'");
      expect((await c.query("SELECT id FROM events")).rowCount).toBe(0);
    } finally {
      await c.query("RESET odeon.public_lookup");
      c.release();
    }
  });
});

describe("public lookups with an owner that is not a superuser", () => {
  it("still find the organization through the owner's lookup policy", async () => {
    // The Compose owner is a superuser and bypasses RLS anyway; a managed Postgres owner is not.
    const adminUrl = await freshDatabase();
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    const role = "odeon_t_owner_" + Math.random().toString(36).slice(2, 8);
    const dbName = "t_" + role;
    try {
      await admin.query(`CREATE ROLE ${role} LOGIN CREATEROLE PASSWORD 'owner-pw'`);
      await admin.query(`CREATE DATABASE ${dbName} OWNER ${role}`);
      const ownerUrl = new URL(asUser(adminUrl, role, "owner-pw"));
      ownerUrl.pathname = "/" + dbName;
      await migrate(ownerUrl.toString());
      const o = new pg.Client({ connectionString: ownerUrl.toString() });
      await o.connect();
      try {
        await o.query(
          "INSERT INTO organizations (id, name, slug, created_at) VALUES ('org_x', 'X', 'x', now())",
        );
        await o.query("SELECT set_config('odeon.org_id', 'org_x', false)");
        await o.query(
          "INSERT INTO events (org_id, slug, perpetual, default_locale, enabled_locales, schema_version) VALUES ('org_x', 'fest-x', false, 'en', '{en}', 1)",
        );
        await o.query("RESET odeon.org_id");
        expect((await o.query("SELECT id FROM events")).rowCount).toBe(0);
        const r = await o.query("SELECT org_id FROM odeon_public_event('fest-x')");
        expect(r.rows).toEqual([{ org_id: "org_x" }]);
      } finally {
        await o.end();
      }
    } finally {
      await admin.end();
    }
  });
});

describe("the operator's tables", () => {
  const hash = "a".repeat(64);

  it("lets only the owner issue or revoke an operator token; the server reads and stamps it", async () => {
    await owner.query("INSERT INTO operator_tokens (name, token_hash) VALUES ('console', $1)", [
      hash,
    ]);
    const r = await app.query("SELECT name FROM operator_tokens WHERE token_hash = $1", [hash]);
    expect(r.rows).toEqual([{ name: "console" }]);
    await app.query("UPDATE operator_tokens SET last_used_at = now() WHERE token_hash = $1", [
      hash,
    ]);
    for (const text of [
      `INSERT INTO operator_tokens (name, token_hash) VALUES ('forged', '${"b".repeat(64)}')`,
      "UPDATE operator_tokens SET revoked_at = NULL",
      "UPDATE operator_tokens SET token_hash = token_hash",
      "DELETE FROM operator_tokens",
    ]) {
      await expect(app.query(text), text).rejects.toThrow(/permission denied/);
    }
    expect(
      (await owner.query("SELECT last_used_at IS NOT NULL AS used FROM operator_tokens")).rows,
    ).toEqual([{ used: true }]);
  });
});
