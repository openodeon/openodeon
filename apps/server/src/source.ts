import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { buildSource, type BuildSource } from "@openodeon/schema";
import { productVersion } from "./mcp/version.ts";

/**
 * Where the source of what this server builds is (LICENSE-APP-STORE, conditions a and b): the
 * release (`ODEON_RELEASE`, else the root package.json's version) and its tag in openodeon's
 * repository, or, while unreleased (`0.0.0`), the commit: `ODEON_COMMIT`, else the checkout's
 * `git rev-parse HEAD`. An install that runs modified code sets `ODEON_SOURCE_URL` to its own
 * source, as the AGPL asks. Native builds carry it in their manifest (`source`).
 */
export function sourceOffer(env: NodeJS.ProcessEnv = process.env): BuildSource {
  const version = productVersion();
  const commit = version === "0.0.0" ? env.ODEON_COMMIT || checkoutCommit() : null;
  return buildSource({ version, commit, url: env.ODEON_SOURCE_URL || null });
}

/** The commit of the repository the server runs from, or null outside a git checkout. */
function checkoutCommit(): string | null {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: fileURLToPath(new URL("../../..", import.meta.url)),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5_000,
    }).trim();
  } catch {
    return null;
  }
}
