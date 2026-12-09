// Writes provenance.json for a release: an in-toto statement with a SLSA v1 provenance predicate
// that names what was built (the manifest, the images, the SBOMs) and what it was built from (the
// git commit and the lockfiles).
//
// This is a statement the release script makes about itself. On a developer machine nothing but the
// release key vouches for it, so it is NOT a CI attestation and claims no SLSA build level. In
// GitHub Actions the release workflow also records GitHub's own build provenance attestation for
// the same files (actions/attest-build-provenance), which is the one to trust.
//
//   node scripts/release/provenance.ts --version 0.1.0 --dir deploy/releases/0.1.0 \
//     --image server=sha256:… [--image site=sha256:…] [--dry-run]
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values: a } = parseArgs({
  options: {
    version: { type: "string" },
    dir: { type: "string" },
    image: { type: "string", multiple: true, default: [] },
    "dry-run": { type: "boolean", default: false },
    "started-on": { type: "string" },
  },
});
if (!a.version || !a.dir) {
  process.stderr.write("provenance.ts: --version and --dir are required\n");
  process.exit(2);
}

const dir = a.dir;
const repo = join(import.meta.dirname, "..", "..");
const sha256 = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
const git = (...args: string[]) =>
  execFileSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

const commit = git("rev-parse", "HEAD");
const dirty = git("status", "--porcelain", "--untracked-files=no") !== "";
const remote = (() => {
  try {
    return git("remote", "get-url", "origin");
  } catch {
    // No remote yet: the public repository's address (as in Cargo.toml).
    return "https://github.com/openodeon/openodeon";
  }
})();

const subject = [
  { name: "manifest.json", digest: { sha256: sha256(join(dir, "manifest.json")) } },
  ...a.image.map((kv) => {
    const [name, id] = kv.split("=");
    return { name: `image:${name}`, digest: { sha256: id!.replace(/^(.*@)?sha256:/, "") } };
  }),
  ...readdirSync(join(dir, "sbom"))
    .filter((f) => f.endsWith(".spdx.json.gz"))
    .sort()
    .map((f) => ({ name: `sbom/${f}`, digest: { sha256: sha256(join(dir, "sbom", f)) } })),
];

const lockfiles = ["pnpm-lock.yaml", "Cargo.lock"].map((f) => ({
  uri: `git+${remote}@${commit}#${f}`,
  digest: { sha256: sha256(join(repo, f)) },
}));

const gh = process.env.GITHUB_ACTIONS === "true";
const builderId = gh
  ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
  : `local:${hostname()}`;

const statement = {
  _type: "https://in-toto.io/Statement/v1",
  subject,
  predicateType: "https://slsa.dev/provenance/v1",
  predicate: {
    buildDefinition: {
      buildType: "https://github.com/openodeon/openodeon/blob/main/scripts/release/cut.sh",
      externalParameters: { version: a.version, dryRun: a["dry-run"] },
      internalParameters: {
        notice: gh
          ? "Self-reported by scripts/release/cut.sh in GitHub Actions. GitHub's build provenance attestation for the same subjects is the verifiable record."
          : "Self-reported by scripts/release/cut.sh on a developer machine. This is not a CI attestation: nothing but the release key vouches for it, and it claims no SLSA build level.",
        workingTreeDirty: dirty,
      },
      resolvedDependencies: [
        { uri: `git+${remote}@${commit}`, digest: { gitCommit: commit } },
        ...lockfiles,
      ],
    },
    runDetails: {
      builder: { id: builderId },
      metadata: {
        invocationId: `${builderId}/${a.version}`,
        startedOn: a["started-on"] ?? new Date().toISOString(),
        finishedOn: new Date().toISOString(),
      },
    },
  },
};

const file = join(dir, "provenance.json");
writeFileSync(file, JSON.stringify(statement, null, 2) + "\n");
process.stdout.write(`wrote ${file}\n`);
