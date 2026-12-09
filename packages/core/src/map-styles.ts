/**
 * The MapLibre styles of maps: built by `@openodeon/map-style`, named by the sha256 of
 * their canonical JSON, stored in `map_styles` and served at `GET /v1/map-styles/<name>`.
 *
 * A `maps` feed item carries `styles: { web, app }`. Both are built when the feed serves the item,
 * from what a style depends on:
 *
 * - the map: camera, `bounds`, `basemap`, `overlays` and `tiles` (a write of the map moves it up
 *   the feed, as any write does; the `map.tiles` job writes `tiles` on every change of state);
 * - the colours of the surface's live theme: the live site version's for `web`, the live app
 *   version's (or the festival pack's default app) for `app`. A publish, rollback or unpublish
 *   that changes them touches every map of the event (`odeon_map_theme_changed`), so the feed
 *   serves the maps again under their new names;
 * - the feed's locale: the basemap's labels are in it. Each locale's `maps` feed names its own
 *   styles; `updatedAt` is the row's, the same in every locale.
 *
 * The feed stores each style it names before it answers, in the same transaction, so a name a
 * client holds is readable on every replica and after a restart. A style is reproducible from its
 * name alone: the stored body is the style, and its canonical JSON hashes to the name.
 *
 * URLs. A style holds no host. The `web` style names site paths, which the website serves on the
 * event's own host and the admin's preview rewrites: `/_/assets/map/<version>/...` for the sprite
 * and glyphs (`MAP_ASSETS_VERSION`), `pmtiles:///_/map/<org>/<tiles>.pmtiles`, and overlays as
 * media variants under `/_/media/`. The `app` style names `odeon://` URLs that an app rewrites by prefix
 * (CONTRACT.md, "The map"): `odeon://map/` (the sprite and glyphs it bundles),
 * `odeon://map-tiles/<org>/<tiles>.pmtiles` and `odeon://media/<org>/<media>/<signature>/<variant>`
 * (files of the offline store, or the API's `/v1/map-tiles/` and `/v1/media-files/`).
 */
import { withOrg, type Db, type Tx } from "@openodeon/db";
import {
  appMapColors,
  buildMapStyle,
  MAP_ASSETS_VERSION,
  mapStyleName,
  siteMapColors,
  type MapColors,
  type MapStyleMap,
  type MapStyleUrls,
} from "@openodeon/map-style";
import { canonicalJson, type MapStyles } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import type { MediaAddress } from "./media/urls.ts";
import { loadAppVersionBody, loadVersionBody } from "./site/store.ts";
import { publicLookup } from "./organizations/suspension.ts";

/** The media variant an overlay is drawn from: 2048 pixels wide at most, in a format the client accepts. */
export const MAP_OVERLAY_VARIANT = "w2048.webp";

/** Where the `web` style's sprite and glyphs are: site paths, served on every site host. */
export const MAP_WEB_ASSETS = `/_/assets/map/${MAP_ASSETS_VERSION}/`;

/** The prefixes of the `app` style's URLs, which an app rewrites (CONTRACT.md, "The map"). */
export const MAP_APP_URL_PREFIXES = {
  /** The sprite and glyphs the app bundles: `sprite/sprite...`, `glyphs/<fontstack>/<range>.pbf`. */
  assets: "odeon://map/",
  /** Tile files: `<org>/<name>.pmtiles`, at `/v1/map-tiles/` on the API. */
  tiles: "odeon://map-tiles/",
  /** Media variants: `<org>/<media>/<signature>/<variant>`, at `/v1/media-files/` on the API. */
  media: "odeon://media/",
} as const;

/** The URL templates of each surface's style, given what the map's files are. */
export function mapStyleUrls(
  surface: "web" | "app",
  at: {
    orgId: string;
    /** The tile file's name, when the map has one (kept while a new one is building). */
    tiles?: string;
    /** An overlay image's path below the media prefix (`<org>/<media>/<signature>`), if any. */
    media: (imageId: string) => string | null;
  },
): MapStyleUrls {
  const variant = (prefix: string) => (imageId: string) => {
    const path = at.media(imageId);
    return path ? `${prefix}${path}/${MAP_OVERLAY_VARIANT}` : null;
  };
  if (surface === "web") {
    return {
      glyphs: `${MAP_WEB_ASSETS}glyphs/{fontstack}/{range}.pbf`,
      sprite: `${MAP_WEB_ASSETS}sprite/sprite`,
      ...(at.tiles
        ? { tiles: `pmtiles:///_/map/${encodeURIComponent(at.orgId)}/${at.tiles}.pmtiles` }
        : {}),
      overlay: variant("/_/media/"),
    };
  }
  const p = MAP_APP_URL_PREFIXES;
  return {
    glyphs: `${p.assets}glyphs/{fontstack}/{range}.pbf`,
    sprite: `${p.assets}sprite/sprite`,
    ...(at.tiles
      ? { tiles: `pmtiles://${p.tiles}${encodeURIComponent(at.orgId)}/${at.tiles}.pmtiles` }
      : {}),
    overlay: variant(p.media),
  };
}

export interface MapStylesContext {
  orgId: string;
  eventId: string;
  /** The feed's locale: the basemap's labels. */
  locale: string;
  /** A media item's public URL. Without it, overlays are not drawn. */
  mediaUrl?: (m: MediaAddress) => string;
}

/** The colours of the live site and of the live app (the default app's before a publish). */
async function liveColors(tx: Tx, eventId: string): Promise<{ web: MapColors; app: MapColors }> {
  const [row] = (
    await tx.execute(sql`
      SELECT s.live_version AS site, a.live_version AS app FROM events e
        LEFT JOIN sites s ON s.event_id = e.id
        LEFT JOIN apps a ON a.event_id = e.id
      WHERE e.id = ${eventId}`)
  ).rows as { site: number | null; app: number | null }[];
  const site = row?.site ? await loadVersionBody(tx, eventId, row.site) : null;
  const app = row?.app ? await loadAppVersionBody(tx, eventId, row.app) : null;
  return { web: siteMapColors(site?.site.theme), app: appMapColors(app?.app.theme) };
}

/** `<org>/<media>/<signature>` of each live overlay image, from its public URL. */
async function overlayPaths(
  tx: Tx,
  items: readonly Record<string, unknown>[],
  ctx: MapStylesContext,
): Promise<Map<string, string>> {
  const ids = new Set<string>();
  for (const item of items) {
    for (const o of (item.overlays as { imageId: string }[] | undefined) ?? []) ids.add(o.imageId);
  }
  const paths = new Map<string, string>();
  if (!ids.size || !ctx.mediaUrl) return paths;
  const rows = (
    await tx.execute(sql`SELECT id, file_id FROM media
      WHERE id = ANY(${`{${[...ids].join(",")}}`}::uuid[]) AND deleted_at IS NULL`)
  ).rows as { id: string; file_id: string }[];
  for (const r of rows) {
    const url = ctx.mediaUrl({ orgId: ctx.orgId, id: r.id, fileId: r.file_id });
    // `…/v1/media-files/<org>/<media>/<signature>`: the three segments after the prefix.
    const path = new URL(url, "http://x").pathname.split("/").slice(-3).join("/");
    paths.set(r.id, path);
  }
  return paths;
}

/**
 * Sets `styles: { web, app }` on each `maps` item, building and storing the styles it names. The
 * items are flattened feed items of one event, in the feed's locale.
 */
export async function addMapStyles(
  tx: Tx,
  items: Record<string, unknown>[],
  ctx: MapStylesContext,
): Promise<void> {
  if (!items.length) return;
  const colors = await liveColors(tx, ctx.eventId);
  const media = await overlayPaths(tx, items, ctx);
  const built = new Map<string, unknown>();
  for (const item of items) {
    const map = item as unknown as MapStyleMap;
    // The file is drawn whenever there is one: a map whose new file is building or failed keeps
    // its previous one.
    const ready = map.tiles?.name;
    const at = {
      orgId: ctx.orgId,
      ...(ready ? { tiles: ready } : {}),
      media: (id: string) => media.get(id) ?? null,
    };
    const styles: MapStyles = {};
    for (const surface of ["web", "app"] as const) {
      const style = buildMapStyle({
        colors: colors[surface],
        map,
        locale: ctx.locale,
        urls: mapStyleUrls(surface, at),
      });
      const name = mapStyleName(style);
      built.set(name, style);
      styles[surface] = name;
    }
    item.styles = styles;
  }
  await storeMapStyles(tx, ctx.orgId, built);
}

/** Stores the styles the store does not hold yet. Two first writers may race; one row is kept. */
async function storeMapStyles(tx: Tx, orgId: string, styles: Map<string, unknown>): Promise<void> {
  const names = [...styles.keys()];
  const held = new Set(
    (
      (
        await tx.execute(
          sql`SELECT name FROM map_styles WHERE name = ANY(${`{${names.join(",")}}`}::text[])`,
        )
      ).rows as { name: string }[]
    ).map((r) => r.name),
  );
  for (const name of names) {
    if (held.has(name)) continue;
    await tx.execute(sql`INSERT INTO map_styles (org_id, name, body)
      VALUES (${orgId}, ${name}, ${canonicalJson(styles.get(name))}::jsonb)
      ON CONFLICT DO NOTHING`);
  }
}

/**
 * A stored style by name, as its canonical JSON: the bytes whose sha256 is the name. Null when no
 * organization holds it.
 */
export async function mapStyleByName(db: Db, name: string): Promise<string | null> {
  if (!/^[0-9a-f]{64}$/.test(name)) return null;
  const [owner] = await publicLookup<{ org_id: string }>(db, sql`odeon_public_map_style(${name})`);
  if (!owner) return null;
  const [row] = await withOrg(
    db,
    owner.org_id,
    async (tx) =>
      (await tx.execute(sql`SELECT body FROM map_styles WHERE name = ${name}`)).rows as {
        body: unknown;
      }[],
  );
  return row ? canonicalJson(row.body) : null;
}
