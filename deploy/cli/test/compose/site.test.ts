// `odeon site domains verify --skip-dns`, `odeon limits` and doctor's api-host check on a real
// Compose install: a custom domain is marked verified with owner rights and routes at
// once, limits are written where the server's role cannot, and each leaves an operator entry in
// the audit log. The server image is built from this checkout. Needs Docker.
// Run with: pnpm --filter @openodeon/cli test:compose -- site
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkoutImage } from "./images.ts";

const repo = join(import.meta.dirname, "..", "..", "..", "..");
const cli = join(repo, "deploy", "cli", "src", "main.ts");
const dir = mkdtempSync(join(tmpdir(), "site-compose-"));
const project = `site-compose-${randomBytes(3).toString("hex")}`;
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
  checkoutImage("server", image);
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
  // Two organizations with an event each (the platform hostnames come from the trigger), and
  // the same custom domain asked for by both.
  psql(`INSERT INTO organizations (id, name, slug, created_at) VALUES
    ('org-a', 'A', 'a', now()), ('org-b', 'B', 'b', now())`);
  psql(`INSERT INTO events (id, org_id, slug, perpetual, default_locale, enabled_locales, schema_version) VALUES
    ('${EVENT_A}', 'org-a', 'fest', false, 'en', '{en}', 1),
    ('${EVENT_B}', 'org-b', 'fest', false, 'en', '{en}', 1)`);
  psql(`INSERT INTO site_domains (org_id, event_id, kind, hostname, status) VALUES
    ('org-a', '${EVENT_A}', 'custom', 'www.example.test', 'pending'),
    ('org-a', '${EVENT_A}', 'custom', 'shared.example.test', 'pending'),
    ('org-b', '${EVENT_B}', 'custom', 'shared.example.test', 'pending')`);
}, 900_000);

afterAll(() => {
  spawnSync("docker", ["compose", "--project-directory", dir, "down", "-v", "--remove-orphans"], {
    stdio: "ignore",
  });
  spawnSync("docker", ["image", "rm", image], { stdio: "ignore" });
  rmSync(dir, { recursive: true, force: true });
});

const EVENT_A = "11111111-1111-4111-8111-111111111111";
const EVENT_B = "22222222-2222-4222-8222-222222222222";
const host = (name: string) => fetch(`${base}/v1/site/host?name=${name}`);
const audit = (action: string) =>
  psql(
    `SELECT org_id || ' ' || coalesce(entity_type, '-') FROM audit_log
     WHERE source = 'operator' AND action = '${action}' ORDER BY created_at, org_id`,
  );

describe("odeon site domains verify", () => {
  it("existing events have their platform hostname, suffixed across the install", () => {
    expect(
      psql("SELECT org_id || ' ' || hostname FROM site_domains WHERE kind = 'platform' ORDER BY 1"),
    ).toBe("org-a fest\norg-b fest-2");
  });

  it("wants --skip-dns said, and a name someone added", async () => {
    expect(odeon("site", "domains", "verify", "www.example.test").code).toBe(2);
    expect(odeon("site", "domains", "check", "www.example.test", "--skip-dns").code).toBe(2);
    const missing = odeon("site", "domains", "verify", "nope.example.test", "--skip-dns");
    expect(missing.code).toBe(1);
    expect(missing.json.error.code).toBe("domain_not_found");
    expect((await host("www.example.test")).status).toBe(404);
  });

  it("marks the name verified: it routes at once, and the operator's entry is in the log", async () => {
    const r = odeon("site", "domains", "verify", "WWW.Example.test", "--skip-dns");
    expect(r.code, r.err).toBe(0);
    expect(r.json).toMatchObject({
      ok: true,
      hostname: "www.example.test",
      organization: "a",
      eventId: EVENT_A,
      status: "verified",
    });
    const res = await host("www.example.test");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      eventId: EVENT_A,
      canonicalHost: "www.example.test",
      redirect: false,
      customDomain: false,
      app: false,
      tickets: true,
      attribution: true,
    });
    expect(audit("operator.site_domain_verify")).toBe("org-a site_domain");
    // Again: nothing changes.
    expect(odeon("site", "domains", "verify", "www.example.test", "--skip-dns").code).toBe(0);
  });

  it("a name two organizations asked for needs --org, and is then taken for the other", () => {
    const both = odeon("site", "domains", "verify", "shared.example.test", "--skip-dns");
    expect(both.code).toBe(1);
    expect(both.json.error).toMatchObject({
      code: "domain_ambiguous",
      details: { organizations: ["a", "b"] },
    });
    const b = odeon("site", "domains", "verify", "shared.example.test", "--skip-dns", "--org", "b");
    expect(b.code, b.err).toBe(0);
    expect(b.json).toMatchObject({ organization: "b", eventId: EVENT_B });
    const a = odeon("site", "domains", "verify", "shared.example.test", "--skip-dns", "--org", "a");
    expect(a.code).toBe(1);
    expect(a.json.error.code).toBe("domain_taken");
  });
});

describe("odeon limits", () => {
  it("a new install has no limit", () => {
    const r = odeon("limits", "list");
    expect(r.code, r.err).toBe(0);
    expect(r.json).toMatchObject({ defaults: { custom_domains: null }, overrides: [] });
  });

  it("sets an organization's override and the install's default, each audited", () => {
    const one = odeon("limits", "set", "--org", "a", "custom_domains", "3");
    expect(one.code, one.err).toBe(0);
    expect(one.json.overrides).toEqual([{ organization: "a", key: "custom_domains", value: 3 }]);
    expect(audit("operator.limits_set")).toBe("org-a -");
    const all = odeon("limits", "set", "custom_domains", "5");
    expect(all.json).toMatchObject({
      defaults: { custom_domains: 5 },
      overrides: [{ organization: "a", key: "custom_domains", value: 3 }],
    });
    expect(audit("operator.limits_set")).toBe("org-a -\norg-a -\norg-b -");
    expect(psql("SELECT value FROM instance_settings WHERE key = 'limits.custom_domains'")).toBe(
      "5",
    );
    // The server's role reads the limits, and writes them inside an organization's withOrg for
    // the operator API.
    expect(
      psql(
        "SELECT has_table_privilege('odeon_app', 'organization_limits', 'SELECT') || ' ' || has_table_privilege('odeon_app', 'organization_limits', 'INSERT')",
      ),
    ).toBe("true true");
  });

  it("none removes an override or the default", () => {
    expect(odeon("limits", "set", "--org", "a", "custom_domains", "none").json.overrides).toEqual(
      [],
    );
    expect(odeon("limits", "set", "custom_domains", "none").json.defaults).toEqual({
      custom_domains: null,
      storage_bytes: null,
      events: null,
      members: null,
      live_streams: null,
    });
  });

  it("refuses an unknown organization", () => {
    const r = odeon("limits", "set", "--org", "nope", "custom_domains", "3");
    expect(r.code).toBe(1);
    expect(r.json.error.code).toBe("organization_not_found");
  });
});
