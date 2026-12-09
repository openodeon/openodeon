import { appendFileSync, cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { LAUNCH_LOCALES, SOURCE_LOCALE } from "../src/locales.ts";
import { layoutFor, update, type Layout } from "../tools/catalogs.ts";
import { poPath, readPo, writePo } from "../tools/po.ts";

/** A copy of the fixture repo with catalogs extracted and every launch locale filled in. */
export async function cleanFixture(): Promise<Layout> {
  const root = mkdtempSync(join(tmpdir(), "odeon-i18n-"));
  cpSync(join(import.meta.dirname, "__fixtures__/repo"), root, { recursive: true });
  const layout = layoutFor(root);
  await update(layout);
  await fillTranslations(layout);
  return layout;
}

/**
 * Gives every empty entry of every launch locale a text, then updates the pseudo-locale and
 * compiled catalogs, as a translator and `update` would after new ids were extracted.
 */
export async function fillTranslations(layout: Layout): Promise<void> {
  for (const catalog of ["admin", "site", "app"]) {
    for (const locale of LAUNCH_LOCALES) {
      const file = poPath(layout.catalogsDir, catalog, locale);
      const entries = await readPo(file);
      const english = await readPo(poPath(layout.catalogsDir, catalog, SOURCE_LOCALE));
      for (const [id, entry] of entries) {
        if (entry.translation) continue;
        entry.translation =
          locale === SOURCE_LOCALE
            ? `English for ${id}`
            : `${locale}: ${english.get(id)!.translation}`;
      }
      await writePo(file, locale, entries);
    }
  }
  await update(layout);
}

export const read = (layout: Layout, path: string) => readFileSync(join(layout.root, path), "utf8");
export const write = (layout: Layout, path: string, text: string) =>
  writeFileSync(join(layout.root, path), text);
export const append = (layout: Layout, path: string, text: string) =>
  appendFileSync(join(layout.root, path), text);
