/**
 * What a browser's map module needs at run time and nothing more: no schema, no style builder, so
 * the website's `map.{hash}.js` stays MapLibre and a few kilobytes.
 */
export { emptyGlyphRange } from "./glyphs.ts";
export { MEDIA_ICON_PREFIX, mediaIconName } from "./names.ts";
export { MAP_FEATURE_LAYER_IDS, mapSelectionFilters } from "./selection.ts";
export {
  MAP_FIT_MAX_ZOOM,
  MAP_FIT_PADDING,
  mapClampCenter,
  mapFeatureBounds,
  mapMinZoom,
  mapOpeningView,
  type MapBox,
  type MapOpeningView,
} from "./view.ts";
