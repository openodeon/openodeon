// Reads and writes catalog PO files through Lingui's PO formatter. Ids are explicit, so with
// `explicitIdAsDefault` each entry is `msgid "<id>"` and `msgstr "<ICU message>"`, with no flag comment.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { formatter } from "@lingui/format-po";

import { SOURCE_LOCALE } from "../src/locales.ts";

const po = formatter({ explicitIdAsDefault: true, origins: true, lineNumbers: false });

export interface Entry {
  /** ICU MessageFormat text, empty when untranslated. */
  translation: string;
  /** Files that reference the id, relative to the repo root. */
  origins: string[];
}

export type Catalog = Map<string, Entry>;

export function poPath(catalogsDir: string, catalog: string, locale: string): string {
  return join(catalogsDir, catalog, `${locale}.po`);
}

export async function readPo(file: string): Promise<Catalog> {
  const result: Catalog = new Map();
  if (!existsSync(file)) return result;
  const parsed = await po.parse(readFileSync(file, "utf8"), {
    locale: undefined,
    sourceLocale: SOURCE_LOCALE,
    filename: file,
  });
  for (const [id, message] of Object.entries(parsed)) {
    if (message.obsolete) continue;
    result.set(id, {
      translation: message.translation ?? "",
      origins: (message.origin ?? []).map(([path]) => path),
    });
  }
  return result;
}

export async function writePo(file: string, locale: string, catalog: Catalog): Promise<void> {
  const ids = [...catalog.keys()].sort();
  const lingui = Object.fromEntries(
    ids.map((id) => {
      const entry = catalog.get(id)!;
      return [
        id,
        {
          translation: entry.translation,
          origin: entry.origins.map((path): [string] => [path]),
        },
      ];
    }),
  );
  const existing = existsSync(file) ? readFileSync(file, "utf8") : undefined;
  const text = await po.serialize(lingui, {
    locale,
    sourceLocale: SOURCE_LOCALE,
    filename: file,
    existing,
  });
  if (text === existing) return;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}
