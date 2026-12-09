/**
 * XLIFF 2.0 and CSV export and import of a target locale.
 *
 * XLIFF 2.0 (OASIS core, `urn:oasis:names:tc:xliff:document:2.0`):
 *
 *   <xliff version="2.0" srcLang="en" trgLang="fr">
 *     <file id="activity.<id>" original="activity/<id>" canResegment="no">
 *       <notes><note category="entity">Opening night</note></notes>
 *       <unit id="activity:<id>:title" name="title">
 *         <notes>
 *           <note category="field">field.common.title.label</note>
 *           <note category="kind">text</note>
 *           <note category="maxBytes">65536</note>
 *           <note category="glossary">Night Owls: keep</note>
 *         </notes>
 *         <segment state="initial" subState="odeon:missing">
 *           <source xml:space="preserve">Opening night</source>
 *           <target xml:space="preserve">…</target>     (absent when missing)
 *         </segment>
 *       </unit>
 *     </file>
 *   </xliff>
 *
 * One `<file>` per entity, one `<unit>` with one `<segment>` per translation unit, the unit id as
 * the unit's `id`. `state` is `initial` for missing and outdated units and `translated` for current
 * ones; `subState` says which (`odeon:missing`, `odeon:outdated`, `odeon:current`). Text, markdown
 * included, is written as text with `xml:space="preserve"`: no inline markup is generated, so
 * nothing of the markdown is lost. A character XML cannot hold is written as `<cp hex="…"/>`.
 *
 * Reading a file: units are matched by id; the segments (and ignorables) of a unit are joined, so
 * a tool that splits a segment loses nothing; `<cp>` is read back, `<mrk>` and `<pc>` keep their
 * text, `<sm>` and `<em>` are dropped, and a unit with `<ph>`, `<sc>` or `<ec>` (codes this export
 * never makes) fails with `unsupported_markup`.
 *
 * CSV (RFC 4180, UTF-8, optional BOM), one row per unit, with a header row. Columns:
 *
 *   id, source_locale, target_locale, state, entity, field, kind, max_length, max_bytes,
 *   glossary, source, target
 *
 * An import reads `id`, `target_locale`, `source` and `target` by header name (other columns are
 * ignored, in any order); a row whose `target_locale` is not the import's locale fails with
 * `locale_mismatch`.
 */
import { ServiceError } from "../errors.ts";
import { CsvError, parseCsv, writeCsv } from "./csv.ts";
import type { GlossaryHit } from "./glossary.ts";
import type { UnitWrite } from "./write.ts";
import type { TranslationUnit } from "./view.ts";
import {
  childElements,
  escapeAttr,
  escapeText,
  isXmlChar,
  parseXml,
  XmlError,
  type XmlElement,
} from "./xml.ts";

export const XLIFF_NS = "urn:oasis:names:tc:xliff:document:2.0";

const SUBSTATE_PREFIX = "odeon";

function glossaryNote(g: GlossaryHit): string {
  if (g.rule === "keep") return `${g.term}: keep`;
  if (g.rule === "translate") return `${g.term}: ${g.translation}`;
  return g.term;
}

/** XLIFF inline content of a text: escaped, with `<cp>` for what XML cannot hold. */
function inline(text: string): string {
  let out = "";
  let run = "";
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (isXmlChar(cp)) {
      run += ch;
      continue;
    }
    out += escapeText(run);
    run = "";
    out += `<cp hex="${cp.toString(16).toUpperCase().padStart(4, "0")}"/>`;
  }
  return out + escapeText(run);
}

const note = (category: string, text: string) =>
  `<note category="${escapeAttr(category)}">${inline(text)}</note>`;

/** Units of one locale as an XLIFF 2.0 document, one `<file>` per entity. */
export function toXliff(srcLang: string, trgLang: string, units: readonly TranslationUnit[]) {
  const lines = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<xliff xmlns="${XLIFF_NS}" version="2.0" srcLang="${escapeAttr(srcLang)}" trgLang="${escapeAttr(trgLang)}">`,
  ];
  let open: string | null = null;
  for (const u of units) {
    const entity = `${u.entityType}.${u.entityId}`;
    if (entity !== open) {
      if (open) lines.push(`  </file>`);
      open = entity;
      lines.push(
        `  <file id="${entity}" original="${u.entityType}/${u.entityId}" canResegment="no">`,
      );
      if (u.context.entityLabel) {
        lines.push(`    <notes>${note("entity", u.context.entityLabel)}</notes>`);
      }
    }
    const c = u.context;
    const notes = [
      c.fieldLabelId ? note("field", c.fieldLabelId) : null,
      c.fieldTitle ? note("fieldTitle", c.fieldTitle) : null,
      note("kind", c.list ? `${c.list}.${u.key}` : c.kind),
      note("maxBytes", String(c.maxBytes)),
      c.maxLength !== null ? note("maxLength", String(c.maxLength)) : null,
      c.link ? note("link", `${c.link.kind} ${c.link.url}`) : null,
      c.collection ? note("collection", c.collection) : null,
      u.listMismatch ? note("list", "length differs from the source: translate every item") : null,
      ...u.glossary.map((g) => note("glossary", glossaryNote(g))),
    ].filter((n): n is string => n !== null);
    const state = u.state === "current" ? "translated" : "initial";
    lines.push(
      `    <unit id="${u.id}" name="${escapeAttr(u.index === undefined ? u.field : `${u.field}.${u.index}.${u.key}`)}">`,
      `      <notes>${notes.join("")}</notes>`,
      `      <segment state="${state}" subState="${SUBSTATE_PREFIX}:${u.state}">`,
      `        <source xml:space="preserve">${inline(u.source)}</source>`,
      ...(u.target !== null && u.state !== "missing"
        ? [`        <target xml:space="preserve">${inline(u.target)}</target>`]
        : []),
      `      </segment>`,
      `    </unit>`,
    );
  }
  if (open) lines.push(`  </file>`);
  lines.push(`</xliff>`, "");
  return lines.join("\n");
}

export const CSV_COLUMNS = [
  "id",
  "source_locale",
  "target_locale",
  "state",
  "entity",
  "field",
  "kind",
  "max_length",
  "max_bytes",
  "glossary",
  "source",
  "target",
] as const;

/** Units of one locale as CSV, one row per unit after a header row. */
export function toCsv(units: readonly TranslationUnit[], opts: { bom?: boolean } = {}): string {
  const rows: string[][] = [[...CSV_COLUMNS]];
  for (const u of units) {
    const c = u.context;
    rows.push([
      u.id,
      u.sourceLocale,
      u.locale,
      u.state,
      c.entityLabel ?? "",
      c.fieldLabelId ?? c.fieldTitle ?? u.field,
      c.list ? `${c.list}.${u.key}` : c.kind,
      c.maxLength === null ? "" : String(c.maxLength),
      String(c.maxBytes),
      u.glossary.map(glossaryNote).join("; "),
      u.source,
      u.state === "missing" ? "" : (u.target ?? ""),
    ]);
  }
  return writeCsv(rows, opts);
}

export interface ParsedImport {
  srcLang: string | null;
  trgLang: string | null;
  units: UnitWrite[];
}

class UnitMarkupError extends Error {}

/** The text of inline content, as this export writes it. */
function textOf(el: XmlElement): string {
  let out = "";
  for (const c of el.children) {
    if (typeof c === "string") {
      out += c;
      continue;
    }
    if (c.ns !== XLIFF_NS) throw new UnitMarkupError();
    switch (c.local) {
      case "cp": {
        const hex = c.attrs.hex ?? "";
        if (!/^[0-9A-Fa-f]{1,6}$/.test(hex) || parseInt(hex, 16) > 0x10ffff) {
          throw new UnitMarkupError();
        }
        out += String.fromCodePoint(parseInt(hex, 16));
        break;
      }
      case "mrk":
      case "pc":
        out += textOf(c);
        break;
      case "sm":
      case "em":
        break;
      default:
        throw new UnitMarkupError();
    }
  }
  return out;
}

function unitsOf(el: XmlElement, out: UnitWrite[]) {
  for (const c of childElements(el, undefined, XLIFF_NS)) {
    if (c.local === "group") unitsOf(c, out);
    if (c.local !== "unit") continue;
    const id = c.attrs.id ?? "";
    try {
      let source = "";
      let target: string | null = null;
      for (const part of childElements(c, undefined, XLIFF_NS)) {
        if (part.local !== "segment" && part.local !== "ignorable") continue;
        const s = childElements(part, "source", XLIFF_NS)[0];
        const t = childElements(part, "target", XLIFF_NS)[0];
        if (!s) throw new XmlError("invalid_xliff");
        source += textOf(s);
        if (t) target = (target ?? "") + textOf(t);
        else if (part.local === "ignorable" && target !== null) target += textOf(s);
      }
      out.push({ id, source, target });
    } catch (err) {
      if (!(err instanceof UnitMarkupError)) throw err;
      out.push({ id, target: null, error: "unsupported_markup" });
    }
  }
}

/** Reads an XLIFF 2.0 document. Throws 400 `invalid_xliff` (or the XML reader's code). */
export function parseXliff(text: string): ParsedImport {
  let root: XmlElement;
  try {
    root = parseXml(text);
  } catch (err) {
    if (err instanceof XmlError) throw new ServiceError("invalid_xliff", 400, { reason: err.code });
    throw err;
  }
  if (root.local !== "xliff" || root.ns !== XLIFF_NS) {
    throw new ServiceError("invalid_xliff", 400, { reason: "not_xliff_2" });
  }
  if (root.attrs.version !== "2.0") {
    throw new ServiceError("unsupported_xliff_version", 400);
  }
  const units: UnitWrite[] = [];
  try {
    for (const file of childElements(root, "file", XLIFF_NS)) unitsOf(file, units);
  } catch (err) {
    if (err instanceof XmlError) throw new ServiceError("invalid_xliff", 400, { reason: err.code });
    throw err;
  }
  return { srcLang: root.attrs.srcLang ?? null, trgLang: root.attrs.trgLang ?? null, units };
}

/** Reads a CSV export. Rows of another target locale fail with `locale_mismatch`. */
export function parseCsvImport(text: string, locale: string): ParsedImport {
  let rows: string[][];
  try {
    rows = parseCsv(text);
  } catch (err) {
    if (err instanceof CsvError) throw new ServiceError("invalid_csv", 400);
    throw err;
  }
  const header = rows[0]?.map((h) => h.trim().toLowerCase()) ?? [];
  const col = (name: string) => header.indexOf(name);
  const [id, trg, source, target] = ["id", "target_locale", "source", "target"].map(col);
  if ([id, trg, source, target].some((i) => i === -1)) {
    throw new ServiceError("invalid_csv", 400, { reason: "missing_columns" });
  }
  const units: UnitWrite[] = [];
  for (const row of rows.slice(1)) {
    if (row.length === 1 && row[0] === "") continue;
    const u: UnitWrite = {
      id: row[id!] ?? "",
      source: row[source!] ?? "",
      target: row[target!] ?? null,
    };
    if ((row[trg!] ?? "") !== locale) u.error = "locale_mismatch";
    units.push(u);
  }
  return { srcLang: null, trgLang: locale, units };
}
