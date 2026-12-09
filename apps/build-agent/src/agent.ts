/**
 * The build agent: claim a build, check its manifest, write its tenant, build it with
 * fastlane, report every step, clean up.
 *
 *   claim → validate the manifest (schema and sha256) → status building → check the toolchain →
 *   fetch the files into the tenant directory → credentials (a real build only) into memory, and
 *   into 0600 files only where a tool needs one → fastlane <platform> dry_run | build then upload →
 *   artifacts → status built | uploaded, or failed with a code.
 *
 * The workspace (tenant directory, secret files, derived data) is removed whatever happens. A
 * heartbeat renews the lease; when the server says the build was cancelled, the running lane is
 * stopped.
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
  pollMs?: number;
  logFlushMs?: number;
}

export interface AgentDeps {
  api: AgentApi;
  runner: Runner;
  echo: (line: string) => void;
  env: Record<string, string | undefined>;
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
const SECRET_FIELDS = ["p8", "keystore", "storePassword", "keyPassword", "serviceAccount"];

/** What a lane wrote to its result file: paths of what it built. */
interface LaneResult {
  ipa?: string;
  app?: string;
  aab?: string;
  apk?: string;
  dsym?: string;
  mapping?: string;
}

const major = (s: string) => /(\d+)/.exec(s)?.[1] ?? "";

async function checkToolchain(m: BuildManifest, runner: Runner, fastlane: string) {
  const want = m.toolchain;
  const got: Record<string, string> = { node: major(process.versions.node) };
  got.fastlane = major((await output(runner, fastlane, ["--version"])).split("\n").at(-1) ?? "");
  if (m.platform === "ios" && want.xcode) {
    got.xcode = major(await output(runner, "xcodebuild", ["-version"]));
  }
  if (m.platform === "android" && want.jdk) {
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

/** Signing and store inputs of a real build, as fastlane reads them (fastlane/Fastfile). */
async function signingEnv(m: BuildManifest, creds: Credential[], secrets: string) {
  const by = (kind: string) => {
    const c = creds.find((x) => x.kind === kind);
    if (!c) throw new JobError("credentials_missing", `missing credential ${kind}`);
    return c.values;
  };
  const env: Record<string, string> = {};
  if (m.platform === "ios") {
    const asc = by("asc_api_key");
    env.ASC_KEY_ID = asc.keyId ?? "";
    env.ASC_ISSUER_ID = asc.issuerId ?? "";
    // fastlane's app_store_connect_api_key(key_content:): kept in memory, never written.
    env.ASC_KEY_CONTENT = asc.p8 ?? "";
    env.ODEON_TEAM_ID = m.store.ios?.teamId ?? "";
    env.ODEON_ASC_APP_ID = m.store.ios?.ascAppId ?? "";
    // An ephemeral keychain for the build's certificate, deleted by the lane and by cleanup.
    env.ODEON_KEYCHAIN_NAME = `odeon-build-${m.buildId}`;
    env.ODEON_KEYCHAIN_PASSWORD = randomBytes(24).toString("base64url");
    return env;
  }
  const key = by("android_upload_key");
  const play = by("play_service_account");
  await mkdir(secrets, { recursive: true, mode: 0o700 });
  env.ODEON_KEYSTORE_PATH = await secretFile(
    join(secrets, "upload.keystore"),
    Buffer.from(key.keystore ?? "", "base64"),
  );
  env.ODEON_KEYSTORE_PASSWORD = key.storePassword ?? "";
  env.ODEON_KEY_ALIAS = key.keyAlias ?? "";
  env.ODEON_KEY_PASSWORD = key.keyPassword ?? "";
  // upload_to_play_store(json_key_data:): in memory.
  env.ODEON_PLAY_JSON_KEY_DATA = play.serviceAccount ?? "";
  env.ODEON_PLAY_TRACK = m.store.android?.track ?? "internal";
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
  const logs = new LogStream((from, lines) => api.logs(job, from, lines), {
    flushMs: opts.logFlushMs,
    echo: deps.echo,
  });
  const log = (l: string) => logs.log(l);
  const work = join(opts.workRoot, job.buildId);
  const secrets = join(work, "secrets");
  const cancel = new AbortController();
  let cancelled = false;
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
    const tenant = join(work, "tenant");
    const files = await writeTenant(tenant, m, (sha) => api.file(job, sha));
    log(`tenant: ${tenant} (${files.length} files)`);

    const env: Record<string, string | undefined> = {
      ...deps.env,
      ODEON_TENANT_DIR: tenant,
      ODEON_REPO_ROOT: opts.repoRoot,
      ODEON_WORKDIR: work,
      ODEON_RESULT_PATH: join(work, "result.json"),
      ODEON_APP_ID: m.identity.appId,
      ODEON_VERSION: m.version,
      ODEON_BUILD: String(m.buildNumber),
      ODEON_TARGET: m.target,
      ODEON_RELEASE_NOTES: m.releaseNotes[m.identity.defaultLocale] ?? "",
      FASTLANE_SKIP_UPDATE_CHECK: "1",
      FASTLANE_HIDE_CHANGELOG: "1",
      FASTLANE_OPT_OUT_USAGE: "1",
    };
    if (!dryRun) {
      const creds = await api.credentials(job);
      for (const c of creds) {
        for (const f of SECRET_FIELDS) logs.addSecret(c.values[f]);
      }
      const signing = await signingEnv(m, creds, secrets);
      logs.addSecret(signing.ODEON_KEYCHAIN_PASSWORD);
      keychain = signing.ODEON_KEYCHAIN_NAME;
      Object.assign(env, signing);
      log(`credentials: ${creds.map((c) => c.kind).join(", ")}`);
    }

    const lane = async (name: string) => {
      log(`fastlane ${m.platform} ${name}`);
      const code = await runner(opts.fastlane, [m.platform, name], {
        cwd: opts.agentDir,
        env,
        onLine: log,
        signal: cancel.signal,
      });
      if (cancelled) throw new JobError("cancelled", "the build was cancelled");
      if (code !== 0)
        throw new JobError(`lane_${name}_failed`, `fastlane ${name} exited with ${code}`);
    };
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
    await lane("build");
    const artifacts = await artifactsOf(await result());
    if (artifacts.length) await api.artifacts(job, artifacts);
    await lane("upload");
    await logs.flush();
    await api.status(job, "uploaded");
    log("uploaded");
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
    if (keychain && manifest?.platform === "ios") {
      await runner("security", ["delete-keychain", `${keychain}.keychain-db`]).catch(() => 1);
    }
    await rm(secrets, { recursive: true, force: true }).catch(() => {});
    if (!opts.keep) await rm(work, { recursive: true, force: true }).catch(() => {});
    log(opts.keep ? `cleanup: secrets removed, workspace kept at ${work}` : "cleanup: done");
    await logs.close();
  }
}

/** Claims and builds until stopped (or once). Returns the process exit code. */
export async function runAgent(
  opts: AgentOptions & { once: boolean; signal?: AbortSignal },
  deps: AgentDeps,
): Promise<number> {
  let last: JobResult | undefined;
  while (!opts.signal?.aborted) {
    let job: Claim | null = null;
    try {
      job = await deps.api.claim(opts.platforms);
    } catch (e) {
      deps.echo(`claim failed: ${e instanceof Error ? e.message : String(e)}`);
      if (e instanceof ApiError && e.status === 401) return 2;
      if (opts.once) return 1;
    }
    if (job) {
      deps.echo(`claimed ${job.buildId} (${job.platform})`);
      last = await runJob(job, opts, deps);
      deps.echo(`${job.buildId}: ${last}`);
      if (opts.once) break;
      continue;
    }
    if (opts.once) {
      deps.echo("nothing to build");
      break;
    }
    await new Promise((r) => setTimeout(r, opts.pollMs ?? 15_000));
  }
  return last === "failed" ? 1 : 0;
}
