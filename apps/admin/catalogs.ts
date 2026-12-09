import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

/**
 * The admin catalog, one module per locale, so the bundle carries English and loads the admin
 * language on demand instead of all nine locales (each app loads its own locales).
 * Reads the compiled catalog `pnpm --filter @openodeon/i18n run update` writes.
 *
 * - `virtual:odeon-admin-catalog/<locale>`: that locale's compiled messages.
 * - `virtual:odeon-admin-catalogs`: `{ <locale>: () => import(...) }` for every locale.
 */
const FILE = fileURLToPath(
  new URL("../../packages/i18n/src/generated/admin.json", import.meta.url),
);
const ONE = "virtual:odeon-admin-catalog/";
const ALL = "virtual:odeon-admin-catalogs";

export function adminCatalogs(): Plugin {
  const read = () => JSON.parse(readFileSync(FILE, "utf8")) as Record<string, unknown>;
  return {
    name: "odeon-admin-catalogs",
    resolveId(id) {
      if (id === ALL || id.startsWith(ONE)) return `\0${id}`;
      return undefined;
    },
    load(id) {
      if (!id.startsWith("\0virtual:odeon-admin-catalog")) return undefined;
      this.addWatchFile(FILE);
      const catalogs = read();
      if (id === `\0${ALL}`) {
        const entries = Object.keys(catalogs).map(
          (l) => `${JSON.stringify(l)}: () => import(${JSON.stringify(ONE + l)})`,
        );
        return `export default {${entries.join(",")}};`;
      }
      const locale = id.slice(`\0${ONE}`.length);
      return `export default ${JSON.stringify(catalogs[locale] ?? {})};`;
    },
  };
}

const APP_FILE = fileURLToPath(
  new URL("../../packages/i18n/src/generated/app.json", import.meta.url),
);
const APP_ONE = "virtual:odeon-app-catalog/";
const APP_ALL = "virtual:odeon-app-catalogs";

/**
 * The apps' catalog, one module per locale, for the phone preview, which draws the app's screens
 * with the app's own words: `virtual:odeon-app-catalogs` is `{ <locale>: () => import(...) }`,
 * so the engine loads the locales a preview shows.
 */
export function appCatalogs(): Plugin {
  const read = () => JSON.parse(readFileSync(APP_FILE, "utf8")) as Record<string, unknown>;
  return {
    name: "odeon-app-catalogs",
    resolveId(id) {
      if (id === APP_ALL || id.startsWith(APP_ONE)) return `\0${id}`;
      return undefined;
    },
    load(id) {
      if (!id.startsWith("\0virtual:odeon-app-catalog")) return undefined;
      this.addWatchFile(APP_FILE);
      const catalogs = read();
      if (id === `\0${APP_ALL}`) {
        const entries = Object.keys(catalogs).map(
          (l) => `${JSON.stringify(l)}: () => import(${JSON.stringify(APP_ONE + l)})`,
        );
        return `export default {${entries.join(",")}};`;
      }
      const locale = id.slice(`\0${APP_ONE}`.length);
      return `export default ${JSON.stringify(catalogs[locale] ?? {})};`;
    },
  };
}
