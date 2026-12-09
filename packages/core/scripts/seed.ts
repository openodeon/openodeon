/* oxlint-disable no-console -- CLI output */
/**
 * Seeds the schema fixtures into an organization.
 *
 *   ODEON_DATABASE_URL=postgres://odeon_server:…@localhost:55432/openodeon \
 *     pnpm --filter @openodeon/core seed [--org <organization id>]
 *
 * Connects as the server's app role, so row-level security applies. Without `--org`, it creates
 * (or reuses) the demo organization with the fixture's organization id.
 */
import { parseArgs } from "node:util";
import { createDb } from "@openodeon/db";
import { fixtureEvent } from "@openodeon/schema";
import pg from "pg";
import { seedFixtures } from "../src/seed.ts";

const { values } = parseArgs({ options: { org: { type: "string" } } });
const url = process.env.ODEON_DATABASE_URL;
if (!url) {
  console.error("seed: set ODEON_DATABASE_URL");
  process.exit(2);
}

const pool = new pg.Pool({ connectionString: url });
try {
  let orgId = values.org;
  if (!orgId) {
    orgId = fixtureEvent.orgId;
    // organizations is an instance table (Better Auth's), not a tenant table: no withOrg needed.
    await pool.query(
      `INSERT INTO organizations (id, name, slug, created_at) VALUES ($1, 'Demo', 'demo', now())
       ON CONFLICT (id) DO NOTHING`,
      [orgId],
    );
  }
  const r = await seedFixtures(createDb(pool), orgId);
  console.log(JSON.stringify(r));
} finally {
  await pool.end();
}
