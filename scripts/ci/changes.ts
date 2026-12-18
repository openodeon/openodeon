// Which of CI's jobs a change needs (.github/workflows/ci.yml, job `changes`). lint always runs.
//
// A job runs when the change reaches what it reads, told from two sources:
// - The workspace's packages, by turbo: the packages whose tests the change reaches, through the
//   dependency graph, the lockfile (only the packages whose resolved dependencies moved) and each
//   task's `inputs`. A package that reads files outside itself names them in its turbo.json.
//   `test` runs those packages' tests and no other, and a job that builds or serves packages
//   names them in JOBS.
// - What is not a package (the crates, the native apps, the scripts), by the paths in JOBS.
// A changed file that neither knows runs every job, and so does a change to CI itself. The
// self-test fails while a tracked file is one neither knows: a new directory is given a rule
// before it merges.
//
//   node scripts/ci/changes.ts [<base>]
//       prints `<job>=true|false` and why, for the checkout, with what is not committed, against
//       <base> (default: where the branch left origin/main)
//   node scripts/ci/changes.ts --all
//       every job
//   node scripts/ci/changes.ts --github
//       in a workflow: a pull request against its base, a push against the commit of the last ci
//       run that passed on the branch, so what a failed run left unverified is run again. Every
//       job when that cannot be told. Needs `gh`, GH_TOKEN and the branch's history.
//   node scripts/ci/changes.ts --self-test
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";

/** The Rust core every binding compiles. The bindings' turbo.json name the same files. */
const CORE = [
  "crates/core/",
  "crates/store/",
  "crates/sync/",
  "Cargo.toml",
  "Cargo.lock",
  "rust-toolchain.toml",
];
/** The server's output the decoders are verified against, which the crates' tests read too. */
const SERVED = "packages/codegen/verify/server/";
/** What both native apps are built from and tested with, outside their own directories. */
const NATIVE = [
  ...CORE,
  "crates/bindings-uniffi/",
  SERVED,
  "packages/map-style/assets/",
  "packages/i18n/catalogs/app/",
  "apps/fixtures/",
  "apps/fonts/",
  "apps/go/brand/",
  "scripts/bundle-content.sh",
  "scripts/licenses/",
];

interface Rule {
  /** Packages of the workspace: the job runs when the change reaches the tests of one. */
  packages?: string[];
  /** Files and directories (ending in `/`) outside the packages' graph that the job reads. */
  paths?: string[];
}

/** Per job, what it reads. `client_size` is a step of the job `test`. */
export const JOBS: Record<string, Rule> = {
  api: { packages: ["@openodeon/server", "@openodeon/sdk"] },
  client_size: { packages: ["@openodeon/renderer-web"] },
  // cargo's workspace. crates/store's tests read apps/ios/Bundle.
  rust: {
    paths: [
      "crates/",
      ...CORE,
      "deny.toml",
      "packages/schema/vectors/",
      SERVED,
      "apps/ios/Bundle/",
    ],
  },
  napi: { packages: ["@openodeon/core-node"] },
  wasm: { packages: ["@openodeon/core-wasm"], paths: ["scripts/release/wasm-size.sh"] },
  decoders: {
    paths: [
      "packages/codegen/scripts/",
      "packages/codegen/verify/",
      "apps/ios/Generated/",
      "apps/android/generated/",
      "crates/core/src/generated/",
    ],
  },
  // test.sh checks the golden tests' fixtures against the schema.
  ios: { packages: ["@openodeon/schema"], paths: ["apps/ios/", ...NATIVE] },
  // The app's scripts apply a tenant with the iPhone app's script.
  android: {
    packages: ["@openodeon/schema"],
    paths: ["apps/android/", "apps/ios/scripts/apply-tenant.sh", ...NATIVE],
  },
  // The built admin, served by the server, beside the site (apps/admin/e2e/stack.ts).
  admin_e2e: { packages: ["@openodeon/admin", "@openodeon/server", "@openodeon/site"] },
  // The cli on the two images. The server's image carries the admin.
  compose: {
    packages: ["@openodeon/cli", "@openodeon/server", "@openodeon/site", "@openodeon/admin"],
    paths: ["deploy/compose/", "deploy/releases/", "docs/upgrades/", ".dockerignore"],
  },
};

/** CI itself, and what every package is configured by. */
const EVERYTHING = [
  ".github/workflows/ci.yml",
  ".github/actions/",
  "scripts/ci/",
  "package.json",
  "turbo.json",
  "tsconfig.base.json",
  ".nvmrc",
  ".bun-version",
];

/**
 * Files outside the packages that turbo reads: the lockfile and the catalog, per package, and
 * what a package's turbo.json names that no job above reads. A dependency's patch is in the
 * lockfile by its hash, so the lockfile changes with it.
 */
const BY_TURBO = [
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "patches/",
  "CONTRACT.md",
  "scripts/release/",
];

/** Read by lint alone, or by no job. Markdown that no job reads is left out before these. */
const UNREAD = [
  ".changeset/",
  ".editorconfig",
  ".githooks/",
  ".github/ISSUE_TEMPLATE/",
  ".github/actionlint.yaml",
  ".github/fastlane/",
  ".github/workflows/images.yml",
  ".github/workflows/openodeon-go.yml",
  ".github/workflows/release.yml",
  ".gitignore",
  ".oxfmtrc.json",
  ".oxlintrc.json",
  "LICENSE",
  "LICENSE-APP-STORE",
  "LICENSE-GOOGLE-LIBRARIES",
  "apps/maestro/",
  "assets/",
  "knip.json",
  "scripts/api/",
  "scripts/bench/",
  "scripts/contract/",
  "scripts/fetch-country-db.sh",
  "scripts/license/",
  "scripts/mcp/",
  "scripts/regen.sh",
];

/** The markdown a job reads, as in ci.yml's `paths`. */
const READ_MARKDOWN = ["CONTRACT.md", "docs/upgrades/", "scripts/release/templates/"];

const under = (file: string, paths: string[]) =>
  paths.find((path) => (path.endsWith("/") ? file.startsWith(path) : file === path));

const prose = (file: string) => file.endsWith(".md") && !under(file, READ_MARKDOWN);

const JOB_PATHS = Object.values(JOBS).flatMap((rule) => rule.paths ?? []);

/** Whether a rule or turbo decides for the file. `packageDirs` end in `/`. */
function known(file: string, packageDirs: string[]): boolean {
  return (
    prose(file) ||
    packageDirs.some((dir) => file.startsWith(dir)) ||
    under(file, [...JOB_PATHS, ...EVERYTHING, ...BY_TURBO, ...UNREAD]) !== undefined
  );
}

export interface Decision {
  /** Per output of the job `changes`: whether it runs, and the file or package that says so. */
  jobs: Record<string, { run: boolean; why: string }>;
  /** turbo's `--filter`s for the tests to run. Empty with `jobs.test.run`: every package's. */
  testFilter: string;
}

/**
 * @param files the changed files, or "all" when they cannot be told
 * @param tests the packages whose tests the change reaches, by turbo
 * @param packageDirs the workspace's package directories, each ending in `/`
 */
export function decide(
  files: string[] | "all",
  tests: string[],
  packageDirs: string[],
  allBecause = "the change cannot be told",
): Decision {
  const names = [...Object.keys(JOBS), "test"];
  const all = (why: string): Decision => ({
    jobs: Object.fromEntries(names.map((job) => [job, { run: true, why }])),
    testFilter: "",
  });
  if (files === "all") return all(allBecause);
  const read = files.filter((file) => !prose(file));
  const everything = read.find((file) => under(file, EVERYTHING));
  if (everything) return all(`${everything} configures every job`);
  const unknown = read.find((file) => !known(file, packageDirs));
  if (unknown) return all(`${unknown} is under no rule of scripts/ci/changes.ts`);

  const jobs: Decision["jobs"] = {};
  for (const [job, rule] of Object.entries(JOBS)) {
    const path = read.find((file) => under(file, rule.paths ?? []));
    const reached = rule.packages?.find((name) => tests.includes(name));
    jobs[job] = { run: Boolean(path ?? reached), why: path ?? reached ?? "" };
  }
  jobs.test = { run: tests.length > 0, why: tests.join(" ") };
  return { jobs, testFilter: tests.map((name) => `--filter=${name}`).join(" ") };
}

function sh(command: string, ...args: string[]): string {
  return execFileSync(command, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    maxBuffer: 64 * 1024 * 1024,
  }).trim();
}

const turbo = (...args: string[]) => JSON.parse(sh("pnpm", "exec", "turbo", ...args));

function packageDirs(): string[] {
  const items: { path: string }[] = turbo("ls", "--output=json").packages.items;
  return items.map((item) => `${item.path}/`);
}

/**
 * The packages whose `test` the change from `base` reaches. turbo reads the graph, the lockfile
 * and what is not committed from the checkout: `head` is the checkout's commit, or unset.
 */
function reachedTests(base: string, head?: string): string[] {
  const range = ["--base", base, ...(head ? ["--head", head] : [])];
  const items: { name: string; package: { name: string } }[] = turbo(
    "query",
    "affected",
    "--tasks",
    "test",
    ...range,
  ).data.affectedTasks.items;
  // The builds the tests need are listed with them.
  const names = items.filter((item) => item.name === "test").map((item) => item.package.name);
  // The names reach a shell as turbo's filters.
  const odd = names.find((name) => !/^[@\w./-]+$/.test(name));
  if (odd) throw new Error(`package name ${JSON.stringify(odd)}`);
  return names.sort();
}

function against(base: string, head?: string): Decision {
  const range = head ? [base, head] : [base];
  const files = sh("git", "diff", "--name-only", "--no-renames", ...range)
    .split("\n")
    .filter(Boolean);
  return decide(files, reachedTests(base, head), packageDirs());
}

function onGithub(): Decision {
  const env = process.env;
  const all = (why: string) => decide("all", [], [], why);
  try {
    let base: string;
    if (env.GITHUB_EVENT_NAME === "pull_request") {
      // The checkout is the pull request merged into its base: the base is its first parent.
      sh("git", "rev-parse", "--verify", "HEAD^2");
      base = sh("git", "rev-parse", "HEAD^1");
    } else if (env.GITHUB_EVENT_NAME === "push") {
      const passed = [
        "--workflow",
        "ci.yml",
        "--branch",
        env.GITHUB_REF_NAME!,
        "--status",
        "success",
      ];
      const sha = ["--limit", "1", "--json", "headSha", "--jq", ".[0].headSha // empty"];
      base = sh("gh", "run", "list", "--repo", env.GITHUB_REPOSITORY!, ...passed, ...sha);
      if (base === "") return all("no ci run has passed on the branch");
      // A rewritten branch is not ahead of the run that passed.
      sh("git", "merge-base", "--is-ancestor", base, "HEAD");
    } else {
      return all("the run was started by hand");
    }
    return against(base, "HEAD");
  } catch (error) {
    return all(`the change cannot be told (${String(error).split("\n")[0]})`);
  }
}

function print(decision: Decision) {
  const rows = Object.entries(decision.jobs);
  for (const [job, { run }] of rows) process.stdout.write(`${job}=${run}\n`);
  process.stdout.write(`test_filter=${decision.testFilter}\n`);
  const table = [
    "| job | runs | because of |",
    "| --- | --- | --- |",
    ...rows.map(([job, { run, why }]) => `| ${job} | ${run ? "yes" : "no"} | ${why} |`),
  ].join("\n");
  process.stderr.write(`\n${table}\n`);
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) appendFileSync(summary, `${table}\n`);
}

function selfTest() {
  const dirs = packageDirs();
  const lost = sh("git", "ls-files")
    .split("\n")
    .filter((file) => !known(file, dirs));
  if (lost.length > 0) {
    throw new Error(`under no rule of scripts/ci/changes.ts:\n  ${lost.join("\n  ")}`);
  }
  const names: string[] = turbo("ls", "--output=json").packages.items.map(
    (item: { name: string }) => item.name,
  );
  for (const [job, rule] of Object.entries(JOBS)) {
    const gone = rule.packages?.find((name) => !names.includes(name));
    if (gone) throw new Error(`${job}: ${gone} is not a package of the workspace`);
  }

  const every = "api client_size rust napi wasm decoders ios android admin_e2e compose test";
  // [changed files, the packages whose tests turbo says they reach, the jobs that run]
  const cases: [string[] | "all", string[], string][] = [
    ["all", [], every],
    [[], [], ""],
    [["apps/server/src/main.ts"], ["@openodeon/server"], "api admin_e2e compose test"],
    [["apps/admin/src/app.tsx"], ["@openodeon/admin"], "admin_e2e compose test"],
    // A dependency of the admin and the server alone, with the lockfile and the catalog.
    [
      ["apps/admin/package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml"],
      ["@openodeon/admin", "@openodeon/server"],
      "api admin_e2e compose test",
    ],
    [["apps/ios/Sources/App.swift"], [], "ios"],
    [["apps/ios/Bundle/manifest.json"], [], "rust ios"],
    [
      ["apps/ios/Sources/ThemeEngine/ThemeEngine.swift"],
      ["@openodeon/renderer-web"],
      "client_size ios test",
    ],
    [["apps/android/app/build.gradle.kts"], [], "android"],
    [["apps/ios/scripts/apply-tenant.sh"], [], "ios android"],
    [["crates/bindings-uniffi/src/lib.rs"], [], "rust ios android"],
    [
      ["crates/core/src/lib.rs"],
      ["@openodeon/core-node", "@openodeon/core-wasm", "@openodeon/server", "@openodeon/site"],
      "api rust napi wasm ios android admin_e2e compose test",
    ],
    [["crates/core/src/generated/blocks.rs"], [], "rust decoders ios android"],
    [["packages/schema/src/index.ts"], ["@openodeon/schema"], "ios android test"],
    [["packages/codegen/verify/server/proto1/snapshot.json"], [], "rust decoders ios android"],
    [
      ["packages/map-style/assets/sprite/sprite.json"],
      ["@openodeon/map-style"],
      "ios android test",
    ],
    [["deploy/compose/docker-compose.yml"], [], "compose"],
    [
      ["deploy/cli/src/audit.ts"],
      ["@openodeon/cli", "@openodeon/server"],
      "api admin_e2e compose test",
    ],
    [["docs/upgrades/0.1.0.md"], [], "compose"],
    [["CONTRACT.md"], ["@openodeon/core"], "test"],
    [["README.md", "assets/logo/logo.svg", "apps/ios/README.md", "knip.json"], [], ""],
    [["apps/android/README.md", ".github/workflows/ci.yml"], [], every],
    [["package.json"], [], every],
    [["somewhere/new.ts"], [], every],
  ];
  for (const [files, tests, expected] of cases) {
    const got = Object.entries(decide(files, tests, dirs).jobs)
      .filter(([, { run }]) => run)
      .map(([job]) => job)
      .join(" ");
    if (got !== expected) {
      throw new Error(`${JSON.stringify(files)}: expected "${expected}", got "${got}"`);
    }
  }
  const filter = decide([], ["@openodeon/admin", "@openodeon/sdk"], dirs).testFilter;
  if (filter !== "--filter=@openodeon/admin --filter=@openodeon/sdk") throw new Error(filter);
  process.stdout.write(`changes: self-test, ${cases.length} cases\n`);
}

const [mode] = process.argv.slice(2);
if (mode === "--self-test") {
  selfTest();
} else if (mode === "--all") {
  print(decide("all", [], [], "every job was asked for"));
} else if (mode === "--github") {
  print(onGithub());
} else {
  print(against(mode ?? sh("git", "merge-base", "origin/main", "HEAD")));
}
