// A real Compose install, driven through the odeon CLI, one install for the whole file: init,
// sign-in through the admin, backup, wipe, restore, an upgrade, then an upgrade whose migration
// fails. Needs Docker and cosign. Run with: pnpm --filter @openodeon/cli test:compose -- install
//
// Releases are simulated locally: the "0.1.0" image is built from this checkout, "0.2.0" adds one
// migration on top, "0.3.0" adds a migration that fails. Their manifests pin local image ids and
// are signed with a throwaway cosign key into offline bundles (scripts/release/sign.sh); the key
// says its signatures are not in the transparency log, so they verify without --offline.
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkoutImage } from "./images.ts";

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
const images = { a: "", b: "", c: "", site: "" };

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
  return imageId(tag(name));
}

/** Writes and signs releases/<version>/manifest.json. */
function release(version: string, image: string, head: number, minPreviousVersion: string | null) {
  const d = join(releases, version);
  mkdirSync(d, { recursive: true });
  const file = join(d, "manifest.json");
  const manifest = {
    manifestVersion: 1,
    version,
    channel: "stable",
    releasedAt: new Date().toISOString(),
    images: { server: image, site: images.site },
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
}

const imageId = (name: string) =>
  sh("docker", ["image", "inspect", "--format", "{{.Id}}", name]).trim();
const serverImage = () =>
  sh("docker", ["inspect", "--format", "{{.Image}}", compose("ps", "-q", "server").trim()]).trim();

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

  checkoutImage("server", tag("a"));
  images.a = imageId(tag("a"));
  // The site service needs an image too; without one Compose would try to build it from the
  // temporary project directory, which has no source tree.
  checkoutImage("site", tag("site"));
  images.site = imageId(tag("site"));
  images.b = buildWithMigrations("b", {
    "9001_upgrade_probe.sql": "CREATE TABLE upgrade_probe (id int PRIMARY KEY);\n",
  });
  images.c = buildWithMigrations("c", {
    "9001_upgrade_probe.sql": "CREATE TABLE upgrade_probe (id int PRIMARY KEY);\n",
    "9002_half_applied.sql": "CREATE TABLE half_applied (id int);\n",
    "9003_boom.sql": "SELECT 1 / 0;\n",
  });
  const head = Math.max(
    ...readdirSync(join(repo, "packages", "db", "migrations"))
      .filter((f) => f.endsWith(".sql"))
      .map((f) => Number(f.slice(0, 4))),
  );
  release("0.1.0", images.a, head, null);
  release("0.2.0", images.b, 9001, "0.1.0");
}, 900_000);

afterAll(() => {
  spawnSync("docker", ["compose", "--project-directory", dir, "down", "-v", "--remove-orphans"], {
    stdio: "ignore",
  });
  spawnSync("docker", ["image", "rm", ...["a", "b", "c", "site"].map(tag)], { stdio: "ignore" });
  rmSync(tmp, { recursive: true, force: true });
});

describe("odeon on a Compose install", () => {
  it("init writes .env once, starts a healthy install and creates the first organization", () => {
    const init = (...env: string[]) =>
      odeon(
        "init",
        "--org-name",
        "Integration Fest",
        "--org-slug",
        "integration-fest",
        "--owner-email",
        "owner@example.test",
        ...env.flatMap((e) => ["--env", e]),
      );
    const r = init(
      `COMPOSE_PROJECT_NAME=${project}`,
      `ODEON_HTTP_PORT=${httpPort}`,
      `ODEON_PG_HOST_PORT=${httpPort + 1}`,
      `ODEON_SITE_HTTP_PORT=${httpPort + 2}`,
      `ODEON_BASE_URL=${base}`,
      `ODEON_IMAGE=${images.a}`,
      `ODEON_SITE_IMAGE=${images.site}`,
      "COMPOSE_PROFILES=",
      "ODEON_RELEASE=0.1.0",
    );
    expect(r.json.ok, JSON.stringify(r.json)).toBe(true);
    expect(r.json.organization).toMatchObject({ slug: "integration-fest" });
    expect(psql("SELECT u.email FROM instance_admins a JOIN users u ON u.id = a.user_id")).toBe(
      "owner@example.test",
    );
    const doctor = odeon("doctor", ...releaseFlags);
    const checks = doctor.json.checks as { name: string; status: string }[];
    expect(checks.filter((c) => c.status === "fail")).toEqual([]);
    expect(doctor.code).toBe(0);
    // A second init would write new secrets over the ones the database was set up with.
    const env = readFileSync(join(dir, ".env"), "utf8");
    expect(init().json.error?.code).toBe("env_exists");
    expect(readFileSync(join(dir, ".env"), "utf8")).toBe(env);
  });

  it("the owner signs in through the admin, and uploads a file", async () => {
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

  it("backup, wipe, restore: the organization, its rows and the file come back", async () => {
    // Use up transaction ids, so the sessions below are written far ahead of what a fresh cluster
    // reaches by the end of the restore.
    psql(
      "DO $$ BEGIN FOR i IN 1..30000 LOOP PERFORM pg_current_xact_id(); COMMIT; END LOOP; END $$",
    );
    const editionId = psql(`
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
    /** Sessions the feed serves now; a write shows once older transactions have ended. */
    const feedCount = async () => {
      let n = -1;
      for (let i = 0; i < 100 && n !== 5; i++) {
        if (i) await new Promise((r) => setTimeout(r, 100));
        const res = await api(`/v1/feeds/sessions?edition=${editionId}&limit=1000`);
        n = ((await res.json()) as { upserts: unknown[] }).upserts.length;
      }
      return n;
    };
    expect(await feedCount()).toBe(5);

    const b = odeon("backup");
    expect(b.json.ok, JSON.stringify(b.json)).toBe(true);
    const backupDir = b.json.dir as string;
    // A restore over an install that holds data needs --force.
    expect(odeon("restore", backupDir).json.error?.code).toBe("database_not_empty");

    compose("down", "-v");
    const r = odeon("restore", backupDir);
    expect(r.json.ok, JSON.stringify(r.json)).toBe(true);
    expect(r.json.objects).toBe(1);
    expect(odeon("doctor", ...releaseFlags).code).toBe(0);
    expect(psql("SELECT slug FROM organizations")).toBe("integration-fest");
    const res = await api(`/v1/files/${fileId}`, { cookie });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(fileBody);
    // The restored rows carry the old cluster's transaction ids; the restore makes them servable.
    expect(await feedCount()).toBe(5);
  });

  it("upgrade refuses a tampered manifest, then 0.1.0 -> 0.2.0 runs the new image and its migration", () => {
    const file = join(releases, "0.2.0", "manifest.json");
    const good = readFileSync(file, "utf8");
    writeFileSync(file, good.replace('"lts": false', '"lts": true'));
    const refused = odeon("upgrade", ...releaseFlags);
    writeFileSync(file, good);
    expect(refused.json.error?.code).toBe("bad_signature");
    expect(serverImage()).toBe(images.a);

    const r = odeon("upgrade", ...releaseFlags);
    expect(r.json.ok, JSON.stringify(r.json)).toBe(true);
    expect(r.json.path).toEqual(["0.2.0"]);
    expect(serverImage()).toBe(images.b);
    const env = readFileSync(join(dir, ".env"), "utf8");
    expect(env).toContain(`ODEON_IMAGE=${images.b}`);
    expect(env).toContain("ODEON_RELEASE=0.2.0");
    expect(psql("SELECT max(version) FROM odeon_migrations")).toBe("9001");
    expect(odeon("doctor", ...releaseFlags).code).toBe(0);
  });

  it("a failed migration leaves the database and the previous release running", async () => {
    release("0.3.0", images.c, 9003, "0.1.0");
    const r = odeon("upgrade", ...releaseFlags);
    expect(r.json.error?.code, JSON.stringify(r.json)).toBe("migration_failed");
    // The backup taken for the step, and the command that restores it by hand.
    const { details } = r.json.error as unknown as {
      details: { failed: string; applied: string[]; backup: string; restore: string };
    };
    expect(details).toMatchObject({ failed: "9003_boom", applied: ["9002_half_applied"] });
    expect(readFileSync(join(details.backup, "database.dump")).length).toBeGreaterThan(0);
    expect(details.restore).toBe(`odeon restore ${details.backup} --force --dir ${dir}`);
    expect(serverImage()).toBe(images.b);
    expect(readFileSync(join(dir, ".env"), "utf8")).toContain("ODEON_RELEASE=0.2.0");
    // 9002 committed before 9003 failed and stays; 9003 left nothing behind.
    expect(
      psql("SELECT to_regclass('half_applied') IS NOT NULL, max(version) FROM odeon_migrations"),
    ).toBe("t|9002");
    const res = await api(`/v1/files/${fileId}`, { cookie });
    expect(await res.text()).toBe(fileBody);
  });
});
