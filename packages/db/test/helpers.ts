import { randomBytes } from "node:crypto";
import pg from "pg";
import { inject } from "vitest";

/** Creates an empty database on the test server and returns its superuser URL. */
export async function freshDatabase(): Promise<string> {
  const admin = inject("pgUrl");
  const name = "t_" + randomBytes(6).toString("hex");
  const c = new pg.Client({ connectionString: admin });
  await c.connect();
  await c.query(`CREATE DATABASE ${name}`);
  await c.end();
  const url = new URL(admin);
  url.pathname = "/" + name;
  return url.toString();
}

/** Same database, different login. */
export function asUser(dbUrl: string, user: string, password: string): string {
  const url = new URL(dbUrl);
  url.username = user;
  url.password = password;
  return url.toString();
}
