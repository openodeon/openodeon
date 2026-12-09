/** The three interface catalogs. Each is a set of PO files in `catalogs/<name>/`. */
export const CATALOGS = ["admin", "site", "app"] as const;
export type CatalogName = (typeof CATALOGS)[number];

/** English is the source locale: its PO files hold the source text. */
export const SOURCE_LOCALE = "en";

/** Launch locales (plan decision 14). Every key needs a translation in each of them. */
export const LAUNCH_LOCALES = ["en", "fr", "es", "de", "it", "nl", "pt"] as const;

/** Generated from the English catalog by `pnpm --filter @openodeon/i18n run update`. Never edited by hand. */
export const PSEUDO_LOCALES = ["en-XA"] as const;

/** Message id prefix to catalog. Schema strings (`field.*`, `enum.*`, `block.*`) are shown in the admin. */
const PREFIXES: Record<string, CatalogName> = {
  field: "admin",
  enum: "admin",
  block: "admin",
  admin: "admin",
  site: "site",
  app: "app",
};

/** The catalog a message id belongs to, or undefined for an unknown prefix. */
export function catalogForId(id: string): CatalogName | undefined {
  const prefix = id.split(".", 1)[0] ?? "";
  return Object.hasOwn(PREFIXES, prefix) ? PREFIXES[prefix] : undefined;
}

/**
 * Locales to look a message up in, most specific first, ending with the source locale.
 * `fr-CA` gives `fr-CA`, `fr`, `en`.
 */
export function localeChain(locale: string): string[] {
  const chain: string[] = [];
  const parts = locale.split("-");
  for (let i = parts.length; i > 0; i--) chain.push(parts.slice(0, i).join("-"));
  if (!chain.includes(SOURCE_LOCALE)) chain.push(SOURCE_LOCALE);
  return chain;
}
