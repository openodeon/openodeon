import { randomBytes } from "node:crypto";
import pg from "pg";
import { inject } from "vitest";
import { TEMPLATE_APP_ROLE } from "./template.ts";

async function createDatabase(template?: string): Promise<string> {
  const admin = inject("pgUrl");
  const name = "t_" + randomBytes(6).toString("hex");
  const c = new pg.Client({ connectionString: admin });
  await c.connect();
  try {
    if (template) {
      await c.query(`CREATE DATABASE ${name} TEMPLATE ${template}`);
      // A copy takes the template's tables and grants, not who may connect to it: as
      // `ensureAppRole` leaves a database.
      await c.query(`REVOKE CONNECT ON DATABASE ${name} FROM PUBLIC`);
      await c.query(`GRANT CONNECT ON DATABASE ${name} TO ${TEMPLATE_APP_ROLE.user}`);
    } else {
      await c.query(`CREATE DATABASE ${name}`);
    }
  } finally {
    await c.end();
  }
  const url = new URL(admin);
  url.pathname = "/" + name;
  return url.toString();
}

/** Creates an empty database on the test server and returns its superuser URL. */
export function freshDatabase(): Promise<string> {
  return createDatabase();
}

/**
 * Creates a database as the migrate step leaves one (the migrations, the job schema and the
 * server's role `TEMPLATE_APP_ROLE`) and returns its superuser URL. A copy of the run's template,
 * so nothing is migrated here.
 */
export function migratedDatabase(): Promise<string> {
  return createDatabase(inject("pgTemplate"));
}

/** Same database, different login. */
export function asUser(dbUrl: string, user: string, password: string): string {
  const url = new URL(dbUrl);
  url.username = user;
  url.password = password;
  return url.toString();
}
