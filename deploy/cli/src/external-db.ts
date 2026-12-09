// An install whose database is not the Compose `postgres` service but an external Postgres (a
// managed one such as AWS RDS): `ODEON_PG_HOST` in .env.
//
// The CLI still never connects from the host. psql, pg_dump and pg_restore run in a throwaway
// container of the Compose `pgclient` service, `postgres:<major>` of the server's own major, on the
// install's Compose network, so they reach the database the way the migrate step and the server do.
// The connection settings are passed as libpq's PG* variables through the environment of
// `docker compose run` (`-e NAME` without a value), never on a command line.
//
// TLS (ODEON_PG_SSLMODE): `verify-full` checks the server's certificate and its host name, against
// the public certificate authorities or, with ODEON_PG_SSLROOTCERT, against that file alone, which
// docker-compose.yml mounts in the migrate step, the server and `pgclient` at PG_CA_PATH.
import { CliError } from "./errors.ts";

/** The connection to an external database, from .env. */
export interface ExternalDb {
  host: string;
  port: string;
  user: string;
  password: string;
  database: string;
  /** ODEON_PG_SSLMODE as written: "", "disable", "no-verify" or "verify-full". */
  sslmode: string;
  /** ODEON_PG_SSLROOTCERT: the host's path of the authority's certificates, or "". */
  sslrootcert: string;
}

/**
 * ODEON_PG_SSLMODE values that mean the same to the server's driver (node-postgres) and, once
 * `libpqEnv` has translated them, to libpq. Not `require` and `verify-ca`: node-postgres reads
 * both as `verify-full`, libpq does not.
 */
export const SSLMODES = ["", "disable", "no-verify", "verify-full"] as const;

/** Where the containers see ODEON_PG_SSLROOTCERT's file. */
export const PG_CA_PATH = "/etc/odeon/pg-ca.pem";

/** The external database .env names, or null when the install uses the Compose `postgres` service. */
export function externalDbOf(env: Map<string, string>): ExternalDb | null {
  const host = env.get("ODEON_PG_HOST") ?? "";
  if (!host) return null;
  const sslmode = env.get("ODEON_PG_SSLMODE") ?? "";
  if (!(SSLMODES as readonly string[]).includes(sslmode)) {
    throw new CliError(
      "bad_config",
      `ODEON_PG_SSLMODE is ${sslmode}: empty, disable, no-verify or verify-full`,
    );
  }
  const sslrootcert = env.get("ODEON_PG_SSLROOTCERT") ?? "";
  if (sslrootcert && sslmode !== "verify-full") {
    throw new CliError(
      "bad_config",
      "ODEON_PG_SSLROOTCERT is set: it needs ODEON_PG_SSLMODE=verify-full",
    );
  }
  // Compose takes a bare name for a volume's, not a file's.
  if (sslrootcert && !/^\.{0,2}\//.test(sslrootcert)) {
    throw new CliError(
      "bad_config",
      `ODEON_PG_SSLROOTCERT is ${sslrootcert}: a path that starts with / or ./ (from the install directory)`,
    );
  }
  const port = env.get("ODEON_PG_PORT") || "5432";
  if (!/^\d{1,5}$/.test(port)) throw new CliError("bad_config", `ODEON_PG_PORT is ${port}`);
  return {
    host,
    port,
    user: env.get("ODEON_PG_OWNER_USER") || "odeon_owner",
    password: env.get("ODEON_PG_OWNER_PASSWORD") ?? "",
    database: env.get("ODEON_PG_DATABASE") || "openodeon",
    sslmode,
    sslrootcert,
  };
}

/** The query string of a node-postgres URL to the database: "" or `?sslmode=...`. */
export function urlTlsParams(db: ExternalDb): string {
  if (!db.sslmode) return "";
  return `?sslmode=${db.sslmode}${db.sslrootcert ? `&sslrootcert=${PG_CA_PATH}` : ""}`;
}

/**
 * libpq's variables for the owner's connection. `no-verify` is node-postgres's name for TLS
 * without a certificate check, which libpq calls `require`. `verify-full` checks against
 * ODEON_PG_SSLROOTCERT's file, or without one against the certificate authorities the `pgclient`
 * image carries (libpq's `system`). Empty leaves libpq's default (`prefer`: TLS when the server
 * offers it).
 */
export function libpqEnv(
  db: ExternalDb,
  extra: Record<string, string> = {},
): Record<string, string> {
  const env: Record<string, string> = {
    PGHOST: db.host,
    PGPORT: db.port,
    PGUSER: db.user,
    PGPASSWORD: db.password,
    PGDATABASE: db.database,
    PGAPPNAME: "odeon",
    PGCONNECT_TIMEOUT: "10",
    ...extra,
  };
  if (db.sslmode === "disable") env.PGSSLMODE = "disable";
  if (db.sslmode === "no-verify") env.PGSSLMODE = "require";
  if (db.sslmode === "verify-full") {
    env.PGSSLMODE = "verify-full";
    env.PGSSLROOTCERT = db.sslrootcert ? PG_CA_PATH : "system";
  }
  return env;
}

/**
 * `docker compose` arguments that run `cmd` in a throwaway `pgclient` container with `env` passed
 * by name: the values travel in the environment of the `docker compose` process (see `pgclientEnv`).
 */
export function pgclientArgs(env: Record<string, string>, cmd: string[]): string[] {
  return [
    "run",
    "--rm",
    "--no-deps",
    "-T",
    ...Object.keys(env).flatMap((k) => ["-e", k]),
    "pgclient",
    ...cmd,
  ];
}

/**
 * With an external database the `postgres` service must not start: `up` gets `--scale postgres=0`
 * and `run` gets `--no-deps` (the migrate step's dependency on it is not required, but `run`
 * would still start it). Other commands are left as they are.
 */
export function externalComposeArgs(args: string[]): string[] {
  const [verb, ...rest] = args;
  if (verb === "up" && !rest.includes("postgres")) return ["up", "--scale", "postgres=0", ...rest];
  if (verb === "run" && !rest.includes("--no-deps")) return ["run", "--no-deps", ...rest];
  return args;
}
