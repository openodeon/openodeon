import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { licenseOf, whiteLabelSql } from "../src/commands/white-label.ts";
import { Install } from "../src/install.ts";

function install(env: string): Install {
  const dir = mkdtempSync(join(tmpdir(), "white-label-cli-"));
  writeFileSync(join(dir, ".env"), `ODEON_CONFIG_VERSION=1\nODEON_RELEASE=0.2.0\n${env}`);
  return new Install(dir);
}

describe("odeon white-label", () => {
  it("reads no license from an install without ODEON_LICENSE", () => {
    expect(licenseOf(install(""))).toEqual({ license: null, licensed: false });
    expect(licenseOf(install("ODEON_LICENSE=\n"))).toEqual({ license: null, licensed: false });
  });

  it("gives nothing for a token that does not verify, and says why", () => {
    expect(licenseOf(install("ODEON_LICENSE=odeon_lic_abc.def\n"))).toEqual({
      license: { valid: false, reason: "malformed", licensee: null, features: [], expiresAt: null },
      licensed: false,
    });
  });

  it("writes the switch and its entry in that organization's log, in one transaction", () => {
    const on = whiteLabelSql(install(""), { id: "org-1" }, true);
    expect(on.sql.startsWith("BEGIN;")).toBe(true);
    expect(on.sql.trimEnd().endsWith("COMMIT;")).toBe(true);
    expect(on.sql).toContain("UPDATE organizations SET white_label");
    expect(on.vars).toMatchObject({ org: "org-1", enabled: "true" });
    expect(Object.values(on.vars)).toContain("organization.white_label_update");
    const summary = JSON.parse(Object.values(on.vars).find((v) => v.includes("command"))!);
    expect(summary).toMatchObject({ command: "white-label enable --org", enabled: true });
    expect(whiteLabelSql(install(""), { id: "org-1" }, false).vars.enabled).toBe("false");
  });
});
