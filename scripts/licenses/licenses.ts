// The third-party software the native apps ship, with each one's license, and the gate that keeps
// every license compatible with the apps' AGPL. The apps do not carry the lists. One policy for
// every ecosystem: the `allow` list of deny.toml, which `cargo deny` applies to the Rust crates.
//
//   node scripts/licenses/licenses.ts rust [--check]
//       crates/bindings-uniffi/licenses.json: the crates linked into the apps' core (the UniFFI
//       bindings and what they depend on, from `cargo metadata`), our own workspace crates left out
//   node scripts/licenses/licenses.ts ios <checkouts-dir> [--check]
//       apps/ios/licenses.json: the Swift packages the app target depends on
//       (apps/ios/project.yml), each license read from its checkout's LICENSE file (Xcode's
//       SourcePackages/checkouts), then the Rust crates
//   node scripts/licenses/licenses.ts gate <file.json>...
//       fails on an entry whose license is unknown or outside the policy (Gradle's list, which
//       apps/android/app/build.gradle.kts writes with `openSourceLicenses`, goes through it too)
//   node scripts/licenses/licenses.ts self-test
//       the policy's reading of SPDX expressions and of license texts, on fixed cases
//
// `--check` writes nothing and fails when the file is stale, as `pnpm codegen:check` does. Every
// command applies the gate. A list is `{ items: [{ name, version, license, url }] }`, sorted by
// name, `license` an SPDX expression.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface LicenseItem {
  name: string;
  version: string;
  /** An SPDX expression (`MIT`, `Apache-2.0 OR MIT`); empty when it is not known. */
  license: string;
  url: string;
}

const repo = join(import.meta.dirname, "..", "..");
const RUST_FILE = "crates/bindings-uniffi/licenses.json";
const IOS_FILE = "apps/ios/licenses.json";

/** The licenses deny.toml allows, the one policy of every dependency of the apps. */
export function allowedLicenses(
  denyToml = readFileSync(join(repo, "deny.toml"), "utf8"),
): Set<string> {
  const block = /\[licenses\][^[]*?allow\s*=\s*\[([^\]]*)\]/s.exec(denyToml);
  if (!block) throw new Error("deny.toml: no [licenses] allow list");
  return new Set([...block[1]!.matchAll(/"([^"]+)"/g)].map((m) => m[1]!));
}

/**
 * Whether an SPDX expression is allowed: one side of an `OR` allowed, every part of an `AND`.
 * Parentheses group. An empty or unparsable expression is not.
 */
export function licenseAllowed(expression: string, allowed: Set<string>): boolean {
  const tokens = expression
    .replace(/([()])/g, " $1 ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!tokens.length) return false;
  let at = 0;
  const id = (): boolean => {
    const t = tokens[at++];
    if (t === "(") {
      const v = or();
      if (tokens[at++] !== ")") throw new Error("unbalanced");
      return v;
    }
    if (!t || /^(AND|OR|WITH|\))$/.test(t)) throw new Error("expected a license");
    if (tokens[at] === "WITH") {
      at++;
      const exception = tokens[at++];
      return allowed.has(`${t} WITH ${exception}`) || allowed.has(t);
    }
    return allowed.has(t);
  };
  const and = (): boolean => {
    let v = id();
    while (tokens[at] === "AND") {
      at++;
      v = id() && v;
    }
    return v;
  };
  const or = (): boolean => {
    let v = and();
    while (tokens[at] === "OR") {
      at++;
      v = and() || v;
    }
    return v;
  };
  try {
    const v = or();
    return at === tokens.length && v;
  } catch {
    return false;
  }
}

/** The entries the policy refuses, with why. */
export function gate(items: LicenseItem[], allowed = allowedLicenses()): string[] {
  return items
    .filter((i) => !licenseAllowed(i.license, allowed))
    .map((i) => `${i.name} ${i.version}: ${i.license || "unknown license"}`);
}

/** The crates linked into the apps' core: normal dependencies of the UniFFI bindings, any target. */
export function rustItems(): LicenseItem[] {
  const meta = JSON.parse(
    execFileSync("cargo", ["metadata", "--format-version", "1", "--locked"], {
      cwd: repo,
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
    }),
  ) as {
    packages: {
      id: string;
      name: string;
      version: string;
      license: string | null;
      repository: string | null;
      homepage: string | null;
    }[];
    workspace_members: string[];
    resolve: {
      nodes: { id: string; deps: { pkg: string; dep_kinds: { kind: string | null }[] }[] }[];
    };
  };
  const root = meta.packages.find((p) => p.name === "openodeon-bindings-uniffi");
  if (!root) throw new Error("cargo metadata: no openodeon-bindings-uniffi");
  const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
  const seen = new Set<string>();
  const walk = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    for (const d of nodes.get(id)?.deps ?? []) {
      if (d.dep_kinds.some((k) => k.kind === null)) walk(d.pkg);
    }
  };
  walk(root.id);
  const own = new Set(meta.workspace_members);
  return sorted(
    meta.packages
      .filter((p) => seen.has(p.id) && !own.has(p.id))
      .map((p) => ({
        name: p.name,
        version: p.version,
        license: (p.license ?? "").replace(/\//g, " OR "),
        url: p.repository ?? p.homepage ?? `https://crates.io/crates/${p.name}`,
      })),
  );
}

/**
 * The Swift packages the app target depends on (project.yml's `packages` with a `url`), each at
 * its pinned version, its license read from the checkout's license file.
 */
export function swiftItems(checkouts: string): LicenseItem[] {
  const yml = readFileSync(join(repo, "apps/ios/project.yml"), "utf8");
  const packages = new Map<string, { url: string; version: string }>();
  for (const m of yml.matchAll(
    /^ {2}(\w+):\n {4}url: (\S+)\n {4}(?:exactVersion|from): (\S+)$/gm,
  )) {
    packages.set(m[1]!, { url: m[2]!, version: m[3]! });
  }
  const target = /^ {2}Openodeon:\n[\s\S]*?^ {4}dependencies:\n((?: {6}.*\n)+)/m.exec(yml);
  if (!target) throw new Error("project.yml: no dependencies of the Openodeon target");
  const used = [...target[1]!.matchAll(/- package: (\w+)/g)].map((m) => m[1]!);
  return sorted(
    used
      .filter((name) => packages.has(name))
      .map((name) => {
        const p = packages.get(name)!;
        const dir = join(
          checkouts,
          p.url
            .replace(/\.git$/, "")
            .split("/")
            .pop()!,
        );
        if (!existsSync(dir)) throw new Error(`${name}: no checkout at ${dir}`);
        const file = readdirSync(dir).find((f) =>
          /^(LICENSE|LICENCE|COPYING)(\.(md|txt))?$/i.test(f),
        );
        return {
          name,
          version: p.version,
          license: file ? identify(readFileSync(join(dir, file), "utf8")) : "",
          url: p.url.replace(/\.git$/, ""),
        };
      }),
  );
}

/** The SPDX id of a license text, by the sentences each license has; empty when none fits. */
export function identify(text: string): string {
  const t = text.replace(/\s+/g, " ");
  if (/Apache License,? Version 2\.0/i.test(t)) return "Apache-2.0";
  if (/Mozilla Public License,? (Version|v\.) ?2\.0/i.test(t)) return "MPL-2.0";
  if (/Permission is hereby granted, free of charge/i.test(t)) return "MIT";
  if (/Permission to use, copy, modify, and(\/or)? distribute this software/i.test(t)) return "ISC";
  if (/Redistribution and use in source and binary forms/i.test(t)) {
    return /Neither the name|names of (its|the) contributors may be used/i.test(t)
      ? "BSD-3-Clause"
      : "BSD-2-Clause";
  }
  if (/This software is provided 'as-is'/i.test(t)) return "Zlib";
  return "";
}

const sorted = (items: LicenseItem[]) =>
  [...items].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));

const listJson = (items: LicenseItem[]) => `${JSON.stringify({ items }, null, 2)}\n`;

function readList(file: string): LicenseItem[] {
  return (JSON.parse(readFileSync(file, "utf8")) as { items: LicenseItem[] }).items;
}

/** Writes `file`, or with `check` fails when it differs; then gates the items. */
function output(file: string, items: LicenseItem[], check: boolean) {
  const path = join(repo, file);
  const text = listJson(items);
  if (check) {
    if (!existsSync(path) || readFileSync(path, "utf8") !== text) {
      fail([`${file} is stale: run node scripts/licenses/licenses.ts without --check`]);
    }
  } else {
    writeFileSync(path, text);
  }
  const refused = gate(items);
  if (refused.length) fail(refused.map((r) => `license not allowed (deny.toml): ${r}`));
  process.stdout.write(`licenses: ${file}, ${items.length} items, every license allowed\n`);
}

function fail(lines: string[]): never {
  for (const l of lines) process.stderr.write(`licenses: ${l}\n`);
  process.exit(1);
}

function selfTest() {
  const allowed = new Set(["MIT", "Apache-2.0", "Apache-2.0 WITH LLVM-exception", "BSD-2-Clause"]);
  const cases: [string, boolean][] = [
    ["MIT", true],
    ["MIT OR Apache-2.0", true],
    ["Unlicense OR MIT", true],
    ["MIT OR Apache-2.0 OR LGPL-2.1-or-later", true],
    ["(MIT OR Apache-2.0) AND Unicode-3.0", false],
    ["(MIT OR Apache-2.0) AND BSD-2-Clause", true],
    ["Apache-2.0 WITH LLVM-exception", true],
    ["GPL-3.0-only", false],
    ["LGPL-2.1-only", false],
    ["", false],
    ["MIT AND", false],
    ["(MIT", false],
  ];
  const texts: [string, string][] = [
    ["Permission is hereby granted, free of charge, to any person", "MIT"],
    ["Apache License\n  Version 2.0, January 2004", "Apache-2.0"],
    ["Redistribution and use in source and binary forms, with or without", "BSD-2-Clause"],
    ["Redistribution and use in source and binary forms ... Neither the name of", "BSD-3-Clause"],
    ["GNU GENERAL PUBLIC LICENSE", ""],
  ];
  const wrong = [
    ...cases
      .filter(([e, want]) => licenseAllowed(e, allowed) !== want)
      .map(([e, want]) => `"${e}" should be ${want ? "allowed" : "refused"}`),
    ...texts
      .filter(([t, want]) => identify(t) !== want)
      .map(([t, want]) => `"${t.slice(0, 40)}" should read as "${want}"`),
  ];
  if (wrong.length) fail(wrong);
  process.stdout.write(`licenses: self-test, ${cases.length + texts.length} cases\n`);
}

if (import.meta.main) {
  const [command, ...rest] = process.argv.slice(2);
  const check = rest.includes("--check");
  const args = rest.filter((a) => a !== "--check");
  if (command === "rust") {
    output(RUST_FILE, rustItems(), check);
  } else if (command === "ios" && args[0]) {
    const rust = readList(join(repo, RUST_FILE));
    output(IOS_FILE, sorted([...swiftItems(args[0]), ...rust]), check);
  } else if (command === "self-test") {
    selfTest();
  } else if (command === "gate" && args.length) {
    const refused = args.flatMap((f) => gate(readList(f)));
    if (refused.length) fail(refused.map((r) => `license not allowed (deny.toml): ${r}`));
    process.stdout.write(`licenses: every license allowed in ${args.join(", ")}\n`);
  } else {
    fail(["usage: licenses.ts rust [--check] | ios <checkouts-dir> [--check] | gate <file>..."]);
  }
}
