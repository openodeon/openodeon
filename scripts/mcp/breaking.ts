// Fails when the committed MCP tool list (apps/server/mcp/tools.json) breaks a tool compared with a
// base (VERSIONING.md: "MCP tools: additive changes only; a breaking change means a new
// tool name"). The `pnpm openapi:breaking` of MCP.
//
//   node scripts/mcp/breaking.ts                  compare with origin/main   (pnpm mcp:breaking)
//   node scripts/mcp/breaking.ts --base <ref>     compare with a git ref
//   node scripts/mcp/breaking.ts --base-file <f>  compare with a file
//   node scripts/mcp/breaking.ts --revision <f>   check another list than tools.json
//   node scripts/mcp/breaking.ts --self-test      run the fixtures in scripts/mcp/fixtures
//
// Breaking: a tool that disappears (deprecate it instead: apps/server/mcp/deprecations.json), and an
// input schema that accepts less than before: a removed property, a new required property, a
// narrowed type (a type or enum value dropped, an enum, const, pattern or format added, a bound
// tightened, additional properties forbidden). Output schemas, titles and descriptions may change.
// A base without a tool list (before MCP existed) passes.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

const repo = join(import.meta.dirname, "..", "..");
const LIST = "apps/server/mcp/tools.json";

type Schema = Record<string, any>;
interface ToolList {
  tools: { name: string; inputSchema: Schema }[];
}

/** Follows a local `$ref` (`#/$defs/X`) within the tool's schema. */
function deref(s: Schema | undefined, root: Schema): Schema | undefined {
  let cur = s;
  for (let i = 0; cur && typeof cur.$ref === "string" && i < 32; i++) {
    const parts = (cur.$ref as string).replace(/^#\//, "").split("/");
    let next: any = root;
    for (const p of parts) next = next?.[p];
    const { $ref: _r, ...rest } = cur;
    cur = { ...next, ...rest };
  }
  return cur;
}

const types = (s: Schema): Set<string> | null => {
  if (s.type === undefined) return null;
  const t = new Set<string>(Array.isArray(s.type) ? s.type : [s.type]);
  // An integer is a number: number -> integer narrows, integer -> number widens.
  return t;
};
const canon = (v: unknown) =>
  JSON.stringify(v, (_k, x) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort())
      : x,
  );

/** The ways `rev` accepts less than `base`, at `path`. */
export function narrowings(
  base: Schema | undefined,
  rev: Schema | undefined,
  baseRoot: Schema,
  revRoot: Schema,
  path = "",
  depth = 0,
): string[] {
  const b = deref(base, baseRoot);
  const r = deref(rev, revRoot);
  if (!b || !r || depth > 24) return [];
  const out: string[] = [];
  const at = path || "(arguments)";
  const bt = types(b);
  const rt = types(r);
  if (rt && (!bt || [...bt].some((t) => !rt.has(t) && !(t === "integer" && rt.has("number"))))) {
    out.push(`${at}: type narrowed from ${bt ? [...bt].join("|") : "any"} to ${[...rt].join("|")}`);
  }
  if (Array.isArray(r.enum)) {
    if (!Array.isArray(b.enum)) out.push(`${at}: enum added`);
    else {
      const dropped = b.enum.filter(
        (v: unknown) => !r.enum.some((w: unknown) => canon(w) === canon(v)),
      );
      if (dropped.length) out.push(`${at}: enum values removed: ${dropped.map(String).join(", ")}`);
    }
  }
  if ("const" in r && (!("const" in b) || canon(b.const) !== canon(r.const)))
    out.push(`${at}: const added`);
  for (const k of ["pattern", "format"]) {
    if (r[k] !== undefined && r[k] !== b[k]) out.push(`${at}: ${k} added or changed`);
  }
  for (const k of ["minimum", "exclusiveMinimum", "minLength", "minItems", "minProperties"]) {
    if (r[k] !== undefined && (b[k] === undefined || r[k] > b[k])) out.push(`${at}: ${k} raised`);
  }
  for (const k of ["maximum", "exclusiveMaximum", "maxLength", "maxItems", "maxProperties"]) {
    if (r[k] !== undefined && (b[k] === undefined || r[k] < b[k])) out.push(`${at}: ${k} lowered`);
  }
  for (const k of ["anyOf", "oneOf"]) {
    if (Array.isArray(r[k])) {
      const have = new Set(r[k].map(canon));
      const before: unknown[] = Array.isArray(b[k]) ? b[k] : [];
      if (!Array.isArray(b[k]) || before.some((o) => !have.has(canon(o)))) {
        out.push(`${at}: ${k} changed`);
      }
    }
  }
  const bp: Schema = b.properties ?? {};
  const rp: Schema = r.properties ?? {};
  for (const k of Object.keys(bp)) {
    if (!(k in rp)) out.push(`${path ? `${path}.` : ""}${k}: property removed`);
    else
      out.push(
        ...narrowings(bp[k], rp[k], baseRoot, revRoot, `${path ? `${path}.` : ""}${k}`, depth + 1),
      );
  }
  const breq = new Set<string>(b.required ?? []);
  for (const k of r.required ?? []) {
    if (!breq.has(k)) out.push(`${path ? `${path}.` : ""}${k}: became required`);
  }
  if (r.additionalProperties === false && b.additionalProperties !== false) {
    out.push(`${at}: additional properties no longer allowed`);
  } else if (
    typeof b.additionalProperties === "object" &&
    typeof r.additionalProperties === "object"
  ) {
    out.push(
      ...narrowings(
        b.additionalProperties,
        r.additionalProperties,
        baseRoot,
        revRoot,
        `${path}{*}`,
        depth + 1,
      ),
    );
  }
  if (b.items && r.items)
    out.push(...narrowings(b.items, r.items, baseRoot, revRoot, `${path}[]`, depth + 1));
  if (b.propertyNames && r.propertyNames) {
    out.push(
      ...narrowings(b.propertyNames, r.propertyNames, baseRoot, revRoot, `${path}{key}`, depth + 1),
    );
  } else if (r.propertyNames && !b.propertyNames) out.push(`${at}: propertyNames added`);
  return out;
}

/** Every break of `rev` compared with `base`. */
export function compareLists(base: ToolList, rev: ToolList): string[] {
  const failures: string[] = [];
  const byName = new Map(rev.tools.map((t) => [t.name, t]));
  for (const t of base.tools) {
    const now = byName.get(t.name);
    if (!now) {
      failures.push(`${t.name}: tool removed (keep it, deprecated, until the next major)`);
      continue;
    }
    for (const n of narrowings(t.inputSchema, now.inputSchema, t.inputSchema, now.inputSchema)) {
      failures.push(`${t.name}: ${n}`);
    }
  }
  return failures;
}

function baseList(ref: string): ToolList | null {
  try {
    return JSON.parse(
      execFileSync("git", ["show", `${ref}:${LIST}`], {
        cwd: repo,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        maxBuffer: 256 * 1024 * 1024,
      }),
    ) as ToolList;
  } catch {
    return null;
  }
}

const read = (f: string) => JSON.parse(readFileSync(f, "utf8")) as ToolList;

function selfTest(): number {
  const fx = (f: string) => read(join(import.meta.dirname, "fixtures", f));
  const base = fx("base.json");
  const cases: [string, number][] = [
    ["added-optional.json", 0],
    ["removed-tool.json", 1],
    ["removed-property.json", 1],
    ["new-required.json", 1],
    ["narrowed-type.json", 1],
    ["narrowed-enum.json", 1],
  ];
  let bad = 0;
  for (const [f, expected] of cases) {
    const got = compareLists(base, fx(f));
    const ok = expected === 0 ? got.length === 0 : got.length > 0;
    process.stdout.write(
      `${ok ? "ok  " : "FAIL"} ${f}: ${got.length ? got.join("; ") : "compatible"}\n`,
    );
    if (!ok) bad++;
  }
  return bad ? 1 : 0;
}

function main(): number {
  const { values } = parseArgs({
    options: {
      base: { type: "string" },
      "base-file": { type: "string" },
      revision: { type: "string" },
      "self-test": { type: "boolean" },
    },
  });
  if (values["self-test"]) return selfTest();
  const rev = read(resolve(values.revision ?? join(repo, LIST)));
  const ref = values.base ?? "origin/main";
  const base = values["base-file"] ? read(resolve(values["base-file"])) : baseList(ref);
  if (!base) {
    process.stdout.write(`mcp:breaking: ${ref} has no ${LIST}; nothing to compare\n`);
    return 0;
  }
  const failures = compareLists(base, rev);
  const added = rev.tools.filter((t) => !base.tools.some((b) => b.name === t.name)).length;
  if (failures.length) {
    for (const f of failures) process.stderr.write(`  ${f}\n`);
    process.stderr.write(
      `mcp:breaking: ${failures.length} breaking change(s) to MCP tools. A breaking change needs a new tool name; deprecate the old one in apps/server/mcp/deprecations.json.\n`,
    );
    return 1;
  }
  process.stdout.write(
    `mcp:breaking: ${rev.tools.length} tools compatible with ${values["base-file"] ?? ref} (${added} added)\n`,
  );
  return 0;
}

process.exitCode = main();
