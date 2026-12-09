/**
 * What the `places@1` block's `map` variant and the `map@1` block share: the map they
 * draw, its features, and the frame the map module draws into.
 *
 * The server renders the list; the map is an enhancement over it. The frame, `[data-odeon-map]`,
 * holds everything the module needs as JSON (`MapConfig`): the style's URL, the camera's limit,
 * where the map opens (`mapOpeningView`), the `features` source computed here with `mapFeatureCollection` (the same function every client
 * runs), the uploaded icons' URLs and MapLibre's strings in the page's language. The module loads
 * the style and nothing else. Without script, WebGL or the module, CSS keeps the frame hidden or
 * the runtime removes it, and the list is the page.
 *
 * A row of the list that is on the map carries `data-odeon-map-feature` with the feature's id
 * (`place:<id>` for a place drawn without a feature of its own) and a "Show on map" button the
 * runtime shows once the map is drawn.
 */
import {
  buildMapStyle,
  MAP_ASSETS_VERSION,
  mapFeatureCollection,
  mapMaxBounds,
  mapMediaIcons,
  mapOpeningView,
  siteMapColors,
  type MapFeatureCollection,
} from "@openodeon/map-style";
import {
  customFeedKey,
  msg,
  type CustomItem,
  type EventMapItem,
  type MapFeatureItem,
  type PlaceItem,
  type TagItem,
} from "@openodeon/schema";
import { raw } from "hono/html";
import { dataJson } from "./head.tsx";
import type { MapConfig } from "./map-config.ts";
import { mediaItem, mediaUrl } from "./media.ts";
import type { RenderContext } from "./types.ts";

export const mapMessages = {
  label: msg("site.map.label", "Map"),
  show: msg("site.map.show", "Show on map"),
  zoomIn: msg("site.map.zoomIn", "Zoom in"),
  zoomOut: msg("site.map.zoomOut", "Zoom out"),
  north: msg("site.map.north", "Turn the map to face north"),
  locate: msg("site.map.locate", "Show my position"),
  locateFailed: msg("site.map.locateFailed", "Your position is not available"),
  locateOutside: msg("site.map.locateOutside", "You are not on this map"),
  credits: msg("site.map.credits", "Show the map's credits"),
  popupClose: msg("site.map.popupClose", "Close"),
  gesturesCtrl: msg("site.map.gestures.ctrl", "Hold Ctrl and scroll to zoom the map"),
  gesturesCmd: msg("site.map.gestures.cmd", "Hold ⌘ and scroll to zoom the map"),
  gesturesTouch: msg("site.map.gestures.touch", "Use two fingers to move the map"),
} as const;

/** The media variant an uploaded icon is drawn from: 64 × 64 at pixel ratio 2. */
export const MAP_ICON_VARIANT = "w128-h128-cover.png";

/** The site's own path of the sprite and glyphs, which the server's styles name too. */
const SITE_ASSETS = `/_/assets/map/${MAP_ASSETS_VERSION}/`;
/** The site's own path of a map style, by name. */
const SITE_STYLE = "/_/map/styles/{name}.json";
const SITE_TILES = "/_/map/";

const byPosition = (a: { position: number; id: string }, b: { position: number; id: string }) =>
  a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * The map `mapId` names, or the edition's map (its first public map by `position`). Null when the
 * feed holds none, or not that one.
 */
export function findMap(ctx: RenderContext, mapId?: string): EventMapItem | null {
  const maps = ctx.data.list?.("maps") ?? [];
  if (mapId) return maps.find((m) => m.id === mapId) ?? null;
  return maps.slice().sort(byPosition)[0] ?? null;
}

/** The public features of a map, in draw order. */
export function mapFeatures(ctx: RenderContext, map: EventMapItem | null): MapFeatureItem[] {
  if (!map) return [];
  return (ctx.data.list?.("map-features") ?? []).filter((f) => f.mapId === map.id).sort(byPosition);
}

/** The custom collections a map's features stand for, by feed name: `collection:<key>`. */
export function mapTargetFeeds(features: readonly MapFeatureItem[]): string[] {
  const feeds = new Set<string>();
  for (const f of features) {
    if (f.target && customFeedKey(f.target.entity) !== null) feeds.add(f.target.entity);
  }
  return [...feeds].sort();
}

export interface MapModel {
  map: EventMapItem | null;
  features: MapFeatureItem[];
  collection: MapFeatureCollection;
  /** The id of the feature drawn for an item: `place:<id>`, `collection:<key>:<id>`. */
  featureOf(entity: string, id: string): string | undefined;
}

/**
 * The features of `map` (null: none, places alone) standing for `places` or for custom items, the
 * map's scenery, and each of `places` with coordinates and no feature as a point.
 */
export function mapModel(
  ctx: RenderContext,
  map: EventMapItem | null,
  places: readonly PlaceItem[],
): MapModel {
  const features = mapFeatures(ctx, map);
  const collections: Record<string, CustomItem[]> = {};
  for (const feed of mapTargetFeeds(features)) {
    collections[feed] = ctx.data.query({
      source: "custom",
      collection: customFeedKey(feed)!,
    }) as CustomItem[];
  }
  const collectionSchemas: Record<string, unknown> = {};
  for (const c of ctx.data.list?.("collections") ?? []) {
    collectionSchemas[`collection:${c.key}`] = c.jsonSchema;
  }
  const tags = ctx.data.query({ source: "tags" }) as TagItem[];
  const collection = mapFeatureCollection({
    map,
    features,
    places,
    tags,
    collections,
    collectionSchemas,
  });
  const targets = new Map<string, string>();
  for (const f of collection.features) {
    const p = f.properties;
    if (p.targetEntity && p.targetId) targets.set(`${p.targetEntity}:${p.targetId}`, p.id);
  }
  return {
    map,
    features,
    collection,
    featureOf: (entity, id) => targets.get(`${entity}:${id}`),
  };
}

/** The media variant an overlay is drawn from, as in the server's styles. */
const MAP_OVERLAY_VARIANT = "w2048.webp";

/**
 * The map's tile file as the site's path (`pmtiles:///_/map/<org>/<name>.pmtiles`), from the
 * item's `tilesUrl`; the preview's `rewrite` reads it from the API. Null without one.
 */
function previewTiles(map: EventMapItem | null): string | null {
  if (!map?.tilesUrl) return null;
  const tail = map.tilesUrl.split("/").slice(-2);
  return tail.length === 2 ? `pmtiles://${SITE_TILES}${tail.join("/")}` : null;
}

/** The `[from, to]` prefixes that differ from the site's own paths. */
function rewrites(ctx: RenderContext): [string, string][] {
  const out: [string, string][] = [];
  if (ctx.urls.assets !== "/_/assets/") out.push(["/_/assets/", ctx.urls.assets]);
  if (ctx.urls.media !== "/_/media") out.push(["/_/media/", `${ctx.urls.media}/`]);
  const tiles = ctx.urls.map?.tiles ?? SITE_TILES;
  if (tiles !== SITE_TILES) out.push([SITE_TILES, tiles]);
  return out;
}

/** The JSON the map module reads. */
export function mapConfig(
  ctx: RenderContext,
  model: MapModel,
  variant: MapConfig["variant"],
): MapConfig {
  const { map, collection } = model;
  const t = ctx.t;
  const icons: Record<string, string> = {};
  for (const id of mapMediaIcons(collection)) {
    const url = mediaUrl(ctx, mediaItem(ctx, id), MAP_ICON_VARIANT);
    if (url) icons[id] = url;
  }
  // The editor's preview builds the style here, from its snapshot's (draft) theme.
  const local = !!ctx.urls.map?.local;
  const name = local ? undefined : map?.styles?.web;
  const bounds = mapMaxBounds(map);
  const rewrite = rewrites(ctx);
  const assets = {
    glyphs: `${SITE_ASSETS}glyphs/{fontstack}/{range}.pbf`,
    sprite: `${SITE_ASSETS}sprite/sprite`,
  };
  // Without the server's style: the camera of the map and the feature layers, on the theme's
  // background; in the preview, its streets and plans too, as the server would draw them.
  const fallback = name
    ? null
    : buildMapStyle({
        colors: siteMapColors(ctx.snapshot.theme),
        map: map && !local ? { ...map, basemap: "none", overlays: [] } : map,
        locale: ctx.locale,
        urls: local
          ? {
              ...assets,
              ...(previewTiles(map) ? { tiles: previewTiles(map)! } : {}),
              overlay: (imageId) => mediaUrl(ctx, mediaItem(ctx, imageId), MAP_OVERLAY_VARIANT),
            }
          : assets,
      });
  return {
    variant,
    ...(name ? { style: (ctx.urls.map?.style ?? SITE_STYLE).replaceAll("{name}", name) } : {}),
    ...(fallback ? { fallback } : {}),
    ...(bounds ? { bounds } : {}),
    opening: mapOpeningView(map, collection),
    ...(rewrite.length ? { rewrite } : {}),
    features: collection,
    icons,
    notes: {
      locateFailed: t(mapMessages.locateFailed),
      locateOutside: t(mapMessages.locateOutside),
    },
    locale: {
      "Map.Title": t(mapMessages.label),
      "NavigationControl.ZoomIn": t(mapMessages.zoomIn),
      "NavigationControl.ZoomOut": t(mapMessages.zoomOut),
      "NavigationControl.ResetBearing": t(mapMessages.north),
      "GeolocateControl.FindMyLocation": t(mapMessages.locate),
      "GeolocateControl.LocationNotAvailable": t(mapMessages.locateFailed),
      "AttributionControl.ToggleAttribution": t(mapMessages.credits),
      "Popup.Close": t(mapMessages.popupClose),
      "CooperativeGesturesHandler.WindowsHelpText": t(mapMessages.gesturesCtrl),
      "CooperativeGesturesHandler.MacHelpText": t(mapMessages.gesturesCmd),
      "CooperativeGesturesHandler.MobileHelpText": t(mapMessages.gesturesTouch),
    },
  };
}

/**
 * The frame the map module draws into, above the list. Hidden without script (CSS keys it off the
 * runtime's `js` class); `data-odeon-map-module` names the module to import, absent when the
 * caller passed none.
 */
export function MapFrame({
  ctx,
  model,
  variant,
}: {
  ctx: RenderContext;
  model: MapModel;
  variant: MapConfig["variant"];
}) {
  const module = ctx.assets.map ? `${ctx.urls.assets}${ctx.assets.map}` : undefined;
  return (
    <div
      class={`map-frame map-frame-${variant}`}
      role="region"
      aria-label={ctx.t(mapMessages.label)}
      data-odeon-map=""
      data-odeon-map-module={module}
    >
      <script type="application/json" data-odeon-map-config="">
        {raw(dataJson(mapConfig(ctx, model, variant)))}
      </script>
    </div>
  );
}

/** A row's "Show on map", shown by the runtime once the map is drawn. */
export function ShowOnMap({ ctx, name }: { ctx: RenderContext; name: string }) {
  return (
    <button type="button" class="map-show" data-odeon-map-show="" hidden>
      {ctx.t(mapMessages.show)}
      <span class="visually-hidden">: {name}</span>
    </button>
  );
}

/** The map's frame and its rows' buttons, shared by `places@1` and `map@1`. */
export const mapCss = `
.map-frame{display:none;position:relative;margin-block:0 1.25rem;border-radius:var(--radius);overflow:hidden;background:var(--surface);block-size:clamp(18rem,60vh,32rem)}
.js .map-frame:not([hidden]){display:block}
.map-frame-full{block-size:clamp(22rem,80vh,48rem)}
.map-frame>[data-odeon-runtime]{position:absolute;inset:0}
.map-frame:focus-within{outline:2px solid var(--accent-icon);outline-offset:2px}
.map-frame>.map-note{position:absolute;inset-block:auto .75rem;inset-inline:.75rem auto;max-inline-size:calc(100% - 4.5rem);margin:0;padding-block:.45rem;padding-inline:.75rem;border-radius:var(--radius);background:var(--surface);color:var(--text);font-size:.9rem;box-shadow:0 2px 10px rgb(0 0 0/.25);z-index:3}
.map-frame>.map-note[hidden]{display:none}
.map-show{justify-self:start;margin-block:.3rem 0;padding:0;border:0;background:none;color:var(--accent-text);font:inherit;font-size:.92rem;font-weight:700;cursor:pointer;position:relative;z-index:2}
.map-show:hover{text-decoration:underline}
[data-odeon-map-feature][data-odeon-map-selected]{background:color-mix(in srgb,var(--accent) 10%,transparent)}
`;
