// A real Compose install, driven through the odeon CLI: init, doctor, backup, wipe, restore, then
// upgrades. Needs Docker and cosign. Run with: pnpm --filter @openodeon/cli test:compose
//
// Releases are simulated locally: the "0.1.0" images are built from this checkout, "0.2.0" adds one
// migration on top, "0.3.0" adds a migration that fails. Each release has its own site image, a
// relabelled copy of the checkout's, so the upgrade's swap of the site shows. Their manifests pin local image ids and
// are signed with a throwaway cosign key into offline bundles (scripts/release/sign.sh); the key
// says its signatures are not in the transparency log, so they verify without --offline.
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const repo = join(import.meta.dirname, "..", "..", "..", "..");
const cli = join(repo, "deploy", "cli", "src", "main.ts");
const tmp = mkdtempSync(join(tmpdir(), "odeon-cli-it-"));
const dir = join(tmp, "install");
const releases = join(tmp, "releases");
// The release source's keyring, which `odeon init` pins into the install (dir/../releases).
const keyring = join(releases, "release-keys.json");
// ODEON_IT_PREFIX names the project when several installs share one Docker (worktrees).
const project = `${process.env.ODEON_IT_PREFIX ?? "odeon-cli-it"}-${Math.random().toString(36).slice(2, 8)}`;
const httpPort = 41000 + Math.floor(Math.random() * 8000);
const base = `http://127.0.0.1:${httpPort}`;
const tag = (n: string) => `${project}/server:${n}`;
const images = { a: "", b: "", c: "", siteA: "", siteB: "", siteC: "" };

function sh(
  cmd: string,
  args: string[],
  o: { cwd?: string; input?: string; env?: Record<string, string> } = {},
): string {
  return execFileSync(cmd, args, {
    cwd: o.cwd,
    input: o.input,
    env: { ...process.env, ...o.env },
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["pipe", "pipe", "pipe"],
  });
}

const compose = (...args: string[]) =>
  sh("docker", ["compose", "--project-directory", dir, ...args]);
const psql = (sql: string) =>
  compose(
    "exec",
    "-T",
    "postgres",
    "psql",
    "-U",
    "odeon_owner",
    "-d",
    "openodeon",
    "-At",
    "-c",
    sql,
  ).trim();

interface OdeonResult {
  code: number;
  json: { ok: boolean; error?: { code: string; message: string }; [k: string]: unknown };
}

function odeon(...args: string[]): OdeonResult {
  const r = spawnSync("node", [cli, ...args, "--dir", dir, "--json"], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  let json: OdeonResult["json"];
  try {
    json = JSON.parse(r.stdout);
  } catch {
    throw new Error(
      `odeon ${args.join(" ")}: no JSON output (exit ${r.status})\n${r.stdout}\n${r.stderr}`,
    );
  }
  return { code: r.status ?? 1, json };
}

const releaseFlags = ["--releases", releases];

/** Builds a test image FROM the 0.1.0 image with extra migration files. */
function buildWithMigrations(name: string, files: Record<string, string>): string {
  const ctx = join(tmp, `image-${name}`);
  mkdirSync(ctx);
  for (const [f, sql] of Object.entries(files)) writeFileSync(join(ctx, f), sql);
  writeFileSync(
    join(ctx, "Dockerfile"),
    `FROM ${tag("a")}\nLABEL org.opencontainers.image.version=${name}\nCOPY ${Object.keys(files).join(" ")} /app/packages/db/migrations/\n`,
  );
  sh("docker", ["build", "-q", "-t", tag(name), ctx]);
  return sh("docker", ["image", "inspect", "--format", "{{.Id}}", tag(name)]).trim();
}

/** A site image for a release: the checkout's, relabelled, so each release has its own id. */
function siteImage(name: string): string {
  const ctx = join(tmp, `site-${name}`);
  mkdirSync(ctx);
  writeFileSync(
    join(ctx, "Dockerfile"),
    `FROM ${tag("site")}\nLABEL org.opencontainers.image.version=${name}\n`,
  );
  sh("docker", ["build", "-q", "-t", tag(`site-${name}`), ctx]);
  return sh("docker", ["image", "inspect", "--format", "{{.Id}}", tag(`site-${name}`)]).trim();
}

/** Writes and signs releases/<version>/manifest.json. */
function release(
  version: string,
  image: string,
  site: string,
  head: number,
  minPreviousVersion: string | null,
): string {
  const d = join(releases, version);
  mkdirSync(d, { recursive: true });
  const file = join(d, "manifest.json");
  const manifest = {
    manifestVersion: 1,
    version,
    channel: "stable",
    releasedAt: new Date().toISOString(),
    images: { server: image, site },
    migrations: { head },
    minPreviousVersion,
    protocols: { served: [1] },
    lts: false,
    upgradeNote: `docs/upgrades/${version}.md`,
  };
  writeFileSync(file, JSON.stringify(manifest, null, 2) + "\n");
  // The release pipeline's signer: an offline cosign bundle next to the manifest.
  sh(
    "sh",
    [
      join(repo, "scripts", "release", "sign.sh"),
      "--key",
      join(tmp, "cosign.key"),
      "--keyring",
      keyring,
      file,
    ],
    { env: { COSIGN_PASSWORD: "" } },
  );
  return file;
}

const imageOf = (service: string) =>
  sh("docker", ["inspect", "--format", "{{.Image}}", compose("ps", "-q", service).trim()]).trim();
const serverImage = () => imageOf("server");

async function api(
  path: string,
  init: RequestInit & { cookie?: string; json?: unknown } = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("origin", base);
  if (init.cookie) headers.set("cookie", init.cookie);
  let body = init.body;
  if (init.json !== undefined) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(init.json);
  }
  try {
    return await fetch(base + path, { ...init, headers, body });
  } catch {
    // A keep-alive socket to a container that restore or upgrade replaced: retry once on a new one.
    return fetch(base + path, { ...init, headers, body });
  }
}

const cookieOf = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");

let cookie = "";
let fileId = "";
const fileBody = `kept across backup and restore ${Date.now()}`;

beforeAll(() => {
  mkdirSync(dir);
  copyFileSync(
    join(repo, "deploy", "compose", "docker-compose.yml"),
    join(dir, "docker-compose.yml"),
  );
  copyFileSync(join(repo, "deploy", "compose", ".env.example"), join(dir, ".env.example"));
  mkdirSync(releases);
  sh("cosign", ["generate-key-pair"], { cwd: tmp, env: { COSIGN_PASSWORD: "" } });
  writeFileSync(
    keyring,
    JSON.stringify({
      keyringVersion: 1,
      keys: [
        {
          id: "test-1",
          publicKey: readFileSync(join(tmp, "cosign.pub"), "utf8"),
          validFrom: "2026-01-01T00:00:00Z",
          validUntil: null,
          transparencyLog: false,
          development: false,
        },
      ],
    }),
  );

  sh("docker", ["build", "-q", "-f", "apps/server/Dockerfile", "-t", tag("a"), "."], { cwd: repo });
  images.a = sh("docker", ["image", "inspect", "--format", "{{.Id}}", tag("a")]).trim();
  // The site service needs an image too; without one Compose would try to build it from the
  // temporary project directory, which has no source tree.
  sh("docker", ["build", "-q", "-f", "apps/site/Dockerfile", "-t", tag("site"), "."], {
    cwd: repo,
  });
  images.siteA = siteImage("a");
  images.siteB = siteImage("b");
  images.siteC = siteImage("c");
  images.b = buildWithMigrations("b", {
    "9001_upgrade_probe.sql": "CREATE TABLE upgrade_probe (id int PRIMARY KEY);\n",
  });
  images.c = buildWithMigrations("c", {
    "9001_upgrade_probe.sql": "CREATE TABLE upgrade_probe (id int PRIMARY KEY);\n",
    "9002_half_applied.sql": "CREATE TABLE half_applied (id int);\n",
    "9003_boom.sql": "SELECT 1 / 0;\n",
  });
  const head = Math.max(
    ...sh("ls", [join(repo, "packages", "db", "migrations")])
      .split("\n")
      .filter((f) => f.endsWith(".sql"))
      .map((f) => Number(f.slice(0, 4))),
  );
  release("0.1.0", images.a, images.siteA, head, null);
  release("0.2.0", images.b, images.siteB, 9001, "0.1.0");
}, 900_000);

afterAll(() => {
  spawnSync("docker", ["compose", "--project-directory", dir, "down", "-v", "--remove-orphans"], {
    stdio: "ignore",
  });
  const sites = ["site", "site-a", "site-b", "site-c"].map(tag);
  spawnSync("docker", ["image", "rm", tag("a"), tag("b"), tag("c"), ...sites], {
    stdio: "ignore",
  });
  rmSync(tmp, { recursive: true, force: true });
});

describe("odeon on a Compose install", () => {
  it("init writes .env, starts the install and creates the first organization", () => {
    const r = odeon(
      "init",
      "--org-name",
      "Integration Fest",
      "--org-slug",
      "integration-fest",
      "--owner-email",
      "owner@example.test",
      "--env",
      `COMPOSE_PROJECT_NAME=${project}`,
      "--env",
      `ODEON_HTTP_PORT=${httpPort}`,
      "--env",
      `ODEON_PG_HOST_PORT=${httpPort + 1}`,
      "--env",
      `ODEON_BASE_URL=${base}`,
      "--env",
      `ODEON_IMAGE=${images.a}`,
      "--env",
      `ODEON_SITE_IMAGE=${images.siteA}`,
      // No Caddy here: test/compose/caddy.test.ts runs the profile.
      "--env",
      "COMPOSE_PROFILES=",
      "--env",
      `ODEON_SITE_HTTP_PORT=${httpPort + 2}`,
      "--env",
      "ODEON_RELEASE=0.1.0",
    );
    expect(r.json.ok, JSON.stringify(r.json)).toBe(true);
    expect(r.json.organization).toMatchObject({ slug: "integration-fest" });
    expect(psql("SELECT u.email FROM instance_admins a JOIN users u ON u.id = a.user_id")).toBe(
      "owner@example.test",
    );
    expect(odeon("init", "--org-name", "x", "--owner-email", "a@b.test").json.error?.code).toBe(
      "env_exists",
    );
  });

  it("the owner signs in, may create organizations, and uploads a file", async () => {
    await api("/api/auth/email-otp/send-verification-otp", {
      method: "POST",
      json: { email: "owner@example.test", type: "sign-in" },
    });
    const otp = /"otp":"(\d{6})"/.exec(
      compose("logs", "server")
        .split("\n")
        .findLast((l) => l.includes("auth.otp"))!,
    )![1];
    const res = await api("/api/auth/sign-in/email-otp", {
      method: "POST",
      json: { email: "owner@example.test", otp },
    });
    expect(res.status).toBe(200);
    cookie = cookieOf(res);
    const active = await api("/api/auth/organization/set-active", {
      method: "POST",
      cookie,
      json: { organizationSlug: "integration-fest" },
    });
    expect(active.status).toBe(200);
    const up = await api("/v1/files", {
      method: "POST",
      cookie,
      body: fileBody,
      headers: { "content-type": "text/plain" },
    });
    expect(up.status).toBe(201);
    fileId = ((await up.json()) as { id: string }).id;
  });

  it("serves the admin at /admin, and the owner signs in through it", async () => {
    const page = await api("/admin/");
    expect(page.status).toBe(200);
    expect(page.headers.get("cache-control")).toBe("no-cache");
    expect(page.headers.get("content-security-policy")).toContain("script-src 'self'");
    const html = await page.text();
    expect(html).toContain('<div id="root"></div>');
    const asset = /\/admin\/assets\/[^"]+\.js/.exec(html)![0];
    const js = await api(asset, { headers: { "accept-encoding": "br, gzip" } });
    expect(js.status).toBe(200);
    expect(js.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    // A deep link gets the app, which routes it.
    expect((await api("/admin/o/integration-fest/members")).headers.get("content-type")).toContain(
      "text/html",
    );

    // The admin's own smoke test in a real browser: loads /admin, signs in with the logged code.
    const r = spawnSync(
      "pnpm",
      ["--filter", "@openodeon/admin", "exec", "playwright", "test", "e2e/smoke.spec.ts"],
      {
        cwd: repo,
        encoding: "utf8",
        env: {
          ...process.env,
          ADMIN_E2E_BASE_URL: base,
          ADMIN_E2E_EMAIL: "owner@example.test",
          ADMIN_E2E_LOGS_CMD: `docker compose --project-directory '${dir}' logs server`,
        },
      },
    );
    expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(0);
  });

  it("doctor passes", () => {
    const r = odeon("doctor", ...releaseFlags);
    expect(r.code, JSON.stringify(r.json)).toBe(0);
    const checks = r.json.checks as { name: string; status: string }[];
    expect(checks.filter((c) => c.status === "fail")).toEqual([]);
    expect(checks.find((c) => c.name === "release")?.status).toBe("ok");
    expect(checks.find((c) => c.name === "jobs")?.status).toBe("ok");
  });

  it("the server runs the job worker in-process, as its own role", () => {
    expect(compose("logs", "server")).toContain('"event":"jobs.worker_started"');
    expect(psql("SELECT max(id) > 0 FROM graphile_worker.migrations")).toBe("t");
  });

  let backupDir = "";
  let editionId = "";
  /** Sessions the feed serves now; a write shows once older transactions have ended. */
  async function feedCount(want: number): Promise<number> {
    let n = -1;
    for (let i = 0; i < 100 && n !== want; i++) {
      if (i) await new Promise((r) => setTimeout(r, 100));
      const res = await api(`/v1/feeds/sessions?edition=${editionId}&limit=1000`);
      n = ((await res.json()) as { upserts: unknown[] }).upserts.length;
    }
    return n;
  }

  it("backup, wipe, restore: the organization and the file survive", async () => {
    // Use up transaction ids, so the sessions below are written far ahead of what a fresh cluster
    // reaches by the end of the restore.
    psql(
      "DO $$ BEGIN FOR i IN 1..30000 LOOP PERFORM pg_current_xact_id(); COMMIT; END LOOP; END $$",
    );
    editionId = psql(`
      WITH o AS (SELECT id FROM organizations WHERE slug = 'integration-fest'),
      ev AS (
        INSERT INTO events (org_id, slug, perpetual, default_locale, enabled_locales, schema_version)
        SELECT id, 'restore-fest', false, 'en', '{en}', 1 FROM o RETURNING org_id, id),
      ed AS (
        INSERT INTO editions (org_id, event_id, time_zone, schema_version)
        SELECT org_id, id, 'UTC', 1 FROM ev RETURNING org_id, event_id, id),
      s AS (
        INSERT INTO sessions (org_id, event_id, edition_id, label, starts_at, ends_at,
          position, status, schema_version)
        SELECT ed.org_id, ed.event_id, ed.id, jsonb_build_object('en', 'Talk ' || g),
          '2027-07-10T08:00:00Z', '2027-07-10T09:00:00Z', g, 'published', 1
        FROM ed, generate_series(1, 5) g RETURNING edition_id)
      SELECT DISTINCT edition_id FROM s`);
    expect(await feedCount(5)).toBe(5);

    // Job state: a queued job (for a task this server does not run, so it stays queued) locked by
    // a worker of this install, and a job run with its cursor.
    psql(`SELECT graphile_worker.add_job('test.carried', '{"n": 1}'::json, job_key => 'carried')`);
    psql(
      "UPDATE graphile_worker._private_jobs SET locked_at = now(), locked_by = 'old-worker' WHERE key = 'carried'",
    );
    psql(`INSERT INTO job_runs (org_id, kind, key, status, done, cursor)
      SELECT id, 'test.carried', 'k', 'running', 3, '{"next": 4}' FROM organizations`);

    const b = odeon("backup");
    expect(b.json.ok, JSON.stringify(b.json)).toBe(true);
    backupDir = b.json.dir as string;
    expect(JSON.parse(readFileSync(join(backupDir, "backup.json"), "utf8"))).toMatchObject({
      backupVersion: 1,
      release: "0.1.0",
    });

    expect(odeon("restore", backupDir).json.error?.code).toBe("database_not_empty");

    compose("down", "-v");
    const r = odeon("restore", backupDir);
    expect(r.json.ok, JSON.stringify(r.json)).toBe(true);
    expect(r.json.objects).toBe(1);
    expect(odeon("doctor", ...releaseFlags).code).toBe(0);
    expect(psql("SELECT slug FROM organizations")).toBe("integration-fest");
    // Job state came back, and the restore released the lock of the old install's worker.
    expect(psql("SELECT task_identifier, locked_by IS NULL FROM graphile_worker.jobs")).toBe(
      "test.carried|t",
    );
    // The server also starts its data migrations (other kinds); the carried run is this one.
    expect(
      psql("SELECT status, done, cursor->>'next' FROM job_runs WHERE kind = 'test.carried'"),
    ).toBe("running|3|4");
    const res = await api(`/v1/files/${fileId}`, { cookie });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(fileBody);
    // The restored rows carry the old cluster's transaction ids; the rebase makes them servable.
    expect(
      Number(psql("SELECT value FROM instance_settings WHERE key = 'feed.epoch'")),
    ).toBeGreaterThan(0);
    expect(await feedCount(5)).toBe(5);
  });

  it("restore refuses a damaged backup", () => {
    const copy = join(tmp, "damaged");
    sh("cp", ["-R", backupDir, copy]);
    writeFileSync(join(copy, "objects.json"), "{}");
    expect(odeon("restore", copy, "--force").json.error?.code).toBe("bad_backup");
  });

  it("upgrade refuses a manifest whose signature does not verify", () => {
    const file = join(releases, "0.2.0", "manifest.json");
    const good = readFileSync(file, "utf8");
    writeFileSync(file, good.replace('"lts": false', '"lts": true'));
    const r = odeon("upgrade", ...releaseFlags);
    writeFileSync(file, good);
    expect(r.json.error?.code).toBe("bad_signature");
    expect(serverImage()).toBe(images.a);
  });

  it("upgrade 0.1.0 -> 0.2.0 runs the new image and its migration", () => {
    const r = odeon("upgrade", ...releaseFlags);
    expect(r.json.ok, JSON.stringify(r.json)).toBe(true);
    expect(r.json.path).toEqual(["0.2.0"]);
    expect(serverImage()).toBe(images.b);
    // The site goes after the server, on its own image.
    expect(imageOf("site")).toBe(images.siteB);
    expect(r.json.steps).toMatchObject([{ version: "0.2.0", siteImage: images.siteB }]);
    const env = readFileSync(join(dir, ".env"), "utf8");
    expect(env).toContain(`ODEON_IMAGE=${images.b}`);
    expect(env).toContain(`ODEON_SITE_IMAGE=${images.siteB}`);
    expect(env).toContain("ODEON_RELEASE=0.2.0");
    expect(psql("SELECT max(version) FROM odeon_migrations")).toBe("9001");
    expect(odeon("doctor", ...releaseFlags).code).toBe(0);
  });

  it("a failed migration leaves the database and the previous release running", async () => {
    release("0.3.0", images.c, images.siteC, 9003, "0.1.0");
    const r = odeon("upgrade", ...releaseFlags);
    expect(r.json.error?.code, JSON.stringify(r.json)).toBe("migration_failed");
    expect(r.json.error?.message).toContain(
      "migration 9003_boom of 0.3.0 failed and was rolled back",
    );
    expect(r.json.error?.message).toContain("9002_half_applied of 0.3.0 stay applied");
    expect(r.json.error?.message).toContain("9003_boom.sql: division by zero");
    // The backup taken for the step, and the command that restores it by hand.
    const { details } = r.json.error as unknown as {
      details: { failed: string; applied: string[]; backup: string; restore: string };
    };
    expect(details).toMatchObject({
      failed: "9003_boom",
      applied: ["9002_half_applied"],
      firstPending: "9003_boom",
    });
    const { backup, restore } = details;
    expect(readFileSync(join(backup, "database.dump")).length).toBeGreaterThan(0);
    expect(r.json.error?.message).toContain(restore);
    expect(restore).toBe(`odeon restore ${backup} --force --dir ${dir}`);
    expect(serverImage()).toBe(images.b);
    expect(imageOf("site")).toBe(images.siteB);
    expect(readFileSync(join(dir, ".env"), "utf8")).toContain("ODEON_RELEASE=0.2.0");
    // 9002 committed before 9003 failed and stays; 9003 left nothing behind.
    expect(
      psql("SELECT to_regclass('half_applied') IS NOT NULL, max(version) FROM odeon_migrations"),
    ).toBe("t|9002");
    const res = await api(`/v1/files/${fileId}`, { cookie });
    expect(await res.text()).toBe(fileBody);
  });

  it("a site that does not become healthy puts the previous server and site back", () => {
    // The 0.2.0 server again, with a site whose health check always fails.
    const ctx = join(tmp, "site-broken");
    mkdirSync(ctx);
    writeFileSync(
      join(ctx, "Dockerfile"),
      `FROM ${tag("site")}\nHEALTHCHECK --interval=1s --timeout=1s --retries=1 CMD ["node", "-e", "process.exit(1)"]\n`,
    );
    sh("docker", ["build", "-q", "-t", tag("site-broken"), ctx]);
    const broken = sh("docker", ["image", "inspect", "--format", "{{.Id}}", tag("site-broken")]);
    release("0.3.0", images.b, broken.trim(), 9001, "0.1.0");
    const r = odeon("upgrade", ...releaseFlags);
    expect(r.json.error?.code, JSON.stringify(r.json)).toBe("start_failed");
    expect(serverImage()).toBe(images.b);
    expect(imageOf("site")).toBe(images.siteB);
    const env = readFileSync(join(dir, ".env"), "utf8");
    expect(env).toContain("ODEON_RELEASE=0.2.0");
    expect(env).toContain(`ODEON_SITE_IMAGE=${images.siteB}`);
    spawnSync("docker", ["image", "rm", tag("site-broken")], { stdio: "ignore" });
  });
});
