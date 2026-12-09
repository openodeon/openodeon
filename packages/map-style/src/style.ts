/**
 * The MapLibre style of a map on a surface: its camera, the basemap, the overlays and the
 * feature layers, from the surface's colours. The same input gives the same canonical JSON, named
 * by `mapStyleName`.
 *
 * The style holds no host and no path of its own: the caller gives every URL (`MapStyleUrls`),
 * since the website, the admin and the apps load files from different places.
 */
import type {
  ExpressionSpecification,
  LayerSpecification,
  SourceSpecification,
  StyleSpecification,
  SymbolLayerSpecification,
} from "@maplibre/maplibre-gl-style-spec";
import {
  contentName,
  MAP_OVERLAY_OPACITY_DEFAULT,
  type EventMapItem,
  type MapFeatureSize,
} from "@openodeon/schema";
import { BASEMAP_SOURCE, basemapLayers } from "./basemap.ts";
import type { MapColors } from "./colors.ts";
import { MAP_FONTSTACK } from "./glyphs.ts";
import { inLayer, MAP_FEATURE_LAYER_IDS, mapSelectionFilters, shown } from "./selection.ts";
import { SPRITE_BADGE_SIZE } from "./sprite.ts";

export { MAP_FEATURE_LAYER_IDS, mapSelectionFilters };

/** The GeoJSON source the client fills with `mapFeatureCollection`. */
export const FEATURES_SOURCE = "features";

/** What a basemap's tiles are drawn with when the tile file names no attribution. */
export const MAP_ATTRIBUTION_DEFAULT = "© OpenStreetMap contributors";

/** The diameter of an icon's badge on screen, in pixels, whatever the zoom. */
export const MAP_ICON_SIZES: Record<MapFeatureSize, number> = { s: 20, m: 26, l: 34 };
/** A label's size, in pixels, by its icon's size. */
export const MAP_LABEL_SIZES: Record<MapFeatureSize, number> = { s: 12, m: 13, l: 14 };
/** How much larger the selected feature's icon is drawn. */
export const MAP_SELECTED_SCALE = 1.3;

export interface MapStyleUrls {
  /** Glyph ranges, with `{fontstack}` and `{range}`. */
  glyphs: string;
  /** The built-in sprite, without the `.json`/`.png` and `@2x` MapLibre adds. */
  sprite: string;
  /**
   * The basemap's tiles: `pmtiles://<url of the archive>`, or a `{z}/{x}/{y}` template. Absent,
   * no streets are drawn, whatever the map's `basemap`.
   */
  tiles?: string;
  /**
   * An overlay's image: a template with `{imageId}`, or a function of the image's id that gives
   * its URL, or null for an image that cannot be drawn (the overlay is left out). Absent, overlays
   * are not drawn.
   */
  overlay?: string | ((imageId: string) => string | null);
}

export type MapStyleMap = Pick<
  EventMapItem,
  "bounds" | "center" | "zoom" | "bearing" | "pitch" | "basemap" | "overlays" | "tiles"
>;

export interface MapStyleInput {
  colors: MapColors;
  /** The map; absent or null for places drawn without one (the theme's background alone). */
  map?: MapStyleMap | null;
  /** The locale basemap labels are in, a BCP 47 tag; the local name where the tiles have none. */
  locale: string;
  urls: MapStyleUrls;
}

type SymbolLayout = NonNullable<SymbolLayerSpecification["layout"]>;

/** By `size`: `s`, `m`, `l`, the default for anything else. */
const bySize = (values: Record<MapFeatureSize, number>): ExpressionSpecification => [
  "match",
  ["get", "size"],
  "s",
  values.s,
  "l",
  values.l,
  values.m,
];

const round3 = (n: number) => Math.round(n * 1000) / 1000;
const iconScale = (k: number) =>
  bySize({
    s: round3((MAP_ICON_SIZES.s / SPRITE_BADGE_SIZE) * k),
    m: round3((MAP_ICON_SIZES.m / SPRITE_BADGE_SIZE) * k),
    l: round3((MAP_ICON_SIZES.l / SPRITE_BADGE_SIZE) * k),
  });
/** Ems from the icon's centre to the top of its label: the badge's radius and 2 px. */
const labelOffset = (k: number) =>
  bySize({
    s: round3(((MAP_ICON_SIZES.s * k) / 2 + 2) / MAP_LABEL_SIZES.s),
    m: round3(((MAP_ICON_SIZES.m * k) / 2 + 2) / MAP_LABEL_SIZES.m),
    l: round3(((MAP_ICON_SIZES.l * k) / 2 + 2) / MAP_LABEL_SIZES.l),
  });

function featureLayers(c: MapColors): LayerSpecification[] {
  const color: ExpressionSpecification = ["coalesce", ["get", "color"], c.primary];
  const onColor: ExpressionSpecification = ["coalesce", ["get", "onColor"], c.onPrimary];
  const position: ExpressionSpecification = ["get", "position"];
  const src = { source: FEATURES_SOURCE } as const;
  const filters = mapSelectionFilters(null);
  const ids = MAP_FEATURE_LAYER_IDS;
  const pathWidth = (extra: number): ExpressionSpecification => [
    "interpolate",
    ["exponential", 1.5],
    ["zoom"],
    14,
    2 + extra,
    20,
    8 + extra,
  ];
  const label = (k: number): SymbolLayout => ({
    "text-field": ["coalesce", ["get", "label"], ""],
    "text-font": [MAP_FONTSTACK],
    "text-size": bySize(MAP_LABEL_SIZES),
    "text-max-width": 8,
    "text-anchor": ["case", ["has", "icon"], "top", "center"],
    "text-radial-offset": ["case", ["has", "icon"], labelOffset(k), 0],
  });
  const textPaint = {
    "text-color": c.text,
    "text-halo-color": c.background,
    "text-halo-width": 1.5,
  } as const;
  const icons = (k: number): SymbolLayout => ({
    "icon-image": ["coalesce", ["get", "icon"], ""],
    "icon-size": iconScale(k),
    ...label(k),
  });
  return [
    {
      id: ids.areas,
      type: "fill",
      ...src,
      filter: shown(inLayer("areas")),
      layout: { "fill-sort-key": position },
      paint: { "fill-color": color, "fill-opacity": ["get", "opacity"] },
    },
    {
      id: ids.areaOutlines,
      type: "line",
      ...src,
      filter: shown(inLayer("areas")),
      layout: { "line-sort-key": position, "line-join": "round" },
      paint: {
        "line-color": color,
        "line-width": 1.5,
        "line-opacity": ["min", 1, ["+", ["get", "opacity"], 0.3]],
      },
    },
    {
      id: ids.raisedAreas,
      type: "fill-extrusion",
      ...src,
      filter: shown(inLayer("raisedAreas")),
      paint: {
        // A raised area's opacity cannot vary by feature (`fill-extrusion-opacity` is one value
        // for the layer), so its colour is mixed with the land instead.
        "fill-extrusion-color": [
          "interpolate",
          ["linear"],
          ["get", "opacity"],
          0,
          c.background,
          1,
          color,
        ],
        "fill-extrusion-height": ["get", "height"],
        "fill-extrusion-base": ["get", "base"],
      },
    },
    {
      id: ids.selectedArea,
      type: "line",
      ...src,
      filter: filters[ids.selectedArea]!,
      layout: { "line-join": "round" },
      paint: { "line-color": c.text, "line-width": 3 },
    },
    {
      id: ids.selectedPath,
      type: "line",
      ...src,
      filter: filters[ids.selectedPath]!,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": c.text, "line-width": pathWidth(4) },
    },
    {
      id: ids.paths,
      type: "line",
      ...src,
      filter: shown(inLayer("paths")),
      layout: { "line-sort-key": position, "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": color,
        "line-opacity": ["get", "opacity"],
        "line-width": pathWidth(0),
      },
    },
    {
      id: ids.pathLabels,
      type: "symbol",
      ...src,
      filter: shown(inLayer("paths"), ["has", "label"]),
      layout: {
        "symbol-placement": "line",
        "symbol-sort-key": position,
        "text-field": ["get", "label"],
        "text-font": [MAP_FONTSTACK],
        "text-size": 12,
      },
      paint: textPaint,
    },
    {
      id: ids.icons,
      type: "symbol",
      ...src,
      filter: filters[ids.icons]!,
      layout: { ...icons(1), "symbol-sort-key": position, "text-optional": true },
      paint: {
        "icon-color": color,
        "icon-halo-color": onColor,
        "icon-halo-width": 1.5,
        ...textPaint,
      },
    },
    {
      id: ids.mediaIcons,
      type: "symbol",
      ...src,
      filter: filters[ids.mediaIcons]!,
      layout: { ...icons(1), "symbol-sort-key": position, "text-optional": true },
      paint: textPaint,
    },
    {
      id: ids.selectedIcon,
      type: "symbol",
      ...src,
      filter: filters[ids.selectedIcon]!,
      layout: {
        ...icons(MAP_SELECTED_SCALE),
        "icon-allow-overlap": true,
        "text-allow-overlap": true,
      },
      paint: {
        "icon-color": color,
        "icon-halo-color": onColor,
        "icon-halo-width": 2,
        ...textPaint,
      },
    },
  ];
}

/** `{ west, south, east, north }` as MapLibre's `maxBounds`; null without bounds. */
export function mapMaxBounds(
  map: Pick<EventMapItem, "bounds"> | null | undefined,
): [[number, number], [number, number]] | null {
  const b = map?.bounds;
  return b
    ? [
        [b.west, b.south],
        [b.east, b.north],
      ]
    : null;
}

export function buildMapStyle(input: MapStyleInput): StyleSpecification {
  const { colors: c, map, urls } = input;
  const sources: Record<string, SourceSpecification> = {};
  const layers: LayerSpecification[] = [
    { id: "background", type: "background", paint: { "background-color": c.background } },
  ];

  if (map?.basemap === "streets" && urls.tiles) {
    const attribution = map.tiles?.attribution || MAP_ATTRIBUTION_DEFAULT;
    sources[BASEMAP_SOURCE] = urls.tiles.startsWith("pmtiles://")
      ? { type: "vector", url: urls.tiles, attribution }
      : { type: "vector", tiles: [urls.tiles], minzoom: 0, maxzoom: 15, attribution };
    layers.push(...basemapLayers(c, input.locale));
  }

  const overlay = urls.overlay;
  if (overlay) {
    for (const o of map?.overlays ?? []) {
      const id = `overlay-${o.id}`;
      const [tl, tr, br, bl] = o.corners as [number, number][];
      const url =
        typeof overlay === "string"
          ? overlay.replaceAll("{imageId}", o.imageId)
          : overlay(o.imageId);
      if (!url) continue;
      sources[id] = {
        type: "image",
        url,
        coordinates: [tl!, tr!, br!, bl!],
      };
      layers.push({
        id,
        type: "raster",
        source: id,
        paint: {
          "raster-opacity": o.opacity ?? MAP_OVERLAY_OPACITY_DEFAULT,
          "raster-fade-duration": 0,
        },
      });
    }
  }

  sources[FEATURES_SOURCE] = { type: "geojson", data: { type: "FeatureCollection", features: [] } };
  layers.push(...featureLayers(c));

  const center: [number, number] | undefined = map?.center
    ? [map.center.longitude, map.center.latitude]
    : map?.bounds
      ? [(map.bounds.west + map.bounds.east) / 2, (map.bounds.south + map.bounds.north) / 2]
      : undefined;

  return {
    version: 8,
    ...(center ? { center } : {}),
    ...(map?.zoom !== undefined ? { zoom: map.zoom } : {}),
    ...(map?.bearing !== undefined ? { bearing: map.bearing } : {}),
    ...(map?.pitch !== undefined ? { pitch: map.pitch } : {}),
    glyphs: urls.glyphs,
    sprite: urls.sprite,
    sources,
    layers,
  };
}

/** A style's name: the sha256 of its canonical JSON, as `GET /v1/map-styles/<name>` serves it. */
export function mapStyleName(style: StyleSpecification): string {
  return contentName(style);
}
