import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { apiHostCheck, proxyCheck, siteEventResult } from "../src/commands/doctor.ts";
import { limitsSetSql, parseLimit } from "../src/commands/limits.ts";
import { pickDomain, verifyDomainSql, type DomainRow } from "../src/commands/site.ts";
import { CliError, UsageError } from "../src/errors.ts";
import { Install } from "../src/install.ts";

function install() {
  const dir = mkdtempSync(join(tmpdir(), "site-cli-"));
  writeFileSync(join(dir, ".env"), "ODEON_CONFIG_VERSION=1\nODEON_RELEASE=0.3.0\n");
  return new Install(dir);
}
const summaryOf = (vars: Record<string, string>) =>
  JSON.parse(Object.values(vars).find((v) => v.includes('"command"'))!);
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (err) {
    return (err as CliError).code;
  }
  return null;
};

describe("odeon site domains verify --skip-dns", () => {
  const row = (id: string, orgSlug: string, held = false): DomainRow => ({
    id,
    orgId: `org_${orgSlug}`,
    orgSlug,
    eventId: `ev_${id}`,
    status: held ? "verified" : "pending",
    held,
  });

  it("picks the one row asking for the name, or the one of --org", () => {
    expect(pickDomain([row("1", "a")], "x.test")).toMatchObject({ id: "1" });
    expect(pickDomain([row("1", "a"), row("2", "b")], "x.test", "b")).toMatchObject({ id: "2" });
    // Already verified: verifying again is harmless.
    expect(pickDomain([row("1", "a", true)], "x.test")).toMatchObject({ id: "1" });
  });

  it("refuses a name nobody added, one several asked for, and one another event holds", () => {
    expect(code(() => pickDomain([], "x.test"))).toBe("domain_not_found");
    expect(code(() => pickDomain([row("1", "a")], "x.test", "b"))).toBe("domain_not_found");
    expect(code(() => pickDomain([row("1", "a"), row("2", "b")], "x.test"))).toBe(
      "domain_ambiguous",
    );
    expect(code(() => pickDomain([row("1", "a", true), row("2", "b")], "x.test", "b"))).toBe(
      "domain_taken",
    );
  });

  it("verifies, unschedules the DNS check and writes the operator entry in one transaction", () => {
    const { sql, vars } = verifyDomainSql(install(), row("d1", "a"), "x.test");
    expect(sql.startsWith("BEGIN;")).toBe(true);
    expect(sql.trimEnd().endsWith("COMMIT;")).toBe(true);
    expect(sql).toContain("status = 'verified'");
    expect(sql).toContain("graphile_worker.remove_job('site_domains.check:' || :'id')");
    expect(vars).toMatchObject({ id: "d1", org: "org_a" });
    expect(Object.values(vars)).toContain("operator.site_domain_verify");
    expect(Object.values(vars)).toContain("site_domain");
    expect(summaryOf(vars)).toMatchObject({
      command: "site domains verify",
      hostname: "x.test",
      skipDns: true,
      release: "0.3.0",
    });
  });
});

describe("odeon limits", () => {
  it("parses a limit and its value", () => {
    // storage_bytes passes 32 bits.
    expect(parseLimit("storage_bytes", "53687091200")).toEqual({
      key: "storage_bytes",
      value: 53687091200,
    });
    expect(parseLimit("custom_domains", "3")).toEqual({ key: "custom_domains", value: 3 });
    expect(parseLimit("custom_domains", "0")).toEqual({ key: "custom_domains", value: 0 });
    expect(parseLimit("custom_domains", "none")).toEqual({ key: "custom_domains", value: null });
    for (const [k, v] of [
      ["seats", "3"],
      [undefined, undefined],
      ["custom_domains", "-1"],
      ["custom_domains", "3.5"],
      ["custom_domains", undefined],
      ["storage_bytes", "9007199254740993"],
    ]) {
      expect(() => parseLimit(k, v)).toThrow(UsageError);
    }
  });

  it("writes an organization's override with an entry in its log", () => {
    const { sql, vars } = limitsSetSql(install(), "custom_domains", 3, { id: "org_a", slug: "a" });
    expect(sql).toContain("INSERT INTO organization_limits");
    expect(vars).toMatchObject({ org: "org_a", key: "custom_domains", value: "3" });
    expect(Object.values(vars)).toContain("operator.limits_set");
    // The entry goes to that organization only.
    expect(vars.a1).toBe("org_a");
    expect(summaryOf(vars)).toMatchObject({ key: "custom_domains", value: 3, organization: "a" });
    const removed = limitsSetSql(install(), "custom_domains", null, { id: "org_a", slug: "a" });
    expect(removed.sql).toContain("DELETE FROM organization_limits");
  });

  it("writes the install's default with an entry in every organization's log", () => {
    const { sql, vars } = limitsSetSql(install(), "custom_domains", 5, null);
    expect(sql).toContain("INSERT INTO instance_settings");
    expect(vars).toMatchObject({ setting: "limits.custom_domains", value: "5", org: "" });
    expect(vars.a1).toBe("");
    expect(limitsSetSql(install(), "custom_domains", null, null).sql).toContain(
      "DELETE FROM instance_settings",
    );
  });
});

describe("odeon doctor: api-host", () => {
  const check = (env: Record<string, string>) => apiHostCheck(new Map(Object.entries(env)));

  it("fails when ODEON_API_HOST is not the host of ODEON_BASE_URL", () => {
    expect(
      check({ ODEON_API_HOST: "api.example.org", ODEON_BASE_URL: "https://api.example.org" }),
    ).toMatchObject({ name: "api-host", status: "ok" });
    expect(
      check({ ODEON_API_HOST: "API.example.org", ODEON_BASE_URL: "https://api.example.org:8443/" })
        .status,
    ).toBe("ok");
    expect(
      check({ ODEON_API_HOST: "api.example.org", ODEON_BASE_URL: "https://www.example.org" })
        .status,
    ).toBe("fail");
    expect(check({ ODEON_API_HOST: "api.example.org" }).status).toBe("fail");
    expect(check({ ODEON_BASE_URL: "http://localhost:3000" }).status).toBe("skip");
  });
});

describe("odeon doctor: site-event", () => {
  it("warns when ODEON_SITE_EVENT names no event or the events of several organizations", () => {
    expect(siteEventResult("demo", ["acme"])).toMatchObject({ name: "site-event", status: "ok" });
    expect(siteEventResult("demo", []).status).toBe("warn");
    const ambiguous = siteEventResult("demo", ["acme", "beta"]);
    expect(ambiguous.status).toBe("warn");
    expect(ambiguous.detail).toContain("ambiguous");
    expect(ambiguous.detail).toContain("acme, beta");
  });
});

describe("odeon doctor: proxy", () => {
  const check = (env: Record<string, string>) => proxyCheck(new Map(Object.entries(env)));

  it("checks Caddy's variables when the caddy profile is on", () => {
    expect(check({}).status).toBe("skip");
    expect(check({ COMPOSE_PROFILES: "s3" }).status).toBe("skip");
    expect(check({ COMPOSE_PROFILES: "s3,caddy" }).status).toBe("fail");
    expect(check({ COMPOSE_PROFILES: "caddy", ODEON_ACME_EMAIL: "ops@example.org" }).status).toBe(
      "warn",
    );
    const env = {
      COMPOSE_PROFILES: "caddy",
      ODEON_ACME_EMAIL: "ops@example.org",
      ODEON_API_HOST: "api.example.org",
    };
    expect(check(env)).toMatchObject({ name: "proxy", status: "ok" });
    expect(check({ ...env, ODEON_TLS_ISSUER: "internal" }).status).toBe("ok");
    expect(check({ ...env, ODEON_TLS_ISSUER: "zerossl" }).status).toBe("fail");
  });
});
