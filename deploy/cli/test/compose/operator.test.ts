// The operator's commands on a real Compose install with the bundled Postgres:
// `init --operator-email`, `odeon admin`, `odeon operator token` (and the token against the
// operator API), `odeon org create|list|suspend|resume`, which run in a container of the server
// image, `odeon limits` with every limit key and the usage the operator API answers for them, and
// `odeon org support|export|delete|deletion|import`: an organization is exported, deleted, and
// imported back from its archive. The same commands against an external database whose owner is
// subject to row-level security are in external-db.test.ts. Needs Docker; builds the server and
// site images.
// Run with: pnpm --filter @openodeon/cli test:compose -- operator
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkoutImage } from "./images.ts";

const repo = join(import.meta.dirname, "..", "..", "..", "..");
const cli = join(repo, "deploy", "cli", "src", "main.ts");
const tmp = mkdtempSync(join(tmpdir(), "odeon-operator-"));
const dir = join(tmp, "install");
const project = `${process.env.ODEON_IT_PREFIX ?? "odeon-operator"}-${randomBytes(3).toString("hex")}`;
const image = `${project}/server:test`;
const siteImage = `${project}/site:test`;
const port = 37000 + Math.floor(Math.random() * 3000);
const base = `http://127.0.0.1:${port}`;

const sh = (cmd: string, args: string[], cwd?: string) =>
  execFileSync(cmd, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["pipe", "pipe", "pipe"],
  });
const psql = (sql: string) =>
  sh("docker", [
    "compose",
    "--project-directory",
    dir,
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
  ]).trim();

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

async function operatorApi(token: string, path: string, init: RequestInit = {}) {
  const req = () =>
    fetch(`${base}/v1/instance${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        ...init.headers,
      },
    });
  try {
    return await req();
  } catch {
    // A keep-alive socket the server closed while a command ran: once more on a new one.
    return req();
  }
}

beforeAll(() => {
  mkdirSync(dir);
  for (const f of ["docker-compose.yml", ".env.example"])
    copyFileSync(join(repo, "deploy", "compose", f), join(dir, f));
  checkoutImage("server", image);
  checkoutImage("site", siteImage);
}, 900_000);

afterAll(() => {
  spawnSync("docker", ["compose", "--project-directory", dir, "down", "-v", "--remove-orphans"], {
    stdio: "ignore",
  });
  spawnSync("docker", ["image", "rm", image, siteImage], { stdio: "ignore" });
  rmSync(tmp, { recursive: true, force: true });
});

describe("the operator's commands on a Compose install", () => {
  it("init --operator-email makes the operator the instance admin and the owner an owner only", () => {
    const flags = [
      `COMPOSE_PROJECT_NAME=${project}`,
      "COMPOSE_PROFILES=",
      `ODEON_HTTP_PORT=${port}`,
      `ODEON_PG_HOST_PORT=${port + 1}`,
      `ODEON_SITE_HTTP_PORT=${port + 2}`,
      `ODEON_BASE_URL=${base}`,
      `ODEON_IMAGE=${image}`,
      `ODEON_SITE_IMAGE=${siteImage}`,
    ].flatMap((e) => ["--env", e]);
    const r = odeon(
      "init",
      "--org-name",
      "First Fest",
      "--org-slug",
      "first-fest",
      "--owner-email",
      "owner@example.test",
      "--operator-email",
      "operator@example.test",
      "--release-keys",
      join(repo, "deploy", "releases", "release-keys.json"),
      ...flags,
    );
    expect(r.json.ok, JSON.stringify(r.json) + r.stderr).toBe(true);
    expect(r.json.owner).toMatchObject({ email: "owner@example.test", instanceAdmin: false });
    expect(r.json.operator).toEqual({ email: "operator@example.test" });
    expect(psql("SELECT u.email FROM instance_admins a JOIN users u ON u.id = a.user_id")).toBe(
      "operator@example.test",
    );
    expect(
      psql(
        "SELECT u.email || ' ' || m.role FROM members m JOIN users u ON u.id = m.user_id ORDER BY 1",
      ),
    ).toBe("owner@example.test owner");
  });

  it("admin add, list and remove manage the instance admins", () => {
    const add = odeon("admin", "add", "Second@Example.test");
    expect(add.json.ok, JSON.stringify(add.json)).toBe(true);
    expect(add.json.admins.map((a: { email: string }) => a.email)).toEqual([
      "operator@example.test",
      "second@example.test",
    ]);
    expect(odeon("admin", "list").json.admins).toHaveLength(2);
    const rm = odeon("admin", "remove", "second@example.test");
    expect(rm.json.admins.map((a: { email: string }) => a.email)).toEqual([
      "operator@example.test",
    ]);
    expect(odeon("admin", "remove", "nobody@example.test").json.error?.code).toBe("not_an_admin");
    expect(
      psql("SELECT action FROM audit_log WHERE action LIKE 'operator.admin%' ORDER BY action"),
    ).toBe(["operator.admin_add", "operator.admin_add", "operator.admin_remove"].join("\n"));
  });

  let token = "";
  it("operator token create prints a token the operator API takes, and revoke ends it", async () => {
    const c = odeon("operator", "token", "create", "--name", "console");
    expect(c.json.ok, JSON.stringify(c.json)).toBe(true);
    token = c.json.token as string;

    const info = await operatorApi(token, "");
    expect(info.status).toBe(200);
    expect(await info.json()).toMatchObject({ organizations: 1, release: expect.any(String) });
    const listed = odeon("operator", "token", "list").json.tokens as {
      name: string;
      lastUsedAt: string | null;
    }[];
    expect(listed).toHaveLength(1);
    expect(listed[0]!.lastUsedAt).not.toBeNull();

    const other = odeon("operator", "token", "create", "--name", "spare").json.token as string;
    const rv = odeon("operator", "token", "revoke", "spare");
    expect(rv.json.ok, JSON.stringify(rv.json)).toBe(true);
    expect((await operatorApi(other, "")).status).toBe(401);
    expect(odeon("operator", "token", "revoke", "spare").json.error?.code).toBe("token_not_found");
  });

  it("build-agents add prints a token a build machine claims with, and revoke ends it", async () => {
    const claim = (t: string) =>
      fetch(`${base}/v1/build-agent/claim`, {
        method: "POST",
        headers: { authorization: `Bearer ${t}`, "content-type": "application/json" },
        body: "{}",
      });
    const added = odeon("build-agents", "add", "--name", "runners");
    expect(added.json.ok, JSON.stringify(added.json) + added.stderr).toBe(true);
    expect(added.json).toMatchObject({ name: "runners", platforms: ["ios", "android"] });
    const agentToken = added.json.token as string;
    expect(agentToken).toMatch(/^odeon_ba_/);
    // Nothing waits to be built: the server knows the token and answers 204.
    expect((await claim(agentToken)).status).toBe(204);
    const listed = odeon("build-agents", "list").json.agents as {
      name: string;
      platforms: string[];
      lastSeenAt: string | null;
    }[];
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ name: "runners", platforms: ["ios", "android"] });
    expect(listed[0]!.lastSeenAt).not.toBeNull();

    const ios = odeon("build-agents", "add", "--name", "ios only", "--platform", "ios");
    expect(ios.json.platforms).toEqual(["ios"]);
    expect(odeon("build-agents", "revoke", "ios only").json.ok).toBe(true);
    expect((await claim(ios.json.token as string)).status).toBe(401);
    expect(odeon("build-agents", "revoke", "ios only").json.error?.code).toBe("agent_not_found");
    expect(
      psql(
        "SELECT DISTINCT action FROM audit_log WHERE action LIKE 'operator.build_agent%' ORDER BY action",
      ),
    ).toBe(["operator.build_agent_add", "operator.build_agent_revoke"].join("\n"));
  });

  let secondId = "";
  it("org create invites the owner, and list finds the organizations", () => {
    const c = odeon(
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
      status: "active",
      owners: [{ email: "second-owner@example.test", state: "invited" }],
    });
    secondId = c.json.organization.id;
    expect(
      odeon(
        "org",
        "create",
        "--name",
        "Again",
        "--slug",
        "second-fest",
        "--owner-email",
        "a@b.test",
      ).json.error?.code,
    ).toBe("slug_taken");

    const all = odeon("org", "list");
    expect(all.json.items.map((o: { slug: string }) => o.slug)).toEqual([
      "first-fest",
      "second-fest",
    ]);
    const found = odeon("org", "list", "--q", "second-owner");
    expect(found.json.items.map((o: { slug: string }) => o.slug)).toEqual(["second-fest"]);
    // The invitation and the entry are written by the server's role, with the client name odeon.
    expect(
      psql(`SELECT action || ' ' || client_name FROM audit_log
        WHERE org_id = '${secondId}' AND source = 'operator' AND action NOT LIKE 'operator.%'
        ORDER BY action`),
    ).toBe(["invitation.create odeon", "organization.create odeon"].join("\n"));
  });

  it("org suspend makes the organization dark, and org resume brings it back", async () => {
    const s = odeon("org", "suspend", "second-fest", "--reason", "unpaid");
    expect(s.json.ok, JSON.stringify(s.json)).toBe(true);
    expect(s.json.organization).toMatchObject({ status: "suspended", suspendedReason: "unpaid" });
    const got = await operatorApi(token, `/organizations/${secondId}`);
    expect(await got.json()).toMatchObject({ status: "suspended" });
    // The other organization is not.
    expect(odeon("org", "list").json.items[0]).toMatchObject({
      slug: "first-fest",
      status: "active",
    });
    const r = odeon("org", "resume", "second-fest");
    expect(r.json.organization).toMatchObject({ status: "active", suspendedAt: null });
    expect(odeon("org", "suspend", "nope").json.error?.code).toBe("organization_not_found");
  });
  it("limits set every limit, which the operator API reads and writes too", async () => {
    const d = odeon("limits", "set", "storage_bytes", "53687091200");
    expect(d.json.ok, JSON.stringify(d.json)).toBe(true);
    expect(d.json.defaults).toEqual({
      custom_domains: null,
      storage_bytes: 53687091200,
      events: null,
      members: null,
      live_streams: null,
    });
    for (const [key, value] of [
      ["events", "1"],
      ["members", "5"],
      ["live_streams", "100"],
      ["custom_domains", "2"],
    ]) {
      expect(odeon("limits", "set", "--org", "second-fest", key!, value!).json.ok).toBe(true);
    }
    const usage = await operatorApi(token, `/organizations/${secondId}/usage`);
    expect(usage.status).toBe(200);
    expect(await usage.json()).toMatchObject({
      limits: {
        custom_domains: 2,
        storage_bytes: 53687091200,
        events: 1,
        members: 5,
        live_streams: 100,
      },
      usage: { events: 0, members: 1, storage_bytes: 0 },
    });
    // The operator API writes an override as the server's role; the owner reads it back.
    const put = await operatorApi(token, `/organizations/${secondId}/limits`, {
      method: "PUT",
      body: JSON.stringify({ events: 3, members: null }),
    });
    expect(put.status).toBe(200);
    const list = odeon("limits", "list").json.overrides as { key: string; value: number }[];
    expect(list.map((o) => `${o.key}=${o.value}`).sort()).toEqual([
      "custom_domains=2",
      "events=3",
      "live_streams=100",
    ]);
    expect(odeon("limits", "set", "storage_bytes", "none").json.defaults.storage_bytes).toBeNull();
  });

  it("org support gives a staff address time-boxed access", () => {
    const r = odeon(
      "org",
      "support",
      "second-fest",
      "--email",
      "staff@example.test",
      "--minutes",
      "30",
    );
    expect(r.json.ok, JSON.stringify(r.json) + r.stderr).toBe(true);
    expect(r.json.adminUrl).toBe(`${base}/admin/o/second-fest`);
    expect(Date.parse(r.json.expiresAt) - Date.now()).toBeGreaterThan(29 * 60_000);
    expect(
      psql(`SELECT m.role FROM members m JOIN users u ON u.id = m.user_id
        WHERE m.organization_id = '${secondId}' AND u.email = 'staff@example.test'
          AND m.support_expires_at > now()`),
    ).toBe("support");
  });

  let archive = "";
  let exportId = "";
  it("org export copies the archive out, and org delete removes the organization", async () => {
    // Content of its own: an event (and its platform hostname) and a stored file.
    psql(`BEGIN; SELECT set_config('odeon.org_id', '${secondId}', true);
      INSERT INTO events (org_id, slug, perpetual, default_locale, enabled_locales, schema_version)
        VALUES ('${secondId}', 'second-event', false, 'en', '{en}', 1);
      INSERT INTO files (org_id, key, content_type, size, sha256)
        VALUES ('${secondId}', '${secondId}/hello.txt', 'text/plain', 5, '${"0".repeat(64)}');
      COMMIT;`);
    sh("docker", [
      "compose",
      "--project-directory",
      dir,
      "exec",
      "-T",
      "server",
      "sh",
      "-c",
      `mkdir -p /data/files/${secondId} && printf hello > /data/files/${secondId}/hello.txt`,
    ]);
    const out = join(tmp, "exports");
    mkdirSync(out);
    const e = odeon("org", "export", "second-fest", "--out", out);
    expect(e.json.ok, JSON.stringify(e.json) + e.stderr).toBe(true);
    exportId = e.json.export.id;
    archive = e.json.path;
    expect(existsSync(archive)).toBe(true);
    expect(e.json.sha256).toMatch(/^[0-9a-f]{64}$/);
    const listing = sh("tar", ["-tf", archive]).trim().split("\n");
    expect(listing[0]).toBe("odeon-export.json");
    expect(listing).toContain(`files/${secondId}/hello.txt`);
    expect(listing).toContain("tables/events.jsonl");

    const d = odeon(
      "org",
      "delete",
      "second-fest",
      "--export",
      exportId,
      "--confirm",
      "second-fest",
    );
    expect(d.json.ok, JSON.stringify(d.json) + d.stderr).toBe(true);
    expect(d.json.organization.status).toBe("deleting");
    const until = Date.now() + 120_000;
    let rec = odeon("org", "deletion", "second-fest").json;
    while (rec.status !== "done" && Date.now() < until) {
      await new Promise((r) => setTimeout(r, 1000));
      rec = odeon("org", "deletion", "second-fest").json;
    }
    expect(rec).toMatchObject({ status: "done", exportId, requestedBy: "odeon" });
    expect(psql(`SELECT count(*) FROM organizations WHERE id = '${secondId}'`)).toBe("0");
    expect(psql(`SELECT count(*) FROM events WHERE org_id = '${secondId}'`)).toBe("0");
    expect(psql(`SELECT count(*) FROM audit_log WHERE org_id = '${secondId}'`)).toBe("0");
    expect(
      sh("docker", [
        "compose",
        "--project-directory",
        dir,
        "exec",
        "-T",
        "server",
        "sh",
        "-c",
        `ls /data/files/${secondId} 2>/dev/null | wc -l`,
      ]).trim(),
    ).toBe("0");
    // The staff member's account was in no other organization.
    expect(psql("SELECT count(*) FROM users WHERE email = 'staff@example.test'")).toBe("0");
    // The first organization is untouched.
    expect(odeon("org", "list").json.items.map((o: { slug: string }) => o.slug)).toEqual([
      "first-fest",
    ]);
  });

  it("org import takes the archive back in as it was", () => {
    // The archive is its operator's alone; the server image reads it as another user.
    chmodSync(archive, 0o644);
    const r = odeon("org", "import", archive);
    expect(r.json.ok, JSON.stringify(r.json) + r.stderr).toBe(true);
    expect(r.json.organization).toMatchObject({ id: secondId, slug: "second-fest" });
    expect(psql(`SELECT slug FROM events WHERE org_id = '${secondId}'`)).toBe("second-event");
    expect(
      sh("docker", [
        "compose",
        "--project-directory",
        dir,
        "exec",
        "-T",
        "server",
        "cat",
        `/data/files/${secondId}/hello.txt`,
      ]),
    ).toBe("hello");
    expect(
      Number(psql(`SELECT feed_epoch FROM organizations WHERE id = '${secondId}'`)),
    ).toBeGreaterThan(0);
    expect(
      psql(`SELECT action || ' ' || client_name FROM audit_log
        WHERE org_id = '${secondId}' AND action = 'organization.import'`),
    ).toBe("organization.import odeon");
    // Importing it again is refused, with nothing written.
    expect(odeon("org", "import", archive).json.error?.code).toBe("organization_exists");
  });
});
