import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseEnv, setEnvValues } from "./env.ts";
import { CliError } from "./errors.ts";
import { run, runOk, type RunOptions, type RunResult } from "./exec.ts";
import {
  externalComposeArgs,
  externalDbOf,
  libpqEnv,
  pgclientArgs,
  urlTlsParams,
  type ExternalDb,
} from "./external-db.ts";
import { MIGRATION_STATUS_JS, READYZ_JS } from "./in-container.ts";

/** The image Compose builds from the checkout when ODEON_IMAGE is unset (deploy/compose). */
export const DEV_IMAGE = "openodeon/server:dev";

const COMPOSE_FILE = "docker-compose.yml";

/**
 * The install directory: `--dir`, else the current directory when it holds docker-compose.yml,
 * else deploy/compose of the checkout around the current directory or around this CLI.
 */
export function resolveInstallDir(dir?: string): string {
  if (dir) {
    const d = resolve(dir);
    if (!existsSync(join(d, COMPOSE_FILE))) {
      throw new CliError("no_install", `${d} has no ${COMPOSE_FILE}`);
    }
    return d;
  }
  if (existsSync(join(process.cwd(), COMPOSE_FILE))) return process.cwd();
  for (const start of [process.cwd(), import.meta.dirname]) {
    for (let d = start; ; d = dirname(d)) {
      const c = join(d, "deploy", "compose");
      if (existsSync(join(c, COMPOSE_FILE))) return c;
      if (dirname(d) === d) break;
    }
  }
  throw new CliError("no_install", `no install found: pass --dir <dir with ${COMPOSE_FILE}>`);
}

export interface MigrationState {
  /** Highest migration the image's code ships. */
  codeHead: number;
  /** sha256 of each migration file in the image, by version. */
  checksums: Record<string, string>;
  applied: { version: number; name: string; release: string | null }[];
  pending: string[];
  changed: string[];
  unknown: string[];
  upToDate: boolean;
  /**
   * graphile-worker's schema, which the migrate step installs: newest applied and newest shipped
   * migration.
   */
  workerSchema: { applied: number | null; head: number; upToDate: boolean };
}

export interface ContainerState {
  Service: string;
  State: string;
  Health: string;
  ExitCode: number;
  Image: string;
  ID: string;
}

/** One Compose install: a directory with docker-compose.yml and .env. */
export class Install {
  readonly dir: string;
  readonly envFile: string;
  readonly composeFile: string;

  constructor(dir: string) {
    this.dir = dir;
    this.envFile = join(dir, ".env");
    this.composeFile = join(dir, COMPOSE_FILE);
  }

  hasEnv(): boolean {
    return existsSync(this.envFile);
  }

  env(): Map<string, string> {
    if (!this.hasEnv()) {
      throw new CliError("no_env", `${this.envFile} does not exist: run \`odeon init\` first`);
    }
    return parseEnv(readFileSync(this.envFile, "utf8"));
  }

  /** Rewrites values in .env, keeping its comments and layout. */
  setEnv(values: Record<string, string>): void {
    writeFileSync(this.envFile, setEnvValues(readFileSync(this.envFile, "utf8"), values), {
      mode: 0o600,
    });
  }

  private get(key: string, fallback: string): string {
    return this.env().get(key) || fallback;
  }
  get owner(): string {
    return this.get("ODEON_PG_OWNER_USER", "odeon_owner");
  }
  get database(): string {
    return this.get("ODEON_PG_DATABASE", "openodeon");
  }
  get filesDriver(): "local" | "s3" {
    return this.get("ODEON_FILES_DRIVER", "local") === "s3" ? "s3" : "local";
  }
  get image(): string {
    return this.get("ODEON_IMAGE", DEV_IMAGE);
  }
  /** ODEON_SITE_IMAGE as .env has it; empty means Compose's default. */
  get siteImage(): string {
    return this.env().get("ODEON_SITE_IMAGE") ?? "";
  }
  /** ODEON_CADDY_IMAGE as .env has it; empty means the digest in docker-compose.yml. */
  get caddyImage(): string {
    return this.env().get("ODEON_CADDY_IMAGE") ?? "";
  }
  /** ODEON_RELEASE, or null for a development build. */
  get release(): string | null {
    return this.env().get("ODEON_RELEASE") || null;
  }
  /**
   * The external database (`ODEON_PG_HOST`), or null when the database is the Compose
   * `postgres` service.
   */
  get externalDb(): ExternalDb | null {
    return externalDbOf(this.env());
  }

  /** Major of the external database's server, once asked: the `pgclient` image to use. */
  private pgMajor: number | null = null;

  /**
   * `docker compose` for this install. Inherited ODEON_* and COMPOSE_* variables are dropped, because
   * Compose lets the shell override .env and the install's .env must be what runs. `env` sets
   * values on purpose (an upgrade runs the new image before it is written to .env).
   */
  compose(args: string[], o: RunOptions = {}): Promise<RunResult> {
    if (this.hasEnv() && this.externalDb) args = externalComposeArgs(args);
    return run(
      "docker",
      [
        "compose",
        "--project-directory",
        this.dir,
        "-f",
        this.composeFile,
        "--env-file",
        this.envFile,
        ...args,
      ],
      { ...o, dropEnv: (k) => k.startsWith("ODEON_") || k.startsWith("COMPOSE_") },
    );
  }

  async composeOk(args: string[], o: RunOptions = {}): Promise<RunResult> {
    const r = await this.compose(args, o);
    if (r.code !== 0) {
      const tail = r.stderr.trim().split("\n").slice(-15).join("\n");
      throw new CliError(
        "compose_failed",
        `docker compose ${args.slice(0, 4).join(" ")} exited ${r.code}\n${tail}`,
      );
    }
    return r;
  }

  /** Containers of this install, stopped ones included. */
  async containers(): Promise<ContainerState[]> {
    const r = await this.composeOk(["ps", "--all", "--format", "json"]);
    const text = r.stdout.trim();
    if (!text) return [];
    if (text.startsWith("[")) return JSON.parse(text) as ContainerState[];
    return text.split("\n").map((l) => JSON.parse(l) as ContainerState);
  }

  async container(service: string): Promise<ContainerState | undefined> {
    return (await this.containers()).find((c) => c.Service === service);
  }

  /**
   * The database answers: the postgres container is running and healthy, or, for an external
   * database, a query through `pgclient` succeeds.
   */
  async postgresHealthy(): Promise<boolean> {
    if (this.externalDb) return (await this.externalProbe()).ok;
    const c = await this.container("postgres");
    return c?.State === "running" && c.Health === "healthy";
  }

  /** Asks the external database for its major. Remembers it for the `pgclient` image. */
  async externalProbe(): Promise<{ ok: boolean; major: number | null; error: string }> {
    const db = this.externalDb!;
    const env = libpqEnv(db);
    const r = await this.compose(
      pgclientArgs(env, ["psql", "-X", "-A", "-t", "-c", "SHOW server_version_num"]),
      { env: { ...env, ODEON_PG_CLIENT_MAJOR: String(this.pgMajor ?? 17) } },
    );
    const num = Number(r.stdout.trim());
    if (r.code !== 0 || !Number.isFinite(num) || num <= 0) {
      const error = r.stderr.trim().split("\n").at(-1) ?? "";
      return { ok: false, major: null, error };
    }
    this.pgMajor = Math.floor(num / 10000);
    return { ok: true, major: this.pgMajor, error: "" };
  }

  /**
   * Runs a client tool (psql, pg_dump, pg_restore) as the owner: in the postgres container, or in
   * a throwaway `pgclient` container of the server's major for an external database. `pgOptions`
   * becomes PGOPTIONS (session settings).
   */
  async pgTool(
    cmd: string[],
    o: RunOptions & { pgOptions?: string; database?: string } = {},
  ): Promise<RunResult> {
    const { pgOptions, database, ...ro } = o;
    const db = this.externalDb;
    if (!db) {
      const env: Record<string, string> = pgOptions ? { PGOPTIONS: pgOptions } : {};
      return this.composeOk(
        [
          "exec",
          "-T",
          ...Object.keys(env).flatMap((k) => ["-e", k]),
          "postgres",
          ...cmd,
          "-U",
          this.owner,
          "-d",
          database ?? this.database,
        ],
        { ...ro, env: { ...ro.env, ...env } },
      );
    }
    if (this.pgMajor === null) {
      const p = await this.externalProbe();
      if (!p.ok) {
        throw new CliError(
          "postgres_unreachable",
          `the external database ${db.host}:${db.port} does not answer: ${p.error}`,
        );
      }
    }
    const env = libpqEnv(db, pgOptions ? { PGOPTIONS: pgOptions } : {});
    // pg_restore without -d writes SQL to stdout instead of connecting, so always name it.
    return this.composeOk(pgclientArgs(env, [...cmd, "-d", database ?? db.database]), {
      ...ro,
      env: { ...ro.env, ...env, ODEON_PG_CLIENT_MAJOR: String(this.pgMajor) },
    });
  }

  /** Runs SQL through psql as the owner (see `pgTool`). `vars` become psql :'vars'. */
  async psql(
    sql: string,
    vars: Record<string, string> = {},
    database = this.database,
  ): Promise<string> {
    const v = Object.entries(vars).flatMap(([k, val]) => ["-v", `${k}=${val}`]);
    const r = await this.pgTool(
      ["psql", "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", ...v, "-f", "-"],
      { input: sql, database },
    );
    return r.stdout.trim();
  }

  /**
   * Runs one of the in-container programs in a fresh container of `service`. `env` sets values for
   * Compose's own interpolation; `pass` are variables handed to the container by name (their
   * values travel in the environment, never on a command line); `volumes` are bind mounts
   * (`/host/dir:/path[:ro]`).
   */
  async runJs<T>(
    service: "migrate" | "server",
    js: string,
    env: Record<string, string> = {},
    o: { pass?: Record<string, string>; volumes?: string[]; user?: string } = {},
  ): Promise<T> {
    const pass = o.pass ?? {};
    const r = await this.composeOk(
      [
        "run",
        "--rm",
        "--no-deps",
        "-T",
        ...(o.user ? ["--user", o.user] : []),
        ...Object.keys(pass).flatMap((k) => ["-e", k]),
        ...(o.volumes ?? []).flatMap((v) => ["-v", v]),
        service,
        "node",
        "--input-type=module",
        "-",
      ],
      { input: js, env: { ...env, ...pass } },
    );
    const line = r.stdout.trim().split("\n").at(-1) ?? "";
    try {
      return JSON.parse(line) as T;
    } catch {
      throw new CliError(
        "bad_output",
        `unexpected output from ${service}: ${r.stdout.slice(0, 300)}`,
      );
    }
  }

  /**
   * The owner's connection URL as the install's containers reach the database (the Compose
   * `postgres` service, or ODEON_PG_HOST), for a program that must act as the owner in the server
   * image (`odeon org import`). Handed to the container by name, never on a command line.
   */
  ownerDatabaseUrl(): string {
    const ext = this.externalDb;
    const env = this.env();
    const user = encodeURIComponent(ext?.user ?? this.owner);
    const password = encodeURIComponent(ext?.password ?? env.get("ODEON_PG_OWNER_PASSWORD") ?? "");
    const host = ext ? `${ext.host}:${ext.port}` : "postgres:5432";
    const db = encodeURIComponent(ext?.database ?? this.database);
    return `postgres://${user}:${password}@${host}/${db}${ext ? urlTlsParams(ext) : ""}`;
  }

  /** Migration status of the database against the migrations in `image` (default: the install's). */
  migrationStatus(image?: string): Promise<MigrationState> {
    return this.runJs<MigrationState>(
      "migrate",
      MIGRATION_STATUS_JS,
      image ? { ODEON_IMAGE: image } : {},
    );
  }

  /** GET /readyz inside the running server container. */
  async readyz(): Promise<{ status: number; body: string }> {
    const r = await this.compose(["exec", "-T", "server", "node", "--input-type=module", "-"], {
      input: READYZ_JS,
    });
    if (r.code !== 0)
      return { status: 0, body: r.stderr.trim().split("\n").at(-1) ?? "server not running" };
    return JSON.parse(r.stdout.trim().split("\n").at(-1) ?? "{}") as {
      status: number;
      body: string;
    };
  }

  /** Polls /readyz until it answers 200. Throws after `timeoutMs`. */
  async waitReady(timeoutMs = 180_000): Promise<void> {
    const until = Date.now() + timeoutMs;
    let last = { status: 0, body: "" };
    while (Date.now() < until) {
      last = await this.readyz();
      if (last.status === 200) return;
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new CliError("not_ready", `server did not become ready: ${last.status} ${last.body}`);
  }

  /** Starts the postgres container, unless the database is external. */
  async startPostgres(): Promise<void> {
    if (!this.externalDb) await this.composeOk(["up", "-d", "postgres"]);
  }

  /** Waits until the postgres container reports healthy, or the external database answers. */
  async waitPostgres(timeoutMs = 120_000): Promise<void> {
    const db = this.externalDb;
    const until = Date.now() + (db ? Math.min(timeoutMs, 30_000) : timeoutMs);
    let error = "";
    while (Date.now() < until) {
      if (db) {
        const p = await this.externalProbe();
        if (p.ok) return;
        error = p.error;
      } else if (await this.postgresHealthy()) return;
      await new Promise((r) => setTimeout(r, 1000));
    }
    throw db
      ? new CliError(
          "postgres_unreachable",
          `the external database ${db.host}:${db.port} does not answer: ${error}`,
        )
      : new CliError("postgres_unhealthy", "postgres did not become healthy");
  }

  /** Image id (sha256:…) of the running server container, or null. */
  serverImageId(): Promise<string | null> {
    return this.imageIdOf("server");
  }

  /** Image id (sha256:…) of a running service's container, or null. */
  async imageIdOf(service: string): Promise<string | null> {
    const c = await this.container(service);
    if (!c || c.State !== "running") return null;
    const r = await runOk("docker", ["inspect", "--format", "{{.Image}}", c.ID]);
    return r.stdout.trim();
  }

  /**
   * Waits until a service's container is running and its health check passes (running is enough
   * for a container without one). Throws after `timeoutMs`.
   */
  async waitHealthy(service: string, timeoutMs = 120_000): Promise<void> {
    const until = Date.now() + timeoutMs;
    let last: ContainerState | undefined;
    while (Date.now() < until) {
      last = await this.container(service);
      if (last?.State === "running" && (last.Health === "healthy" || last.Health === "")) return;
      if (last?.Health === "unhealthy") break;
      if (last && !["running", "created", "restarting"].includes(last.State)) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new CliError(
      "not_healthy",
      `${service} did not become healthy: ${last ? `${last.State} ${last.Health}`.trim() : "no container"}`,
    );
  }
}

/** Image id (config digest) of a local image, or null when it is not on this host. */
export async function localImageId(ref: string): Promise<string | null> {
  const r = await run("docker", ["image", "inspect", "--format", "{{.Id}}", ref]);
  return r.code === 0 ? r.stdout.trim() : null;
}

/** The release source next to an install: deploy/releases when the install is deploy/compose. */
export function defaultReleasesDir(installDir: string): string {
  return join(installDir, "..", "releases");
}
