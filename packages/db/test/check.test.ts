import { describe, expect, it } from "vitest";
import { checkMigrations, type CheckInput } from "../src/check.ts";
import { readMigrations } from "../src/runner.ts";

const base: CheckInput = {
  version: 1,
  name: "base",
  sql: `
    CREATE TABLE things (id uuid PRIMARY KEY, label text, size int);
    CREATE TABLE tenant_things (
      id uuid PRIMARY KEY,
      org_id text NOT NULL,
      CONSTRAINT x CHECK (true)
    );
    ALTER TABLE tenant_things ENABLE ROW LEVEL SECURITY;
    ALTER TABLE tenant_things FORCE ROW LEVEL SECURITY;
    CREATE POLICY org_isolation ON tenant_things USING (org_id = current_setting('odeon.org_id', true));
  `,
};

const rules = (...later: string[]) =>
  checkMigrations([
    base,
    ...later.map((sql, i) => ({ version: i + 2, name: `m${i + 2}`, sql })),
  ]).map((v) => v.rule);

describe("expand/contract check", () => {
  it("passes the repository's migrations", () => {
    expect(checkMigrations(readMigrations())).toEqual([]);
  });

  it("allows additive changes", () => {
    expect(
      rules(`
        ALTER TABLE things ADD COLUMN note text;
        ALTER TABLE things ADD COLUMN flag boolean NOT NULL DEFAULT false;
        CREATE INDEX things_label_idx ON things (label);
        CREATE TABLE fresh (id int);
        ALTER TABLE things DROP CONSTRAINT things_pkey;
      `),
    ).toEqual([]);
  });

  it("allows breaking changes in a contract migration that names an earlier one", () => {
    expect(rules("SELECT 1;", "-- contract: 0002\nALTER TABLE things DROP COLUMN label;")).toEqual(
      [],
    );
  });
});

describe("RLS check", () => {
  it("requires ENABLE, FORCE and a policy on a new table with org_id", () => {
    expect(rules("CREATE TABLE leaky (id int, org_id text NOT NULL);")).toEqual([
      "rls_not_enabled",
      "rls_not_forced",
      "rls_no_policy",
    ]);
    expect(
      rules("CREATE TABLE half (org_id text); ALTER TABLE half ENABLE ROW LEVEL SECURITY;"),
    ).toEqual(["rls_not_forced", "rls_no_policy"]);
  });

  it("catches RLS turned off later", () => {
    expect(rules("ALTER TABLE tenant_things NO FORCE ROW LEVEL SECURITY;")).toEqual([
      "rls_not_forced",
    ]);
    expect(rules("DROP POLICY org_isolation ON tenant_things;")).toEqual(["rls_no_policy"]);
  });
});
