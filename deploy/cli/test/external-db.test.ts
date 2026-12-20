import { describe, expect, it } from "vitest";
import {
  externalDbOf,
  libpqEnv,
  PG_CA_PATH,
  pgclientArgs,
  urlTlsParams,
} from "../src/external-db.ts";

const env = (o: Record<string, string>) => new Map(Object.entries(o));

describe("external database settings", () => {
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

  it("passes the connection by name only: the password is never an argument", () => {
    const db = externalDbOf(env({ ODEON_PG_HOST: "h", ODEON_PG_OWNER_PASSWORD: "s3cret" }))!;
    const args = pgclientArgs(libpqEnv(db), ["pg_dump", "-Fc"]);
    expect(args.join(" ")).not.toContain("s3cret");
    expect(args).toContain("PGPASSWORD");
    expect(args.slice(-3)).toEqual(["pgclient", "pg_dump", "-Fc"]);
  });
});
