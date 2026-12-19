/**
 * The agent against a fake server and a fake fastlane: a dry run reaches `built` with its artifact,
 * a real build gets credentials into 0600 files that are gone afterwards, secrets never reach the
 * log, a bad manifest fails with its code, and a cancelled build stops its lane.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { contentName, type BuildManifest } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { fastlaneMajor, runAgent, runJob, type AgentOptions } from "../src/agent.ts";
import {
  ApiError,
  checkServerUrl,
  type AgentApi,
  type Claim,
  type Credential,
} from "../src/api.ts";
import type { Runner } from "../src/exec.ts";
import { LogStream } from "../src/logs.ts";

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

  it("for a file builds, sends the store file to the server and uploads nothing", async () => {
    const { api, calls } = fakeApi();
    const seen = { lanes: [] as string[] };
    const m = manifest({
      dryRun: false,
      target: "file",
      credentials: [{ kind: "asc_api_key", updatedAt: "2026-11-14T10:00:00Z" }],
    });
    expect(
      await runJob(claim(m), options(), {
        api,
        runner: fakeFastlane(seen),
        echo: () => {},
        env: {},
      }),
    ).toBe("built");
    expect(seen.lanes).toEqual(["ios build"]);
    expect(calls).toEqual([
      "building",
      "credentials",
      "artifacts:ipa",
      "artifactFile:app.ipa:ipa",
      "built",
    ]);
  });

  it("signs with the event's distribution certificate when the server holds one", async () => {
    const { api, calls } = fakeApi({
      credentials: async (): Promise<Credential[]> => [
        { kind: "asc_api_key", values: { keyId: "KEY1234567", issuerId: "i", p8: P8 } },
        {
          kind: "apple_dist_cert",
          values: { source: "agent", privateKey: P8, certificate: "AAEC" },
        },
      ],
    });
    const seen = { lanes: [] as string[] } as {
      env?: Record<string, string | undefined>;
      lanes: string[];
    };
    const m = manifest({
      dryRun: false,
      credentials: [{ kind: "asc_api_key", updatedAt: "2026-11-14T10:00:00Z" }],
    });
    expect(
      await runJob(claim(m), options(), {
        api,
        runner: fakeFastlane(seen),
        echo: () => {},
        env: {},
      }),
    ).toBe("uploaded");
    expect(seen.env?.ODEON_DIST_CERT_KEY).toBe(P8);
    expect(seen.env?.ODEON_DIST_CERT_CER).toBe("AAEC");
    expect(seen.env?.ODEON_DIST_CERT_P12).toBeUndefined();
    // The lane made none, so there is none to store.
    expect(calls).toEqual(["building", "artifacts:ipa", "uploaded"]);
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

  it("keeps an Android keystore in a 0600 file during the build only", async () => {
    const keystore = Buffer.from("keystore-bytes").toString("base64");
    let mode = 0;
    let path = "";
    const { api } = fakeApi({
      credentials: async (): Promise<Credential[]> => [
        {
          kind: "android_upload_key",
          values: { keystore, storePassword: "sp-123456", keyAlias: "k", keyPassword: "kp-123456" },
        },
        { kind: "play_service_account", values: { serviceAccount: '{"private_key":"x"}' } },
      ],
    });
    let firebase: unknown;
    const runner: Runner = async (_c, _a, opts) => {
      path = opts!.env!.ODEON_KEYSTORE_PATH!;
      mode = statSync(path).mode & 0o777;
      // The app's Firebase client, as tenant.gradle reads it.
      firebase = JSON.parse(
        readFileSync(join(opts!.env!.ODEON_TENANT_DIR!, "google-services.json"), "utf8"),
      );
      writeFileSync(opts!.env!.ODEON_RESULT_PATH!, "{}");
      return 0;
    };
    const m = manifest({
      platform: "android",
      dryRun: false,
      identity: { ...manifest().identity, appId: "org.example.fest" },
      store: {
        android: {
          packageName: "org.example.fest",
          track: "internal",
          firebase: {
            appId: "1:1234567890:android:0a1b2c3d4e5f",
            apiKey: "AIzaSyD-example_key-0123456789abcdefghi",
            projectId: "fest-example",
            projectNumber: "1234567890",
          },
        },
      },
    });
    expect(await runJob(claim(m), options(), { api, runner, echo: () => {}, env: {} })).toBe(
      "uploaded",
    );
    expect(mode).toBe(0o600);
    expect(existsSync(path)).toBe(false);
    expect(firebase).toEqual({
      project_info: { project_number: "1234567890", project_id: "fest-example" },
      client: [
        {
          client_info: {
            mobilesdk_app_id: "1:1234567890:android:0a1b2c3d4e5f",
            android_client_info: { package_name: "org.example.fest" },
          },
          api_key: [{ current_key: "AIzaSyD-example_key-0123456789abcdefghi" }],
        },
      ],
    });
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
      store: { android: { packageName: "org.example.fest", track: "internal", firebase: null } },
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

  it("fails with a code on a manifest that does not match its name", async () => {
    const { api, calls } = fakeApi();
    const c = { ...claim(manifest()), manifestSha256: "0".repeat(64) };
    expect(
      await runJob(c, options(), { api, runner: async () => 0, echo: () => {}, env: {} }),
    ).toBe("failed");
    expect(calls).toEqual(["failed:manifest_mismatch"]);
  });

  it("fails on a file whose bytes are not the manifest's", async () => {
    const { api, calls } = fakeApi({ file: async () => Buffer.from("tampered") });
    expect(
      await runJob(claim(manifest()), options(), {
        api,
        runner: async () => 0,
        echo: () => {},
        env: {},
      }),
    ).toBe("failed");
    expect(calls.at(-1)).toBe("failed:agent_error");
  });

  it("stops its lane when the build is cancelled", async () => {
    const { api, calls } = fakeApi({
      heartbeat: async () => {
        throw new ApiError(409, "build_cancelled");
      },
    });
    const c = { ...claim(manifest()), leaseSeconds: 0 };
    const runner: Runner = (_c, _a, opts) =>
      new Promise((resolve) => opts?.signal?.addEventListener("abort", () => resolve(143)));
    expect(await runJob(c, options(), { api, runner, echo: () => {}, env: {} })).toBe("cancelled");
    expect(calls).toEqual(["building"]);
  }, 15_000);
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
      ODEON_TARGET: "store",
      ASC_KEY_ID: "KEY1234567",
      ASC_KEY_CONTENT: P8,
    });
    expect(env?.ODEON_TENANT_DIR).toBeUndefined();
    expect(env?.ODEON_KEYCHAIN_NAME).toBeUndefined();
    expect(lines.join("\n")).not.toContain(P8.split("\n")[1]);
    expect(existsSync(join(opts.workRoot, promotion().buildId))).toBe(false);
  });

  it("fails with the lane's code when the store refuses it", async () => {
    const { api, calls } = fakeApi();
    const runner: Runner = async (cmd) => (cmd === "fastlane" ? 1 : 0);
    expect(
      await runJob(claim(promotion()), options(), { api, runner, echo: () => {}, env: {} }),
    ).toBe("failed");
    expect(calls).toEqual(["building", "credentials", "failed:lane_promote_failed"]);
  });
});

describe("what must not be lost or done twice", () => {
  const real = () =>
    manifest({
      dryRun: false,
      credentials: [{ kind: "asc_api_key", updatedAt: "2026-11-14T10:00:00Z" }],
    });

  it("stores a certificate the build lane made even when the lane then fails", async () => {
    const { api, calls } = fakeApi();
    const runner: Runner = async (cmd, args, opts) => {
      if (cmd !== "fastlane") return 0;
      const dir = opts!.env!.ODEON_SECRETS_DIR!;
      writeFileSync(join(dir, "made.pem"), "KEY-PEM");
      writeFileSync(join(dir, "made.cer"), Buffer.from([0, 1, 2]));
      writeFileSync(
        opts!.env!.ODEON_RESULT_PATH!,
        JSON.stringify({ distCertKey: join(dir, "made.pem"), distCertCer: join(dir, "made.cer") }),
      );
      return args[1] === "build" ? 65 : 0;
    };
    expect(await runJob(claim(real()), options(), { api, runner, echo: () => {}, env: {} })).toBe(
      "failed",
    );
    expect(calls).toEqual(["building", "credentials", "storeDistCert", "failed:lane_build_failed"]);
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

  it("stops its lane, cleans up and fails for good when the machine is stopped", async () => {
    const { api, calls } = fakeApi();
    const stop = new AbortController();
    const opts = options();
    const runner: Runner = (cmd, _a, o) =>
      cmd !== "fastlane"
        ? Promise.resolve(0)
        : new Promise((resolve) => {
            o?.signal?.addEventListener("abort", () => resolve(143));
            stop.abort();
          });
    const m = real();
    expect(
      await runJob(claim(m), opts, { api, runner, echo: () => {}, env: {}, signal: stop.signal }),
    ).toBe("failed");
    expect(calls.at(-1)).toBe("failed:agent_stopped");
    expect(existsSync(join(opts.workRoot, m.buildId))).toBe(false);
  });
});

describe("the agent on a machine started for a build", () => {
  it("claims one build, builds it and stops, whatever else waits", async () => {
    const queue = [claim(manifest()), claim(manifest())];
    const { api, calls } = fakeApi({ claim: async () => queue.shift() ?? null });
    const lanes: string[] = [];
    const deps = { api, runner: fakeFastlane({ lanes }), echo: () => {}, env: {} };
    expect(await runAgent(options(), deps)).toBe(0);
    expect(lanes).toEqual(["ios dry_run"]);
    expect(calls.filter((c) => c === "built")).toHaveLength(1);
    expect(queue).toHaveLength(1);
  });

  it("exits 0 with nothing to build, 1 on a failed build, 2 on a refused token", async () => {
    const run = (claimFn: AgentApi["claim"]) =>
      runAgent(options(), {
        api: fakeApi({ claim: claimFn }).api,
        runner: fakeFastlane({ lanes: [] }),
        echo: () => {},
        env: {},
      });
    expect(await run(async () => null)).toBe(0);
    expect(await run(async () => ({ ...claim(manifest()), manifestSha256: "0".repeat(64) }))).toBe(
      1,
    );
    expect(
      await run(async () => {
        throw new ApiError(401, "agent_unauthorized");
      }),
    ).toBe(2);
  });

  it("writes its log after an earlier attempt's lines", async () => {
    const from: number[] = [];
    const { api } = fakeApi({ logs: async (_j, f) => void from.push(f) });
    await runJob({ ...claim(manifest()), attempt: 2, logFrom: 40 }, options(), {
      api,
      runner: fakeFastlane({ lanes: [] }),
      echo: () => {},
      env: {},
    });
    expect(from[0]).toBe(40);
  });
});

describe("logs and the server address", () => {
  it("masks secrets and each long line of a PEM key", async () => {
    const sent: string[] = [];
    const s = new LogStream(async (_f, l) => void sent.push(...l), { flushMs: 0 });
    s.addSecret(P8);
    s.log("key MIGTAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBHkwdwIBAQQg end");
    await s.close();
    expect(sent).toEqual(["key *** end"]);
  });

  it("refuses plain http to another machine", () => {
    expect(() => checkServerUrl("http://builds.example", false)).toThrow();
    expect(checkServerUrl("http://localhost:3000", false).port).toBe("3000");
    expect(checkServerUrl("https://builds.example", false).protocol).toBe("https:");
  });
});

describe("fastlaneMajor", () => {
  it("reads the version line, whatever fastlane prints after it", () => {
    const warning =
      "[16:00:24]: WARNING: fastlane requires your locale to be set to UTF-8. To learn more go to https://docs.fastlane.tools/getting-started/ios/setup/#set-up-environment-variables";
    expect(
      fastlaneMajor(
        "fastlane installation at path:\n/gems/fastlane-2.226.0/bin/fastlane\n-----\nfastlane 2.226.0",
      ),
    ).toBe("2");
    expect(fastlaneMajor(`${warning}\nfastlane 2.226.0\n${warning}`)).toBe("2");
    expect(fastlaneMajor(warning)).toBe("");
  });
});
