/**
 * Where a map opens. Every client runs the same rule, so a map
 * opens on the same area on a phone, a desktop page and an app:
 *
 * 1. A selected feature (`?feature=<id>`, a shared link) wins: the map opens framed on it.
 * 2. Else the map's `view`, the area the organizer's camera showed when they chose "Use this
 *    view", fitted into the viewport with no padding.
 * 3. Else every drawn feature, fitted with `MAP_FIT_PADDING` pixels on each side, no closer than
 *    zoom `MAP_FIT_MAX_ZOOM`.
 * 4. Else the map's `bounds`, fitted with no padding. Else nothing: the style's camera.
 *
 * `view` is an area, not a camera: the centre and zoom of a desktop editor show a 390 px phone a
 * fifth of what the organizer saw, and a 1440 px page twice as much. Each screen fits the area.
 *
 * The fit keeps the map's `bearing` and `pitch`: the box is fitted as seen straight down with the
 * bearing applied, then the camera is tilted and zoomed out until the box's corners are inside the
 * viewport. The camera's centre stays inside `bounds`, and it zooms out no further than the zoom
 * at which `bounds` covers the viewport (`mapMinZoom`).
 *
 * No schema import: the website's map module takes this through `./runtime.ts`.
 */
import type { MapFeatureCollection } from "./features.ts";

/** `[[west, south], [east, north]]`, MapLibre's `LngLatBoundsLike`. */
export type MapBox = [[number, number], [number, number]];

/** Pixels on each side when the map opens framed on its features. */
export const MAP_FIT_PADDING = 40;
/** The closest zoom a map opens at when framed on its features. */
export const MAP_FIT_MAX_ZOOM = 17;
/** The closest zoom a map opens at on its `view` or `bounds` (the schema's `MAP_ZOOM_MAX`). */
const VIEW_MAX_ZOOM = 22;

/** What a map opens on: fit `bounds` with `padding` pixels on each side, no closer than `maxZoom`. */
export interface MapOpeningView {
  bounds: MapBox;
  padding: number;
  maxZoom: number;
  bearing: number;
  pitch: number;
}

interface Box {
  west: number;
  south: number;
  east: number;
  north: number;
}

/** The fields of a `maps` item the opening view reads. */
export interface MapOpeningInput {
  view?: Box;
  bounds?: Box;
  bearing?: number;
  pitch?: number;
}

const box = (b: Box): MapBox => [
  [b.west, b.south],
  [b.east, b.north],
];

/**
 * The box around the features of `collection` whose `id` property is `id` (every feature without
 * `id`), or null when there is none.
 */
export function mapFeatureBounds(collection: MapFeatureCollection, id?: string): MapBox | null {
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  const add = (p: number[]) => {
    w = Math.min(w, p[0]!);
    e = Math.max(e, p[0]!);
    s = Math.min(s, p[1]!);
    n = Math.max(n, p[1]!);
  };
  for (const f of collection.features) {
    if (id !== undefined && f.properties.id !== id) continue;
    const g = f.geometry;
    if (g.type === "Point") add(g.coordinates);
    else if (g.type === "LineString") g.coordinates.forEach(add);
    else g.coordinates.forEach((ring) => ring.forEach(add));
  }
  return w === Infinity
    ? null
    : [
        [w, s],
        [e, n],
      ];
}

/**
 * What the map opens on when no feature is selected (rules 2 to 4 above): `map` is the `maps`
 * item (null: places alone), `collection` the `features` source drawn. Null: keep the style's
 * camera.
 */
export function mapOpeningView(
  map: MapOpeningInput | null | undefined,
  collection: MapFeatureCollection,
): MapOpeningView | null {
  const turn = { bearing: map?.bearing ?? 0, pitch: map?.pitch ?? 0 };
  if (map?.view) return { bounds: box(map.view), padding: 0, maxZoom: VIEW_MAX_ZOOM, ...turn };
  const features = mapFeatureBounds(collection);
  if (features) {
    return { bounds: features, padding: MAP_FIT_PADDING, maxZoom: MAP_FIT_MAX_ZOOM, ...turn };
  }
  if (map?.bounds) return { bounds: box(map.bounds), padding: 0, maxZoom: VIEW_MAX_ZOOM, ...turn };
  return null;
}

/** MapLibre's tile size: a zoom's world is `512 × 2^zoom` pixels wide. */
const TILE_SIZE = 512;
const MAX_LATITUDE = 85.051129;
const round7 = (n: number) => {
  const r = Math.round(n * 1e7) / 1e7;
  return r === 0 ? 0 : r;
};

/**
 * The `view` of a camera: the box around what a `width` × `height` pixel viewport shows looking
 * straight down at `center` and `zoom`, turned by `bearing` (the pitch is left out: a tilted
 * camera sees to the horizon). Rounded to 7 decimals, as the API stores it. What the admin's "Use
 * this view" saves.
 */
export function mapCameraView(
  camera: { center: [number, number]; zoom: number; bearing?: number },
  viewport: { width: number; height: number },
): Box {
  const world = TILE_SIZE * 2 ** camera.zoom;
  const lat = Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, camera.center[1]));
  const cx = ((camera.center[0] + 180) / 360) * world;
  const sin = Math.sin((lat * Math.PI) / 180);
  const cy = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * world;
  const a = ((camera.bearing ?? 0) * Math.PI) / 180;
  const hw = viewport.width / 2;
  const hh = viewport.height / 2;
  // The viewport's half extents in world pixels, axis-aligned around the turned rectangle.
  const dx = Math.abs(hw * Math.cos(a)) + Math.abs(hh * Math.sin(a));
  const dy = Math.abs(hw * Math.sin(a)) + Math.abs(hh * Math.cos(a));
  const lng = (x: number) => (x / world) * 360 - 180;
  const latOf = (y: number) =>
    (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / world))) * 180) / Math.PI;
  return {
    west: round7(Math.max(-180, lng(cx - dx))),
    south: round7(Math.max(-90, latOf(cy + dy))),
    east: round7(Math.min(180, lng(cx + dx))),
    north: round7(Math.min(90, latOf(cy - dy))),
  };
}

/**
 * The camera's limit: its centre stays inside the map's `bounds`, and it zooms out no
 * further than the zoom at which the whole of `bounds` fits a `width` × `height` view. A feature
 * at the edge can be centred, and the visitor can see the whole area, not more. Holding the whole
 * viewport inside `bounds` (MapLibre's `maxBounds`) is not the rule: on a small ground it leaves a
 * feature near the edge impossible to centre.
 */
export function mapMinZoom(bounds: MapBox, viewport: { width: number; height: number }): number {
  const [[w, s], [e, n]] = bounds;
  const y = (lat: number) => {
    const sin = Math.sin((Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, lat)) * Math.PI) / 180);
    return 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI);
  };
  const dx = (e - w) / 360;
  const dy = y(s) - y(n);
  if (!(dx > 0) || !(dy > 0) || viewport.width <= 0 || viewport.height <= 0) return 0;
  const zoom = Math.log2(
    Math.min(viewport.width / (TILE_SIZE * dx), viewport.height / (TILE_SIZE * dy)),
  );
  return Math.max(0, zoom);
}

/** `[longitude, latitude]` moved inside `bounds`: where the camera's centre may be. */
export function mapClampCenter(bounds: MapBox, center: [number, number]): [number, number] {
  const [[w, s], [e, n]] = bounds;
  return [Math.min(e, Math.max(w, center[0])), Math.min(n, Math.max(s, center[1]))];
}
