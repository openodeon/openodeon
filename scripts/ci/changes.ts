// Which of CI's slow jobs a change needs (.github/workflows/ci.yml, job `changes`). A job is left
// out only when every changed file is under a directory the job is known not to read; a file
// anywhere else (the workflow, a lockfile, a directory added later) runs every job. lint, test,
// decoders and api always run: they are quick, or they read across the whole repository.
//
//   git diff --name-only origin/main... | node scripts/ci/changes.ts
//       prints `<job>=true|false` for the changed files on stdin, one path a line
//   node scripts/ci/changes.ts --all
//       every job
//   node scripts/ci/changes.ts --github
//       in a workflow: the files changed since the pull request's base, or on a push since the
//       commit of the last ci run that passed on the branch, so what a failed run left
//       unverified is run again. Every job when that cannot be told. Needs `gh` and GH_TOKEN.
//   node scripts/ci/changes.ts --self-test
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

/** The repository's own presentation: its README and the logo, icons and images it shows. */
const PROSE = ["README.md", "assets/"];

/** The native apps' own directories and what only they use. */
const NATIVE = ["apps/ios/", "apps/android/", "apps/maestro/", "crates/bindings-uniffi/"];
/** What the server, the admin and the website are made of that the Rust core never reads. */
const WEB = [
  "apps/admin/",
  "apps/server/",
  "apps/site/",
  "apps/build-agent/",
  "deploy/",
  "docs/",
  "packages/ui/",
  "packages/db/",
  "packages/sdk-js/",
  "packages/demo/",
];

/** Per job, the directories whose files it does not read. */
export const UNREAD: Record<string, string[]> = {
  // The app's tests read the core, the schema, the generated code and the map style.
  ios: [
    ...WEB,
    ...PROSE,
    "apps/android/",
    "apps/maestro/",
    "crates/bindings-node/",
    "crates/bindings-wasm/",
  ],
  android: [
    ...WEB,
    ...PROSE,
    "apps/ios/",
    "apps/maestro/",
    "crates/bindings-node/",
    "crates/bindings-wasm/",
  ],
  // rust, napi and wasm. crates/store's tests read apps/ios/Bundle.
  rust: [...WEB, ...PROSE, "apps/android/", "apps/maestro/", "packages/renderer-web/"],
  admin_e2e: [...NATIVE, ...PROSE, "deploy/terraform/"],
  compose: [...NATIVE, ...PROSE, "deploy/terraform/"],
};

export function jobsFor(files: string[] | "all"): Record<string, boolean> {
  return Object.fromEntries(
    Object.entries(UNREAD).map(([job, unread]) => [
      job,
      files === "all" || files.some((file) => !unread.some((dir) => file.startsWith(dir))),
    ]),
  );
}

function gh(...args: string[]): string {
  return execFileSync("gh", args, { encoding: "utf8" }).trim();
}

/** The compare API lists at most this many files. */
const COMPARE_LIMIT = 300;

function changedOnGithub(): string[] | "all" {
  const env = process.env;
  const repo = env.GITHUB_REPOSITORY!;
  let base = env.PR_BASE_SHA ?? "";
  if (env.GITHUB_EVENT_NAME === "push") {
    const passed = [
      "--workflow",
      "ci.yml",
      "--branch",
      env.GITHUB_REF_NAME!,
      "--status",
      "success",
    ];
    const sha = ["--limit", "1", "--json", "headSha", "--jq", ".[0].headSha // empty"];
    base = gh("run", "list", "--repo", repo, ...passed, ...sha);
  }
  if (base === "") return "all";
  let compared: { status: string; files: string[] };
  try {
    const files = "{status, files: [.files[] | .filename, (.previous_filename // empty)]}";
    compared = JSON.parse(
      gh("api", `repos/${repo}/compare/${base}...${env.GITHUB_SHA!}`, "--jq", files),
    );
  } catch {
    // The base is gone (a rewritten branch).
    return "all";
  }
  // A pull request is compared with where it left its base; a push must be straight ahead of it.
  if (env.GITHUB_EVENT_NAME === "push" && compared.status !== "ahead") return "all";
  if (compared.files.length >= COMPARE_LIMIT) return "all";
  return compared.files;
}

function selfTest() {
  const cases: [string[] | "all", string][] = [
    ["all", "ios android rust admin_e2e compose"],
    [[], ""],
    [["apps/server/src/main.ts", "apps/admin/src/app.tsx"], "admin_e2e compose"],
    [["apps/ios/Sources/App.swift"], "ios rust"],
    [["apps/android/app/build.gradle.kts"], "android"],
    [["crates/core/src/lib.rs"], "ios android rust admin_e2e compose"],
    [["crates/bindings-uniffi/src/lib.rs"], "ios android rust"],
    [["packages/schema/src/index.ts"], "ios android rust admin_e2e compose"],
    [["packages/renderer-web/src/app/tokens.ts"], "ios android admin_e2e compose"],
    [["docs/upgrades/0.1.0.md"], "admin_e2e compose"],
    [["apps/android/README.md", ".github/workflows/ci.yml"], "ios android rust admin_e2e compose"],
    [["pnpm-lock.yaml"], "ios android rust admin_e2e compose"],
    [["somewhere/new.ts"], "ios android rust admin_e2e compose"],
    [["README.md", "assets/logo/logo.svg"], ""],
    [["deploy/terraform/aws/main.tf"], ""],
    [["deploy/compose/docker-compose.yml"], "admin_e2e compose"],
  ];
  for (const [files, expected] of cases) {
    const got = Object.entries(jobsFor(files))
      .filter(([, run]) => run)
      .map(([job]) => job)
      .join(" ");
    if (got !== expected) {
      throw new Error(`${JSON.stringify(files)}: expected "${expected}", got "${got}"`);
    }
  }
  process.stdout.write(`changes: self-test, ${cases.length} cases\n`);
}

const [mode] = process.argv.slice(2);
if (mode === "--self-test") {
  selfTest();
} else {
  const files =
    mode === "--all"
      ? "all"
      : mode === "--github"
        ? changedOnGithub()
        : readFileSync(0, "utf8").split("\n").filter(Boolean);
  for (const [job, run] of Object.entries(jobsFor(files))) {
    process.stdout.write(`${job}=${run}\n`);
  }
}
