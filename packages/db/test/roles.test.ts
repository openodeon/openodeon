// The migrate step run by an owner that is not a superuser: AWS RDS's master user has CREATEROLE
// and CREATEDB, no SUPERUSER and no BYPASSRLS. Every migrate after the first updates the
// server's role, which must work for such an owner too.
import pg from "pg";
import { expect, inject, it } from "vitest";
import { ensureAppRole } from "../src/roles.ts";
import { migrate } from "../src/runner.ts";
import { asUser } from "./helpers.ts";

it("an owner without SUPERUSER or BYPASSRLS migrates and updates the server's role again", async () => {
  const admin = new pg.Client({ connectionString: inject("pgUrl") });
  await admin.connect();
  const suffix = Math.random().toString(36).slice(2, 8);
  const owner = `odeon_t_rds_owner_${suffix}`;
  const app = `odeon_t_rds_app_${suffix}`;
  try {
    await admin.query(
      `CREATE ROLE ${owner} LOGIN NOSUPERUSER NOBYPASSRLS CREATEROLE CREATEDB PASSWORD 'owner-pw'`,
    );
    // Other test files share the cluster, and odeon_app (per cluster) may already exist, made by
    // the superuser. On RDS the owner creates it and so holds its ADMIN option, as here.
    await admin.query(`DO $$ BEGIN CREATE ROLE odeon_app NOLOGIN;
      EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL; END $$`);
    await admin.query(`GRANT odeon_app TO ${owner} WITH ADMIN OPTION`);
    const ownerAdmin = new pg.Client({
      connectionString: asUser(inject("pgUrl"), owner, "owner-pw"),
    });
    await ownerAdmin.connect();
    await ownerAdmin.query(`CREATE DATABASE ${owner}`);
    await ownerAdmin.end();
    const url = new URL(asUser(inject("pgUrl"), owner, "owner-pw"));
    url.pathname = `/${owner}`;

    await migrate(url.toString());
    await ensureAppRole(url.toString(), { user: app, password: "first" });
    // The second run alters the role it created: the path every later migrate takes.
    await ensureAppRole(url.toString(), { user: app, password: "second" });
    const c = new pg.Client({ connectionString: asUser(url.toString(), app, "second") });
    await c.connect();
    const r = await c.query<{ s: boolean; b: boolean }>(
      "SELECT rolsuper AS s, rolbypassrls AS b FROM pg_roles WHERE rolname = current_user",
    );
    expect(r.rows[0]).toEqual({ s: false, b: false });
    await c.end();
  } finally {
    await admin.end();
  }
});
