import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { adminAddSql, adminEmail, adminRemoveSql } from "../src/commands/admin.ts";
import {
  newOperatorToken,
  pickToken,
  tokenCreateSql,
  tokenName,
  type OperatorToken,
} from "../src/commands/operator.ts";
import {
  buildAgentAddSql,
  buildAgentName,
  buildAgentPlatforms,
  pickBuildAgent,
  type BuildAgentRow,
} from "../src/commands/build-agents.ts";
import { orgCreateInput } from "../src/commands/org.ts";
import { CliError, UsageError } from "../src/errors.ts";
import { Install } from "../src/install.ts";
import { organizationJs } from "../src/organizations.ts";

function install() {
  const dir = mkdtempSync(join(tmpdir(), "operator-cli-"));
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

describe("odeon admin", () => {
  it("takes an email address, lowercased", () => {
    expect(adminEmail(" Ops@Example.org ")).toBe("ops@example.org");
    expect(() => adminEmail("nope")).toThrow(UsageError);
    expect(() => adminEmail(undefined)).toThrow(UsageError);
  });

  it("adds the account when missing and its instance_admins row, with an entry in every log", () => {
    const { sql, vars } = adminAddSql(install(), "ops@example.org");
    expect(sql.startsWith("BEGIN;")).toBe(true);
    expect(sql.trimEnd().endsWith("COMMIT;")).toBe(true);
    expect(sql).toContain("ON CONFLICT (email) DO NOTHING");
    expect(sql).toContain("INSERT INTO instance_admins");
    expect(vars).toMatchObject({ email: "ops@example.org", user_name: "ops" });
    expect(vars.user_id).toMatch(/^[A-Za-z0-9]{32}$/);
    expect(Object.values(vars)).toContain("operator.admin_add");
    // Every organization: odeon.audit_org is empty.
    expect((vars as Record<string, string>).a1).toBe("");
    expect(summaryOf(vars)).toMatchObject({ command: "admin add", email: "ops@example.org" });
    expect(summaryOf(adminAddSql(install(), "a@b.test", "init").vars).command).toBe("init");
    const removed = adminRemoveSql(install(), "ops@example.org");
    expect(removed.sql).toContain("DELETE FROM instance_admins");
    expect(Object.values(removed.vars)).toContain("operator.admin_remove");
  });
});

describe("odeon operator token", () => {
  it("makes a token of the prefix and 43 url-safe characters, kept as its sha256", () => {
    const { token, hash } = newOperatorToken();
    expect(token).toMatch(/^odeon_op_[A-Za-z0-9_-]{43}$/);
    expect(hash).toBe(createHash("sha256").update(token).digest("hex"));
    expect(newOperatorToken().token).not.toBe(token);
  });

  it("stores only the hash, with an entry in every log", () => {
    const r = tokenCreateSql(install(), "console eu");
    expect(r.sql).toContain("INSERT INTO operator_tokens (id, name, token_hash)");
    expect(r.vars.hash).toBe(createHash("sha256").update(r.token).digest("hex"));
    expect(Object.values(r.vars)).not.toContain(r.token);
    expect(JSON.stringify(r.vars)).not.toContain(r.token);
    expect(Object.values(r.vars)).toContain("operator.token_create");
    expect(summaryOf(r.vars)).toMatchObject({ name: "console eu", tokenId: r.id });
  });

  it("wants a name, and revokes a live token by id or by a name only one has", () => {
    expect(tokenName("console")).toBe("console");
    expect(() => tokenName(undefined)).toThrow(UsageError);
    expect(() => tokenName("-x")).toThrow(UsageError);
    const t = (id: string, name: string, revoked = false): OperatorToken => ({
      id,
      name,
      createdAt: "2026-11-16T10:00:00Z",
      lastUsedAt: null,
      revokedAt: revoked ? "2026-11-16T11:00:00Z" : null,
    });
    const all = [t("1", "a"), t("2", "b"), t("3", "b"), t("4", "c", true)];
    expect(pickToken(all, "a").id).toBe("1");
    expect(pickToken(all, "3").id).toBe("3");
    expect(code(() => pickToken(all, "b"))).toBe("token_ambiguous");
    expect(code(() => pickToken(all, "c"))).toBe("token_not_found");
    expect(code(() => pickToken(all, "zz"))).toBe("token_not_found");
  });
});

describe("odeon org", () => {
  it("validates create's flags before reaching the install", () => {
    expect(orgCreateInput({ name: " Acme ", ownerEmail: "O@Acme.test" })).toEqual({
      name: "Acme",
      ownerEmail: "o@acme.test",
    });
    expect(orgCreateInput({ name: "A", ownerEmail: "o@a.test", slug: "a-1" }).slug).toBe("a-1");
    expect(() => orgCreateInput({ name: "A" })).toThrow(UsageError);
    expect(() => orgCreateInput({ name: "A", ownerEmail: "x" })).toThrow(UsageError);
    expect(() => orgCreateInput({ name: "A", ownerEmail: "o@a.test", slug: "A_B" })).toThrow(
      UsageError,
    );
  });

  it("runs the server image's organization service with the command as a JSON literal", async () => {
    const js = organizationJs(
      { op: "create", input: { name: '`${x}`   "quoted"', ownerEmail: "o@a.test" } },
      { command: "org create", operator: "ops", release: null },
    );
    expect(js).toContain('import("/app/apps/server/src/operator-cli.ts")');
    expect(js).toContain("image_too_old");
    // The literal parses back to the same input.
    const start = js.indexOf("runOrganizationCommand(") + "runOrganizationCommand(".length;
    const literal = js.slice(start, js.indexOf(");\n", start));
    expect(JSON.parse(literal)).toEqual({
      command: { op: "create", input: { name: '`${x}`   "quoted"', ownerEmail: "o@a.test" } },
      summary: { command: "org create", operator: "ops", release: null },
    });
  });
});

describe("odeon org export, import, delete and support", () => {
  it("builds the owner's URL for the server image from .env, escaped", () => {
    const dir = mkdtempSync(join(tmpdir(), "operator-cli-"));
    writeFileSync(
      join(dir, ".env"),
      "ODEON_CONFIG_VERSION=1\nODEON_PG_OWNER_PASSWORD=p@ss/word\nODEON_PG_DATABASE=odeon\n",
    );
    expect(new Install(dir).ownerDatabaseUrl()).toBe(
      "postgres://odeon_owner:p%40ss%2Fword@postgres:5432/odeon",
    );
    writeFileSync(
      join(dir, ".env"),
      "ODEON_CONFIG_VERSION=1\nODEON_PG_HOST=db.example\nODEON_PG_PORT=6432\nODEON_PG_SSLMODE=no-verify\nODEON_PG_OWNER_PASSWORD=x\n",
    );
    expect(new Install(dir).ownerDatabaseUrl()).toBe(
      "postgres://odeon_owner:x@db.example:6432/openodeon?sslmode=no-verify",
    );
    writeFileSync(
      join(dir, ".env"),
      "ODEON_CONFIG_VERSION=1\nODEON_PG_HOST=db.example\nODEON_PG_SSLMODE=verify-full\nODEON_PG_SSLROOTCERT=./ca.pem\nODEON_PG_OWNER_PASSWORD=x\n",
    );
    expect(new Install(dir).ownerDatabaseUrl()).toBe(
      "postgres://odeon_owner:x@db.example:5432/openodeon?sslmode=verify-full&sslrootcert=/etc/odeon/pg-ca.pem",
    );
  });

  it("refuses a deletion whose typed confirmation is not the slug, before anything runs", async () => {
    const { runOperatorCommand } = await import("../src/operator-main.ts");
    await expect(
      runOperatorCommand(
        "org",
        install(),
        ["delete", "acme"],
        { export: "x", confirm: "acme2" },
        () => {},
      ),
    ).rejects.toThrow(UsageError);
    await expect(
      runOperatorCommand("org", install(), ["delete", "acme"], { confirm: "acme" }, () => {}),
    ).rejects.toThrow(UsageError);
  });

  it("checks support access's minutes and address before anything runs", async () => {
    const { orgSupport } = await import("../src/commands/org.ts");
    await expect(orgSupport(install(), "acme", "nope", undefined)).rejects.toThrow(UsageError);
    await expect(orgSupport(install(), "acme", "a@b.test", "481")).rejects.toThrow(UsageError);
    await expect(orgSupport(install(), "acme", "a@b.test", "1.5")).rejects.toThrow(UsageError);
  });
});

describe("odeon build-agents", () => {
  it("takes a name, and the platforms it builds: both unless told", () => {
    expect(buildAgentName("runners")).toBe("runners");
    expect(() => buildAgentName(undefined)).toThrow(UsageError);
    expect(() => buildAgentName("no/slash")).toThrow(UsageError);
    expect(buildAgentPlatforms(undefined)).toEqual(["ios", "android"]);
    expect(buildAgentPlatforms("android, ios,ios")).toEqual(["ios", "android"]);
    expect(buildAgentPlatforms("ios")).toEqual(["ios"]);
    expect(() => buildAgentPlatforms("windows")).toThrow(UsageError);
    expect(() => buildAgentPlatforms("")).toThrow(UsageError);
  });

  it("stores the sha256 of a token the server takes, with an entry in every log", () => {
    const r = buildAgentAddSql(install(), "runners", ["ios", "android"]);
    expect(r.token).toMatch(/^odeon_ba_[A-Za-z0-9_-]{43}$/);
    expect(r.vars.hash).toBe(createHash("sha256").update(r.token).digest("hex"));
    expect(Object.values(r.vars)).not.toContain(r.token);
    expect(r.vars.platforms).toBe("ios,android");
    expect(r.sql.startsWith("BEGIN;")).toBe(true);
    expect(r.sql).toContain("INSERT INTO build_agents");
    expect(Object.values(r.vars)).toContain("operator.build_agent_add");
    expect(summaryOf(r.vars)).toMatchObject({
      command: "build-agents add",
      agentId: r.id,
      name: "runners",
      platforms: ["ios", "android"],
    });
    expect(JSON.stringify(summaryOf(r.vars))).not.toContain(r.token);
  });

  it("revokes the live agent an id or a name names", () => {
    const row = (id: string, name: string, revokedAt: string | null = null): BuildAgentRow => ({
      id,
      name,
      platforms: ["ios"],
      createdAt: "2026-12-16T10:00:00Z",
      lastSeenAt: null,
      revokedAt,
    });
    const agents = [
      row("1", "a"),
      row("2", "b", "2026-12-16T11:00:00Z"),
      row("3", "c"),
      row("4", "c"),
    ];
    expect(pickBuildAgent(agents, "a").id).toBe("1");
    expect(pickBuildAgent(agents, "3").id).toBe("3");
    expect(code(() => pickBuildAgent(agents, "b"))).toBe("agent_not_found");
    expect(code(() => pickBuildAgent(agents, "c"))).toBe("agent_ambiguous");
  });
});
