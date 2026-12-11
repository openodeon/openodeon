/**
 * A session with a running demo install, for a script: which installs run, and one of the demo's
 * people signed in to the management API. The sign-in code is read from the install's server log
 * (the server writes it there without SMTP, and the demo copies it there from the inbox with
 * `--mail`) and the session is kept beside that log (`session-<role>.json`), so the next
 * script does not sign in again.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Api } from "./api.ts";
import { SCRATCH_ROOT } from "./scratch.ts";

const repo = join(import.meta.dirname, "..", "..", "..");
const ORG_SLUG = "demo";

export interface Install {
  /** Its directory: `.demo/`, or a scratch install's `.demo-scratch/<id>/`. */
  dir: string;
  /** The server from this machine: `http://localhost:<port>`. */
  url: string;
}

/** The running installs: each wrote `operator.json` once seeded and removes it when it stops. */
export function installs(): Install[] {
  const dirs = [
    process.env.ODEON_DEMO_DIR || join(repo, ".demo"),
    ...(existsSync(SCRATCH_ROOT)
      ? readdirSync(SCRATCH_ROOT).map((d) => join(SCRATCH_ROOT, d))
      : []),
  ];
  return dirs.flatMap((dir) => {
    const file = join(dir, "operator.json");
    if (!existsSync(file)) return [];
    return [{ dir, url: (JSON.parse(readFileSync(file, "utf8")) as { url: string }).url }];
  });
}

/** The install whose server listens on `port`; throws with the ones there are. */
export function installOn(port: string): Install {
  const running = installs();
  const install = running.find((i) => new URL(i.url).port === port);
  if (install) return install;
  throw new Error(
    `no seeded demo install on port ${port}` +
      (running.length
        ? `; there is ${running.map((i) => i.url).join(", ")}`
        : ": start one with `pnpm demo`"),
  );
}

function codesIn(logFile: string, email: string): string[] {
  return readFileSync(logFile, "utf8")
    .split("\n")
    .filter((line) => line.includes('"auth.otp"') && line.includes(`"email":"${email}"`))
    .flatMap((line) => /"otp":"(\d+)"/.exec(line)?.[1] ?? []);
}

/** The newest sign-in code the server logged for `email` after the first `skip` of them. */
async function codeFrom(logFile: string, email: string, skip: number): Promise<string> {
  const end = Date.now() + 20_000;
  for (;;) {
    const codes = codesIn(logFile, email);
    if (codes.length > skip) return codes.at(-1)!;
    if (Date.now() > end) throw new Error(`no sign-in code for ${email} in ${logFile}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

export interface Session {
  api: Api;
  /** Signs in again, for a kept session the install no longer knows (`401`). */
  renew(): Promise<void>;
}

/** `<role>@demo.test` signed in to `install`: the kept session, or a new one. */
export async function session(install: Install, role: string, client: string): Promise<Session> {
  const email = `${role}@demo.test`;
  const api = new Api(install.url, install.url, client);
  const file = join(install.dir, `session-${role}.json`);
  const renew = async () => {
    const logFile = join(install.dir, "server.log");
    const before = codesIn(logFile, email).length;
    api.cookie = "";
    await api.signIn(email, ORG_SLUG, () => codeFrom(logFile, email, before));
    writeFileSync(file, JSON.stringify({ cookie: api.cookie }), { mode: 0o600 });
  };
  if (existsSync(file)) {
    api.cookie = (JSON.parse(readFileSync(file, "utf8")) as { cookie: string }).cookie;
    // A session from an install that was reset since, or one that ran out.
    if ((await api.request("GET", "/v1/events")).status === 401) await renew();
  } else {
    await renew();
  }
  return { api, renew };
}
