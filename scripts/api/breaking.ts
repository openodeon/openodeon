// Fails when apps/server/openapi/v1.json breaks the API inside /v1 compared with a base, using
// oasdiff's breaking-change check (pinned in oasdiff.ts).
//
//   node scripts/api/breaking.ts                  compare with origin/main   (pnpm openapi:breaking)
//   node scripts/api/breaking.ts --base <ref>     compare with a git ref (a branch, a tag, a commit)
//   node scripts/api/breaking.ts --release 0.2.0  compare with deploy/releases/0.2.0/openapi.json
//   node scripts/api/breaking.ts --base-file <f>  compare with a file
//   node scripts/api/breaking.ts --revision <f>   check another document than v1.json
//   node scripts/api/breaking.ts --self-test      run the fixtures in scripts/api/fixtures
//
// A change oasdiff rates ERR fails the check unless docs/upgrades/api-breaks.json records it for a
// 0.x minor that is not released yet (VERSIONING.md: in 0.x the API may break between minors, and
// the upgrade note lists each break). Once that release is cut its entries no longer excuse
// anything, and its upgrade note must name each of them. WARN changes are printed, not failed.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { compareVersions } from "../../deploy/cli/src/upgrade-path.ts";
import { oasdiff } from "./oasdiff.ts";

const repo = join(import.meta.dirname, "..", "..");
const DOC = "apps/server/openapi/v1.json";
export const BREAKS_FILE = "docs/upgrades/api-breaks.json";

/** One change as `oasdiff breaking --format json` prints it. */
export interface Change {
  id: string;
  text: string;
  level: number;
  operation?: string;
  path?: string;
  section?: string;
}

/** A deliberate break, recorded in docs/upgrades/api-breaks.json. */
export interface RecordedBreak {
  /** The 0.x minor that ships it, e.g. "0.2.0". */
  release: string;
  /** oasdiff's change: `id`, `operation` (as `method`), `path` and `text`, copied as printed. */
  id: string;
  method: string;
  path: string;
  text: string;
  /** Why, and what clients do instead: goes into the upgrade note. */
  reason: string;
}

const ERR = 3;
const WARN = 2;

export interface Context {
  /** Versions with a directory in deploy/releases. */
  released: string[];
  /** The text of docs/upgrades/<version>.md, when it exists. */
  note: (version: string) => string | undefined;
}

export interface Verdict {
  failures: string[];
  warnings: string[];
  excused: Change[];
}

const matches = (b: RecordedBreak, c: Change) =>
  b.id === c.id &&
  b.method.toUpperCase() === (c.operation ?? "").toUpperCase() &&
  b.path === c.path &&
  b.text === c.text;

/** The check itself, without oasdiff or the file system. */
export function evaluate(changes: Change[], recorded: RecordedBreak[], ctx: Context): Verdict {
  const failures: string[] = [];
  const warnings: string[] = [];
  const excused: Change[] = [];
  const newest = [...ctx.released].sort(compareVersions).at(-1);

  const pending: RecordedBreak[] = [];
  for (const b of recorded) {
    const where = `${BREAKS_FILE}: ${b.release} ${b.method} ${b.path} ${b.id}`;
    if (!/^0\.(0|[1-9]\d*)\.0$/.test(b.release)) {
      failures.push(
        `${where}: only a 0.x minor (0.N.0) may break /v1; from 1.0 a break needs a new path major`,
      );
      continue;
    }
    for (const k of ["id", "method", "path", "text", "reason"] as const)
      if (typeof b[k] !== "string" || !b[k].trim()) failures.push(`${where}: "${k}" is missing`);
    const note = ctx.note(b.release);
    if (ctx.released.includes(b.release) || note !== undefined) {
      const named = [
        `${b.method.toUpperCase()} ${b.path}`,
        `${b.method.toUpperCase()} /v1${b.path}`,
      ];
      if (!note || !named.some((n) => note.includes(n)))
        failures.push(
          `${where}: docs/upgrades/${b.release}.md must list it under "Breaking changes" (${named[1]})`,
        );
    }
    if (ctx.released.includes(b.release)) continue; // shipped: excuses nothing any more
    if (newest && compareVersions(b.release, newest) <= 0) {
      failures.push(`${where}: ${b.release} is not after the newest release ${newest}`);
      continue;
    }
    pending.push(b);
  }

  for (const c of changes) {
    const line = `${c.operation ?? ""} ${c.path ?? ""}: ${c.text} [${c.id}]`.trim();
    if (c.level >= ERR) {
      if (pending.some((b) => matches(b, c))) excused.push(c);
      else failures.push(`breaking: ${line}`);
    } else if (c.level === WARN) warnings.push(`warning: ${line}`);
  }
  return { failures, warnings, excused };
}

/** `oasdiff breaking` between two files, as JSON. */
export async function diff(base: string, revision: string): Promise<Change[]> {
  const bin = await oasdiff((s) => process.stderr.write(`${s}\n`));
  // An empty working directory, so no .oasdiff.* config file is picked up.
  const cwd = mkdtempSync(join(tmpdir(), "odeon-oasdiff-"));
  try {
    const out = execFileSync(
      bin,
      [
        "breaking",
        resolve(base),
        resolve(revision),
        "--format",
        "json",
        "--allow-external-refs=false",
      ],
      { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
    );
    return (JSON.parse(out.trim() || "[]") ?? []) as Change[];
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

function repoContext(): Context {
  const releases = join(repo, "deploy", "releases");
  const released = existsSync(releases)
    ? readdirSync(releases).filter((v) => existsSync(join(releases, v, "manifest.json")))
    : [];
  return {
    released,
    note: (v) => {
      const f = join(repo, "docs", "upgrades", `${v}.md`);
      return existsSync(f) ? readFileSync(f, "utf8") : undefined;
    },
  };
}

export function readRecorded(file = join(repo, BREAKS_FILE)): RecordedBreak[] {
  if (!existsSync(file)) return [];
  const j = JSON.parse(readFileSync(file, "utf8")) as { breaks?: RecordedBreak[] };
  return j.breaks ?? [];
}

function report(v: Verdict, changes: Change[]): number {
  for (const w of v.warnings) process.stdout.write(`${w}\n`);
  for (const c of v.excused)
    process.stdout.write(`recorded break: ${c.operation} ${c.path}: ${c.text} [${c.id}]\n`);
  if (v.failures.length) {
    for (const f of v.failures) process.stderr.write(`FAIL ${f}\n`);
    const unrecorded = changes.filter((c) => c.level >= ERR && !v.excused.includes(c));
    if (unrecorded.length) {
      process.stderr.write(
        `\nA break inside /v1 is allowed only between 0.x minors, recorded in ${BREAKS_FILE} ` +
          `. Entries for these changes, to fill in "release" and "reason":\n`,
      );
      const entries = unrecorded.map((c) => ({
        release: "0.N.0",
        id: c.id,
        method: c.operation ?? "",
        path: c.path ?? "",
        text: c.text,
        reason: "",
      }));
      process.stderr.write(`${JSON.stringify(entries, null, 2)}\n`);
    }
    return 1;
  }
  process.stdout.write(
    `ok   no unrecorded breaking change (${changes.length} change(s) rated by oasdiff, ${v.excused.length} recorded)\n`,
  );
  return 0;
}

async function selfTest(): Promise<number> {
  const fx = (f: string) => join(import.meta.dirname, "fixtures", f);
  const removed = await diff(fx("base.json"), fx("removed-field.json"));
  const changed = await diff(fx("base.json"), fx("changed-type.json"));
  const added = await diff(fx("base.json"), fx("added-optional.json"));
  const none: Context = { released: ["0.1.0"], note: () => undefined };
  const problems: string[] = [];
  const expect = (ok: boolean, what: string) => {
    process.stdout.write(`${ok ? "ok  " : "FAIL"} ${what}\n`);
    if (!ok) problems.push(what);
  };
  expect(evaluate(removed, [], none).failures.length > 0, "a removed response field fails");
  expect(evaluate(changed, [], none).failures.length > 0, "a changed field type fails");
  expect(
    added.every((c) => c.level < ERR) && evaluate(added, [], none).failures.length === 0,
    "an added optional field passes",
  );
  const record = (release: string): RecordedBreak[] =>
    removed
      .filter((c) => c.level >= ERR)
      .map((c) => ({
        release,
        id: c.id,
        method: c.operation!,
        path: c.path!,
        text: c.text,
        reason: "test",
      }));
  expect(
    evaluate(removed, record("0.2.0"), none).failures.length === 0,
    "a break recorded for the next 0.x minor passes",
  );
  expect(
    evaluate(removed, record("0.1.0"), { released: ["0.1.0"], note: () => "" }).failures.length > 0,
    "a break recorded for a release already cut fails",
  );
  expect(
    evaluate(removed, record("1.1.0"), none).failures.length > 0,
    "a break recorded for 1.x fails",
  );
  const noted = (n: string) => ({ released: ["0.1.0", "0.2.0"], note: () => n });
  const listed = record("0.2.0")
    .map((b) => `- \`${b.method} /v1${b.path}\`: ${b.text}`)
    .join("\n");
  expect(
    evaluate([], record("0.2.0"), noted("")).failures.length > 0 &&
      evaluate([], record("0.2.0"), noted(listed)).failures.length === 0,
    "a shipped break must be in its upgrade note",
  );
  return problems.length ? 1 : 0;
}

async function main(): Promise<number> {
  const { values: a } = parseArgs({
    options: {
      base: { type: "string" },
      "base-file": { type: "string" },
      release: { type: "string" },
      revision: { type: "string", default: join(repo, DOC) },
      "self-test": { type: "boolean", default: false },
    },
  });
  if (a["self-test"]) return selfTest();

  let base = a["base-file"];
  let label = base ?? "";
  let tmp: string | undefined;
  if (a.release) {
    base = join(repo, "deploy", "releases", a.release, "openapi.json");
    label = `release ${a.release}`;
    if (!existsSync(base)) {
      process.stderr.write(`FAIL ${base} does not exist\n`);
      return 1;
    }
  } else if (!base) {
    const ref = a.base ?? "origin/main";
    label = `${ref}:${DOC}`;
    let text: string;
    try {
      text = execFileSync("git", ["show", `${ref}:${DOC}`], {
        cwd: repo,
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (err) {
      const msg = String((err as { stderr?: string }).stderr ?? err);
      if (/exists on disk, but not in|does not exist in/.test(msg)) {
        process.stdout.write(`ok   ${ref} has no ${DOC}: nothing to compare\n`);
        return 0;
      }
      process.stderr.write(`FAIL git show ${ref}:${DOC}: ${msg.trim()}\n`);
      return 1;
    }
    tmp = mkdtempSync(join(tmpdir(), "odeon-base-"));
    base = join(tmp, "v1.json");
    writeFileSync(base, text);
  }
  try {
    process.stdout.write(`comparing ${DOC} with ${label}\n`);
    const changes = await diff(base, a.revision);
    return report(evaluate(changes, readRecorded(), repoContext()), changes);
  } finally {
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  }
}

process.exit(await main());
