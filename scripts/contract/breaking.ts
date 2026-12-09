// Fails when the wire contract or the schema of stored documents breaks compared with a release
// (VERSIONING.md, "Content and blocks" and "Apps already on phones"):
//
// - packages/schema/generated/ir.json, from which the apps' and the core's decoders are generated,
//   against each release's ir.json: a binary of that release must still decode what the current
//   server sends, with the decoders' leniency (packages/codegen/src/{swift,kotlin,rust}.ts):
//   unknown keys are ignored, an unknown enum value or union tag decodes as unknown, a block of
//   unknown type or whose props fail to decode is skipped, an unknown variant shows as the
//   default. The `Insights` types go the other way, from the app to the server: the current server
//   must read what a binary of the release sends.
// - packages/schema/generated/schema.json, which stored documents are checked against on every
//   read, against each release's schema.json: the current schema must accept every document the
//   release's accepted.
//
//   node scripts/contract/breaking.ts                   breaks against every release holding the
//                                                       files, warnings against origin/main
//   node scripts/contract/breaking.ts --release 0.2.0   breaks against deploy/releases/0.2.0/ only
//   node scripts/contract/breaking.ts --base-dir <d>    breaks against <d>/ir.json and <d>/schema.json
//   node scripts/contract/breaking.ts --base <ref>      warnings against a git ref's ir.json
//   node scripts/contract/breaking.ts --base-file <f>   warnings against an ir.json file
//   node scripts/contract/breaking.ts --revision <d>    check <d>/ir.json and <d>/schema.json instead
//   node scripts/contract/breaking.ts --self-test       run the cases in scripts/contract/fixtures
//
// No break is accepted: there is no file of recorded breaks. What the check cannot compare fails
// and is named. With no release holding the files, there is nothing to break, and the check says
// so. Warnings do not fail: they name additions an old binary decodes but may show differently (a
// block variant, a query filter, an enum value, a union tag). They compare ir.json with the base
// branch's, so a pull request lists the ones it adds; when the base cannot be read (a shallow
// clone, no such ref) the check says so and prints none.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { compareVersions, isSemVer } from "../../deploy/cli/src/upgrade-path.ts";
import { irCases, schemaCases, type Case } from "./fixtures/cases.ts";

const repo = join(import.meta.dirname, "..", "..");
const GENERATED = "packages/schema/generated";
const IR = `${GENERATED}/ir.json`;
const RELEASES = "deploy/releases";
const FILES = ["ir.json", "schema.json"] as const;

export interface Verdict {
  failures: string[];
  /** What the check could not compare: fails like a break. */
  undecided: string[];
  warnings: string[];
}

const verdict = (): Verdict => ({ failures: [], undecided: [], warnings: [] });

// ---------------------------------------------------------------------------------------------
// ir.json: what an old binary reads from the current server

type TypeRef =
  | { k: "string" | "int" | "double" | "bool" | "json" | "blocks" }
  | { k: "array" | "map"; of: TypeRef }
  | { k: "named"; name: string };

interface Field {
  name: string;
  type: TypeRef;
  optional: boolean;
}

type Decl =
  | { kind: "struct"; name: string; file: string; fields: Field[] }
  | { kind: "enum"; name: string; file: string; values: string[] }
  | {
      kind: "union";
      name: string;
      file: string;
      tag: string;
      variants: { tag: string; struct: string }[];
    };

interface IrBlock {
  type: string;
  surfaces: string[];
  variants: string[];
  defaultVariant: string;
  children: boolean;
  propsStruct: string;
}

interface Ir {
  protocol: { current: number };
  blocks: IrBlock[];
  types: Decl[];
}

/** IR files whose types an app sends to the server rather than reads from it (the stats body). */
const SENT_BY_APPS = new Set(["Insights"]);
/** The filter of a data query: one an old binary ignores changes what it shows. */
const QUERY_FILTER = "DataQueryFilter";

const describe = (t: TypeRef): string =>
  t.k === "array"
    ? `list of ${describe(t.of)}`
    : t.k === "map"
      ? `map of ${describe(t.of)}`
      : t.k === "named"
        ? t.name
        : t.k;

/**
 * Whether a decoder expecting `reader` reads a value written as `writer`. Named types are compared
 * by name; each declaration is compared on its own.
 */
function readable(reader: TypeRef, writer: TypeRef): boolean {
  if (reader.k === "json") return true; // any JSON value
  if (reader.k === "double" && writer.k === "int") return true; // all three read 1 as 1.0
  if (reader.k !== writer.k) return false;
  if ((reader.k === "array" || reader.k === "map") && (writer.k === "array" || writer.k === "map"))
    return readable(reader.of, writer.of);
  if (reader.k === "named" && writer.k === "named") return reader.name === writer.name;
  return true;
}

/** Every way a binary built from `old` fails with a server built from `now`. */
export function compareIr(old: Ir, now: Ir): Verdict {
  const v = verdict();
  const fail = (s: string) => v.failures.push(s);
  if (!Array.isArray(old?.types) || !Array.isArray(old?.blocks)) {
    v.undecided.push("the release's file has no `types` or `blocks` list");
    return v;
  }
  if (old.protocol?.current !== now.protocol?.current)
    fail(
      `protocol changed from ${old.protocol?.current} to ${now.protocol?.current}: binaries of the release speak the old one, and serving older protocols is not built`,
    );

  const blocks = new Map(now.blocks.map((b) => [b.type, b]));
  for (const b of old.blocks) {
    const n = blocks.get(b.type);
    const at = `block ${b.type}`;
    if (!n) {
      fail(`${at}: removed`);
      continue;
    }
    if (b.surfaces.includes("app") && !n.surfaces.includes("app"))
      fail(`${at}: no longer on the app surface, so apps stop getting it`);
    if (b.children !== n.children)
      fail(`${at}: \`children\` changed from ${b.children} to ${n.children}`);
    if (b.defaultVariant !== n.defaultVariant)
      fail(
        `${at}: default variant changed from ${b.defaultVariant} to ${n.defaultVariant} (an old binary shows its own default for a missing or unknown variant)`,
      );
    if (b.propsStruct !== n.propsStruct)
      fail(`${at}: props type changed from ${b.propsStruct} to ${n.propsStruct}`);
    for (const variant of n.variants)
      if (!b.variants.includes(variant))
        v.warnings.push(
          `${at}: variant \`${variant}\` added; an old binary shows \`${b.defaultVariant}\` instead, which must not need other data`,
        );
  }

  const types = new Map(now.types.map((t) => [t.name, t]));
  for (const o of old.types) {
    const n = types.get(o.name);
    const at = `type ${o.name}`;
    if (!n) {
      fail(`${at} (${o.file}): removed or renamed`);
      continue;
    }
    if (n.kind !== o.kind) {
      fail(`${at}: changed from ${o.kind} to ${n.kind}`);
      continue;
    }
    const toServer = SENT_BY_APPS.has(o.file);
    if (o.kind === "enum" && n.kind === "enum") {
      // A value the server no longer sends costs an old binary nothing; one it sends is unknown
      // there. The other way round, the server must keep reading what old binaries send.
      if (toServer) {
        for (const x of o.values)
          if (!n.values.includes(x))
            fail(`${at}: value \`${x}\` removed; binaries of the release send it`);
      } else {
        for (const x of n.values)
          if (!o.values.includes(x))
            v.warnings.push(`${at}: value \`${x}\` added; an old binary reads it as unknown`);
      }
    } else if (o.kind === "union" && n.kind === "union") {
      if (o.tag !== n.tag) fail(`${at}: tag field changed from \`${o.tag}\` to \`${n.tag}\``);
      const variants = new Map(n.variants.map((x) => [x.tag, x.struct]));
      for (const x of o.variants) {
        const struct = variants.get(x.tag);
        if (struct === undefined) {
          if (toServer) fail(`${at}: tag \`${x.tag}\` removed; binaries of the release send it`);
        } else if (struct !== x.struct)
          fail(`${at}: tag \`${x.tag}\` changed from ${x.struct} to ${struct}`);
      }
      if (!toServer)
        for (const x of n.variants)
          if (!o.variants.some((y) => y.tag === x.tag))
            v.warnings.push(
              `${at}: tag \`${x.tag}\` added; an old binary keeps it as unknown and does not draw it`,
            );
    } else if (o.kind === "struct" && n.kind === "struct") {
      const fields = new Map(n.fields.map((f) => [f.name, f]));
      const before = new Set(o.fields.map((f) => f.name));
      for (const f of o.fields) {
        const g = fields.get(f.name);
        const fat = `${o.name}.${f.name}`;
        if (!g) {
          // Sent by an app, a key the server no longer knows is ignored.
          if (!toServer)
            fail(
              f.optional
                ? `${fat}: removed; binaries of the release lose what it held`
                : `${fat}: removed, and binaries of the release require it`,
            );
          continue;
        }
        if (toServer && f.optional && !g.optional)
          fail(`${fat}: became required; binaries of the release may leave it out`);
        if (!toServer && !f.optional && g.optional)
          fail(`${fat}: became optional; binaries of the release require it`);
        if (toServer ? !readable(g.type, f.type) : !readable(f.type, g.type))
          fail(`${fat}: type changed from ${describe(f.type)} to ${describe(g.type)}`);
      }
      for (const g of n.fields) {
        if (before.has(g.name)) continue;
        if (toServer && !g.optional)
          fail(`${o.name}.${g.name}: added as required; binaries of the release do not send it`);
        if (!toServer && o.name === QUERY_FILTER)
          v.warnings.push(
            `${o.name}.${g.name}: filter added; an old binary ignores it and shows what it leaves out`,
          );
      }
    }
  }
  return v;
}

// ---------------------------------------------------------------------------------------------
// schema.json: which stored documents the current server accepts

type Schema = Record<string, any>;

/** Keywords that do not change what a schema accepts. */
const ANNOTATIONS = new Set([
  "x-field",
  "title",
  "description",
  "default",
  "examples",
  "$comment",
  "deprecated",
  "readOnly",
  "writeOnly",
]);
const LOWER = ["minimum", "exclusiveMinimum", "minLength", "minItems", "minProperties"];
const UPPER = ["maximum", "exclusiveMaximum", "maxLength", "maxItems", "maxProperties"];
/** The keywords compared: schema.json's subset. Any other that differs is reported as not compared. */
const COMPARED = new Set([
  "$ref",
  "type",
  "enum",
  "const",
  "pattern",
  "format",
  ...LOWER,
  ...UPPER,
  "properties",
  "required",
  "additionalProperties",
  "items",
  "propertyNames",
  "oneOf",
  "anyOf",
]);

const canon = (x: unknown) =>
  JSON.stringify(x, (_k, y) =>
    y && typeof y === "object" && !Array.isArray(y)
      ? Object.fromEntries(Object.entries(y).sort())
      : y,
  );

interface Walk {
  oldRoot: Schema;
  newRoot: Schema;
  v: Verdict;
  /** Pairs of definitions being compared through a `$ref`, to stop on a cycle. */
  seen: Set<string>;
}

const refName = (s: unknown): string | undefined => {
  const ref = (s as Schema | undefined)?.$ref;
  return typeof ref === "string" && ref.startsWith("#/$defs/") ? ref.slice(8) : undefined;
};

/** The schema object `s` stands for, or undefined (reported) when it cannot be resolved. */
function deref(s: unknown, root: Schema, at: string, w: Walk): Schema | undefined {
  if (s === true || s === undefined) return {};
  if (typeof s !== "object" || s === null || Array.isArray(s)) {
    w.v.undecided.push(`${at}: ${canon(s)} is not a schema object`);
    return undefined;
  }
  const o = s as Schema;
  if (o.$ref === undefined) return o;
  const name = refName(o);
  const target = name === undefined ? undefined : root.$defs?.[name];
  if (!target) {
    w.v.undecided.push(`${at}: $ref ${String(o.$ref)} not resolved`);
    return undefined;
  }
  const rest = Object.keys(o).filter((k) => k !== "$ref" && !ANNOTATIONS.has(k));
  if (rest.length) {
    w.v.undecided.push(`${at}: $ref beside ${rest.join(", ")}`);
    return undefined;
  }
  return target;
}

const typesOf = (s: Schema): Set<string> | null =>
  s.type === undefined ? null : new Set<string>(Array.isArray(s.type) ? s.type : [s.type]);

/** The required property whose `const` tells every alternative apart, if there is one. */
function discriminator(alts: Schema[]): string | undefined {
  for (const k of Object.keys(alts[0]?.properties ?? {})) {
    const consts = alts.map((a) =>
      (a.required ?? []).includes(k) ? a.properties?.[k]?.const : undefined,
    );
    if (consts.every((c) => typeof c === "string") && new Set(consts).size === consts.length)
      return k;
  }
  return undefined;
}

/** Records in `w` every way `nowIn` accepts less than `oldIn`, at `at`. */
function accepts(oldIn: unknown, nowIn: unknown, at: string, w: Walk, depth = 0): void {
  if (depth > 64) {
    w.v.undecided.push(`${at}: nested too deep`);
    return;
  }
  const on = refName(oldIn);
  const nn = refName(nowIn);
  // The same definition on both sides is compared once, by name (compareSchema).
  if (on !== undefined && on === nn && w.oldRoot.$defs?.[on] && w.newRoot.$defs?.[on]) return;
  if (on !== undefined || nn !== undefined) {
    const key = `${on ?? canon(oldIn)}|${nn ?? canon(nowIn)}`;
    if (w.seen.has(key)) return;
    w.seen.add(key);
  }
  const old = deref(oldIn, w.oldRoot, at, w);
  const now = deref(nowIn, w.newRoot, at, w);
  if (!old || !now) return;

  for (const k of Object.keys(now))
    if (!COMPARED.has(k) && !ANNOTATIONS.has(k) && canon(old[k]) !== canon(now[k]))
      w.v.undecided.push(`${at}: keyword \`${k}\` not compared`);

  if (old.oneOf || old.anyOf || now.oneOf || now.anyOf) {
    unions(old, now, at, w, depth);
    return;
  }

  const ot = typesOf(old);
  const nt = typesOf(now);
  if (nt && (!ot || [...ot].some((t) => !nt.has(t) && !(t === "integer" && nt.has("number")))))
    w.v.failures.push(
      `${at}: type narrowed from ${ot ? [...ot].join("|") : "any"} to ${[...nt].join("|")}`,
    );

  if (Array.isArray(now.enum)) {
    const before: unknown[] | undefined = Array.isArray(old.enum)
      ? old.enum
      : "const" in old
        ? [old.const]
        : undefined;
    if (!before) w.v.failures.push(`${at}: enum added`);
    else {
      const dropped = before.filter((x) => !now.enum.some((y: unknown) => canon(y) === canon(x)));
      if (dropped.length)
        w.v.failures.push(`${at}: enum value(s) removed: ${dropped.map(canon).join(", ")}`);
    }
  }
  if ("const" in now) {
    const same =
      ("const" in old && canon(old.const) === canon(now.const)) ||
      (Array.isArray(old.enum) && old.enum.length === 1 && canon(old.enum[0]) === canon(now.const));
    if (!same) w.v.failures.push(`${at}: const added or changed`);
  }
  for (const k of ["pattern", "format"])
    if (now[k] !== undefined && now[k] !== old[k])
      w.v.failures.push(`${at}: ${k} ${old[k] === undefined ? "added" : "changed"}`);
  for (const k of LOWER)
    if (now[k] !== undefined && (old[k] === undefined || now[k] > old[k]))
      w.v.failures.push(
        `${at}: ${k} ${old[k] === undefined ? `${now[k]} added` : `raised from ${old[k]} to ${now[k]}`}`,
      );
  for (const k of UPPER)
    if (now[k] !== undefined && (old[k] === undefined || now[k] < old[k]))
      w.v.failures.push(
        `${at}: ${k} ${old[k] === undefined ? `${now[k]} added` : `lowered from ${old[k]} to ${now[k]}`}`,
      );

  const sub = (k: string) => (at ? `${at}.${k}` : k);
  const op: Schema = old.properties ?? {};
  const np: Schema = now.properties ?? {};
  const oap = old.additionalProperties;
  const nap = now.additionalProperties;
  for (const k of Object.keys(op)) {
    if (k in np) accepts(op[k], np[k], sub(k), w, depth + 1);
    else if (nap === false)
      w.v.failures.push(`${sub(k)}: property removed, and other properties are not allowed`);
    else if (typeof nap === "object") accepts(op[k], nap, sub(k), w, depth + 1);
  }
  // An added optional property passes: a stored document holds no key its schema did not declare,
  // since the server stores what it parsed and parsing drops unknown keys. Under a record's value
  // schema the key could be there, so the new property must accept that value.
  for (const k of Object.keys(np))
    if (!(k in op) && typeof oap === "object") accepts(oap, np[k], sub(k), w, depth + 1);
  const required = new Set<string>(old.required ?? []);
  for (const k of now.required ?? [])
    if (!required.has(k))
      w.v.failures.push(`${sub(k)}: ${k in op ? "became required" : "added as required"}`);

  if (nap === false && oap !== false)
    w.v.failures.push(`${at}: additional properties no longer allowed`);
  else if (typeof nap === "object" && oap !== false)
    accepts(oap ?? {}, nap, `${at}{*}`, w, depth + 1);

  for (const k of ["items", "propertyNames"] as const) {
    if (now[k] === undefined) continue;
    if (Array.isArray(now[k]) || Array.isArray(old[k])) {
      w.v.undecided.push(`${at}: tuple \`${k}\` not compared`);
      continue;
    }
    accepts(old[k] ?? {}, now[k], `${at}${k === "items" ? "[]" : "{key}"}`, w, depth + 1);
  }
}

/** `oneOf` and `anyOf` on either side: each old alternative must be accepted by a new one. */
function unions(old: Schema, now: Schema, at: string, w: Walk, depth: number): void {
  const altsOf = (s: Schema, side: string): unknown[] | undefined => {
    const kw = s.oneOf ? "oneOf" : s.anyOf ? "anyOf" : undefined;
    if (!kw) return [s];
    const other = Object.keys(s).filter((k) => k !== kw && !ANNOTATIONS.has(k));
    if (other.length || !Array.isArray(s[kw])) {
      w.v.undecided.push(
        `${at}: ${kw} beside ${other.join(", ") || "a value that is not a list"} in the ${side} schema`,
      );
      return undefined;
    }
    return s[kw];
  };
  const oldAlts = altsOf(old, "release's");
  const newAlts = altsOf(now, "current");
  if (!oldAlts || !newAlts) return;
  const resolve = (alts: unknown[], root: Schema) =>
    alts.map((a) => {
      const name = refName(a);
      const s = name === undefined ? a : root.$defs?.[name];
      return s && typeof s === "object" ? (s as Schema) : undefined;
    });
  const oldRes = resolve(oldAlts, w.oldRoot);
  const newRes = resolve(newAlts, w.newRoot);
  const all = (xs: (Schema | undefined)[]): xs is Schema[] => xs.every(Boolean);

  // oneOf accepts a document that exactly one alternative accepts: a changed oneOf must keep its
  // alternatives apart by a discriminating const, or an old document could match two.
  if (now.oneOf && newAlts.length > 1 && canon(old.oneOf) !== canon(now.oneOf)) {
    if (!all(newRes) || !discriminator(newRes)) {
      w.v.undecided.push(`${at}: oneOf changed, and its alternatives have no discriminating const`);
      return;
    }
  }
  const disc = all(oldRes) && all(newRes) && oldAlts.length > 1 ? discriminator(oldRes) : undefined;
  const key = disc && all(newRes) && discriminator(newRes) === disc ? disc : undefined;
  const constOf = (s: Schema | undefined) => s?.properties?.[key!]?.const as string;

  oldAlts.forEach((alt, i) => {
    const here = `${at}<${key ? constOf(oldRes[i]) : i}>`;
    if (key) {
      const j = newRes.findIndex((n) => constOf(n) === constOf(oldRes[i]));
      if (j < 0) w.v.failures.push(`${here}: alternative removed`);
      else accepts(alt, newAlts[j], here, w, depth + 1);
      return;
    }
    // Without a discriminator, a new alternative must accept this one with nothing to report.
    let why: string[] | undefined;
    for (const n of newAlts) {
      const trial: Walk = { ...w, v: verdict(), seen: new Set(w.seen) };
      accepts(alt, n, here, trial, depth + 1);
      if (!trial.v.failures.length && !trial.v.undecided.length) return;
      if (!trial.v.failures.length) why ??= trial.v.undecided;
    }
    if (why)
      w.v.undecided.push(
        `${here}: no alternative of the current schema provably accepts it (${why.join("; ")})`,
      );
    else w.v.failures.push(`${here}: no alternative of the current schema accepts it`);
  });
}

interface SchemaDoc {
  blocks: { type: string; props: Schema }[];
  $defs: Record<string, Schema>;
}

/** Every way the current schema `now` rejects a document the release's `old` accepted. */
export function compareSchema(old: SchemaDoc, now: SchemaDoc): Verdict {
  const v = verdict();
  if (typeof old?.$defs !== "object" || !Array.isArray(old?.blocks)) {
    v.undecided.push("the release's file has no `$defs` or `blocks`");
    return v;
  }
  const w: Walk = { oldRoot: old, newRoot: now, v, seen: new Set() };
  for (const [name, s] of Object.entries(old.$defs)) {
    if (!now.$defs?.[name]) v.failures.push(`${name}: definition removed`);
    else accepts(s, now.$defs[name], name, w);
  }
  const blocks = new Map((now.blocks ?? []).map((b) => [b.type, b]));
  for (const b of old.blocks) {
    const n = blocks.get(b.type);
    if (!n) v.failures.push(`block ${b.type}: removed, so stored documents holding it fail`);
    else accepts(b.props, n.props, `block ${b.type} props`, w);
  }
  return v;
}

// ---------------------------------------------------------------------------------------------
// Releases and output

interface Pair {
  ir: Ir;
  schema: SchemaDoc;
}

const readJson = (f: string) => JSON.parse(readFileSync(f, "utf8"));
const readPair = (dir: string): Pair => ({
  ir: readJson(join(dir, "ir.json")),
  schema: readJson(join(dir, "schema.json")),
});

/** The releases under deploy/releases that hold either file, oldest first. */
function releases(): { version: string; dir: string; missing: string[] }[] {
  const root = join(repo, RELEASES);
  if (!existsSync(root)) return [];
  return readdirSync(root)
    .filter((v) => isSemVer(v) && statSync(join(root, v)).isDirectory())
    .map((v) => ({
      version: v,
      dir: join(root, v),
      missing: FILES.filter((f) => !existsSync(join(root, v, f))),
    }))
    .filter((r) => r.missing.length < FILES.length)
    .sort((a, b) => compareVersions(a.version, b.version));
}

/** Both checks, their lines prefixed with the file they are about. */
export function compare(base: Pair, rev: Pair): Verdict {
  const a = compareIr(base.ir, rev.ir);
  const b = compareSchema(base.schema, rev.schema);
  const ir = (s: string) => `ir.json: ${s}`;
  const schema = (s: string) => `schema.json: ${s}`;
  return {
    failures: [...a.failures.map(ir), ...b.failures.map(schema)],
    undecided: [...a.undecided.map(ir), ...b.undecided.map(schema)],
    warnings: a.warnings.map(ir),
  };
}

function selfTest(): number {
  const fx = (f: string) => readJson(join(import.meta.dirname, "fixtures", f));
  let bad = 0;
  const line = (ok: boolean, text: string) => {
    process.stdout.write(`${ok ? "ok  " : "FAIL"} ${text}\n`);
    if (!ok) bad++;
  };
  const run = <T>(label: string, base: T, cases: Case[], check: (a: T, b: T) => Verdict) => {
    const same = check(base, structuredClone(base));
    line(
      !same.failures.length && !same.undecided.length && !same.warnings.length,
      `${label}: unchanged is compatible`,
    );
    for (const c of cases) {
      const rev = structuredClone(base);
      c.edit(rev);
      const got = check(base, rev);
      const has = (list: string[], s: string) => list.some((x) => x.includes(s));
      const errors = [...got.failures, ...got.undecided];
      const ok =
        (c.fails
          ? has(c.undecidable ? got.undecided : got.failures, c.fails)
          : errors.length === 0) &&
        (c.warns ? has(got.warnings, c.warns) : got.warnings.length === 0);
      const said = [...errors, ...got.warnings.map((x) => `warning: ${x}`)];
      line(ok, `${label}: ${c.name}: ${said.join("; ") || "compatible"}`);
    }
  };
  run<Ir>("ir", fx("ir.json"), irCases, compareIr);
  run<SchemaDoc>("schema", fx("schema.json"), schemaCases, compareSchema);
  return bad ? 1 : 0;
}

/** The base's ir.json for the warnings, or why it cannot be read. */
function baseIr(ref: string, file: string | undefined): { ir: Ir; label: string } | string {
  if (file) {
    try {
      return { ir: readJson(resolve(file)), label: file };
    } catch (err) {
      return `cannot read ${file}: ${String(err).split("\n")[0]}`;
    }
  }
  try {
    const text = execFileSync("git", ["show", `${ref}:${IR}`], {
      cwd: repo,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 256 * 1024 * 1024,
    });
    return { ir: JSON.parse(text), label: ref };
  } catch (err) {
    const msg = String((err as { stderr?: string }).stderr || err)
      .trim()
      .split("\n")[0];
    return `cannot read ${ref}:${IR} (${msg})`;
  }
}

function main(): number {
  const { values } = parseArgs({
    options: {
      release: { type: "string" },
      "base-dir": { type: "string" },
      base: { type: "string" },
      "base-file": { type: "string" },
      revision: { type: "string" },
      "self-test": { type: "boolean" },
    },
  });
  if (values["self-test"]) return selfTest();

  const rev = readPair(resolve(values.revision ?? join(repo, GENERATED)));

  // Warnings: what this change adds compared with the base branch, release or not.
  const base = baseIr(values.base ?? "origin/main", values["base-file"]);
  if (typeof base === "string") {
    process.stdout.write(`contract:breaking: ${base}; no warnings\n`);
  } else {
    const warnings = compareIr(base.ir, rev.ir).warnings;
    if (warnings.length) {
      process.stdout.write(
        `contract:breaking: ${warnings.length} addition(s) since ${base.label} that old binaries decode but may show differently; check each:\n`,
      );
      for (const w of warnings) process.stdout.write(`  warning: ir.json: ${w}\n`);
    }
  }

  // Breaks: against every release.
  let bases: { label: string; dir: string }[];
  if (values["base-dir"]) {
    bases = [{ label: values["base-dir"], dir: resolve(values["base-dir"]) }];
  } else {
    const found = releases();
    const partial = found.filter((r) => r.missing.length);
    if (partial.length) {
      for (const r of partial)
        process.stderr.write(`  release ${r.version}: has no ${r.missing.join(" or ")}\n`);
      process.stderr.write(
        `contract:breaking: a release holds both ${FILES.join(" and ")} (scripts/release/cut.sh copies them)\n`,
      );
      return 1;
    }
    const picked = values.release ? found.filter((r) => r.version === values.release) : found;
    if (values.release && !picked.length) {
      process.stderr.write(
        `contract:breaking: ${RELEASES}/${values.release} does not hold ${FILES.join(" and ")}\n`,
      );
      return 1;
    }
    if (!picked.length) {
      process.stdout.write(
        `contract:breaking: no release in ${RELEASES} holds ${FILES.join(" and ")}; no break to check\n`,
      );
      return 0;
    }
    bases = picked.map((r) => ({ label: `release ${r.version}`, dir: r.dir }));
  }

  let failed = 0;
  for (const b of bases) {
    const v = compare(readPair(b.dir), rev);
    for (const f of v.failures) process.stderr.write(`  ${b.label}: ${f}\n`);
    for (const f of v.undecided) process.stderr.write(`  ${b.label}: could not compare: ${f}\n`);
    failed += v.failures.length + v.undecided.length;
  }
  const labels = bases.map((b) => b.label).join(", ");
  if (failed) {
    process.stderr.write(
      `contract:breaking: ${failed} breaking or uncompared change(s) against ${labels}. No break is accepted: make the change additive, or make it a new block major or block type.\n`,
    );
    return 1;
  }
  process.stdout.write(`contract:breaking: ir.json and schema.json compatible with ${labels}\n`);
  return 0;
}

process.exitCode = main();
