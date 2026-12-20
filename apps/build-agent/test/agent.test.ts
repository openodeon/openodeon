/**
 * The agent against a fake server and a fake fastlane: a dry run reaches `built` with its artifact,
 * a real build gets credentials that never reach the log or stay in a file, a signing certificate
 * or keystore made by a build is stored before anything is uploaded, a promotion compiles
 * nothing, and an uploaded build is never reported with a code that would build it again.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { contentName, type BuildManifest } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { runJob, type AgentOptions } from "../src/agent.ts";
import { ApiError, type AgentApi, type Claim, type Credential } from "../src/api.ts";
import type { Runner } from "../src/exec.ts";

const sha = (b: string | Uint8Array) => createHash("sha256").update(b).digest("hex");
const FILES: Record<string, string> = {
  "manifest.json": JSON.stringify({
    apiUrl: "https://api.test",
    event: "22222222-2222-4222-8222-222222222222",
    defaultLocale: "en",
    locales: ["en"],
    source: { release: "0.1.0", url: "https://github.com/openodeon/openodeon/tree/v0.1.0" },
  }),
  "en/snapshot.json": "{}",
  "en/sessions.json": '{"upserts":[]}',
};
const ICON = "\x89PNG fake";
const byHash = new Map<string, Uint8Array>([
  ...Object.values(FILES).map((v) => [sha(v), Buffer.from(v)] as const),
  [sha(ICON), Buffer.from(ICON)],
]);
const P8 =
  "-----BEGIN PRIVATE KEY-----\nMIGTAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBHkwdwIBAQQg\n-----END PRIVATE KEY-----";

function manifest(over: Partial<BuildManifest> = {}): BuildManifest {
  return {
    manifestVersion: 1,
    buildId: "11111111-1111-4111-8111-111111111111",
    orgId: "org",
    eventId: "22222222-2222-4222-8222-222222222222",
    platform: "ios",
    shellVersion: "0.1.0",
    version: "1.2.0",
    buildNumber: 7,
    target: "internal",
    dryRun: true,
    ring: "general",
    identity: {
      appId: "org.example.fest",
      displayName: { en: "Fest" },
      defaultLocale: "en",
      urlScheme: "fest",
      splashColor: null,
    },
    api: { baseUrl: "https://api.test", event: "22222222-2222-4222-8222-222222222222" },
    linkHosts: ["www.fest.example", "fest.sites.test"],
    linkPath: "/app",
    assets: [{ role: "icon", sha256: sha(ICON), size: ICON.length, contentType: "image/png" }],
    content: {
      defaultLocale: "en",
      locales: ["en"],
      appVersion: 1,
      snapshots: { en: sha("{}") },
      files: Object.entries(FILES).map(([path, v]) => ({
        path,
        sha256: sha(v),
        size: v.length,
        contentType: "application/json",
      })),
    },
    releaseNotes: { en: "New" },
    credentials: [],
    store: { ios: { teamId: "ABCDE12345", ascAppId: null } },
    source: { release: "0.1.0", url: "https://github.com/openodeon/openodeon/tree/v0.1.0" },
    toolchain: { node: "24", xcode: "27", fastlane: "2" },
    createdAt: "2026-11-14T10:00:00Z",
    ...over,
  };
}

function claim(m: BuildManifest): Claim {
  return {
    buildId: m.buildId,
    platform: m.platform,
    manifestSha256: contentName(m),
    manifest: m,
    jobToken: "odeon_bj_x",
    leaseSeconds: 600,
    attempt: 1,
  };
}

function fakeApi(over: Partial<AgentApi> = {}) {
  const calls: string[] = [];
  const lines: string[] = [];
  const api: AgentApi = {
    claim: async () => null,
    file: async (_j, h) => byHash.get(h)!,
    credentials: async () => {
      calls.push("credentials");
      return [{ kind: "asc_api_key", values: { keyId: "KEY1234567", issuerId: "i", p8: P8 } }];
    },
    storeDistCert: async () => void calls.push("storeDistCert"),
    storeUploadKey: async () => void calls.push("storeUploadKey"),
    logs: async (_j, _from, l) => void lines.push(...l),
    heartbeat: async () => {},
    status: async (_j, s, e) => void calls.push(e ? `${s}:${e}` : s),
    artifacts: async (_j, a) => void calls.push(`artifacts:${a.map((x) => x.kind).join(",")}`),
    artifactFile: async (_j, name, path) =>
      void calls.push(`artifactFile:${name}:${readFileSync(path, "utf8")}`),
    ...over,
  };
  return { api, calls, lines };
}

function options(): AgentOptions {
  return {
    platforms: ["ios"],
    dryRun: false,
    repoRoot: "/repo",
    agentDir: "/agent",
    workRoot: mkdtempSync(join(tmpdir(), "odeon-agent-")),
    fastlane: "fastlane",
    keep: false,
    skipToolchainCheck: true,
    logFlushMs: 0,
  };
}

/** A fastlane that writes an artifact and records what it saw. */
function fakeFastlane(seen: {
  env?: Record<string, string | undefined>;
  lanes: string[];
  tenant?: Record<string, unknown>;
}): Runner {
  return async (cmd, args, opts) => {
    if (cmd !== "fastlane") return 0;
    seen.lanes.push(args.join(" "));
    seen.env = opts?.env;
    const work = opts!.env!.ODEON_WORKDIR!;
    const tenant = JSON.parse(
      readFileSync(join(opts!.env!.ODEON_TENANT_DIR!, "tenant.json"), "utf8"),
    );
    seen.tenant = tenant;
    opts?.onLine?.(`building ${tenant.appId} with ${opts.env?.ASC_KEY_CONTENT ?? "no key"}`);
    const ipa = join(work, "app.ipa");
    writeFileSync(ipa, "ipa");
    writeFileSync(opts!.env!.ODEON_RESULT_PATH!, JSON.stringify({ ipa }));
    return 0;
  };
}

describe("a job", () => {
  it("as a dry run writes the tenant, runs dry_run and ends built with its artifact", async () => {
    const { api, calls } = fakeApi();
    const seen = { lanes: [] as string[] } as {
      env?: Record<string, string | undefined>;
      lanes: string[];
      tenant?: Record<string, unknown>;
    };
    const opts = options();
    expect(
      await runJob(claim(manifest()), opts, {
        api,
        runner: fakeFastlane(seen),
        echo: () => {},
        env: {},
      }),
    ).toBe("built");
    expect(seen.lanes).toEqual(["ios dry_run"]);
    expect(seen.tenant).toEqual({
      appId: "org.example.fest",
      displayName: { en: "Fest" },
      defaultLocale: "en",
      version: "1.2.0",
      buildNumber: 7,
      urlScheme: "fest",
      splashColor: null,
      linkHosts: ["www.fest.example", "fest.sites.test"],
      linkPath: "/app",
      appStoreId: null,
      shellVersion: manifest().shellVersion,
    });
    expect(seen.env?.ASC_KEY_CONTENT).toBeUndefined();
    expect(calls).toEqual(["building", "artifacts:ipa", "built"]);
    expect(existsSync(join(opts.workRoot, manifest().buildId))).toBe(false);
  });

  it("as a real build gets credentials, masks them and leaves no secret file", async () => {
    const { api, calls, lines } = fakeApi();
    const seen = { lanes: [] as string[] } as {
      env?: Record<string, string | undefined>;
      lanes: string[];
    };
    const m = manifest({
      dryRun: false,
      credentials: [{ kind: "asc_api_key", updatedAt: "2026-11-14T10:00:00Z" }],
    });
    const opts = options();
    expect(
      await runJob(claim(m), opts, { api, runner: fakeFastlane(seen), echo: () => {}, env: {} }),
    ).toBe("uploaded");
    expect(seen.lanes).toEqual(["ios build", "ios upload"]);
    expect(seen.env?.ASC_KEY_CONTENT).toBe(P8);
    expect(calls).toEqual(["building", "credentials", "artifacts:ipa", "uploaded"]);
    const log = lines.join("\n");
    expect(log).toContain("***");
    expect(log).not.toContain("MIGTAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBHkwdwIBAQQg");
    expect(log).not.toContain(seen.env!.ODEON_KEYCHAIN_PASSWORD!);
  });

  it("stores the certificate a build made before it uploads, and fails when it cannot", async () => {
    const m = manifest({
      dryRun: false,
      credentials: [{ kind: "asc_api_key", updatedAt: "2026-11-14T10:00:00Z" }],
    });
    /** A build lane that made a certificate in the secrets directory. */
    const making = (lanes: string[]): Runner => {
      const base = fakeFastlane({ lanes });
      return async (cmd, args, opts) => {
        const code = await base(cmd, args, opts);
        if (cmd === "fastlane" && args[1] === "build") {
          const dir = opts!.env!.ODEON_SECRETS_DIR!;
          writeFileSync(join(dir, "made.pem"), "KEY-PEM");
          writeFileSync(join(dir, "made.cer"), Buffer.from([0, 1, 2]));
          writeFileSync(
            opts!.env!.ODEON_RESULT_PATH!,
            JSON.stringify({
              ipa: join(opts!.env!.ODEON_WORKDIR!, "app.ipa"),
              distCertKey: join(dir, "made.pem"),
              distCertCer: join(dir, "made.cer"),
            }),
          );
        }
        return code;
      };
    };
    const stored: { privateKey: string; certificate: string }[] = [];
    const good = fakeApi({
      storeDistCert: async (_j, c) => {
        good.calls.push("storeDistCert");
        stored.push(c);
      },
    });
    const lanes: string[] = [];
    const opts = options();
    expect(
      await runJob(claim(m), opts, {
        api: good.api,
        runner: making(lanes),
        echo: () => {},
        env: {},
      }),
    ).toBe("uploaded");
    expect(stored).toEqual([{ privateKey: "KEY-PEM", certificate: "AAEC" }]);
    expect(good.calls).toEqual([
      "building",
      "credentials",
      "storeDistCert",
      "artifacts:ipa",
      "uploaded",
    ]);
    expect(existsSync(join(opts.workRoot, m.buildId))).toBe(false);

    const bad = fakeApi({
      storeDistCert: async () => {
        throw new ApiError(500, "internal");
      },
    });
    const badLanes: string[] = [];
    expect(
      await runJob(claim(m), options(), {
        api: bad.api,
        runner: making(badLanes),
        echo: () => {},
        env: {},
      }),
    ).toBe("failed");
    expect(badLanes).toEqual(["ios build"]);
    expect(bad.calls).toEqual(["building", "credentials", "failed:dist_cert_not_stored"]);
  });

  it("makes the upload keystore of an Android event that has none, and stores it first", async () => {
    const play = {
      kind: "play_service_account",
      values: { serviceAccount: '{"private_key":"x"}' },
    };
    const stored: { keystore: string; storePassword: string; keyAlias: string }[] = [];
    const order: string[] = [];
    let signedWith = "";
    const runner: Runner = async (cmd, args, opts) => {
      if (cmd === "keytool") {
        order.push("keytool");
        // The password is in the environment, never among the arguments.
        expect(args.join(" ")).not.toContain(opts!.env!.ODEON_MADE_KEYSTORE_PASSWORD!);
        writeFileSync(args[args.indexOf("-keystore") + 1]!, "made-keystore");
        return 0;
      }
      order.push(args.join(" "));
      signedWith = readFileSync(opts!.env!.ODEON_KEYSTORE_PATH!, "utf8");
      writeFileSync(opts!.env!.ODEON_RESULT_PATH!, "{}");
      return 0;
    };
    const m = manifest({
      platform: "android",
      dryRun: false,
      store: { android: { packageName: "org.example.fest", firebase: null } },
    });
    const { api } = fakeApi({
      credentials: async (): Promise<Credential[]> => [play],
      storeUploadKey: async (_j, key) => {
        order.push("stored");
        stored.push(key);
      },
    });
    expect(await runJob(claim(m), options(), { api, runner, echo: () => {}, env: {} })).toBe(
      "uploaded",
    );
    expect(order).toEqual(["keytool", "stored", "android build", "android upload"]);
    expect(stored[0]).toMatchObject({
      keystore: Buffer.from("made-keystore").toString("base64"),
      keyAlias: "upload",
    });
    expect(signedWith).toBe("made-keystore");

    // Another build of the event stored one meanwhile: this build signs with that one.
    let reads = 0;
    const late = fakeApi({
      credentials: async (): Promise<Credential[]> =>
        reads++ === 0
          ? [play]
          : [
              play,
              {
                kind: "android_upload_key",
                values: {
                  keystore: Buffer.from("theirs").toString("base64"),
                  storePassword: "sp-123456",
                  keyAlias: "k",
                  keyPassword: "kp-123456",
                },
              },
            ],
      storeUploadKey: async () => {
        throw new ApiError(409, "upload_key_exists");
      },
    });
    expect(
      await runJob(claim(m), options(), { api: late.api, runner, echo: () => {}, env: {} }),
    ).toBe("uploaded");
    expect(signedWith).toBe("theirs");
  });
});

describe("a promotion", () => {
  const promotion = () =>
    manifest({
      dryRun: false,
      target: "store",
      promotes: "33333333-3333-4333-8333-333333333333",
      credentials: [{ kind: "asc_api_key", updatedAt: "2026-11-14T09:00:00Z" }],
    });

  it("compiles nothing: fetches no file, runs the promote lane alone and ends uploaded", async () => {
    const fetched: string[] = [];
    const { api, calls, lines } = fakeApi({
      file: async (_j, h) => {
        fetched.push(h);
        return byHash.get(h)!;
      },
    });
    const lanes: string[] = [];
    let env: Record<string, string | undefined> | undefined;
    const opts = options();
    const runner: Runner = async (cmd, args, o) => {
      if (cmd !== "fastlane") return 0;
      lanes.push(args.join(" "));
      env = o?.env;
      o?.onLine?.(`submitting with ${o.env?.ASC_KEY_CONTENT}`);
      return 0;
    };
    expect(await runJob(claim(promotion()), opts, { api, runner, echo: () => {}, env: {} })).toBe(
      "uploaded",
    );
    expect(lanes).toEqual(["ios promote"]);
    expect(fetched).toEqual([]);
    expect(calls).toEqual(["building", "credentials", "uploaded"]);
    expect(env).toMatchObject({
      ODEON_APP_ID: "org.example.fest",
      ODEON_VERSION: "1.2.0",
      ODEON_BUILD: "7",
      ASC_KEY_ID: "KEY1234567",
      ASC_KEY_CONTENT: P8,
    });
    expect(env?.ODEON_TENANT_DIR).toBeUndefined();
    expect(env?.ODEON_KEYCHAIN_NAME).toBeUndefined();
    expect(lines.join("\n")).not.toContain(P8.split("\n")[1]);
    expect(existsSync(join(opts.workRoot, promotion().buildId))).toBe(false);
  });
});

describe("what must not be lost or done twice", () => {
  const real = () =>
    manifest({
      dryRun: false,
      credentials: [{ kind: "asc_api_key", updatedAt: "2026-11-14T10:00:00Z" }],
    });

  it("never reports an uploaded build with a code that would build it again", async () => {
    let tries = 0;
    const { api, calls } = fakeApi({
      status: async (_j, s, e) => {
        if (s === "uploaded") {
          tries++;
          throw new ApiError(500, "internal");
        }
        calls.push(e ? `${s}:${e}` : s);
      },
    });
    expect(
      await runJob(claim(real()), options(), {
        api,
        runner: fakeFastlane({ lanes: [] }),
        echo: () => {},
        env: {},
        sleep: async () => {},
      }),
    ).toBe("failed");
    expect(tries).toBe(5);
    expect(calls.at(-1)).toBe("failed:uploaded_not_recorded");
  });
});
