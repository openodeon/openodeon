/**
 * Selection on every surface: the ids of the feature layers and the filters that select
 * one feature. Apart from the style so a client imports it without the schema (the website's map
 * module does).
 */
import type {
  ExpressionSpecification,
  FilterSpecification,
} from "@maplibre/maplibre-gl-style-spec";

/** The ids of the feature layers, bottom to top: what a client queries for a tap. */
export const MAP_FEATURE_LAYER_IDS = {
  areas: "feature-areas",
  areaOutlines: "feature-area-outlines",
  raisedAreas: "feature-raised-areas",
  selectedArea: "feature-selected-area",
  selectedPath: "feature-selected-path",
  paths: "feature-paths",
  pathLabels: "feature-path-labels",
  icons: "feature-icons",
  mediaIcons: "feature-media-icons",
  selectedIcon: "feature-selected-icon",
} as const;

/** A layer's own filter combined with the feature's `minZoom`, checked at whole zoom levels. */
export const shown = (...filters: ExpressionSpecification[]): FilterSpecification => [
  "all",
  ...filters,
  [">=", ["zoom"], ["get", "minZoom"]],
];
export const inLayer = (layer: string): ExpressionSpecification => ["==", ["get", "layer"], layer];
const isPoint: ExpressionSpecification = ["==", ["geometry-type"], "Point"];

/**
 * The filters of the layers that depend on the selected feature, by layer id. The style holds
 * them for no selection; a client selects a feature (by its `id` property, `null` for none) with
 * `setFilter(layer, filter)` for each. MapLibre Native has no feature state, and a layout property
 * (an icon's size) cannot follow one, so selection is a filter on every surface: the selected
 * feature leaves the normal icon layers for `feature-selected-icon`, drawn larger and over every
 * other symbol, and its area or path gains an outline.
 */
export function mapSelectionFilters(
  selectedId: string | null,
): Record<string, FilterSpecification> {
  const id = selectedId ?? "";
  const notSelected: ExpressionSpecification = ["!=", ["get", "id"], id];
  const selected: ExpressionSpecification = ["==", ["get", "id"], id];
  return {
    [MAP_FEATURE_LAYER_IDS.selectedArea]: shown(selected, ["==", ["geometry-type"], "Polygon"]),
    [MAP_FEATURE_LAYER_IDS.selectedPath]: shown(selected, inLayer("paths")),
    [MAP_FEATURE_LAYER_IDS.icons]: shown(
      inLayer("icons"),
      ["!=", ["get", "iconKind"], "media"],
      notSelected,
    ),
    [MAP_FEATURE_LAYER_IDS.mediaIcons]: shown(
      inLayer("icons"),
      ["==", ["get", "iconKind"], "media"],
      notSelected,
    ),
    [MAP_FEATURE_LAYER_IDS.selectedIcon]: shown(inLayer("icons"), isPoint, selected),
  };
}
