/**
 * The basemap: layers over a vector source in the Protomaps basemap schema (v4: `water`,
 * `landuse`, `buildings`, `roads`, `places` and the others), drawn quiet so the organizer's features
 * carry the colour. Land is the theme's background; water, green, buildings and roads are the
 * background moved a little towards a hue or towards the text colour, so the basemap reads on a
 * light and on a dark theme alike. No points of interest are drawn: what a visitor looks for is a
 * feature.
 */
import type { ExpressionSpecification, LayerSpecification } from "@maplibre/maplibre-gl-style-spec";
import { isDark, mix, type MapColors } from "./colors.ts";
import { MAP_FONTSTACK } from "./glyphs.ts";

/** The vector source's id in the style. */
export const BASEMAP_SOURCE = "basemap";

/** The hues water and green lean towards; how far depends on the background. */
const WATER = "#3d8fd1";
const GREEN = "#4caf50";

/** Every colour of the basemap, derived from a palette. */
export function basemapPalette(c: MapColors) {
  const dark = isDark(c.background);
  return {
    land: c.background,
    water: mix(c.background, WATER, dark ? 0.24 : 0.2),
    green: mix(c.background, GREEN, 0.12),
    building: mix(c.background, c.text, dark ? 0.1 : 0.07),
    path: mix(c.background, c.text, dark ? 0.16 : 0.13),
    road: mix(c.background, c.text, dark ? 0.18 : 0.14),
    roadMajor: mix(c.background, c.text, dark ? 0.26 : 0.2),
    rail: mix(c.background, c.text, dark ? 0.22 : 0.18),
    label: mix(c.background, c.muted, 0.8),
    waterLabel: mix(mix(c.background, WATER, 0.6), c.text, 0.25),
  };
}

/**
 * The tags of a locale, most specific first, each a `name:<tag>` field of the tiles: `fr-CA`,
 * then `fr`. A singleton subtag (`-u-`, `-x-`) ends it with what follows.
 */
export function localeTags(locale: string): string[] {
  const parts: string[] = [];
  for (const p of locale.split("-")) {
    if (p.length === 1) break;
    parts.push(p);
  }
  return parts.map((_, i) => parts.slice(0, parts.length - i).join("-"));
}

/** A label in the locale, then the local name. */
export function nameField(locale: string): ExpressionSpecification {
  return [
    "coalesce",
    ...localeTags(locale).map((t): ExpressionSpecification => ["get", `name:${t}`]),
    ["get", "name"],
  ];
}

const kindIn = (...kinds: string[]): ExpressionSpecification => [
  "match",
  ["get", "kind"],
  kinds,
  true,
  false,
];
const notTunnel: ExpressionSpecification = ["!", ["has", "is_tunnel"]];
const widths = (...stops: number[]): ExpressionSpecification => [
  "interpolate",
  ["exponential", 1.6],
  ["zoom"],
  ...stops,
];

export function basemapLayers(c: MapColors, locale: string): LayerSpecification[] {
  const p = basemapPalette(c);
  const src = { source: BASEMAP_SOURCE } as const;
  const name = nameField(locale);
  const text = { "text-font": [MAP_FONTSTACK], "text-field": name };
  return [
    {
      id: "basemap-green",
      type: "fill",
      ...src,
      "source-layer": "landuse",
      filter: kindIn(
        "park",
        "garden",
        "cemetery",
        "national_park",
        "nature_reserve",
        "protected_area",
        "forest",
        "wood",
        "grass",
        "grassland",
        "scrub",
        "golf_course",
        "village_green",
        "allotments",
        "playground",
        "recreation_ground",
      ),
      paint: { "fill-color": p.green },
    },
    {
      id: "basemap-water",
      type: "fill",
      ...src,
      "source-layer": "water",
      filter: ["==", ["geometry-type"], "Polygon"],
      paint: { "fill-color": p.water },
    },
    {
      id: "basemap-waterways",
      type: "line",
      ...src,
      "source-layer": "water",
      minzoom: 11,
      filter: ["all", ["==", ["geometry-type"], "LineString"], kindIn("river", "canal", "stream")],
      paint: {
        "line-color": p.water,
        "line-width": widths(11, 0.5, 18, 8),
      },
    },
    {
      id: "basemap-buildings",
      type: "fill",
      ...src,
      "source-layer": "buildings",
      minzoom: 13,
      paint: { "fill-color": p.building },
    },
    {
      id: "basemap-paths",
      type: "line",
      ...src,
      "source-layer": "roads",
      minzoom: 14,
      filter: ["all", notTunnel, kindIn("path", "other")],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": p.path, "line-width": widths(14, 0.5, 20, 4) },
    },
    {
      id: "basemap-rail",
      type: "line",
      ...src,
      "source-layer": "roads",
      minzoom: 12,
      filter: ["all", notTunnel, kindIn("rail")],
      paint: {
        "line-color": p.rail,
        "line-width": widths(12, 0.5, 18, 2),
        "line-dasharray": [2, 2],
      },
    },
    {
      id: "basemap-roads",
      type: "line",
      ...src,
      "source-layer": "roads",
      filter: ["all", notTunnel, kindIn("minor_road")],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": p.road, "line-width": widths(12, 0.5, 18, 10) },
    },
    {
      id: "basemap-roads-major",
      type: "line",
      ...src,
      "source-layer": "roads",
      filter: ["all", notTunnel, kindIn("major_road", "highway")],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": p.roadMajor, "line-width": widths(10, 0.8, 18, 16) },
    },
    {
      id: "basemap-water-labels",
      type: "symbol",
      ...src,
      "source-layer": "water",
      minzoom: 12,
      filter: [
        "all",
        ["==", ["geometry-type"], "Polygon"],
        ["has", "name"],
        kindIn("lake", "water", "river"),
      ],
      layout: { ...text, "text-size": 12, "text-max-width": 8, "symbol-placement": "point" },
      paint: { "text-color": p.waterLabel, "text-halo-color": p.water, "text-halo-width": 1 },
    },
    {
      id: "basemap-road-labels",
      type: "symbol",
      ...src,
      "source-layer": "roads",
      minzoom: 14,
      filter: ["all", ["has", "name"], kindIn("major_road", "minor_road", "path", "other")],
      layout: { ...text, "text-size": 11, "symbol-placement": "line" },
      paint: { "text-color": p.label, "text-halo-color": p.land, "text-halo-width": 1.5 },
    },
    {
      id: "basemap-place-labels",
      type: "symbol",
      ...src,
      "source-layer": "places",
      filter: kindIn("locality", "neighbourhood", "macrohood"),
      layout: {
        ...text,
        "text-size": ["interpolate", ["linear"], ["zoom"], 10, 11, 16, 14],
        "text-max-width": 8,
        "text-transform": "uppercase",
        "text-letter-spacing": 0.08,
        "symbol-sort-key": ["coalesce", ["get", "sort_key"], ["get", "min_zoom"], 0],
      },
      paint: { "text-color": p.label, "text-halo-color": p.land, "text-halo-width": 1.5 },
    },
  ];
}
