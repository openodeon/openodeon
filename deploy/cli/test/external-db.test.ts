import { describe, expect, it } from "vitest";
import { CliError } from "../src/errors.ts";
import {
  externalComposeArgs,
  externalDbOf,
  libpqEnv,
  PG_CA_PATH,
  pgclientArgs,
  urlTlsParams,
} from "../src/external-db.ts";
import { acrossOrgsSql, backupPolicies, DROP_BACKUP_POLICIES_SQL } from "../src/owner-rls.ts";

const env = (o: Record<string, string>) => new Map(Object.entries(o));

describe("external database settings", () => {
  it("is off without ODEON_PG_HOST", () => {
    expect(externalDbOf(env({ ODEON_PG_HOST: "" }))).toBeNull();
    expect(externalDbOf(env({}))).toBeNull();
  });

  it("reads the owner's connection from .env, with defaults", () => {
    expect(
      externalDbOf(env({ ODEON_PG_HOST: "db.example", ODEON_PG_OWNER_PASSWORD: "pw" })),
    ).toEqual({
      host: "db.example",
      port: "5432",
      user: "odeon_owner",
      password: "pw",
      database: "openodeon",
      sslmode: "",
      sslrootcert: "",
    });
  });

  it("refuses sslmodes node-postgres and libpq do not share, and a bad port", () => {
    for (const sslmode of ["require", "verify-ca", "x"]) {
      expect(() => externalDbOf(env({ ODEON_PG_HOST: "h", ODEON_PG_SSLMODE: sslmode }))).toThrow(
        CliError,
      );
    }
    expect(() => externalDbOf(env({ ODEON_PG_HOST: "h", ODEON_PG_PORT: "5432x" }))).toThrow(
      CliError,
    );
  });

  it("gives libpq `require` for node-postgres's `no-verify`", () => {
    const db = externalDbOf(env({ ODEON_PG_HOST: "h", ODEON_PG_SSLMODE: "no-verify" }))!;
    expect(libpqEnv(db).PGSSLMODE).toBe("require");
    const plain = externalDbOf(env({ ODEON_PG_HOST: "h" }))!;
    expect(libpqEnv(plain).PGSSLMODE).toBeUndefined();
  });

  it("verifies the certificate against the public authorities, or against a file", () => {
    const system = externalDbOf(env({ ODEON_PG_HOST: "h", ODEON_PG_SSLMODE: "verify-full" }))!;
    expect(libpqEnv(system)).toMatchObject({ PGSSLMODE: "verify-full", PGSSLROOTCERT: "system" });
    expect(urlTlsParams(system)).toBe("?sslmode=verify-full");
    const file = externalDbOf(
      env({
        ODEON_PG_HOST: "h",
        ODEON_PG_SSLMODE: "verify-full",
        ODEON_PG_SSLROOTCERT: "./rds-ca.pem",
      }),
    )!;
    expect(libpqEnv(file)).toMatchObject({ PGSSLMODE: "verify-full", PGSSLROOTCERT: PG_CA_PATH });
    expect(urlTlsParams(file)).toBe(`?sslmode=verify-full&sslrootcert=${PG_CA_PATH}`);
    // Without TLS settings nothing is added, and an unverified connection names no authority.
    expect(urlTlsParams(externalDbOf(env({ ODEON_PG_HOST: "h" }))!)).toBe("");
    expect(libpqEnv(externalDbOf(env({ ODEON_PG_HOST: "h" }))!).PGSSLROOTCERT).toBeUndefined();
  });

  it("refuses a certificate file without verify-full, and one Compose would take for a volume", () => {
    const bad: Record<string, string>[] = [
      { ODEON_PG_SSLROOTCERT: "./ca.pem" },
      { ODEON_PG_SSLROOTCERT: "./ca.pem", ODEON_PG_SSLMODE: "no-verify" },
      { ODEON_PG_SSLROOTCERT: "ca.pem", ODEON_PG_SSLMODE: "verify-full" },
    ];
    for (const o of bad) {
      expect(() => externalDbOf(env({ ODEON_PG_HOST: "h", ...o }))).toThrow(CliError);
    }
  });

  it("passes the connection by name only: the password is never an argument", () => {
    const db = externalDbOf(env({ ODEON_PG_HOST: "h", ODEON_PG_OWNER_PASSWORD: "s3cret" }))!;
    const args = pgclientArgs(libpqEnv(db), ["pg_dump", "-Fc"]);
    expect(args.join(" ")).not.toContain("s3cret");
    expect(args).toContain("PGPASSWORD");
    expect(args.slice(-3)).toEqual(["pgclient", "pg_dump", "-Fc"]);
  });

  it("keeps the postgres service from starting", () => {
    expect(externalComposeArgs(["up", "-d"])).toEqual(["up", "--scale", "postgres=0", "-d"]);
    expect(externalComposeArgs(["run", "--rm", "migrate"])).toEqual([
      "run",
      "--no-deps",
      "--rm",
      "migrate",
    ]);
    expect(externalComposeArgs(["run", "--rm", "--no-deps", "server"])).toEqual([
      "run",
      "--rm",
      "--no-deps",
      "server",
    ]);
    expect(externalComposeArgs(["stop", "server"])).toEqual(["stop", "server"]);
  });
});

describe("owner and row-level security", () => {
  it("runs a select per organization with its parameters as settings", () => {
    const q = acrossOrgsSql("SELECT current_setting('odeon.arg_slug') AS s", { slug: "a'b" });
    expect(q.vars).toEqual({ p0: "a'b" });
    expect(q.sql).toContain("SET odeon.arg_slug TO :'p0';");
    expect(q.sql).toContain("set_config('odeon.org_id', o, true)");
    expect(() => acrossOrgsSql("SELECT 1", { "bad-name": "x" })).toThrow();
  });

  it("names a backup's policies by its token", () => {
    const p = backupPolicies("abc");
    expect(p.name).toBe("odeon_backup_read_abc");
    expect(p.pgOptions).toBe("-c odeon.backup=abc");
    expect(p.create).toContain("\\gexec");
    expect(DROP_BACKUP_POLICIES_SQL).toContain("LIKE 'odeon\\_backup\\_read\\_%'");
  });
});
