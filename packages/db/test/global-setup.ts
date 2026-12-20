// Starts one postgres:17 container for the run (needs Docker) and runs the migrate step once, on
// one database in it, the template: a test file's database is a copy of it (`migratedDatabase`),
// made in a few milliseconds. Set ODEON_TEST_PG_URL to a superuser URL to use an existing server
// instead.
import { execFile, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { promisify } from "node:util";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import pg from "pg";
import type { TestProject } from "vitest/node";
import { TEMPLATE_APP_ROLE } from "./template.ts";

declare module "vitest" {
  export interface ProvidedContext {
    pgUrl: string;
    /** The name of the migrated database the test databases are copies of. */
    pgTemplate: string;
  }
}

let container: StartedPostgreSqlContainer | undefined;
let template: { admin: string; name: string } | undefined;

/** testcontainers does not read Docker contexts (OrbStack, Colima): point it at the active one. */
export function useDockerContext() {
  if (process.env.DOCKER_HOST) return;
  const host = execFileSync(
    "docker",
    ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"],
    {
      encoding: "utf8",
    },
  ).trim();
  if (host && host !== "unix:///var/run/docker.sock") {
    process.env.DOCKER_HOST = host;
    process.env.TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE ??= "/var/run/docker.sock";
  }
}

export async function setup(project: TestProject) {
  useDockerContext();
  let url = process.env.ODEON_TEST_PG_URL;
  if (!url) {
    // Nothing here outlives the run: no sync, at initdb or after. A file that migrates a database
    // of its own does it in one transaction, which takes more locks than the default lock table
    // holds when several do it at once.
    container = await new PostgreSqlContainer("postgres:17")
      .withEnvironment({ POSTGRES_INITDB_ARGS: "--no-sync" })
      .withCommand(["postgres", "-c", "fsync=off", "-c", "max_locks_per_transaction=1024"])
      .start();
    url = container.getConnectionUri();
  }
  project.provide("pgUrl", url);
  project.provide("pgTemplate", await createTemplate(url));
}

/**
 * A database as scripts/migrate.ts leaves one, in a process of its own as the migrate step is:
 * the migrations, the job schema and the server's role. Nothing stays connected to it.
 */
async function createTemplate(admin: string): Promise<string> {
  const name = "odeon_template_" + randomBytes(6).toString("hex");
  await adminQuery(admin, `CREATE DATABASE ${name}`);
  template = { admin, name };
  const url = new URL(admin);
  url.pathname = "/" + name;
  await promisify(execFile)(
    process.execPath,
    [join(import.meta.dirname, "..", "scripts", "migrate.ts")],
    {
      env: {
        ...process.env,
        ODEON_MIGRATE_DATABASE_URL: url.toString(),
        ODEON_APP_DB_USER: TEMPLATE_APP_ROLE.user,
        ODEON_APP_DB_PASSWORD: TEMPLATE_APP_ROLE.password,
      },
    },
  );
  return name;
}

async function adminQuery(admin: string, text: string): Promise<void> {
  const c = new pg.Client({ connectionString: admin });
  await c.connect();
  try {
    await c.query(text);
  } finally {
    await c.end();
  }
}

export async function teardown() {
  if (container) await container.stop();
  else if (template) await adminQuery(template.admin, `DROP DATABASE IF EXISTS ${template.name}`);
}
