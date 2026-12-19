/**
 * The build agent: claim a build, check its manifest, write its tenant, build it with
 * fastlane, report every step, clean up.
 *
 *   claim → validate the manifest (schema and sha256) → status building → check the toolchain →
 *   fetch the files into the tenant directory → credentials (a real build only) into memory, and
 *   into 0600 files only where a tool needs one → fastlane <platform> dry_run | build then upload →
 *   artifacts → status built | uploaded, or failed with a code. A build whose target is `file`
 *   runs `build` alone and sends its store file to the server, which keeps it for download.
 *
 * A promotion (a manifest with `promotes`) compiles nothing: the store has the build it names. Of
 * the toolchain only fastlane is checked, no tenant is written and no file fetched, nothing is
 * signed. The credentials that talk to the store go into memory, and the one lane `promote`
 * sends the build for review; then status uploaded.
 *
 * An Android build signs with the event's upload keystore when the server holds one. When it
 * holds none, the agent makes one with `keytool` and stores it on the server before the build
 * signs with it (`upload_key_not_stored` when it cannot).
 *
 * An iOS build signs with the event's distribution certificate when the server holds one. When
 * it holds none, or one Apple no longer knows, the build lane makes a new one, and the agent
 * stores it on the server before it uploads: this machine may keep nothing, and Apple allows a
 * team only a few certificates. A certificate that could not be stored fails the build
 * (`dist_cert_not_stored`), so that nobody finds out at the team's limit.
 *
 * The workspace (tenant directory, secret files, derived data) is removed whatever happens. A
 * heartbeat renews the lease; when the server says the build was cancelled, the running lane is
 * stopped.
 *
 * A failure is reported with a code that says whose it is. The build's own (a lane that failed,
 * a manifest or a file that does not match, a toolchain that differs, a missing credential) ends
 * the build. The machine's (`agent_error`: anything unexpected here; the server's `http_error`
 * or `internal`) has the server queue the build again for another machine. Two never do: a
 * machine that was stopped (`agent_stopped`, a person cancelled its run), and anything after the
 * upload or the promotion (`uploaded_not_recorded`), since the store already has the build.
 */
import { randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  buildManifestSchema,
  contentName,
  type BuildManifest,
  type BuildPlatform,
} from "@openodeon/schema";
import { ApiError, type AgentApi, type Artifact, type Claim, type Credential } from "./api.ts";
import { output, type Runner } from "./exec.ts";
import { LogStream } from "./logs.ts";
import { sha256, writeTenant } from "./tenant.ts";

export interface AgentOptions {
  platforms: BuildPlatform[];
  /** Build unsigned and upload nothing, whatever the manifest asks. */
  dryRun: boolean;
  /** The repository checkout the apps are built from. */
  repoRoot: string;
  /** apps/build-agent: holds fastlane/. */
  agentDir: string;
  /** Where each job's workspace goes. */
  workRoot: string;
  /** The fastlane executable. */
  fastlane: string;
  /** Keep each job's workspace (debugging). Secret files are removed regardless. */
  keep: boolean;
  skipToolchainCheck: boolean;
  logFlushMs?: number;
}

export interface AgentDeps {
  api: AgentApi;
  runner: Runner;
  echo: (line: string) => void;
  env: Record<string, string | undefined>;
  /** Aborts when the process is told to stop: the lane is stopped and the workspace cleaned. */
  signal?: AbortSignal;
  /** Waits between tries of the last status call; real time by default. */
  sleep?: (ms: number) => Promise<void>;
}

/** An error with the code the build fails with. */
export class JobError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** The fields of credentials that are secret, masked in every log line. */
const SECRET_FIELDS = [
  "p8",
  "keystore",
  "storePassword",
  "keyPassword",
  "serviceAccount",
  "p12",
  "password",
  "privateKey",
];

/** What a lane wrote to its result file: paths of what it built. */
interface LaneResult {
  ipa?: string;
  app?: string;
  aab?: string;
  apk?: string;
  dsym?: string;
  mapping?: string;
  /** A distribution certificate the lane made (DER) and its private key (PEM): to store. */
  distCertKey?: string;
  distCertCer?: string;
}

const major = (s: string) => /(\d+)/.exec(s)?.[1] ?? "";

/**
 * The major of `fastlane --version`: of its line `fastlane 2.226.0`, wherever it is. Without a
 * UTF-8 locale fastlane ends its output with a warning that starts with the time.
 */
export const fastlaneMajor = (out: string) => /^fastlane (\d+)/m.exec(out)?.[1] ?? "";

async function checkToolchain(m: BuildManifest, runner: Runner, fastlane: string) {
  const want = m.toolchain;
  // A promotion runs fastlane and nothing else.
  const compiles = !m.promotes;
  const got: Record<string, string> = compiles ? { node: major(process.versions.node) } : {};
  got.fastlane = fastlaneMajor(await output(runner, fastlane, ["--version"]));
  if (compiles && m.platform === "ios" && want.xcode) {
    got.xcode = major(await output(runner, "xcodebuild", ["-version"]));
  }
  if (compiles && m.platform === "android" && want.jdk) {
    got.jdk = major(await output(runner, "java", ["-version"]));
  }
  const wrong = Object.entries(got).filter(([k, v]) => {
    const w = want[k as keyof typeof want];
    return w !== undefined && v !== w;
  });
  if (wrong.length) {
    throw new JobError(
      "toolchain_mismatch",
      `toolchain: ${wrong.map(([k, v]) => `${k} ${v}, manifest wants ${want[k as keyof typeof want]}`).join("; ")}`,
    );
  }
  return got;
}

async function secretFile(path: string, data: Uint8Array | string): Promise<string> {
  await writeFile(path, data, { mode: 0o600 });
  await chmod(path, 0o600);
  return path;
}

/** The alias of the key in an upload keystore a build makes. */
const UPLOAD_KEY_ALIAS = "upload";

/**
 * A new upload keystore (PKCS12, one RSA key valid for longer than an app lives) with a random
 * password, as the server stores one. The file is removed once read.
 */
async function makeUploadKey(
  m: BuildManifest,
  secrets: string,
  runner: Runner,
  env: Record<string, string | undefined>,
) {
  await mkdir(secrets, { recursive: true, mode: 0o700 });
  const path = join(secrets, "made-upload.keystore");
  const password = randomBytes(24).toString("base64url");
  await rm(path, { force: true });
  const code = await runner(
    "keytool",
    [
      "-genkeypair",
      "-keystore",
      path,
      "-storetype",
      "PKCS12",
      "-alias",
      UPLOAD_KEY_ALIAS,
      "-keyalg",
      "RSA",
      "-keysize",
      "2048",
      "-validity",
      "10000",
      "-dname",
      `CN=${m.identity.appId}`,
      // Read from the environment, so the password is on no command line.
      "-storepass:env",
      "ODEON_MADE_KEYSTORE_PASSWORD",
      "-keypass:env",
      "ODEON_MADE_KEYSTORE_PASSWORD",
    ],
    { env: { ...env, ODEON_MADE_KEYSTORE_PASSWORD: password } },
  );
  const bytes = code === 0 ? await readFile(path).catch(() => null) : null;
  await rm(path, { force: true });
  if (!bytes) throw new JobError("agent_error", "keytool made no upload keystore");
  return {
    keystore: bytes.toString("base64"),
    storePassword: password,
    keyAlias: UPLOAD_KEY_ALIAS,
    keyPassword: password,
  };
}

function credential(creds: Credential[], kind: string): Record<string, string> {
  const c = creds.find((x) => x.kind === kind);
  if (!c) throw new JobError("credentials_missing", `missing credential ${kind}`);
  return c.values;
}

/** What talks to the store, as fastlane reads it (fastlane/Fastfile): all of it in memory. */
function storeEnv(m: BuildManifest, creds: Credential[]): Record<string, string> {
  if (m.platform === "ios") {
    const asc = credential(creds, "asc_api_key");
    return {
      ASC_KEY_ID: asc.keyId ?? "",
      ASC_ISSUER_ID: asc.issuerId ?? "",
      // fastlane's app_store_connect_api_key(key_content:).
      ASC_KEY_CONTENT: asc.p8 ?? "",
    };
  }
  // A `file` build uploads nothing, so it is given no Play service account.
  const play = m.target === "file" ? {} : credential(creds, "play_service_account");
  return {
    // upload_to_play_store(json_key_data:).
    ODEON_PLAY_JSON_KEY_DATA: play.serviceAccount ?? "",
    ODEON_PLAY_TRACK: m.store.android?.track ?? "internal",
  };
}

/** Signing and store inputs of a real build, as fastlane reads them (fastlane/Fastfile). */
async function signingEnv(m: BuildManifest, creds: Credential[], secrets: string) {
  const env = storeEnv(m, creds);
  if (m.platform === "ios") {
    env.ODEON_TEAM_ID = m.store.ios?.teamId ?? "";
    env.ODEON_ASC_APP_ID = m.store.ios?.ascAppId ?? "";
    // An ephemeral keychain for the build's certificate, deleted by the lane and by cleanup.
    env.ODEON_KEYCHAIN_NAME = `odeon-build-${m.buildId}`;
    env.ODEON_KEYCHAIN_PASSWORD = randomBytes(24).toString("base64url");
    // Where the lane keeps the certificate's key while it runs: removed with the secrets.
    await mkdir(secrets, { recursive: true, mode: 0o700 });
    env.ODEON_SECRETS_DIR = secrets;
    // The event's distribution certificate, as an agent stored it (key and certificate) or as
    // a person did (a .p12 with its password). Without one the lane makes one.
    const cert = creds.find((x) => x.kind === "apple_dist_cert")?.values;
    if (cert?.privateKey && cert.certificate) {
      env.ODEON_DIST_CERT_KEY = cert.privateKey;
      env.ODEON_DIST_CERT_CER = cert.certificate;
    } else if (cert?.p12) {
      env.ODEON_DIST_CERT_P12 = cert.p12;
      env.ODEON_DIST_CERT_PASSWORD = cert.password ?? "";
    }
    return env;
  }
  const key = credential(creds, "android_upload_key");
  await mkdir(secrets, { recursive: true, mode: 0o700 });
  env.ODEON_KEYSTORE_PATH = await secretFile(
    join(secrets, "upload.keystore"),
    Buffer.from(key.keystore ?? "", "base64"),
  );
  env.ODEON_KEYSTORE_PASSWORD = key.storePassword ?? "";
  env.ODEON_KEY_ALIAS = key.keyAlias ?? "";
  env.ODEON_KEY_PASSWORD = key.keyPassword ?? "";
  return env;
}

async function artifactsOf(result: LaneResult): Promise<Artifact[]> {
  const out: Artifact[] = [];
  for (const kind of ["ipa", "app", "aab", "apk", "dsym", "mapping"] as const) {
    const path = result[kind];
    if (!path) continue;
    const info = await stat(path).catch(() => null);
    if (!info) continue;
    if (info.isDirectory()) {
      // An .app bundle: its executable's hash and the bundle's size are what identify it.
      const { size, hash } = await dirDigest(path);
      out.push({ name: path.split("/").at(-1)!, kind, sha256: hash, size });
    } else {
      const bytes = await readFile(path);
      out.push({ name: path.split("/").at(-1)!, kind, sha256: sha256(bytes), size: bytes.length });
    }
  }
  return out;
}

/** The sha256 of a directory's files (sorted paths and their hashes) and their total size. */
async function dirDigest(dir: string): Promise<{ size: number; hash: string }> {
  const { readdir } = await import("node:fs/promises");
  const entries = (await readdir(dir, { recursive: true, withFileTypes: true }))
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name))
    .sort();
  let size = 0;
  const lines: string[] = [];
  for (const p of entries) {
    const b = await readFile(p);
    size += b.length;
    lines.push(`${sha256(b)}  ${p.slice(dir.length + 1)}`);
  }
  return { size, hash: sha256(Buffer.from(lines.join("\n"))) };
}

export type JobResult = "built" | "uploaded" | "failed" | "cancelled";

export async function runJob(job: Claim, opts: AgentOptions, deps: AgentDeps): Promise<JobResult> {
  const { api, runner } = deps;
  // An earlier attempt's lines stay: this one's go on after them.
  const logs = new LogStream((from, lines) => api.logs(job, from, lines), {
    flushMs: opts.logFlushMs,
    echo: deps.echo,
    from: job.logFrom,
  });
  const log = (l: string) => logs.log(l);
  const work = join(opts.workRoot, job.buildId);
  const secrets = join(work, "secrets");
  const cancel = new AbortController();
  let cancelled = false;
  // The machine is being stopped (a cancelled or timed-out run): the lane stops, the build fails
  // with a code that does not queue it again, and the cleanup below still runs.
  let stopped = false;
  const stop = () => {
    stopped = true;
    cancel.abort();
  };
  if (deps.signal?.aborted) stop();
  else deps.signal?.addEventListener("abort", stop, { once: true });
  const beat = setInterval(
    () => {
      api.heartbeat(job).catch((e: unknown) => {
        if (e instanceof ApiError && (e.code === "build_cancelled" || e.code === "job_not_held")) {
          cancelled = true;
          cancel.abort();
        }
      });
    },
    Math.max(5_000, (job.leaseSeconds * 1000) / 3),
  );
  beat.unref?.();
  let manifest: BuildManifest | undefined;
  let keychain: string | undefined;

  try {
    const parsed = buildManifestSchema.safeParse(job.manifest);
    if (!parsed.success)
      throw new JobError("manifest_invalid", `manifest: ${parsed.error.message}`);
    if (contentName(job.manifest) !== job.manifestSha256) {
      throw new JobError("manifest_mismatch", "the manifest does not match its sha256");
    }
    const m = (manifest = parsed.data);
    const dryRun = opts.dryRun || m.dryRun;
    log(
      `job ${job.buildId} (attempt ${job.attempt}): ${m.identity.appId} ${m.platform} ${m.version} (${m.buildNumber}), shell ${m.shellVersion}, ${dryRun ? "dry run" : `target ${m.target}`}`,
    );
    log(`manifest ${job.manifestSha256}`);
    await api.status(job, "building");

    if (opts.skipToolchainCheck) log("toolchain: not checked (--skip-toolchain-check)");
    else {
      const got = await checkToolchain(m, runner, opts.fastlane);
      log(
        `toolchain: ${Object.entries(got)
          .map(([k, v]) => `${k} ${v}`)
          .join(", ")}`,
      );
    }

    await mkdir(work, { recursive: true, mode: 0o700 });
    const env: Record<string, string | undefined> = {
      ...deps.env,
      ODEON_REPO_ROOT: opts.repoRoot,
      ODEON_WORKDIR: work,
      ODEON_APP_ID: m.identity.appId,
      ODEON_VERSION: m.version,
      ODEON_BUILD: String(m.buildNumber),
      ODEON_TARGET: m.target,
      FASTLANE_SKIP_UPDATE_CHECK: "1",
      FASTLANE_HIDE_CHANGELOG: "1",
      FASTLANE_OPT_OUT_USAGE: "1",
    };
    const lane = async (name: string) => {
      log(`fastlane ${m.platform} ${name}`);
      const code = await runner(opts.fastlane, [m.platform, name], {
        cwd: opts.agentDir,
        env,
        onLine: log,
        signal: cancel.signal,
      });
      if (cancelled) throw new JobError("cancelled", "the build was cancelled");
      if (stopped) throw new JobError("agent_stopped", "the machine was stopped during the build");
      if (code !== 0)
        throw new JobError(`lane_${name}_failed`, `fastlane ${name} exited with ${code}`);
    };
    // The store has the build. From here nothing may queue it again: a second machine would
    // send the same build number. The status is tried again, then reported with a final code.
    const recordUploaded = async () => {
      await logs.flush();
      const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
      for (let attempt = 1; ; attempt++) {
        try {
          await api.status(job, "uploaded");
          break;
        } catch (e) {
          const gone =
            e instanceof ApiError && ["build_cancelled", "job_not_held"].includes(e.code);
          if (gone || attempt === 5) {
            throw new JobError(
              "uploaded_not_recorded",
              `the store has the build, and the server did not record it (${e instanceof Error ? e.message : String(e)})`,
            );
          }
          await sleep(attempt * 5000);
        }
      }
      log("uploaded");
    };

    if (m.promotes) {
      // The agent was told to upload nothing: a promotion has nothing else to do.
      if (opts.dryRun) {
        throw new JobError("promotion_in_dry_run", "a dry-run agent sends nothing for review");
      }
      log(`promotes build ${m.promotes}: nothing is compiled`);
      const creds = await api.credentials(job);
      for (const c of creds) {
        for (const f of SECRET_FIELDS) logs.addSecret(c.values[f]);
      }
      Object.assign(env, storeEnv(m, creds));
      log(`credentials: ${creds.map((c) => c.kind).join(", ")}`);
      await lane("promote");
      await recordUploaded();
      return "uploaded";
    }

    const tenant = join(work, "tenant");
    const files = await writeTenant(tenant, m, (sha) => api.file(job, sha));
    log(`tenant: ${tenant} (${files.length} files)`);
    env.ODEON_TENANT_DIR = tenant;
    env.ODEON_RESULT_PATH = join(work, "result.json");
    env.ODEON_RELEASE_NOTES = m.releaseNotes[m.identity.defaultLocale] ?? "";
    if (!dryRun) {
      let creds = await api.credentials(job);
      // An event without an upload keystore gets one here, stored before anything is signed
      // with it: this machine keeps nothing, and Play knows an app by the key of its first upload.
      if (m.platform === "android" && !creds.some((c) => c.kind === "android_upload_key")) {
        const made = await makeUploadKey(m, secrets, runner, deps.env);
        logs.addSecret(made.storePassword);
        try {
          await api.storeUploadKey(job, made);
          creds = [...creds, { kind: "android_upload_key", values: made }];
          log("upload keystore: made by this build and stored for the next ones");
        } catch (e) {
          // Another build of the event stored one meanwhile: that one signs.
          if (!(e instanceof ApiError && e.code === "upload_key_exists")) {
            throw new JobError(
              "upload_key_not_stored",
              `the build made an upload keystore and could not store it (${e instanceof Error ? e.message : String(e)})`,
            );
          }
          creds = await api.credentials(job);
        }
      }
      for (const c of creds) {
        for (const f of SECRET_FIELDS) logs.addSecret(c.values[f]);
      }
      const signing = await signingEnv(m, creds, secrets);
      logs.addSecret(signing.ODEON_KEYCHAIN_PASSWORD);
      keychain = signing.ODEON_KEYCHAIN_NAME;
      Object.assign(env, signing);
      log(`credentials: ${creds.map((c) => c.kind).join(", ")}`);
    }

    const result = async (): Promise<LaneResult> =>
      JSON.parse(await readFile(join(work, "result.json"), "utf8").catch(() => "{}")) as LaneResult;

    if (dryRun) {
      await lane("dry_run");
      const artifacts = await artifactsOf(await result());
      if (artifacts.length) await api.artifacts(job, artifacts);
      for (const a of artifacts)
        log(`artifact: ${a.kind} ${a.name} ${a.size} bytes sha256 ${a.sha256}`);
      await logs.flush();
      await api.status(job, "built");
      log("built");
      return "built";
    }
    // The build lane names a certificate it made as soon as it has it. It is stored whether
    // the lane then succeeds or not: a certificate nobody kept is one fewer the team may make,
    // and a build that fails after making one would otherwise make another at each try.
    const storeMadeCert = async () => {
      const made = await result();
      if (!made.distCertKey || !made.distCertCer) return;
      try {
        await api.storeDistCert(job, {
          privateKey: await readFile(made.distCertKey, "utf8"),
          certificate: (await readFile(made.distCertCer)).toString("base64"),
        });
      } catch (e) {
        throw new JobError(
          "dist_cert_not_stored",
          `the build made a distribution certificate and could not store it (${e instanceof Error ? e.message : String(e)}): revoke it in the Apple developer account before the next build`,
        );
      }
      log("distribution certificate: made by this build and stored for the next ones");
    };
    try {
      await lane("build");
    } catch (e) {
      await storeMadeCert();
      throw e;
    }
    await storeMadeCert();
    const made = await result();
    const artifacts = await artifactsOf(made);
    if (artifacts.length) await api.artifacts(job, artifacts);
    if (m.target === "file") {
      // Signed and uploaded nowhere: the server keeps the store file for a person to download.
      const kind = m.platform === "ios" ? "ipa" : "aab";
      const file = artifacts.find((a) => a.kind === kind);
      if (!file || !made[kind])
        throw new JobError("lane_build_failed", `the build made no .${kind}`);
      await api.artifactFile(job, file.name, made[kind]);
      log(`kept for download: ${file.name}`);
      await logs.flush();
      await api.status(job, "built");
      log("built");
      return "built";
    }
    await lane("upload");
    await recordUploaded();
    return "uploaded";
  } catch (e) {
    const code = cancelled
      ? "cancelled"
      : e instanceof JobError
        ? e.code
        : e instanceof ApiError
          ? e.code
          : "agent_error";
    log(`error: ${logs.redact(e instanceof Error ? e.message : String(e))}`);
    if (cancelled) return "cancelled";
    try {
      await logs.flush();
      await api.status(job, "failed", code.replace(/[^a-z0-9_]/g, "_").slice(0, 64));
    } catch (se) {
      deps.echo(`could not report the failure: ${se instanceof Error ? se.message : String(se)}`);
    }
    return "failed";
  } finally {
    clearInterval(beat);
    deps.signal?.removeEventListener("abort", stop);
    if (keychain && manifest?.platform === "ios") {
      await runner("security", ["delete-keychain", `${keychain}.keychain-db`]).catch(() => 1);
    }
    await rm(secrets, { recursive: true, force: true }).catch(() => {});
    if (!opts.keep) await rm(work, { recursive: true, force: true }).catch(() => {});
    log(opts.keep ? `cleanup: secrets removed, workspace kept at ${work}` : "cleanup: done");
    await logs.close();
  }
}

/**
 * Claims one build and builds it: the agent runs on a machine started for a build, and stops
 * with it. Returns the process exit code: 0 when it built or there was nothing to build, 1 when
 * the build failed or the claim did, 2 when the server refused the token.
 */
export async function runAgent(opts: AgentOptions, deps: AgentDeps): Promise<number> {
  let job: Claim | null;
  try {
    job = await deps.api.claim(opts.platforms);
  } catch (e) {
    deps.echo(`claim failed: ${e instanceof Error ? e.message : String(e)}`);
    return e instanceof ApiError && e.status === 401 ? 2 : 1;
  }
  if (!job) {
    deps.echo("nothing to build");
    return 0;
  }
  deps.echo(`claimed ${job.buildId} (${job.platform})`);
  const result = await runJob(job, opts, deps);
  deps.echo(`${job.buildId}: ${result}`);
  return result === "failed" ? 1 : 0;
}
