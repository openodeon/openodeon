/**
 * What a map's markup hands the map module: the JSON of
 * `script[data-odeon-map-config]` inside `[data-odeon-map]`. The renderer writes it, the client's
 * `map/` module reads it. Types only, so the client imports it without the renderer.
 */
import type { buildMapStyle, MapFeatureCollection, MapOpeningView } from "@openodeon/map-style";

/** A MapLibre style, as the style builder gives it. */
type StyleSpecification = ReturnType<typeof buildMapStyle>;

/** `[[west, south], [east, north]]`, MapLibre's `LngLatBoundsLike`. */
export type MapConfigBounds = [[number, number], [number, number]];

export interface MapConfig {
  /** The block's variant: `inline` maps let page scroll pass, `full` ones take every gesture. */
  variant: "inline" | "full";
  /** The server's style of the map (`styles.web` of its `maps` item), as a URL on this site. */
  style?: string;
  /**
   * Without `style`: the style to draw, the map's camera and the feature layers on the theme's
   * background, without streets or overlays. The style of places drawn without a map, and of a
   * map the server named no style for.
   */
  fallback?: StyleSpecification;
  /** The camera's limit (`mapMaxBounds`). */
  bounds?: MapConfigBounds;
  /**
   * Where the map opens when the address selects no feature (`mapOpeningView`): the map's
   * `view`, else its features, fitted into the frame with its bearing and pitch. Null: the
   * style's camera.
   */
  opening: MapOpeningView | null;
  /**
   * Prefixes the styles' site paths are read under here (`[from, to]`): the admin's preview reads
   * `/_/assets/`, `/_/media/` and `/_/map/` from its own origin's paths. Absent on the site.
   */
  rewrite?: [string, string][];
  /** The `features` source, filled when the style has loaded (`mapFeatureCollection`). */
  features: MapFeatureCollection;
  /** Uploaded icons: the media id to the URL of its 128 × 128 PNG, added at pixel ratio 2. */
  icons: Record<string, string>;
  /** The module's own messages, in the page's language: the locate button's failures. */
  notes?: { locateFailed: string; locateOutside: string };
  /** MapLibre's own strings (its `locale` option), in the page's language. */
  locale: Record<string, string>;
}

/** The address parameter that holds the selected feature: `?feature=<id>`. */
export const FEATURE_PARAM = "feature";
