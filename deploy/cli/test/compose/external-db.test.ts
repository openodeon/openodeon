// An install whose database is not the Compose `postgres` service (ODEON_PG_HOST), owned
// by a role that is not a superuser and has no BYPASSRLS, only CREATEROLE and CREATEDB: the closest
// local stand-in for a managed database's master user. `odeon init`, `doctor`, `limits`, `admin`,
// `backup` and `restore --force` run against it. Needs Docker; builds the server and site images.
// Run with: pnpm --filter @openodeon/cli test:compose -- external-db
//
// The external Postgres runs as a service of the same Compose project as the install, from a
// Compose file of its own, so it is on the install's network under the name `extdb`, as a managed
// database is reachable from the install's containers by its host name.
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkoutImage } from "./images.ts";

const repo = join(import.meta.dirname, "..", "..", "..", "..");
const cli = join(repo, "deploy", "cli", "src", "main.ts");
const tmp = mkdtempSync(join(tmpdir(), "odeon-extdb-"));
const id = randomBytes(3).toString("hex");
const prefix = process.env.ODEON_IT_PREFIX ?? "odeon-extdb";
const dir = join(tmp, "external");
const project = `${prefix}-${id}`;
const extDbDir = join(tmp, "extdb");
const image = `${prefix}-${id}/server:test`;
const siteImage = `${prefix}-${id}/site:test`;
const port = 43000 + Math.floor(Math.random() * 6000);
const ownerPassword = randomBytes(32).toString("hex");

const sh = (cmd: string, args: string[], o: { cwd?: string; input?: string } = {}) =>
  execFileSync(cmd, args, {
    cwd: o.cwd,
    input: o.input,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["pipe", "pipe", "pipe"],
  });

/** The external Postgres: its own Compose file, in the external install's project. */
const extCompose = () => [
  "compose",
  "-p",
  project,
  "--project-directory",
  extDbDir,
  "-f",
  join(extDbDir, "docker-compose.yml"),
];
/** SQL on the external database as `user` (the owner by default), over its local socket. */
const extSql = (sql: string, db = "openodeon", user = "odeon_owner") =>
  sh(
    "docker",
    [
      ...extCompose(),
      "exec",
      "-T",
      "extdb",
      "psql",
      "-X",
      "-q",
      "-At",
      "-v",
      "ON_ERROR_STOP=1",
    ].concat(["-U", user, "-d", db, "-f", "-"]),
    { input: sql },
  ).trim();

function odeon(...args: string[]) {
  const r = spawnSync("node", [cli, ...args, "--dir", dir, "--json"], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  let json: { ok: boolean; error?: { code: string; message: string }; [k: string]: any };
  try {
    json = JSON.parse(r.stdout);
  } catch {
    throw new Error(
      `odeon ${args.join(" ")}: no JSON (exit ${r.status})\n${r.stdout}\n${r.stderr}`,
    );
  }
  return { code: r.status ?? 1, json, stderr: r.stderr };
}

/** Rows of an organization's tenant table, read the way the server does (odeon.org_id set). */
const inOrg = (sql: string) => `BEGIN;
SELECT set_config('odeon.org_id', (SELECT id FROM organizations WHERE slug = 'external-fest'), true) \\g /dev/null
${sql};
COMMIT;`;

const BACKUP_POLICIES =
  "SELECT count(*) FROM pg_policy WHERE polname LIKE 'odeon\\_backup\\_read\\_%'";

beforeAll(() => {
  mkdirSync(extDbDir);
  writeFileSync(
    join(extDbDir, "docker-compose.yml"),
    `services:
  extdb:
    image: postgres:17
    environment:
      POSTGRES_USER: admin
      POSTGRES_PASSWORD: ${randomBytes(16).toString("hex")}
      POSTGRES_DB: postgres
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U admin -d postgres"]
      interval: 1s
      retries: 60
`,
  );
  sh("docker", [...extCompose(), "up", "-d", "--wait"]);
  // RDS's master user: CREATEROLE and CREATEDB, no superuser, no BYPASSRLS. It creates the database.
  extSql(
    `CREATE ROLE odeon_owner LOGIN NOSUPERUSER NOBYPASSRLS CREATEDB CREATEROLE PASSWORD '${ownerPassword}'`,
    "postgres",
    "admin",
  );
  extSql("CREATE DATABASE openodeon", "postgres");

  checkoutImage("server", image);
  checkoutImage("site", siteImage);
}, 900_000);

afterAll(() => {
  spawnSync("docker", ["compose", "--project-directory", dir, "down", "-v", "--remove-orphans"], {
    stdio: "ignore",
  });
  spawnSync("docker", [...extCompose(), "down", "-v"], { stdio: "ignore" });
  spawnSync("docker", ["image", "rm", image, siteImage], { stdio: "ignore" });
  rmSync(tmp, { recursive: true, force: true });
});

describe("odeon with an external database", () => {
  it("init sets up a healthy install on the external database and starts no postgres container", () => {
    mkdirSync(dir);
    for (const f of ["docker-compose.yml", ".env.example"])
      copyFileSync(join(repo, "deploy", "compose", f), join(dir, f));
    const env = [
      `COMPOSE_PROJECT_NAME=${project}`,
      "COMPOSE_PROFILES=",
      `ODEON_HTTP_PORT=${port}`,
      `ODEON_PG_HOST_PORT=${port + 1}`,
      `ODEON_SITE_HTTP_PORT=${port + 2}`,
      `ODEON_BASE_URL=http://127.0.0.1:${port}`,
      `ODEON_IMAGE=${image}`,
      `ODEON_SITE_IMAGE=${siteImage}`,
      "ODEON_PG_HOST=extdb",
      `ODEON_PG_OWNER_PASSWORD=${ownerPassword}`,
    ];
    const r = odeon(
      "init",
      "--org-name",
      "External Fest",
      "--org-slug",
      "external-fest",
      "--owner-email",
      "owner@example.test",
      "--release-keys",
      join(repo, "deploy", "releases", "release-keys.json"),
      ...env.flatMap((e) => ["--env", e]),
    );
    expect(r.json.ok, JSON.stringify(r.json) + r.stderr).toBe(true);
    const services = sh(
      "docker",
      ["compose", "--project-directory", dir, "ps", "-a"].concat("--format", "{{.Service}}"),
    )
      .trim()
      .split("\n");
    expect(services).toContain("server");
    expect(services).not.toContain("postgres");
    // The schema is the owner's, and the server's role was created by it.
    expect(extSql("SELECT tableowner FROM pg_tables WHERE tablename = 'events'")).toBe(
      "odeon_owner",
    );
    // init's audit entries are in a table that forces row-level security on the owner.
    expect(extSql(inOrg("SELECT action FROM audit_log ORDER BY action"))).toBe(
      ["member.create", "operator.admin_add", "organization.create"].join("\n"),
    );
    const checks = odeon("doctor").json.checks as { name: string; status: string }[];
    expect(
      checks.filter((c) => c.status === "fail"),
      JSON.stringify(checks),
    ).toEqual([]);
    expect(checks.find((c) => c.name === "postgres")?.status).toBe("ok");
  });

  it("an operator command reads and writes as an owner subject to row-level security", () => {
    const set = odeon("limits", "set", "--org", "external-fest", "custom_domains", "3");
    expect(set.json.ok, JSON.stringify(set.json) + set.stderr).toBe(true);
    // organization_limits forces row-level security: the list reads it organization by organization.
    expect(odeon("limits", "list").json.overrides).toEqual([
      { organization: "external-fest", key: "custom_domains", value: 3 },
    ]);
    const add = odeon("admin", "add", "second@example.test");
    expect(add.json.ok, JSON.stringify(add.json) + add.stderr).toBe(true);
    expect(add.json.admins.map((a: { email: string }) => a.email)).toEqual([
      "owner@example.test",
      "second@example.test",
    ]);
  });

  it("backup reads every row through temporary policies, and restore --force brings the rows back", () => {
    extSql(
      inOrg(`INSERT INTO events (org_id, slug, perpetual, default_locale, enabled_locales, schema_version)
  VALUES (current_setting('odeon.org_id'), 'ext-fest', false, 'en', '{en}', 1)`),
    );
    const b = odeon("backup", "--out", join(tmp, "backups"));
    expect(b.json.ok, JSON.stringify(b.json) + b.stderr).toBe(true);
    expect(extSql(BACKUP_POLICIES)).toBe("0");

    expect(odeon("restore", b.json.dir).json.error?.code).toBe("database_not_empty");
    extSql(inOrg("UPDATE events SET slug = 'changed-since'"));
    const r = odeon("restore", b.json.dir, "--force");
    expect(r.json.ok, JSON.stringify(r.json) + r.stderr).toBe(true);
    expect(extSql(inOrg("SELECT slug FROM events"))).toBe("ext-fest");
    expect(extSql(BACKUP_POLICIES)).toBe("0");
    expect(extSql("SELECT relforcerowsecurity FROM pg_class WHERE relname = 'events'")).toBe("t");
    expect(odeon("doctor").code).toBe(0);
  });
});
