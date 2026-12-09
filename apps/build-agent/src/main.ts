#!/usr/bin/env node
/* oxlint-disable no-console -- CLI output */
// odeon-build-agent: builds an install's native apps on this Mac. See apps/build-agent/README.md.
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { BuildPlatform } from "@openodeon/schema";
import { runAgent } from "./agent.ts";
import { checkServerUrl, httpApi } from "./api.ts";
import { run } from "./exec.ts";

const USAGE = `Usage:
  odeon-build-agent run [options]          claim and build until stopped
  odeon-build-agent bundle <ios|android> <api-url> <event-id|event-slug> [out-dir]
                                           fetch an event's bundled content (scripts/bundle-content.sh)

run options:
  --server <url>          the install (ODEON_BUILD_SERVER); https unless on this machine
  --platform <p,...>      ios, android or both (default: what the agent token allows)
  --dry-run               build unsigned, upload nothing, ask for no credentials
  --once                  claim one build (or none) and exit
  --keep                  keep each job's workspace (secret files are removed regardless)
  --work-dir <dir>        where workspaces go (default: the system's temporary directory)
  --fastlane <path>       the fastlane executable (default: fastlane on PATH)
  --poll <seconds>        wait between claims when idle (default 15)
  --insecure              allow plain http to another machine
  --skip-toolchain-check  build even when Node, Xcode, the JDK or fastlane differ from the manifest

The agent token is read from ODEON_BUILD_AGENT_TOKEN, never from the command line.
`;

const agentDir = resolve(import.meta.dirname, "..");
const repoRoot = resolve(agentDir, "..", "..");

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (command === "bundle") {
    const [platform, api, event, out] = rest;
    if (!platform || !api || !event) {
      console.error(USAGE);
      return 2;
    }
    return run(
      "sh",
      [join(repoRoot, "scripts", "bundle-content.sh"), platform, api, event, ...(out ? [out] : [])],
      {
        onLine: (l) => console.error(l),
      },
    );
  }
  if (command !== "run") {
    console.error(USAGE);
    return command === undefined || command === "-h" || command === "--help" ? 0 : 2;
  }
  const { values } = parseArgs({
    args: rest,
    options: {
      server: { type: "string" },
      platform: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      once: { type: "boolean", default: false },
      keep: { type: "boolean", default: false },
      "work-dir": { type: "string" },
      fastlane: { type: "string", default: "fastlane" },
      poll: { type: "string", default: "15" },
      insecure: { type: "boolean", default: false },
      "skip-toolchain-check": { type: "boolean", default: false },
    },
  });
  const server = values.server ?? process.env.ODEON_BUILD_SERVER;
  const token = process.env.ODEON_BUILD_AGENT_TOKEN;
  if (!server || !token) {
    console.error(
      "odeon-build-agent: set --server (or ODEON_BUILD_SERVER) and ODEON_BUILD_AGENT_TOKEN",
    );
    return 2;
  }
  const url = checkServerUrl(server, values.insecure);
  const platforms = (values.platform ?? "ios,android")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (!platforms.every((p) => p === "ios" || p === "android")) {
    console.error("odeon-build-agent: --platform takes ios and android");
    return 2;
  }
  const controller = new AbortController();
  for (const s of ["SIGINT", "SIGTERM"] as const) process.once(s, () => controller.abort());
  // The token stays out of the environment fastlane and Gradle see.
  const env = { ...process.env };
  delete env.ODEON_BUILD_AGENT_TOKEN;
  return runAgent(
    {
      platforms: platforms as BuildPlatform[],
      dryRun: values["dry-run"],
      once: values.once,
      keep: values.keep,
      repoRoot,
      agentDir,
      workRoot: resolve(values["work-dir"] ?? join(tmpdir(), "odeon-build-agent")),
      fastlane: values.fastlane,
      skipToolchainCheck: values["skip-toolchain-check"],
      pollMs: Number(values.poll) * 1000,
      signal: controller.signal,
    },
    {
      api: httpApi(url.toString(), token),
      runner: run,
      echo: (l) => console.log(l),
      env,
    },
  );
}

process.exitCode = await main(process.argv.slice(2));
