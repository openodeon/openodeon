/**
 * The site's strings in the preview: the compiled `site` catalog, one module per locale
 * (`virtual:odeon-site-catalogs`, see site-assets.ts), with the event's overrides, through the same
 * translator the server and the site use. `catalogStrings` does the same for any compiled catalog
 * (the apps', app-strings.ts).
 */
import type { Messages } from "@lingui/core";
import { localeChain } from "@openodeon/i18n";
import { createTranslator, type Translator } from "@openodeon/i18n/translator";
import loaders from "virtual:odeon-site-catalogs";

/** The loading of a compiled catalog's modules (`loaders`, one per locale) and its translators. */
export function catalogStrings(loaders: Record<string, () => Promise<{ default: Messages }>>) {
  const loaded: Record<string, Messages> = {};
  const cache = new Map<string, Translator>();
  return {
    /** Loads the catalogs a locale's chain reads (`fr-CA`, `fr`, `en`). */
    async load(locales: readonly string[]): Promise<void> {
      const tags = new Set(locales.flatMap((l) => localeChain(l)));
      await Promise.all(
        [...tags].map(async (tag) => {
          const load = loaders[tag];
          if (load && !loaded[tag]) loaded[tag] = (await load()).default;
        }),
      );
    },
    /** A translator for `locale` with `overrides`, kept while the two stay the same. */
    translator(locale: string, overrides: Record<string, string> = {}): Translator {
      const key = `${locale}\n${JSON.stringify(overrides)}`;
      let t = cache.get(key);
      if (!t) {
        if (cache.size > 20) cache.clear();
        t = createTranslator(loaded, locale, overrides);
        cache.set(key, t);
      }
      return t;
    },
  };
}

const site = catalogStrings(loaders);

/** Loads the catalogs a locale's chain reads (`fr-CA`, `fr`, `en`). */
export const loadSiteCatalogs = site.load;

/** A translator for `locale` with `overrides`, kept while the two stay the same. */
export const siteTranslator = site.translator;
