// Walks the workspace for message references and user-facing string literals.
//
// TypeScript: every `msg("id", "English")` call, parsed with oxc-parser. Swift and Kotlin: every
// `"app.…"` string literal in apps/ios and apps/android (the English text for those lives only in
// the PO file). Kotlin also: every `R.string.<name>` and `R.plurals.<name>` reference, the Android
// resource codegen writes for an id (`app.schedule.title` is `app_schedule_title`), mapped back to
// the id. The same pass reports hardcoded user-facing strings in UI code.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";

import { parseSync } from "oxc-parser";

export interface Reference {
  id: string;
  /** English source from a `msg()` call. Undefined for ids referenced only from native code. */
  message: string | undefined;
  origins: string[];
}

export interface Problem {
  kind: "missing" | "unused" | "literal" | "outdated" | "invalid";
  file: string;
  line?: number;
  text: string;
}

export interface ScanResult {
  references: Map<string, Reference>;
  problems: Problem[];
}

/** Directories never scanned. Test files are skipped too (see `isTestFile`). */
const SKIP_DIRS = new Set([
  "node_modules",
  "dist",
  "build",
  "target",
  "generated",
  "Generated",
  "DerivedData",
  "Pods",
  "__fixtures__",
]);
const SCAN_ROOTS = ["apps", "packages", "deploy", "crates"];
const NATIVE_ROOTS = ["apps/ios", "apps/android"];
/** UI code where JSX text and user-facing attribute literals are not allowed. */
const UI_ROOTS = ["apps/admin", "apps/site", "packages/renderer-web", "packages/ui"];
const USER_FACING_ATTRIBUTES = new Set(["title", "alt", "placeholder", "aria-label", "label"]);
const TS_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs"]);
const IGNORE_COMMENT = "i18n-ignore";
const APP_ID = /^app\.[\w.-]+$/;

function* walk(dir: string): Generator<string> {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) yield* walk(path);
    } else if (entry.isFile()) {
      yield path;
    }
  }
}

const toPosix = (path: string) => path.split(sep).join("/");
const hasLetter = (text: string) => /\p{L}/u.test(text);
const isTestFile = (file: string) =>
  /\.(test|spec)\.[cm]?[jt]sx?$/.test(file) || /(^|\/)(tests?|androidTest|\w*Tests)\//.test(file);

function lineStarts(code: string): number[] {
  const starts = [0];
  for (let i = 0; i < code.length; i++) if (code[i] === "\n") starts.push(i + 1);
  return starts;
}

function lineOf(starts: number[], offset: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid]! <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

/** The Android resource name codegen gives an id (packages/codegen/src/strings.ts). */
export const androidResourceName = (id: string) => id.replace(/[.-]/g, "_");

/**
 * Scans the tree under `root`. `knownIds` are the ids already in the catalogs: an Android resource
 * name maps back to the known id with that name, else to the name with every `_` read as `.`
 * (`R.string.app_schedule_title` to `app.schedule.title`), which then shows as missing.
 */
export function scan(root: string, knownIds: Iterable<string> = []): ScanResult {
  const references = new Map<string, Reference>();
  const problems: Problem[] = [];
  const resourceRefs: ResourceReference[] = [];

  const addReference = (id: string, message: string | undefined, file: string, line: number) => {
    let ref = references.get(id);
    if (!ref) {
      ref = { id, message: undefined, origins: [] };
      references.set(id, ref);
    }
    if (message !== undefined) {
      if (ref.message !== undefined && ref.message !== message) {
        problems.push({
          kind: "invalid",
          file,
          line,
          text: `"${id}" has a different English text elsewhere ("${ref.message}"). One id, one text.`,
        });
      } else {
        ref.message = message;
      }
    }
    if (!ref.origins.includes(file)) ref.origins.push(file);
  };

  const seen = new Set<string>();
  for (const scanRoot of SCAN_ROOTS) {
    for (const path of walk(join(root, scanRoot))) {
      const file = toPosix(relative(root, path));
      // Tests use throwaway ids and render throwaway text; only shipped code counts.
      if (seen.has(file) || isTestFile(file)) continue;
      seen.add(file);
      const ext = extname(file);
      if (TS_EXTENSIONS.has(ext) && !file.endsWith(".d.ts")) {
        scanScript(file, readFileSync(path, "utf8"), addReference, problems);
      } else if (
        (ext === ".swift" || ext === ".kt") &&
        NATIVE_ROOTS.some((r) => file.startsWith(`${r}/`))
      ) {
        scanNative(file, readFileSync(path, "utf8"), addReference, problems, resourceRefs);
      }
    }
  }
  const byResource = new Map<string, string>();
  for (const id of [...knownIds, ...references.keys()]) {
    if (!byResource.has(androidResourceName(id))) byResource.set(androidResourceName(id), id);
  }
  for (const r of resourceRefs) {
    addReference(byResource.get(r.name) ?? r.name.replaceAll("_", "."), undefined, r.file, r.line);
  }
  for (const ref of references.values()) ref.origins.sort();
  return { references, problems };
}

type AddReference = (id: string, message: string | undefined, file: string, line: number) => void;
type ResourceReference = { name: string; file: string; line: number };
type Node = { type: string; start: number; end: number; [key: string]: unknown };

/** The value of a string literal or a template literal without expressions. */
function literalString(node: unknown): string | undefined {
  const n = node as Node | null | undefined;
  if (!n) return undefined;
  if (n.type === "Literal" && typeof n.value === "string") return n.value;
  if (n.type === "TemplateLiteral" && (n.expressions as unknown[]).length === 0) {
    const quasis = n.quasis as { value: { cooked: string | null } }[];
    return quasis[0]?.value.cooked ?? undefined;
  }
  return undefined;
}

function scanScript(file: string, code: string, addReference: AddReference, problems: Problem[]) {
  const result = parseSync(file, code);
  if (result.errors.length > 0) {
    problems.push({ kind: "invalid", file, text: `cannot parse: ${result.errors[0]!.message}` });
    return;
  }
  const starts = lineStarts(code);
  const lines = code.split("\n");
  const checkLiterals = UI_ROOTS.some((r) => file.startsWith(`${r}/`));
  const ignored = (node: Node) => {
    for (let l = lineOf(starts, node.start); l <= lineOf(starts, node.end); l++) {
      if (lines[l - 1]?.includes(IGNORE_COMMENT)) return true;
    }
    return false;
  };
  const literal = (node: Node, text: string) => {
    if (!hasLetter(text) || ignored(node)) return;
    problems.push({ kind: "literal", file, line: lineOf(starts, node.start), text: text.trim() });
  };

  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (!value || typeof value !== "object") return;
    const node = value as Node;
    if (node.type === "CallExpression") {
      const callee = node.callee as Node;
      if (callee.type === "Identifier" && callee.name === "msg") {
        const args = node.arguments as Node[];
        const id = literalString(args[0]);
        const message = literalString(args[1]);
        const line = lineOf(starts, node.start);
        if (args.length !== 2 || id === undefined || message === undefined) {
          problems.push({
            kind: "invalid",
            file,
            line,
            text: "msg() takes two string literals: an id and the English text",
          });
        } else {
          addReference(id, message, file, line);
        }
      }
    }
    if (checkLiterals) {
      if (node.type === "JSXText") literal(node, node.value as string);
      if (node.type === "JSXElement" || node.type === "JSXFragment") {
        for (const child of node.children as Node[]) {
          if (child.type === "JSXExpressionContainer") {
            const text = literalString(child.expression);
            if (text !== undefined) literal(child, text);
          }
        }
      }
      if (node.type === "JSXAttribute") {
        const name = node.name as Node;
        if (name.type === "JSXIdentifier" && USER_FACING_ATTRIBUTES.has(name.name as string)) {
          const attrValue = node.value as Node | null;
          const text =
            attrValue?.type === "JSXExpressionContainer"
              ? literalString(attrValue.expression)
              : literalString(attrValue);
          if (text !== undefined) literal(node, text);
        }
      }
    }
    for (const key in node) {
      if (key === "parent") continue;
      const child = node[key];
      if (child && typeof child === "object") visit(child);
    }
  };
  visit(result.program);
}

/**
 * Swift `Text("…")`, `Label("…", …)`, `Button("…")`; Kotlin (Compose) `Text("…")`,
 * `Text(text = "…")` and `contentDescription = "…"`, with a literal.
 */
const SWIFT_UI_LITERAL = /\b(?:Text|Label|Button)\(\s*"((?:[^"\\]|\\.)*)"/g;
const KOTLIN_UI_LITERAL =
  /(?:\bText\(\s*(?:text\s*=\s*)?|\bcontentDescription\s*=\s*)"((?:[^"\\]|\\.)*)"/g;
const APP_ID_LITERAL = /"(app\.[\w.-]+)"/g;
/** `R.string.x` and `R.plurals.x`, the app's own: `android.R.string.ok` is the platform's. */
const ANDROID_RESOURCE = /(?<!\bandroid\.)\bR\.(?:string|plurals)\.(\w+)/g;

function scanNative(
  file: string,
  code: string,
  addReference: AddReference,
  problems: Problem[],
  resourceRefs: ResourceReference[],
) {
  const swift = file.endsWith(".swift");
  code.split("\n").forEach((line, index) => {
    for (const match of line.matchAll(APP_ID_LITERAL))
      addReference(match[1]!, undefined, file, index + 1);
    if (!swift) {
      for (const match of line.matchAll(ANDROID_RESOURCE))
        resourceRefs.push({ name: match[1]!, file, line: index + 1 });
    }
    if (line.includes(IGNORE_COMMENT)) return;
    for (const match of line.matchAll(swift ? SWIFT_UI_LITERAL : KOTLIN_UI_LITERAL)) {
      const text = match[1]!;
      // A Swift literal that is a catalog id is a LocalizedStringKey lookup, which is the point.
      if (swift && APP_ID.test(text)) continue;
      // Interpolations are not text: Swift `\(name)`, Kotlin `$name` and `${expr}`.
      const visible = text.replace(/\\\([^)]*\)/g, "").replace(/\$\{[^}]*\}|\$\w+/g, "");
      if (hasLetter(visible)) problems.push({ kind: "literal", file, line: index + 1, text });
    }
  });
}
