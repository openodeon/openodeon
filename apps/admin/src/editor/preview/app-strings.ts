/**
 * The apps' strings in the phone preview: the compiled `app` catalog, one module per locale
 * (`virtual:odeon-app-catalogs`, catalogs.ts), with the event's overrides, as a phone in that
 * language shows them. The screen's blocks are drawn with them, and so are the bars the phone
 * draws itself (`APP_TEXT`).
 */
import type { Messages } from "@lingui/core";
import { localeChain, msg } from "@openodeon/i18n";
import { createTranslator, type Translator } from "@openodeon/i18n/translator";
import loaders from "virtual:odeon-app-catalogs";

/** What the phone's own bars and More list say. */
export const APP_TEXT = {
  more: msg("app.tab.more", "More"),
  back: msg("app.back", "Back"),
  search: msg("app.search", "Search"),
  settings: msg("app.settings", "Settings"),
  favorites: msg("app.favorites.title", "My schedule"),
  tickets: msg("app.tickets.title", "My tickets"),
};

const loaded: Record<string, Messages> = {};

/** Loads the catalogs a locale's chain reads (`fr-CA`, `fr`, `en`). */
export async function loadAppCatalogs(locales: readonly string[]): Promise<void> {
  const tags = new Set(locales.flatMap((l) => localeChain(l)));
  await Promise.all(
    [...tags].map(async (tag) => {
      const load = loaders[tag];
      if (load && !loaded[tag]) loaded[tag] = (await load()).default;
    }),
  );
}

const cache = new Map<string, Translator>();

/** A translator of the apps' strings for `locale`, with the event's overrides for that locale. */
export function appTranslator(locale: string, overrides: Record<string, string> = {}): Translator {
  const key = `${locale}\n${JSON.stringify(overrides)}`;
  let t = cache.get(key);
  if (!t) {
    if (cache.size > 20) cache.clear();
    t = createTranslator(loaded, locale, overrides);
    cache.set(key, t);
  }
  return t;
}
