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

  it.each([
    ["DROP TABLE things;", "drop_table"],
    ["DROP TABLE IF EXISTS public.things CASCADE;", "drop_table"],
    ["ALTER TABLE things DROP COLUMN label;", "drop_column"],
    ["ALTER TABLE things DROP label;", "drop_column"],
    ["ALTER TABLE things RENAME COLUMN label TO title;", "rename"],
    ["ALTER TABLE things RENAME label TO title;", "rename"],
    ["ALTER TABLE things RENAME TO stuff;", "rename"],
    ["ALTER TABLE things ALTER COLUMN size TYPE bigint;", "alter_type"],
    ["ALTER TABLE things ALTER size SET DATA TYPE bigint;", "alter_type"],
    ["ALTER TABLE things ALTER COLUMN label SET NOT NULL;", "set_not_null"],
    ["ALTER TABLE things ADD COLUMN owner text NOT NULL;", "add_not_null_without_default"],
    [
      'ALTER TABLE "things" ADD "owner" text NOT NULL REFERENCES users (id);',
      "add_not_null_without_default",
    ],
  ])("rejects %s", (sql, rule) => {
    expect(rules(sql)).toEqual([rule]);
  });

  it("allows breaking changes to a table created in the same file", () => {
    expect(
      rules(
        "CREATE TABLE t2 (a int); ALTER TABLE t2 ADD b int NOT NULL; ALTER TABLE t2 DROP COLUMN a;",
      ),
    ).toEqual([]);
  });

  it("allows breaking changes in a contract migration that names an earlier one", () => {
    expect(rules("SELECT 1;", "-- contract: 0002\nALTER TABLE things DROP COLUMN label;")).toEqual(
      [],
    );
  });

  it("rejects a contract header that names no earlier migration", () => {
    expect(rules("-- contract: 0007\nALTER TABLE things DROP COLUMN label;")).toEqual([
      "bad_contract_header",
      "drop_column",
    ]);
    expect(rules("-- contract: 0002\nSELECT 1;")).toEqual(["bad_contract_header"]);
  });

  it("ignores statements inside function bodies and strings", () => {
    expect(
      rules(`
        CREATE FUNCTION f() RETURNS void LANGUAGE plpgsql AS $$ BEGIN DROP TABLE things; END $$;
        INSERT INTO things (label) VALUES ('DROP TABLE things;');
        -- DROP TABLE things;
      `),
    ).toEqual([]);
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

  it("catches org_id added to an existing table", () => {
    expect(rules("ALTER TABLE things ADD COLUMN org_id text;")).toEqual([
      "rls_not_enabled",
      "rls_not_forced",
      "rls_no_policy",
    ]);
  });

  it("catches RLS turned off later", () => {
    expect(rules("ALTER TABLE tenant_things NO FORCE ROW LEVEL SECURITY;")).toEqual([
      "rls_not_forced",
    ]);
    expect(rules("DROP POLICY org_isolation ON tenant_things;")).toEqual(["rls_no_policy"]);
  });

  it("accepts a fully protected table", () => {
    expect(
      rules(`
        CREATE TABLE ok (id int, org_id text);
        ALTER TABLE ok ENABLE ROW LEVEL SECURITY;
        ALTER TABLE ok FORCE ROW LEVEL SECURITY;
        CREATE POLICY p ON ok USING (org_id = current_setting('odeon.org_id', true));
      `),
    ).toEqual([]);
  });
});
