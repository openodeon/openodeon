// A throwaway Compose install for the release scripts: a copy of deploy/compose in a temporary
// directory, under its own project name and ports, driven through the odeon CLI like a real one.
// Used to make a release's database dump (dump.ts) and to upgrade old dumps (upgrade-dumps.test.ts).
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateEnv } from "../../deploy/cli/src/env.ts";

export const repo = join(import.meta.dirname, "..", "..");
const cli = join(repo, "deploy", "cli", "src", "main.ts");

export interface OdeonResult {
  code: number;
  json: { ok: boolean; error?: { code: string; message: string }; [k: string]: unknown };
}

export function sh(cmd: string, args: string[], o: { input?: string; cwd?: string } = {}): string {
  return execFileSync(cmd, args, {
    cwd: o.cwd,
    input: o.input,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    stdio: ["pipe", "pipe", "pipe"],
  });
}

/** `X-Odeon-Client` of an app at a protocol version (caps hash of nothing: the header is lenient). */
export const appClient = (proto: number) => ({
  "x-odeon-client": `ios/1.0.0 (build 1; proto ${proto}; caps ${"0".repeat(64)})`,
});

export class TempInstall {
  readonly tmp = mkdtempSync(join(tmpdir(), "odeon-release-"));
  readonly dir = join(this.tmp, "install");
  readonly project = `odeon-release-${Math.random().toString(36).slice(2, 8)}`;
  readonly port = 42000 + Math.floor(Math.random() * 8000);
  readonly base = `http://127.0.0.1:${this.port}`;
  /** Values every install of the release scripts gets: its own ports and project name. */
  readonly env: Record<string, string>;

  constructor(images: { server: string; site?: string }, extra: Record<string, string> = {}) {
    mkdirSync(this.dir);
    for (const f of ["docker-compose.yml", ".env.example"])
      copyFileSync(join(repo, "deploy", "compose", f), join(this.dir, f));
    this.env = {
      COMPOSE_PROJECT_NAME: this.project,
      // No Caddy: the release scripts reach the server and the site on their loopback ports.
      COMPOSE_PROFILES: "",
      ODEON_HTTP_PORT: String(this.port),
      ODEON_PG_HOST_PORT: String(this.port + 1),
      ODEON_SITE_HTTP_PORT: String(this.port + 2),
      ODEON_BASE_URL: this.base,
      ODEON_IMAGE: images.server,
      ...(images.site ? { ODEON_SITE_IMAGE: images.site } : {}),
      ...extra,
    };
  }

  /** Writes .env the way `odeon init` does, for an install that starts from a restore. */
  writeEnv(): void {
    const example = readFileSync(join(this.dir, ".env.example"), "utf8");
    writeFileSync(join(this.dir, ".env"), generateEnv(example, this.env), { mode: 0o600 });
  }

  /** Runs the odeon CLI against this install with --json. Never throws on a failed command. */
  odeon(...args: string[]): OdeonResult {
    const r = spawnSync("node", [cli, ...args, "--dir", this.dir, "--json"], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "inherit"],
    });
    try {
      return { code: r.status ?? 1, json: JSON.parse(r.stdout) as OdeonResult["json"] };
    } catch {
      throw new Error(`odeon ${args.join(" ")}: no JSON output (exit ${r.status})\n${r.stdout}`);
    }
  }

  /** Like odeon(), but throws unless the command succeeded. */
  odeonOk<T = OdeonResult["json"]>(...args: string[]): T {
    const r = this.odeon(...args);
    if (!r.json.ok) throw new Error(`odeon ${args[0]} failed: ${JSON.stringify(r.json.error)}`);
    return r.json as T;
  }

  compose(...args: string[]): string {
    return sh("docker", ["compose", "--project-directory", this.dir, ...args]);
  }

  /** SQL as the owner, in the postgres container. Rows as `a|b` lines. */
  psql(sql: string): string {
    return sh(
      "docker",
      [
        "compose",
        "--project-directory",
        this.dir,
        "exec",
        "-T",
        "postgres",
        "psql",
        "-X",
        "-q",
        "-v",
        "ON_ERROR_STOP=1",
        "-U",
        "odeon_owner",
        "-d",
        "openodeon",
        "-At",
        "-f",
        "-",
      ],
      { input: sql },
    ).trim();
  }

  /** Runs a JavaScript module (stdin) in a fresh `service` container; returns its last line as JSON. */
  runJs<T>(service: "server" | "migrate", js: string): T {
    const out = sh(
      "docker",
      [
        "compose",
        "--project-directory",
        this.dir,
        "run",
        "--rm",
        "--no-deps",
        "-T",
        service,
        "node",
        "--input-type=module",
        "-",
      ],
      { input: js },
    );
    return JSON.parse(out.trim().split("\n").at(-1)!) as T;
  }

  async api(
    path: string,
    init: RequestInit & { cookie?: string; json?: unknown } = {},
  ): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("origin", this.base);
    if (init.cookie) headers.set("cookie", init.cookie);
    let body = init.body;
    if (init.json !== undefined) {
      headers.set("content-type", "application/json");
      body = JSON.stringify(init.json);
    }
    try {
      return await fetch(this.base + path, { ...init, headers, body });
    } catch {
      // A keep-alive socket to a container that was replaced: retry once on a new one.
      return fetch(this.base + path, { ...init, headers, body });
    }
  }

  /** Email-code sign-in, reading the code from the server log (no SMTP). Returns the cookie. */
  async signIn(email: string, orgSlug: string): Promise<string> {
    const sent = await this.api("/api/auth/email-otp/send-verification-otp", {
      method: "POST",
      json: { email, type: "sign-in" },
    });
    if (sent.status !== 200) throw new Error(`send otp: ${sent.status} ${await sent.text()}`);
    const line = this.compose("logs", "--no-log-prefix", "server")
      .split("\n")
      .findLast((l) => l.includes('"auth.otp"') && l.includes(email));
    const otp = line && /"otp":"(\d+)"/.exec(line)?.[1];
    if (!otp) throw new Error("no sign-in code in the server log");
    const res = await this.api("/api/auth/sign-in/email-otp", {
      method: "POST",
      json: { email, otp },
    });
    if (res.status !== 200) throw new Error(`sign in: ${res.status} ${await res.text()}`);
    const cookie = res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    const active = await this.api("/api/auth/organization/set-active", {
      method: "POST",
      cookie,
      json: { organizationSlug: orgSlug },
    });
    if (active.status !== 200) throw new Error(`set active org: ${active.status}`);
    return cookie;
  }

  /** Stops the install and removes its containers, volumes and directory. */
  remove(): void {
    spawnSync(
      "docker",
      ["compose", "--project-directory", this.dir, "down", "-v", "--remove-orphans"],
      { stdio: "ignore" },
    );
    rmSync(this.tmp, { recursive: true, force: true });
  }
}
