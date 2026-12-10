// The server and site images of this checkout, for the Compose tests.
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const repo = join(import.meta.dirname, "..", "..", "..", "..");

/**
 * Gives the checkout's server or site image the name `tag`. It is built from the checkout, or,
 * where ODEON_TEST_SERVER_IMAGE or ODEON_TEST_SITE_IMAGE names one already built from it (ci
 * builds them once, on a builder that keeps its layers), that image under this name too.
 */
export function checkoutImage(name: "server" | "site", tag: string) {
  const built = process.env[`ODEON_TEST_${name.toUpperCase()}_IMAGE`];
  const args = built
    ? ["tag", built, tag]
    : ["build", "-q", "-f", `apps/${name}/Dockerfile`, "-t", tag, "."];
  execFileSync("docker", args, {
    cwd: repo,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["pipe", "pipe", "pipe"],
  });
}
