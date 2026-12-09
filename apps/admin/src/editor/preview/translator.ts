/**
 * The site's strings in the preview: the compiled `site` catalog, one module per locale
 * (`virtual:odeon-site-catalogs`, see site-assets.ts), with the event's overrides, through the same
 * translator the server and the site use.
 */
import type { Messages } from "@lingui/core";
import { localeChain } from "@openodeon/i18n";
import { createTranslator, type Translator } from "@openodeon/i18n/translator";
import loaders from "virtual:odeon-site-catalogs";

const loaded: Record<string, Messages> = {};

/** Loads the catalogs a locale's chain reads (`fr-CA`, `fr`, `en`). */
export async function loadSiteCatalogs(locales: readonly string[]): Promise<void> {
  const tags = new Set(locales.flatMap((l) => localeChain(l)));
  await Promise.all(
    [...tags].map(async (tag) => {
      const load = loaders[tag];
      if (load && !loaded[tag]) loaded[tag] = (await load()).default;
    }),
  );
}

const cache = new Map<string, Translator>();

/** A translator for `locale` with `overrides`, kept while the two stay the same. */
export function siteTranslator(locale: string, overrides: Record<string, string> = {}): Translator {
  const key = `${locale}\n${JSON.stringify(overrides)}`;
  let t = cache.get(key);
  if (!t) {
    if (cache.size > 20) cache.clear();
    t = createTranslator(loaded, locale, overrides);
    cache.set(key, t);
  }
  return t;
}
