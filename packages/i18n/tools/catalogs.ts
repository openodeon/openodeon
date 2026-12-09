// `update` rewrites the catalogs, the pseudo-locale and compiled catalogs from the source tree.
// `check` changes nothing and reports what `update` or a translator still has to do.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

import { compileMessageOrThrow } from "@lingui/message-utils/compileMessage";
import { format } from "oxfmt";

import {
  CATALOGS,
  LAUNCH_LOCALES,
  PSEUDO_LOCALES,
  SOURCE_LOCALE,
  catalogForId,
  type CatalogName,
} from "../src/locales.ts";
import { poPath, readPo, writePo, type Catalog } from "./po.ts";
import { pseudoLocalize } from "./pseudo.ts";
import { scan, type Problem, type Reference } from "./scan.ts";

export interface Layout {
  /** Repository root that is scanned. */
  root: string;
  /** `catalogs/<catalog>/<locale>.po` */
  catalogsDir: string;
  /** `<catalog>.json`, compiled for the runtime. */
  generatedDir: string;
}

export function layoutFor(root: string): Layout {
  return {
    root,
    catalogsDir: join(root, "packages/i18n/catalogs"),
    generatedDir: join(root, "packages/i18n/src/generated"),
  };
}

export const repoLayout = (): Layout => layoutFor(resolve(import.meta.dirname, "../../.."));

const ALL_LOCALES = [...LAUNCH_LOCALES, ...PSEUDO_LOCALES];

/**
 * Scan the tree and group references by catalog. Unknown id prefixes become problems. The app
 * catalog's ids are what Android resource names (`R.string.app_schedule_title`) map back to.
 */
async function collect(layout: Layout) {
  const appIds = (await readPo(poPath(layout.catalogsDir, "app", SOURCE_LOCALE))).keys();
  const { references, problems } = scan(layout.root, appIds);
  const byCatalog = new Map<CatalogName, Map<string, Reference>>(
    CATALOGS.map((c) => [c, new Map()]),
  );
  for (const ref of references.values()) {
    const catalog = catalogForId(ref.id);
    if (catalog) byCatalog.get(catalog)!.set(ref.id, ref);
    else
      problems.push({
        kind: "invalid",
        file: ref.origins[0]!,
        text: `"${ref.id}" has no catalog. Ids start with field., enum., block., admin., site. or app.`,
      });
  }
  return { byCatalog, problems };
}

function pseudoCatalog(english: Catalog, file: string, problems: Problem[]): Catalog {
  const result: Catalog = new Map();
  for (const [id, entry] of english) {
    let translation = "";
    try {
      translation = pseudoLocalize(entry.translation);
    } catch (error) {
      problems.push({ kind: "invalid", file, text: `${id}: ${(error as Error).message}` });
    }
    result.set(id, { translation, origins: [] });
  }
  return result;
}

/** Compiled messages for every locale of one catalog, formatted the way oxfmt would. */
async function compiledJson(
  layout: Layout,
  catalog: CatalogName,
  problems: Problem[],
): Promise<string> {
  const compiled: Record<string, Record<string, unknown>> = {};
  for (const locale of ALL_LOCALES) {
    const file = poPath(layout.catalogsDir, catalog, locale);
    const messages: Record<string, unknown> = {};
    for (const [id, entry] of await readPo(file)) {
      if (entry.translation === "") continue;
      try {
        messages[id] = compileMessageOrThrow(entry.translation);
      } catch (error) {
        problems.push({
          kind: "invalid",
          file: relative(layout.root, file),
          text: `${id}: ${(error as Error).message}`,
        });
      }
    }
    compiled[locale] = messages;
  }
  const { code } = await format(`${catalog}.json`, `${JSON.stringify(compiled, null, 2)}\n`);
  return code;
}

export async function update(layout: Layout): Promise<Problem[]> {
  const { byCatalog, problems } = await collect(layout);
  for (const catalog of CATALOGS) {
    const refs = byCatalog.get(catalog)!;
    let english: Catalog = new Map();
    for (const locale of LAUNCH_LOCALES) {
      const file = poPath(layout.catalogsDir, catalog, locale);
      const existing = await readPo(file);
      const next: Catalog = new Map();
      for (const ref of refs.values()) {
        const kept = existing.get(ref.id)?.translation ?? "";
        const source = locale === SOURCE_LOCALE;
        // Where an id is used is written in the English catalog alone: a reference that moves
        // changes one file of the catalog, not every locale's.
        next.set(ref.id, {
          translation: source ? (ref.message ?? kept) : kept,
          origins: source ? ref.origins : [],
        });
      }
      await writePo(file, locale, next);
      if (locale === SOURCE_LOCALE) english = next;
    }
    for (const locale of PSEUDO_LOCALES) {
      const file = poPath(layout.catalogsDir, catalog, locale);
      await writePo(file, locale, pseudoCatalog(english, relative(layout.root, file), problems));
    }
    const json = await compiledJson(layout, catalog, problems);
    const out = join(layout.generatedDir, `${catalog}.json`);
    if (!existsSync(out) || readFileSync(out, "utf8") !== json) {
      mkdirSync(layout.generatedDir, { recursive: true });
      writeFileSync(out, json);
    }
  }
  return problems;
}

export async function check(layout: Layout): Promise<Problem[]> {
  const { byCatalog, problems } = await collect(layout);
  for (const catalog of CATALOGS) {
    const refs = byCatalog.get(catalog)!;
    for (const locale of LAUNCH_LOCALES) {
      const abs = poPath(layout.catalogsDir, catalog, locale);
      const file = relative(layout.root, abs);
      const entries = await readPo(abs);
      for (const ref of refs.values()) {
        const translation = entries.get(ref.id)?.translation ?? "";
        if (!entries.has(ref.id)) {
          problems.push({
            kind: "missing",
            file,
            text: `"${ref.id}" is not in the catalog (used in ${ref.origins[0]})`,
          });
        } else if (translation === "") {
          problems.push({ kind: "missing", file, text: `"${ref.id}" has no ${locale} text` });
        } else if (
          locale === SOURCE_LOCALE &&
          ref.message !== undefined &&
          ref.message !== translation
        ) {
          problems.push({
            kind: "outdated",
            file,
            text: `"${ref.id}" English text differs from ${ref.origins[0]}`,
          });
        }
      }
      for (const id of entries.keys()) {
        if (!refs.has(id))
          problems.push({ kind: "unused", file, text: `"${id}" is not referenced anywhere` });
      }
    }

    const english = await readPo(poPath(layout.catalogsDir, catalog, SOURCE_LOCALE));
    for (const locale of PSEUDO_LOCALES) {
      const abs = poPath(layout.catalogsDir, catalog, locale);
      const file = relative(layout.root, abs);
      const expected = pseudoCatalog(english, file, problems);
      const actual = await readPo(abs);
      const same =
        expected.size === actual.size &&
        [...expected].every(([id, entry]) => actual.get(id)?.translation === entry.translation);
      if (!same)
        problems.push({
          kind: "outdated",
          file,
          text: "pseudo-locale is out of date with the English catalog",
        });
    }

    const out = join(layout.generatedDir, `${catalog}.json`);
    const json = await compiledJson(layout, catalog, problems);
    if (!existsSync(out) || readFileSync(out, "utf8") !== json) {
      problems.push({
        kind: "outdated",
        file: relative(layout.root, out),
        text: "compiled catalog is out of date with the PO files",
      });
    }
  }
  return problems;
}
