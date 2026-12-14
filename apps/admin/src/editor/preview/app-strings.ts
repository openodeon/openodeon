/**
 * The apps' strings in the phone preview: the compiled `app` catalog, one module per locale
 * (`virtual:odeon-app-catalogs`, catalogs.ts), with the event's overrides, as a phone in that
 * language shows them. The screen's blocks are drawn with them, and so are the bars the phone
 * draws itself (`APP_TEXT`).
 */
import { msg } from "@openodeon/i18n";
import loaders from "virtual:odeon-app-catalogs";
import { catalogStrings } from "./translator.ts";

/** What the phone's own bars and More list say. */
export const APP_TEXT = {
  more: msg("app.tab.more", "More"),
  back: msg("app.back", "Back"),
  search: msg("app.search", "Search"),
  settings: msg("app.settings", "Settings"),
  favorites: msg("app.favorites.title", "My schedule"),
  tickets: msg("app.tickets.title", "My tickets"),
};

const app = catalogStrings(loaders);

/** Loads the catalogs a locale's chain reads (`fr-CA`, `fr`, `en`). */
export const loadAppCatalogs = app.load;

/** A translator of the apps' strings for `locale`, with the event's overrides for that locale. */
export const appTranslator = app.translator;
