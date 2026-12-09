// An install whose database is not the Compose `postgres` service (ODEON_PG_HOST), owned
// by a role that is not a superuser and has no BYPASSRLS, only CREATEROLE and CREATEDB: the closest
// local stand-in for AWS RDS's master user. `odeon init`, `doctor`, `migrate --status`, `limits`,
// `backup` and `restore --force` run against it, then its backup is restored into a plain Compose
// install and that install's backup back into it. Last, an organization moves: `org
// export` on the external install, `org import` into the plain one, `org delete` on the external
// one, whose owner purges its rows through row-level security, and `org import` back into it.
// Needs Docker; builds the server and site images.
// Run with: pnpm --filter @openodeon/cli test:compose -- external-db
//
// The external Postgres runs as a service of the same Compose project as the install, from a
// Compose file of its own, so it is on the install's network under the name `extdb`, as a managed
// database is reachable from the install's containers by its host name.
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const repo = join(import.meta.dirname, "..", "..", "..", "..");
const cli = join(repo, "deploy", "cli", "src", "main.ts");
const tmp = mkdtempSync(join(tmpdir(), "odeon-extdb-"));
const id = randomBytes(3).toString("hex");
const prefix = process.env.ODEON_IT_PREFIX ?? "odeon-extdb";
const ext = { dir: join(tmp, "external"), project: `${prefix}-a-${id}` };
const plain = { dir: join(tmp, "plain"), project: `${prefix}-b-${id}` };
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
  ext.project,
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

/** SQL on the plain install's database, as its owner (the cluster's superuser). */
const plainSql = (sql: string) =>
  sh(
    "docker",
    [
      "compose",
      "--project-directory",
      plain.dir,
      "exec",
      "-T",
      "postgres",
      "psql",
      "-X",
      "-q",
      "-At",
      "-v",
      "ON_ERROR_STOP=1",
      "-U",
      "odeon_owner",
      "-d",
      "openodeon",
      "-f",
      "-",
    ],
    { input: sql },
  ).trim();

function odeon(dir: string, ...args: string[]) {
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

function initInstall(
  i: { dir: string; project: string },
  offset: number,
  env: string[],
  extra: string[] = [],
) {
  mkdirSync(i.dir);
  for (const f of ["docker-compose.yml", ".env.example"])
    copyFileSync(join(repo, "deploy", "compose", f), join(i.dir, f));
  const p = port + offset;
  const flags = [
    `COMPOSE_PROJECT_NAME=${i.project}`,
    "COMPOSE_PROFILES=",
    `ODEON_HTTP_PORT=${p}`,
    `ODEON_PG_HOST_PORT=${p + 1}`,
    `ODEON_SITE_HTTP_PORT=${p + 2}`,
    `ODEON_BASE_URL=http://127.0.0.1:${p}`,
    `ODEON_IMAGE=${image}`,
    `ODEON_SITE_IMAGE=${siteImage}`,
    ...env,
  ].flatMap((e) => ["--env", e]);
  return odeon(
    i.dir,
    "init",
    "--org-name",
    "External Fest",
    "--org-slug",
    "external-fest",
    "--owner-email",
    "owner@example.test",
    "--release-keys",
    join(repo, "deploy", "releases", "release-keys.json"),
    ...extra,
    ...flags,
  );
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

  sh("docker", ["build", "-q", "-f", "apps/server/Dockerfile", "-t", image, "."], { cwd: repo });
  sh("docker", ["build", "-q", "-f", "apps/site/Dockerfile", "-t", siteImage, "."], { cwd: repo });
}, 900_000);

afterAll(() => {
  for (const d of [ext.dir, plain.dir]) {
    spawnSync("docker", ["compose", "--project-directory", d, "down", "-v", "--remove-orphans"], {
      stdio: "ignore",
    });
  }
  spawnSync("docker", [...extCompose(), "down", "-v"], { stdio: "ignore" });
  spawnSync("docker", ["image", "rm", image, siteImage], { stdio: "ignore" });
  rmSync(tmp, { recursive: true, force: true });
});

describe("odeon with an external database", () => {
  it("init sets up the install on the external database and starts no postgres container", () => {
    const r = initInstall(
      ext,
      0,
      ["ODEON_PG_HOST=extdb", `ODEON_PG_OWNER_PASSWORD=${ownerPassword}`],
      ["--operator-email", "operator@example.test"],
    );
    expect(r.json.ok, JSON.stringify(r.json) + r.stderr).toBe(true);
    expect(r.json.operator).toEqual({ email: "operator@example.test" });
    expect(extSql("SELECT u.email FROM instance_admins a JOIN users u ON u.id = a.user_id")).toBe(
      "operator@example.test",
    );
    const services = sh("docker", [
      "compose",
      "--project-directory",
      ext.dir,
      "ps",
      "-a",
      "--format",
      "{{.Service}}",
    ])
      .trim()
      .split("\n");
    expect(services).toContain("server");
    expect(services).not.toContain("postgres");
    expect(services).not.toContain("pgclient");
    // The schema is the owner's, and the server's role was created by it.
    expect(extSql("SELECT tableowner FROM pg_tables WHERE tablename = 'events'")).toBe(
      "odeon_owner",
    );
    expect(extSql("SELECT rolname FROM pg_roles WHERE rolname = 'odeon_server'")).toBe(
      "odeon_server",
    );
    // init's audit entries are in a table that forces row-level security on the owner.
    expect(extSql(inOrg("SELECT action FROM audit_log ORDER BY action"))).toBe(
      ["member.create", "operator.admin_add", "organization.create"].join("\n"),
    );
  });

  it("doctor checks the external database", () => {
    const r = odeon(ext.dir, "doctor");
    const checks = r.json.checks as { name: string; status: string; detail: string }[];
    expect(
      checks.filter((c) => c.status === "fail"),
      JSON.stringify(checks),
    ).toEqual([]);
    const pg = checks.find((c) => c.name === "postgres")!;
    expect(pg.status).toBe("ok");
    expect(pg.detail).toContain("external Postgres 17 at extdb:5432");
    expect(pg.detail).toContain("subject to row-level security");
    expect(checks.find((c) => c.name === "disk.database")?.status).toBe("skip");
    expect(checks.find((c) => c.name === "jobs")?.status).toBe("ok");
    expect(checks.find((c) => c.name === "server")?.status).toBe("ok");
  });

  it("migrate --status and limits work as an owner subject to row-level security", () => {
    const s = odeon(ext.dir, "migrate", "--status");
    expect(s.json.ok, JSON.stringify(s.json)).toBe(true);
    expect(s.json.upToDate).toBe(true);
    const set = odeon(ext.dir, "limits", "set", "--org", "external-fest", "custom_domains", "3");
    expect(set.json.ok, JSON.stringify(set.json)).toBe(true);
    // organization_limits forces row-level security: the list reads it organization by organization.
    expect(set.json.overrides).toEqual([
      { organization: "external-fest", key: "custom_domains", value: 3 },
    ]);
  });

  it("admin, operator token and org work as an owner subject to row-level security", async () => {
    const add = odeon(ext.dir, "admin", "add", "second@example.test");
    expect(add.json.ok, JSON.stringify(add.json) + add.stderr).toBe(true);
    expect(add.json.admins.map((a: { email: string }) => a.email)).toEqual([
      "operator@example.test",
      "second@example.test",
    ]);
    expect(odeon(ext.dir, "admin", "remove", "second@example.test").json.admins).toHaveLength(1);

    const t = odeon(ext.dir, "operator", "token", "create", "--name", "console");
    expect(t.json.ok, JSON.stringify(t.json) + t.stderr).toBe(true);
    const info = await fetch(`http://127.0.0.1:${port}/v1/instance`, {
      headers: { authorization: `Bearer ${t.json.token}` },
    });
    expect(info.status).toBe(200);
    expect(await info.json()).toMatchObject({ organizations: 1 });
    expect(odeon(ext.dir, "operator", "token", "list").json.tokens).toHaveLength(1);
    // A limit the operator API writes as the server's role, which the owner lists organization by
    // organization.
    const orgId = extSql("SELECT id FROM organizations WHERE slug = 'external-fest'");
    const put = await fetch(`http://127.0.0.1:${port}/v1/instance/organizations/${orgId}/limits`, {
      method: "PUT",
      headers: { authorization: `Bearer ${t.json.token}`, "content-type": "application/json" },
      body: JSON.stringify({ storage_bytes: 53687091200 }),
    });
    expect(put.status).toBe(200);
    expect(((await put.json()) as { limits: Record<string, unknown> }).limits).toMatchObject({
      custom_domains: 3,
      storage_bytes: 53687091200,
    });
    expect(odeon(ext.dir, "limits", "list").json.overrides).toEqual([
      { organization: "external-fest", key: "custom_domains", value: 3 },
      { organization: "external-fest", key: "storage_bytes", value: 53687091200 },
    ]);

    // The organization service runs in the server image as the server's role.
    const c = odeon(
      ext.dir,
      "org",
      "create",
      "--name",
      "Second Fest",
      "--owner-email",
      "second-owner@example.test",
    );
    expect(c.json.ok, JSON.stringify(c.json) + c.stderr).toBe(true);
    expect(c.json.organization).toMatchObject({
      slug: "second-fest",
      owners: [{ email: "second-owner@example.test", state: "invited" }],
    });
    expect(odeon(ext.dir, "org", "list").json.items.map((o: { slug: string }) => o.slug)).toEqual([
      "external-fest",
      "second-fest",
    ]);
    expect(odeon(ext.dir, "org", "suspend", "external-fest").json.organization.status).toBe(
      "suspended",
    );
    expect(odeon(ext.dir, "org", "resume", "external-fest").json.organization.status).toBe(
      "active",
    );
    // Each organization's log has the operator's entries, which the owner reads only with
    // odeon.org_id set.
    expect(
      extSql(`BEGIN;
SELECT set_config('odeon.org_id', (SELECT id FROM organizations WHERE slug = 'second-fest'), true) \\g /dev/null
SELECT action FROM audit_log ORDER BY action;
COMMIT;`),
    ).toBe(["invitation.create", "organization.create"].join("\n"));
  });

  let extBackup = "";
  it("backup reads every row through temporary policies, which it drops again", () => {
    extSql(
      inOrg(`WITH ev AS (
  INSERT INTO events (org_id, slug, perpetual, default_locale, enabled_locales, schema_version)
  VALUES (current_setting('odeon.org_id'), 'ext-fest', false, 'en', '{en}', 1) RETURNING org_id, id)
INSERT INTO editions (org_id, event_id, time_zone, schema_version) SELECT org_id, id, 'UTC', 1 FROM ev`),
    );
    extSql(
      inOrg(`INSERT INTO job_runs (org_id, kind, key, status, done, cursor)
  VALUES (current_setting('odeon.org_id'), 'test.carried', 'k', 'running', 3, '{"next": 4}')`),
    );
    const b = odeon(ext.dir, "backup", "--out", join(tmp, "backups"));
    expect(b.json.ok, JSON.stringify(b.json) + b.stderr).toBe(true);
    extBackup = b.json.dir as string;
    expect(JSON.parse(readFileSync(join(extBackup, "backup.json"), "utf8")).database).toEqual({
      name: "openodeon",
      owner: "odeon_owner",
      postgresMajor: 17,
    });
    expect(extSql(BACKUP_POLICIES)).toBe("0");
  });

  it("restore --force recreates the external database as its owner and brings the rows back", () => {
    expect(odeon(ext.dir, "restore", extBackup).json.error?.code).toBe("database_not_empty");
    extSql(inOrg("DELETE FROM job_runs"));
    const r = odeon(ext.dir, "restore", extBackup, "--force");
    expect(r.json.ok, JSON.stringify(r.json) + r.stderr).toBe(true);
    expect(extSql(inOrg("SELECT slug FROM events"))).toBe("ext-fest");
    expect(
      extSql(
        inOrg("SELECT status, done, cursor->>'next' FROM job_runs WHERE kind = 'test.carried'"),
      ),
    ).toBe("running|3|4");
    expect(extSql(inOrg("SELECT action FROM audit_log ORDER BY action"))).toBe(
      [
        "member.create",
        "operator.admin_add",
        "operator.admin_add",
        "operator.admin_remove",
        "operator.backup",
        "operator.limits_set",
        "operator.limits_set",
        "operator.restore",
        "operator.token_create",
        "organization.create",
        "organization.resume",
        "organization.suspend",
      ].join("\n"),
    );
    expect(extSql(BACKUP_POLICIES)).toBe("0");
    expect(extSql("SELECT relforcerowsecurity FROM pg_class WHERE relname = 'events'")).toBe("t");
    expect(odeon(ext.dir, "doctor").code).toBe(0);
  });

  // Each install has its own secrets key, so each restore of the other's backup says so.
  let plainBackup = "";
  it("the external backup restores into a plain Compose install", () => {
    const r = initInstall(plain, 10, []);
    expect(r.json.ok, JSON.stringify(r.json) + r.stderr).toBe(true);
    const res = odeon(plain.dir, "restore", extBackup, "--force", "--other-secrets-key");
    expect(res.json.ok, JSON.stringify(res.json) + res.stderr).toBe(true);
    expect(plainSql("SELECT slug FROM events")).toBe("ext-fest");
    expect(plainSql("SELECT count(*) FROM job_runs WHERE kind = 'test.carried'")).toBe("1");
    expect(plainSql(BACKUP_POLICIES)).toBe("0");
    expect(odeon(plain.dir, "doctor").code).toBe(0);

    plainSql(inOrg("UPDATE events SET slug = 'plain-fest'"));
    const b = odeon(plain.dir, "backup", "--out", join(tmp, "backups"));
    expect(b.json.ok, JSON.stringify(b.json)).toBe(true);
    plainBackup = b.json.dir as string;
  });

  it("a plain Compose install's backup restores into the external database", () => {
    const r = odeon(ext.dir, "restore", plainBackup, "--force", "--other-secrets-key");
    expect(r.json.ok, JSON.stringify(r.json) + r.stderr).toBe(true);
    expect(extSql(inOrg("SELECT slug FROM events"))).toBe("plain-fest");
    expect(extSql(BACKUP_POLICIES)).toBe("0");
    expect(extSql("SELECT tableowner FROM pg_tables WHERE tablename = 'events'")).toBe(
      "odeon_owner",
    );
    expect(odeon(ext.dir, "doctor").code).toBe(0);
  });

  let archive = "";
  let movingId = "";
  const inMoving = (sql: string) => `BEGIN;
SELECT set_config('odeon.org_id', '${movingId}', true) \\g /dev/null
${sql};
COMMIT;`;
  it("org export writes one organization's archive as the server's role", () => {
    const c = odeon(
      ext.dir,
      "org",
      "create",
      "--name",
      "Moving Fest",
      "--owner-email",
      "mover@example.test",
    );
    expect(c.json.ok, JSON.stringify(c.json) + c.stderr).toBe(true);
    movingId = c.json.organization.id;
    extSql(
      inMoving(`INSERT INTO events (org_id, slug, perpetual, default_locale, enabled_locales, schema_version)
  VALUES ('${movingId}', 'moving-event', false, 'en', '{en}', 1);
INSERT INTO files (org_id, key, content_type, size, sha256)
  VALUES ('${movingId}', '${movingId}/note.txt', 'text/plain', 4, '${"0".repeat(64)}')`),
    );
    sh("docker", [
      "compose",
      "--project-directory",
      ext.dir,
      "exec",
      "-T",
      "server",
      "sh",
      "-c",
      `mkdir -p /data/files/${movingId} && printf note > /data/files/${movingId}/note.txt`,
    ]);
    const out = join(tmp, "exports");
    mkdirSync(out, { recursive: true });
    const e = odeon(ext.dir, "org", "export", "moving-fest", "--out", out);
    expect(e.json.ok, JSON.stringify(e.json) + e.stderr).toBe(true);
    archive = e.json.path;
    const listing = sh("tar", ["-tf", archive]).split("\n");
    expect(listing).toContain(`files/${movingId}/note.txt`);
    // Nothing of the install's other organizations.
    const otherId = extSql("SELECT id FROM organizations WHERE slug = 'external-fest'");
    expect(readFileSync(archive, "latin1")).not.toContain(otherId);
  });

  it("org import takes it into the plain install", () => {
    // The archive is its operator's alone; the server image reads it as another user.
    chmodSync(archive, 0o644);
    const r = odeon(plain.dir, "org", "import", archive);
    expect(r.json.ok, JSON.stringify(r.json) + r.stderr).toBe(true);
    expect(plainSql(`SELECT slug FROM events WHERE org_id = '${movingId}'`)).toBe("moving-event");
    expect(
      sh("docker", [
        "compose",
        "--project-directory",
        plain.dir,
        "exec",
        "-T",
        "server",
        "cat",
        `/data/files/${movingId}/note.txt`,
      ]),
    ).toBe("note");
  });

  it("org delete removes it from the external install through row-level security", async () => {
    const exportId = extSql(
      `SELECT id FROM organization_exports WHERE organization_id = '${movingId}' AND status = 'done'`,
    );
    const d = odeon(
      ext.dir,
      "org",
      "delete",
      "moving-fest",
      "--export",
      exportId,
      "--confirm",
      "moving-fest",
    );
    expect(d.json.ok, JSON.stringify(d.json) + d.stderr).toBe(true);
    const until = Date.now() + 120_000;
    let rec = odeon(ext.dir, "org", "deletion", "moving-fest").json;
    while (rec.status !== "done" && Date.now() < until) {
      await new Promise((r) => setTimeout(r, 1000));
      rec = odeon(ext.dir, "org", "deletion", "moving-fest").json;
    }
    expect(rec.status, JSON.stringify(rec)).toBe("done");
    expect(extSql(inMoving("SELECT count(*) FROM events"))).toBe("0");
    expect(extSql(inMoving("SELECT count(*) FROM audit_log"))).toBe("0");
    expect(extSql(`SELECT count(*) FROM organizations WHERE id = '${movingId}'`)).toBe("0");
    expect(extSql(inOrg("SELECT count(*) FROM events"))).not.toBe("0");
  });

  it("org import brings it back into the external install as its owner", () => {
    const r = odeon(ext.dir, "org", "import", archive);
    expect(r.json.ok, JSON.stringify(r.json) + r.stderr).toBe(true);
    expect(extSql(inMoving("SELECT slug FROM events"))).toBe("moving-event");
    expect(
      sh("docker", [
        "compose",
        "--project-directory",
        ext.dir,
        "exec",
        "-T",
        "server",
        "cat",
        `/data/files/${movingId}/note.txt`,
      ]),
    ).toBe("note");
  });
});
