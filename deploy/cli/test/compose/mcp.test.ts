// `odeon mcp` on a real Compose install: MCP is off on a new install, `odeon mcp enable`
// turns on the endpoint and the OAuth discovery documents without a restart, `status` reports it,
// the change is in the audit log, and `disable` turns it off again. Per organization:
// `--org-default off`, then `enable|disable|reset|status --org`. The server image is
// built from this checkout. Needs Docker.
// Run with: pnpm --filter @openodeon/cli test:compose -- mcp
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const repo = join(import.meta.dirname, "..", "..", "..", "..");
const cli = join(repo, "deploy", "cli", "src", "main.ts");
const dir = mkdtempSync(join(tmpdir(), "mcp-compose-"));
const project = `mcp-compose-${randomBytes(3).toString("hex")}`;
const image = `${project}/server:test`;
const httpPort = 36000 + Math.floor(Math.random() * 3000);
const pgPort = 39500 + Math.floor(Math.random() * 3000);
const base = `http://127.0.0.1:${httpPort}`;
const hex = () => randomBytes(32).toString("hex");

const sh = (cmd: string, args: string[], cwd = dir) =>
  execFileSync(cmd, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["pipe", "pipe", "pipe"],
  });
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

function odeon(...args: string[]) {
  const r = spawnSync("node", [cli, ...args, "--dir", dir, "--json"], { encoding: "utf8" });
  return {
    code: r.status,
    json: JSON.parse(r.stdout || "{}") as Record<string, any>,
    err: r.stderr,
  };
}

beforeAll(async () => {
  copyFileSync(
    join(repo, "deploy", "compose", "docker-compose.yml"),
    join(dir, "docker-compose.yml"),
  );
  writeFileSync(
    join(dir, ".env"),
    [
      `COMPOSE_PROJECT_NAME=${project}`,
      "ODEON_CONFIG_VERSION=1",
      `ODEON_PG_OWNER_PASSWORD=${hex()}`,
      `ODEON_APP_DB_PASSWORD=${hex()}`,
      `ODEON_AUTH_SECRET=${hex()}`,
      `ODEON_SECRETS_KEY=${hex()}`,
      `ODEON_PG_HOST_PORT=${pgPort}`,
      `ODEON_HTTP_PORT=${httpPort}`,
      `ODEON_BASE_URL=${base}`,
      `ODEON_IMAGE=${image}`,
      "",
    ].join("\n"),
  );
  // Every image this test starts is built here or public (postgres).
  sh("docker", ["build", "-q", "-f", "apps/server/Dockerfile", "-t", image, "."], repo);
  compose("up", "-d", "server");
  const until = Date.now() + 180_000;
  for (;;) {
    const ok = await fetch(`${base}/readyz`).then(
      (r) => r.ok,
      () => false,
    );
    if (ok) break;
    if (Date.now() > until) throw new Error(`server not ready\n${compose("logs", "server")}`);
    await new Promise((r) => setTimeout(r, 1000));
  }
  // An organization, so the switch has an audit log to write to.
  psql(
    "INSERT INTO organizations (id, name, slug, created_at) VALUES ('org-mcp', 'MCP', 'mcp', now())",
  );
}, 900_000);

afterAll(() => {
  spawnSync("docker", ["compose", "--project-directory", dir, "down", "-v", "--remove-orphans"], {
    stdio: "ignore",
  });
  spawnSync("docker", ["image", "rm", image], { stdio: "ignore" });
  rmSync(dir, { recursive: true, force: true });
});

const mcpCall = () =>
  fetch(`${base}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });

describe("odeon mcp", () => {
  it("is off on a new install", async () => {
    const st = odeon("mcp", "status");
    expect(st.code, st.err).toBe(0);
    expect(st.json).toMatchObject({ ok: true, enabled: false, scopes: null });
    expect((await mcpCall()).status).toBe(404);
    expect((await fetch(`${base}/.well-known/oauth-protected-resource/mcp`)).status).toBe(404);
  });

  it("enable turns on the endpoint and discovery at once, capped to the given scopes", async () => {
    const on = odeon("mcp", "enable", "--scopes", "content:read,translations:write");
    expect(on.code, on.err).toBe(0);
    expect(on.json).toMatchObject({
      enabled: true,
      scopes: ["content:read", "translations:write"],
    });
    const res = await mcpCall();
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain(
      `resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"`,
    );
    const prm = (await (
      await fetch(`${base}/.well-known/oauth-protected-resource/mcp`)
    ).json()) as {
      resource: string;
    };
    expect(prm.resource).toBe(`${base}/mcp`);
    const as = await fetch(`${base}/.well-known/oauth-authorization-server/api/auth`);
    expect(as.status).toBe(200);
    expect(
      psql("SELECT action || ' ' || client_name FROM audit_log WHERE source = 'operator'"),
    ).toBe("operator.mcp_enable odeon");
  });

  it("disable turns it off again", async () => {
    const off = odeon("mcp", "disable");
    expect(off.json).toMatchObject({
      enabled: false,
      scopes: ["content:read", "translations:write"],
    });
    expect((await mcpCall()).status).toBe(404);
    expect(odeon("mcp", "status").json.enabled).toBe(false);
  });

  it("switches one organization under the install's switch", async () => {
    const on = odeon("mcp", "enable", "--org-default", "off");
    expect(on.code, on.err).toBe(0);
    expect(on.json).toMatchObject({ enabled: true, orgDefault: false, organizations: [] });
    const st = odeon("mcp", "status", "--org", "mcp");
    expect(st.json).toMatchObject({
      organization: "mcp",
      enabled: null,
      effective: { enabled: false, scopes: null },
    });
    const one = odeon("mcp", "enable", "--org", "mcp", "--scopes", "content:read");
    expect(one.code, one.err).toBe(0);
    expect(one.json).toMatchObject({
      enabled: true,
      scopes: ["content:read"],
      effective: { enabled: true, scopes: ["content:read"] },
    });
    expect(odeon("mcp", "status").json.organizations).toMatchObject([
      { organization: "mcp", enabled: true },
    ]);
    expect(psql("SELECT mcp_enabled, mcp_scopes FROM organizations WHERE id = 'org-mcp'")).toBe(
      "t|{content:read}",
    );
    expect(odeon("mcp", "disable", "--org", "mcp").json.effective.enabled).toBe(false);
    const reset = odeon("mcp", "reset", "--org", "mcp");
    expect(reset.json).toMatchObject({ enabled: null, scopes: null });
    expect(
      psql(
        "SELECT count(*) FROM audit_log WHERE action = 'organization.mcp_update' AND org_id = 'org-mcp'",
      ),
    ).toBe("3");
    expect(odeon("mcp", "reset").code).toBe(2);
    expect(odeon("mcp", "enable", "--org", "nope").code).not.toBe(0);
    expect(odeon("mcp", "disable").json.enabled).toBe(false);
  });
});
