/**
 * App interface strings: the `app` PO catalog (`packages/i18n/catalogs/app/<locale>.po`) to an iOS
 * String Catalog and Android string resources.
 *
 * The PO id is the key on both platforms (Android replaces `.` and `-` with `_`, since resource
 * names are Java identifiers). Messages are ICU MessageFormat. Supported: text, `{name}`
 * arguments, and at most one `{name, plural, ...}` with CLDR categories (`zero`, `one`, `two`,
 * `few`, `many`, `other`) and `#`. Anything else (`select`, `=0`, `offset`, nested plurals,
 * formatted arguments) fails codegen rather than producing a string that formats wrongly.
 *
 * Arguments are numbered in order of first appearance in the English message, and every locale
 * uses that numbering, so translations may reorder them. A plural argument is an integer
 * (`%lld` on iOS, `%d` on Android), any other argument is text (`%@`, `%s`).
 *
 * iOS: a plural whose argument is the message's only argument becomes plural variations of the
 * whole string; otherwise the plural becomes a substitution. Read with
 * `String.localizedStringWithFormat(NSLocalizedString(id, comment: ""), args...)`.
 * Android: a message with a plural becomes `<plurals>` with the text around the plural repeated
 * in each item. Read with `getQuantityString(R.plurals.<name>, count, args...)`.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { formatter } from "@lingui/format-po";
import { parse, type Token } from "@messageformat/parser";

const APP_CATALOG_DIR = "packages/i18n/catalogs/app";
const XCSTRINGS_PATH = "apps/ios/Resources/Localizable.xcstrings";
const ANDROID_RES_DIR = "apps/android/generated/res";
const SOURCE_LOCALE = "en";

const CATEGORIES = ["zero", "one", "two", "few", "many", "other"] as const;
type Category = (typeof CATEGORIES)[number];

/** A run of literal text, an argument by index, or the plural count (`#`). */
type Piece = { text: string } | { arg: number };

type Rendered = { kind: "text"; pieces: Piece[] } | PluralRendered;

interface PluralRendered {
  kind: "plural";
  /** Index of the plural argument. */
  arg: number;
  before: Piece[];
  cases: Partial<Record<Category, Piece[]>>;
  after: Piece[];
}

export interface Arg {
  name: string;
  plural: boolean;
}

export interface AppString {
  id: string;
  args: Arg[];
  /** By locale. A locale without a translation is left out and falls back to English. */
  values: Map<string, Rendered>;
}

/** `{ locale: { id: ICU message } }` */
export type Messages = Map<string, Map<string, string>>;

const po = formatter({ explicitIdAsDefault: true, origins: false, lineNumbers: false });

/** Every `<locale>.po` in the app catalog, English first, then by tag. */
export async function readAppCatalog(root: string): Promise<Messages> {
  const dir = join(root, APP_CATALOG_DIR);
  const locales = readdirSync(dir)
    .filter((f) => f.endsWith(".po"))
    .map((f) => f.slice(0, -3))
    .sort((a, b) => (a === SOURCE_LOCALE ? -1 : b === SOURCE_LOCALE ? 1 : a < b ? -1 : 1));
  const out: Messages = new Map();
  for (const locale of locales) {
    const file = join(dir, `${locale}.po`);
    const parsed = await po.parse(readFileSync(file, "utf8"), {
      locale,
      sourceLocale: SOURCE_LOCALE,
      filename: file,
    });
    const messages = new Map<string, string>();
    for (const [id, m] of Object.entries(parsed)) {
      if (!m.obsolete && m.translation) messages.set(id, m.translation);
    }
    out.set(locale, messages);
  }
  return out;
}

function fail(id: string, locale: string, why: string): never {
  throw new Error(`app catalog ${locale}.po, ${id}: ${why}`);
}

/** Argument names in order of first appearance. */
function argsOf(tokens: Token[], id: string): Arg[] {
  const args: Arg[] = [];
  const add = (name: string, plural: boolean) => {
    const found = args.find((a) => a.name === name);
    if (!found) args.push({ name, plural });
    else if (found.plural !== plural)
      fail(id, SOURCE_LOCALE, `{${name}} is both a plural and text`);
  };
  const visit = (ts: Token[]) => {
    for (const t of ts) {
      if (t.type === "argument") add(t.arg, false);
      else if (t.type === "plural") {
        add(t.arg, true);
        for (const c of t.cases) visit(c.tokens);
      }
    }
  };
  visit(tokens);
  return args;
}

function pieces(tokens: Token[], args: Arg[], id: string, locale: string, plural?: number) {
  const out: Piece[] = [];
  for (const t of tokens) {
    switch (t.type) {
      case "content":
        out.push({ text: t.value });
        break;
      case "argument": {
        const i = args.findIndex((a) => a.name === t.arg);
        if (i < 0) fail(id, locale, `{${t.arg}} is not an argument of the English message`);
        if (args[i]!.plural) fail(id, locale, `{${t.arg}} is a plural argument; use # inside it`);
        out.push({ arg: i });
        break;
      }
      case "octothorpe":
        if (plural === undefined) fail(id, locale, "# outside a plural");
        out.push({ arg: plural });
        break;
      case "plural":
        fail(id, locale, "a plural inside a plural is not supported");
        break;
      default:
        fail(id, locale, `{${t.arg}, ${t.type === "function" ? t.key : t.type}} is not supported`);
    }
  }
  return out;
}

function render(message: string, args: Arg[], id: string, locale: string): Rendered {
  let tokens: Token[];
  try {
    tokens = parse(message);
  } catch (e) {
    fail(id, locale, (e as Error).message);
  }
  const plurals = tokens.filter((t) => t.type === "plural");
  if (plurals.length === 0) return { kind: "text", pieces: pieces(tokens, args, id, locale) };
  if (plurals.length > 1) fail(id, locale, "more than one plural is not supported");
  const p = plurals[0]!;
  if (p.type !== "plural") throw new Error("unreachable");
  if (p.pluralOffset) fail(id, locale, "plural offset is not supported");
  const arg = args.findIndex((a) => a.name === p.arg);
  if (arg < 0) fail(id, locale, `{${p.arg}} is not an argument of the English message`);
  const at = tokens.indexOf(p);
  const cases: PluralRendered["cases"] = {};
  for (const c of p.cases) {
    if (!(CATEGORIES as readonly string[]).includes(c.key)) {
      fail(id, locale, `plural case "${c.key}" is not a CLDR category (${CATEGORIES.join(", ")})`);
    }
    cases[c.key as Category] = pieces(c.tokens, args, id, locale, arg);
  }
  if (!cases.other) fail(id, locale, "a plural needs an `other` case");
  return {
    kind: "plural",
    arg,
    before: pieces(tokens.slice(0, at), args, id, locale),
    cases,
    after: pieces(tokens.slice(at + 1), args, id, locale),
  };
}

/** Parses every message. Arguments come from the English text. */
export function buildAppStrings(messages: Messages): AppString[] {
  const english = messages.get(SOURCE_LOCALE);
  if (!english) throw new Error(`app catalog: ${SOURCE_LOCALE}.po is missing`);
  const out: AppString[] = [];
  for (const id of [...english.keys()].sort()) {
    let tokens: Token[];
    try {
      tokens = parse(english.get(id)!);
    } catch (e) {
      fail(id, SOURCE_LOCALE, (e as Error).message);
    }
    const args = argsOf(tokens, id);
    const values = new Map<string, Rendered>();
    for (const [locale, m] of messages) {
      const text = m.get(id);
      if (text !== undefined) values.set(locale, render(text, args, id, locale));
    }
    out.push({ id, args, values });
  }
  return out;
}

// iOS

function iosSpec(s: AppString, i: number): string {
  const type = s.args[i]!.plural ? "lld" : "@";
  return s.args.length === 1 ? `%${type}` : `%${i + 1}$${type}`;
}

function iosText(s: AppString, ps: Piece[]): string {
  return ps
    .map((p) =>
      "text" in p ? (s.args.length ? p.text.replaceAll("%", "%%") : p.text) : iosSpec(s, p.arg),
    )
    .join("");
}

const unit = (value: string) => ({ stringUnit: { state: "translated", value } });

function iosPlural(s: AppString, cases: PluralRendered["cases"], wrap: (ps: Piece[]) => Piece[]) {
  const out: Record<string, unknown> = {};
  for (const c of CATEGORIES) {
    const ps = cases[c];
    if (ps) out[c] = unit(iosText(s, wrap(ps)));
  }
  return out;
}

function iosLocalization(s: AppString, locale: string, r: Rendered): unknown {
  if (r.kind === "text") return unit(iosText(s, r.pieces));
  if (s.args.length === 1) {
    return {
      variations: { plural: iosPlural(s, r.cases, (ps) => [...r.before, ...ps, ...r.after]) },
    };
  }
  const name = s.args[r.arg]!.name;
  return {
    ...unit(`${iosText(s, r.before)}%#@${name}@${iosText(s, r.after)}`),
    substitutions: {
      [name]: {
        argNum: r.arg + 1,
        formatSpecifier: "lld",
        variations: {
          // Inside a substitution, `%arg` stands for the substituted number.
          plural: Object.fromEntries(
            CATEGORIES.filter((c) => r.cases[c]).map((c) => [
              c,
              unit(
                r.cases[c]!.map((p) =>
                  "text" in p
                    ? p.text.replaceAll("%", "%%")
                    : p.arg === r.arg
                      ? "%arg"
                      : fail(s.id, locale, "an argument inside a plural that has other arguments"),
                ).join(""),
              ),
            ]),
          ),
        },
      },
    },
  };
}

function argComment(s: AppString): string | undefined {
  if (!s.args.length) return undefined;
  const list = s.args.map((a, i) => `${i + 1} ${a.name} (${a.plural ? "integer" : "text"})`);
  return `Arguments: ${list.join(", ")}`;
}

/** The String Catalog as JSON text. */
export function emitXcstrings(strings: AppString[]): string {
  const out: Record<string, unknown> = {};
  for (const s of strings) {
    const localizations: Record<string, unknown> = {};
    for (const [locale, r] of [...s.values].sort(([a], [b]) => (a < b ? -1 : 1))) {
      localizations[locale] = iosLocalization(s, locale, r);
    }
    const comment = argComment(s);
    out[s.id] = { ...(comment ? { comment } : {}), extractionState: "manual", localizations };
  }
  const doc = {
    sourceLanguage: SOURCE_LOCALE,
    strings: out,
    version: "1.0",
  };
  return `${JSON.stringify(doc, null, 2)}\n`;
}

// Android

/** Resource name for an id: `app.schedule.title` → `app_schedule_title`. */
export function androidName(id: string): string {
  return id.replace(/[.-]/g, "_");
}

/** `values` directory for a BCP 47 tag: `fr` → `values-fr`, `en-XA` → `values-en-rXA`. */
export function androidValuesDir(locale: string): string {
  if (locale === SOURCE_LOCALE) return "values";
  const parts = locale.split("-");
  if (parts.length === 1) return `values-${parts[0]}`;
  if (parts.length === 2 && /^([A-Z]{2}|[0-9]{3})$/.test(parts[1]!)) {
    return `values-${parts[0]}-r${parts[1]}`;
  }
  return `values-b+${parts.join("+")}`;
}

function androidEscape(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\\", "\\\\")
    .replaceAll("'", "\\'")
    .replaceAll('"', '\\"')
    .replaceAll("\n", "\\n")
    .replace(/^([@?])/, "\\$1");
}

function androidText(s: AppString, ps: Piece[]): string {
  return androidEscape(
    ps
      .map((p) =>
        "text" in p
          ? s.args.length
            ? p.text.replaceAll("%", "%%")
            : p.text
          : `%${p.arg + 1}$${s.args[p.arg]!.plural ? "d" : "s"}`,
      )
      .join(""),
  );
}

const HEADER =
  "<!-- Generated by @openodeon/codegen from packages/i18n/catalogs/app. Do not edit: run `pnpm codegen`. -->";

function androidResources(strings: AppString[], locale: string): string | undefined {
  const lines: string[] = [];
  for (const s of strings) {
    const r = s.values.get(locale);
    if (!r) continue;
    const name = androidName(s.id);
    if (r.kind === "text") {
      const raw = r.pieces.some((p) => "text" in p && p.text.includes("%")) && !s.args.length;
      const attr = raw ? ' formatted="false"' : "";
      lines.push(`    <string name="${name}"${attr}>${androidText(s, r.pieces)}</string>`);
    } else {
      lines.push(`    <plurals name="${name}">`);
      for (const c of CATEGORIES) {
        const ps = r.cases[c];
        if (ps) {
          const text = androidText(s, [...r.before, ...ps, ...r.after]);
          lines.push(`        <item quantity="${c}">${text}</item>`);
        }
      }
      lines.push("    </plurals>");
    }
  }
  if (!lines.length) return undefined;
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    HEADER,
    "<resources>",
    ...lines,
    "</resources>",
    "",
  ].join("\n");
}

/** Path of each `strings.xml`, relative to the res directory, to its content. */
export function emitAndroidStrings(
  strings: AppString[],
  locales: string[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const locale of locales) {
    const xml = androidResources(strings, locale);
    if (xml) out[`${androidValuesDir(locale)}/strings.xml`] = xml;
  }
  return out;
}

/** Repo-relative path to content for both platforms. */
export async function generateAppStrings(root: string): Promise<Record<string, string>> {
  const messages = await readAppCatalog(root);
  const strings = buildAppStrings(messages);
  const out: Record<string, string> = { [XCSTRINGS_PATH]: emitXcstrings(strings) };
  for (const [f, c] of Object.entries(emitAndroidStrings(strings, [...messages.keys()]))) {
    out[`${ANDROID_RES_DIR}/${f}`] = c;
  }
  return out;
}
