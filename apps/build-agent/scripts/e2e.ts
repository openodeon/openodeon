/* oxlint-disable no-console -- script output */
/**
 * The whole build path on this machine, with no store account: a throwaway install (Postgres in
 * Docker under a unique name and port, the migrate step, the server of this checkout on a free
 * port), an event with sessions in two locales, an app icon published in the app document, an app
 * identity unlike the default app, a draft started by a person, an agent token, and the agent in
 * dry-run mode for each platform. Prints the agent's output, the build's final state, log and
 * artifacts, then what the built app says it is.
 *
 *   node apps/build-agent/scripts/e2e.ts [ios] [android]     (both when none is named)
 *
 * Needs Docker, Xcode and xcodegen (iOS), the Android SDK in ANDROID_HOME (Android), fastlane.
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { deflateSync } from "node:zlib";
import { BUNDLED_FEEDS, bundledFeedFile } from "@openodeon/schema";

const repo = resolve(import.meta.dirname, "..", "..", "..");
const platforms = process.argv.slice(2).length ? process.argv.slice(2) : ["ios", "android"];
const say = (s: string) => console.log(`e2e: ${s}`);

const freePort = () =>
  new Promise<number>((ok) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => ok(port));
    });
  });
const sh = (cmd: string, args: string[], input?: string) =>
  execFileSync(cmd, args, { encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"] });

/** A square PNG of one colour, written by hand (no image library needed). */
function png(size: number, rgb: [number, number, number]): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(size * 3, Buffer.from(rgb))]);
  const raw = Buffer.concat(Array.from({ length: size }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const id = randomBytes(4).toString("hex");
const container = `odeon-build-e2e-${id}`;
const work = mkdtempSync(join(tmpdir(), "odeon-build-e2e-"));
const children: ChildProcess[] = [];
let failed = false;

async function main() {
  const pgPort = await freePort();
  const port = await freePort();
  const ownerPw = randomBytes(12).toString("hex");
  const appPw = randomBytes(12).toString("hex");
  say(`postgres ${container} on 127.0.0.1:${pgPort}, server on ${port}, work ${work}`);
  sh("docker", [
    "run",
    "-d",
    "--rm",
    "--name",
    container,
    "-e",
    "POSTGRES_USER=odeon_owner",
    "-e",
    `POSTGRES_PASSWORD=${ownerPw}`,
    "-e",
    "POSTGRES_DB=openodeon",
    "-p",
    `127.0.0.1:${pgPort}:5432`,
    "postgres:17",
  ]);
  const psql = (q: string) =>
    sh(
      "docker",
      [
        "exec",
        "-i",
        container,
        "psql",
        "-q",
        "-v",
        "ON_ERROR_STOP=1",
        "-U",
        "odeon_owner",
        "-d",
        "openodeon",
      ],
      q,
    );
  for (let i = 0; ; i++) {
    try {
      psql("SELECT 1");
      break;
    } catch {
      if (i > 120) throw new Error("postgres did not start");
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  execFileSync("node", [join(repo, "packages/db/scripts/migrate.ts")], {
    env: {
      ...process.env,
      ODEON_MIGRATE_DATABASE_URL: `postgres://odeon_owner:${ownerPw}@127.0.0.1:${pgPort}/openodeon`,
      ODEON_APP_DB_USER: "odeon_server",
      ODEON_APP_DB_PASSWORD: appPw,
    },
    stdio: "pipe",
  });
  psql(`BEGIN;
    INSERT INTO organizations (id, name, slug, created_at) VALUES ('org-e2e', 'E2E', 'e2e', now());
    INSERT INTO users (id, name, email, email_verified) VALUES ('user-e2e', 'Owner', 'owner@e2e.test', true);
    INSERT INTO members (id, organization_id, user_id, role, created_at) VALUES ('m-e2e', 'org-e2e', 'user-e2e', 'owner', now());
    INSERT INTO instance_admins (user_id) VALUES ('user-e2e');
    COMMIT;`);

  const base = `http://127.0.0.1:${port}`;
  const codes: string[] = [];
  const server = spawn("bun", ["--no-env-file", join(repo, "apps/server/src/main.ts")], {
    env: {
      ...process.env,
      ODEON_CONFIG_VERSION: "1",
      ODEON_DATABASE_URL: `postgres://odeon_server:${appPw}@127.0.0.1:${pgPort}/openodeon`,
      ODEON_BASE_URL: base,
      ODEON_PORT: String(port),
      ODEON_AUTH_SECRET: randomBytes(24).toString("hex"),
      ODEON_SECRETS_KEY: randomBytes(32).toString("hex"),
      ODEON_FILES_DIR: join(work, "files"),
      ODEON_SMTP_URL: "",
      ODEON_PUSH_TRANSPORT: "fake",
      ODEON_SIGN_IN_LIMITS: "false",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(server);
  for (const s of [server.stdout!, server.stderr!]) {
    createInterface({ input: s }).on("line", (l) => {
      const code = /"auth.otp".*"otp":"(\d+)"/.exec(l)?.[1];
      if (code) codes.push(code);
      if (l.includes('"level":"error"')) console.log(`server: ${l}`);
    });
  }
  for (let i = 0; ; i++) {
    if ((await fetch(`${base}/readyz`).catch(() => null))?.ok) break;
    if (i > 240 || server.exitCode !== null) throw new Error("the server did not start");
    await new Promise((r) => setTimeout(r, 250));
  }

  let cookie = "";
  const call = async (method: string, path: string, body?: unknown, form?: FormData) => {
    const headers: Record<string, string> = {
      origin: base,
      "x-odeon-client": "admin/0.0.0",
      cookie,
    };
    if (body !== undefined) headers["content-type"] = "application/json";
    const res = await fetch(base + path, {
      method,
      headers,
      body: form ?? (body !== undefined ? JSON.stringify(body) : undefined),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text}`);
    if (res.headers.getSetCookie().length) {
      cookie = res.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .join("; ");
    }
    return text ? JSON.parse(text) : null;
  };

  await call("POST", "/api/auth/email-otp/send-verification-otp", {
    email: "owner@e2e.test",
    type: "sign-in",
  });
  for (let i = 0; !codes.length; i++) {
    if (i > 80) throw new Error("no sign-in code");
    await new Promise((r) => setTimeout(r, 100));
  }
  await call("POST", "/api/auth/sign-in/email-otp", { email: "owner@e2e.test", otp: codes.at(-1) });
  await call("POST", "/api/auth/organization/set-active", { organizationSlug: "e2e" });
  say("signed in as owner@e2e.test, an instance admin");

  // Cannes-sur-Meuse, one of the demo's festivals (packages/demo/src/datasets/), with its languages, its
  // time zone and its 2026 dates, and three sessions named by what they are.
  const event = await call("POST", "/v1/events", {
    name: { fr: "Cannes-sur-Meuse", en: "Cannes-sur-Meuse" },
    slug: "cannes-sur-meuse",
    perpetual: false,
    locales: { defaultLocale: "fr", enabledLocales: ["fr", "en"] },
  });
  const edition = await call("POST", `/v1/editions?event=${event.id}`, {
    timeZone: "America/Toronto",
    name: { fr: "2026", en: "2026" },
    startsOn: "2026-11-02",
    endsOn: "2026-11-15",
  });
  for (const [fr, en, at] of [
    ["Ouverture", "Opening", "2026-11-02T23:00:00Z"],
    ["Projection", "Screening", "2026-11-03T23:00:00Z"],
    ["Clôture", "Closing", "2026-11-15T23:00:00Z"],
  ]) {
    await call("POST", "/v1/sessions", {
      editionId: edition.id,
      title: { fr, en },
      kind: "performance",
      startsAt: at,
      status: "published",
    });
  }
  const form = new FormData();
  form.set(
    "file",
    new Blob([new Uint8Array(png(1024, [20, 110, 180]))], { type: "image/png" }),
    "icon.png",
  );
  const icon = await call("POST", "/v1/media/upload", undefined, form);
  await call("PATCH", `/v1/app?event=${event.id}`, {
    iconId: icon.id,
    splashColor: "#146EB4",
  });
  await call("POST", `/v1/app/publish?event=${event.id}`, {});
  const identity = await call("PATCH", `/v1/app-identity?event=${event.id}`, {
    iosBundleId: "com.openodeon.e2e.cannessurmeuse",
    androidApplicationId: "com.openodeon.e2e.cannessurmeuse",
    displayName: { fr: "Cannes-sur-Meuse", en: "Cannes-sur-Meuse" },
    urlScheme: "cannessurmeusee2e",
    version: "2.3.0",
  });
  say(
    `event cannes-sur-meuse (fr, en), 3 sessions; identity ${identity.iosBundleId} "${identity.displayName.fr}" icon ${identity.iconId} (app version ${identity.appVersion}); missing for a real iOS build: ${identity.missing.ios.join(", ")}`,
  );

  // The agent's token, as `odeon build-agents add` makes one: the server keeps its sha256.
  const issued = { token: `odeon_ba_${randomBytes(32).toString("base64url")}` };
  psql(
    `INSERT INTO build_agents (name, token_hash, platforms) VALUES ('e2e-runner', '${createHash("sha256").update(issued.token).digest("hex")}', ARRAY['ios', 'android']);`,
  );
  say("agent token issued for e2e-runner");

  for (const platform of platforms) {
    const draft = await call("POST", `/v1/builds?event=${event.id}`, {
      platform,
      shellVersion: "0.1.0",
      releaseNotes: { fr: "Première version", en: "First release" },
      dryRun: true,
    });
    const started = await call("POST", `/v1/builds/${draft.id}/start`);
    say(
      `${platform}: draft ${draft.id} started by a person: ${started.state}, ${started.version} (${started.buildNumber}), manifest ${started.manifestSha256}`,
    );
    const keep = join(work, "agent");
    const agent = spawn(
      "node",
      [
        join(repo, "apps/build-agent/src/main.ts"),
        "run",
        "--server",
        base,
        "--platform",
        platform,
        "--dry-run",
        "--keep",
        "--work-dir",
        keep,
      ],
      {
        env: { ...process.env, ODEON_BUILD_AGENT_TOKEN: issued.token },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    children.push(agent);
    for (const s of [agent.stdout!, agent.stderr!]) {
      createInterface({ input: s }).on("line", (l) => console.log(`  agent| ${l}`));
    }
    const code = await new Promise<number>((r) => agent.on("close", (c) => r(c ?? 1)));
    const build = await call("GET", `/v1/builds/${draft.id}`);
    const logs = await call("GET", `/v1/builds/${draft.id}/logs`);
    say(
      `${platform}: agent exited ${code}; build ${build.state}${build.error ? ` (${build.error})` : ""}, agent ${build.agent?.name}, attempts ${build.attempts}, ${logs.items.length} log lines stored`,
    );
    for (const a of build.artifacts)
      say(`${platform}: artifact ${a.kind} ${a.name} ${a.size} bytes sha256 ${a.sha256}`);
    if (build.state !== "built") failed = true;
    // What the built app says it is.
    if (platform === "ios") {
      const app = join(
        keep,
        draft.id,
        "DerivedData/Build/Products/Debug-iphonesimulator/Openodeon.app",
      );
      if (existsSync(app)) {
        const pb = (k: string) => {
          try {
            return sh("/usr/libexec/PlistBuddy", [
              "-c",
              `Print :${k}`,
              join(app, "Info.plist"),
            ]).trim();
          } catch {
            return "(none)";
          }
        };
        say(
          `ios: built app ${pb("CFBundleIdentifier")} "${pb("CFBundleDisplayName")}" ${pb("CFBundleShortVersionString")} (${pb("CFBundleVersion")}) scheme ${pb("CFBundleURLTypes:0:CFBundleURLSchemes:0")} icon ${pb("CFBundleIcons:CFBundlePrimaryIcon:CFBundleIconName")}`,
        );
        say(
          `ios: fr.lproj/InfoPlist.strings ${sh("plutil", [
            "-p",
            join(app, "fr.lproj/InfoPlist.strings"),
          ])
            .replace(/\s+/g, " ")
            .trim()}`,
        );
        const manifest = JSON.parse(readFileSync(join(app, "Bundle/manifest.json"), "utf8"));
        say(`ios: bundled content ${JSON.stringify(manifest)}`);
        checkBundle("ios", manifest, (path) => existsSync(join(app, "Bundle", path)));
      }
    } else {
      const apk = join(repo, "apps/android/app/build/outputs/apk/debug/app-debug.apk");
      const tools = join(process.env.ANDROID_HOME ?? "", "build-tools");
      const aapt = existsSync(tools)
        ? join(tools, sh("ls", [tools]).trim().split("\n").at(-1)!, "aapt")
        : "";
      if (existsSync(apk) && aapt) {
        const badging = sh(aapt, ["dump", "badging", apk]).split("\n");
        for (const l of badging.filter((x) =>
          /^(package|application-label|application-label-fr|application-label-en|application-icon-480):/.test(
            x,
          ),
        )) {
          say(`android: ${l}`);
        }
        const content = sh("unzip", ["-p", apk, "assets/bundle/manifest.json"]);
        say(`android: bundled content ${content.trim()}`);
        const listed = sh("unzip", ["-Z1", apk]).split("\n");
        checkBundle("android", JSON.parse(content), (path) =>
          listed.includes(`assets/bundle/${path}`),
        );
      }
    }
  }
  const audit = await call("GET", `/v1/audit?entityType=build&limit=100`);
  say(
    `audit: ${audit.items
      .map((i: { action: string; source: string }) => `${i.action}/${i.source}`)
      .reverse()
      .join(" ")}`,
  );
}

/** The built app holds every bundled feed in every locale, as the manifest lists them. */
function checkBundle(
  platform: string,
  manifest: { locales: string[]; feeds: string[] },
  has: (path: string) => boolean,
) {
  for (const feed of BUNDLED_FEEDS) {
    if (!manifest.feeds.includes(feed)) throw new Error(`${platform}: the bundle lacks ${feed}`);
  }
  for (const locale of manifest.locales) {
    for (const path of ["snapshot.json", ...manifest.feeds.map(bundledFeedFile)]) {
      if (!has(`${locale}/${path}`)) throw new Error(`${platform}: ${locale}/${path} is missing`);
    }
  }
  say(
    `${platform}: the bundle holds ${manifest.feeds.length} feeds in ${manifest.locales.length} locales`,
  );
}

try {
  await main();
} catch (e) {
  failed = true;
  console.error(`e2e: ${(e as Error).message}`);
} finally {
  for (const c of children) if (c.exitCode === null) c.kill("SIGTERM");
  try {
    sh("docker", ["rm", "-f", container]);
  } catch {
    // already gone
  }
  rmSync(work, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
}
