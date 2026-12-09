import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { mcpOrgSql, mcpSwitchSql, parseOnOff, parseScopes } from "../src/commands/mcp.ts";
import { UsageError } from "../src/errors.ts";
import { Install } from "../src/install.ts";

describe("odeon mcp", () => {
  it("parses --scopes in a stable order and refuses unknown ones", () => {
    expect(parseScopes(undefined)).toBeNull();
    expect(parseScopes("translations:write, content:read,content:read")).toEqual([
      "content:read",
      "translations:write",
    ]);
    expect(() => parseScopes("members:manage")).toThrow(UsageError);
    expect(() => parseScopes(" , ")).toThrow(UsageError);
  });

  it("writes the switch and its audit entries in one transaction", () => {
    const dir = mkdtempSync(join(tmpdir(), "mcp-cli-"));
    writeFileSync(join(dir, ".env"), "ODEON_CONFIG_VERSION=1\nODEON_RELEASE=0.2.0\n");
    const inst = new Install(dir);
    const on = mcpSwitchSql(inst, true, ["content:read"]);
    expect(on.sql.startsWith("BEGIN;")).toBe(true);
    expect(on.sql.trimEnd().endsWith("COMMIT;")).toBe(true);
    expect(on.sql).toContain("'mcp.scopes'");
    expect(on.vars).toMatchObject({ enabled: "true", scopes: '["content:read"]' });
    expect(Object.values(on.vars)).toContain("operator.mcp_enable");
    const off = mcpSwitchSql(inst, false, null);
    expect(off.sql).not.toContain("'mcp.scopes'");
    expect(Object.values(off.vars)).toContain("operator.mcp_disable");
    const summary = JSON.parse(Object.values(off.vars).find((v) => v.includes("command"))!);
    expect(summary).toMatchObject({ command: "mcp disable", release: "0.2.0" });
  });

  it("sets the default for organizations only when given", () => {
    const dir = mkdtempSync(join(tmpdir(), "mcp-cli-"));
    writeFileSync(join(dir, ".env"), "ODEON_CONFIG_VERSION=1\nODEON_RELEASE=0.2.0\n");
    const inst = new Install(dir);
    expect(parseOnOff(undefined)).toBeUndefined();
    expect(parseOnOff("off")).toBe(false);
    expect(() => parseOnOff("no")).toThrow(UsageError);
    expect(mcpSwitchSql(inst, true, null).sql).not.toContain("'mcp.org_default'");
    const off = mcpSwitchSql(inst, true, null, false);
    expect(off.sql).toContain("'mcp.org_default'");
    expect(off.vars.orgDefault).toBe("false");
  });

  it("writes one organization's switch and its entry in that organization's log only", () => {
    const dir = mkdtempSync(join(tmpdir(), "mcp-cli-"));
    writeFileSync(join(dir, ".env"), "ODEON_CONFIG_VERSION=1\nODEON_RELEASE=0.2.0\n");
    const inst = new Install(dir);
    const org = { id: "org-1", slug: "acme" };
    const on = mcpOrgSql(inst, org, true, ["content:read"], "mcp enable --org");
    expect(on.sql.startsWith("BEGIN;")).toBe(true);
    expect(on.sql).toContain("UPDATE organizations SET mcp_enabled");
    expect(on.vars).toMatchObject({ org: "org-1", enabled: "true", scopes: "{content:read}" });
    expect(Object.values(on.vars)).toContain("organization.mcp_update");
    // The entry goes to this organization's log, not every organization's.
    expect(Object.values(on.vars)).toContain("org-1");
    const reset = mcpOrgSql(inst, org, null, null, "mcp reset --org");
    expect(reset.vars).toMatchObject({ enabled: "", scopes: "" });
  });
});
