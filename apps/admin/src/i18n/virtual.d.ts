declare module "virtual:odeon-admin-catalog/en" {
  import type { Messages } from "@lingui/core";
  const messages: Messages;
  export default messages;
}

declare module "virtual:odeon-admin-catalogs" {
  import type { Messages } from "@lingui/core";
  const loaders: Record<string, () => Promise<{ default: Messages }>>;
  export default loaders;
}

declare module "virtual:odeon-site-assets" {
  /** The renderer's client build, copied to `assets/site/` (site-assets.ts). */
  const assets: {
    /** The URL prefix of the files: `/admin/assets/site/`. */
    base: string;
    js: string;
    preview: string;
    css: string;
    fonts: Record<string, string>;
    /** The map module, its worker and its stylesheet beside it. */
    map: string;
  };
  export default assets;
}

declare module "virtual:odeon-map-assets" {
  /** The map's sprite and glyphs, copied to `assets/map-<hash>/` (map-assets.ts). */
  const assets: {
    /** Glyph ranges, with `{fontstack}` and `{range}`. */
    glyphs: string;
    /** The sprite, without `.json`, `.png` and `@2x`. */
    sprite: string;
  };
  export default assets;
}

declare module "virtual:odeon-site-catalogs" {
  import type { Messages } from "@lingui/core";
  const loaders: Record<string, () => Promise<{ default: Messages }>>;
  export default loaders;
}

declare module "virtual:odeon-app-catalogs" {
  import type { Messages } from "@lingui/core";
  /** The apps' catalog, a module per locale (catalogs.ts). */
  const loaders: Record<string, () => Promise<{ default: Messages }>>;
  export default loaders;
}
