/**
 * The map: `EventMap` and `MapFeature`, two entities of an edition, each with a feed
 * (`maps`, `map-features`).
 *
 * The ADR calls the first one `Map`. It is `EventMap` here and in generated code: `Map` would
 * shadow JavaScript's `Map` wherever it is imported, Kotlin's `Map` in the generated package and
 * SwiftUI's `Map` view in the iOS app (as `Collection` is `CustomCollection`).
 *
 * - An edition may have several maps: the ground, and one per venue. The first public one by
 *   `position` is the edition's map.
 * - A feature is a GeoJSON geometry on one map. A `Point` draws an icon, a `Polygon` an area with
 *   its icon and label at its centre, a `LineString` a path.
 * - A feature with a `target` (a place, or an item of a custom collection) takes its name, picture
 *   and page from the item and has no `name` of its own. Without one it is scenery: a path, a
 *   fence, a lake. Whether the target exists is the API's check, and so is "at most one feature
 *   per target on a map" and "at most `MAP_FEATURES_MAX` features on a map". A feature whose
 *   target is not public is not public.
 * - A place with coordinates and no feature on the edition's map is drawn there as a point with
 *   its defaults (`MAP_PLACE_ICONS`).
 * - `icon` falls back to the icon of the target's first tag that has one (`Tag.iconId`), then to
 *   `MAP_PLACE_ICONS` for a place, then to `pin`.
 *
 * Coordinates are WGS 84 `[longitude, latitude]`, GeoJSON's order, with at most
 * `MAP_COORDINATE_DECIMALS` decimals: the API rounds what it is given (`roundGeometry`,
 * `roundCoordinate`) before it validates, and the schema refuses a stored value with more.
 *
 * Draw order is `position`, ascending, within each layer of `MAP_LAYERS`.
 */
import { z } from "zod";
import { itemId } from "./blocks/shared.ts";
import { customFeedKey } from "./collections.ts";
import { hexColor, nameField, positionField, publication, text, uuid } from "./common.ts";
import { defineEntity } from "./entity.ts";
import { PLACE_KINDS, type PlaceKind } from "./festival.ts";
import { field, named } from "./fields.ts";
import { msg } from "./i18n.ts";
import { translatable, type Flattened } from "./locale.ts";

// Limits and defaults

/** Coordinates are stored with at most this many decimals (about 1 cm). */
export const MAP_COORDINATE_DECIMALS = 7;
/** A polygon's ring has this many points, at least, besides the closing one that repeats the first. */
export const MAP_POLYGON_POINTS_MIN = 3;
/** A polygon's ring has this many points, at most, besides the closing one. */
export const MAP_POLYGON_POINTS_MAX = 500;
/** A line has this many points, at least. */
export const MAP_LINE_POINTS_MIN = 2;
/** A line has this many points, at most. */
export const MAP_LINE_POINTS_MAX = 500;
/** A map holds at most this many features. The API enforces it. */
export const MAP_FEATURES_MAX = 2000;
/** A map holds at most this many overlays. */
export const MAP_OVERLAYS_MAX = 8;
/** A side of `bounds` is at most this long, in metres. */
export const MAP_BOUNDS_SIDE_MAX = 20_000;
/** A feature's opacity when it has none. */
export const MAP_FEATURE_OPACITY_DEFAULT = 0.6;
/** An overlay's opacity when it has none: an image is drawn as it is. */
export const MAP_OVERLAY_OPACITY_DEFAULT = 1;
/** Zoom levels a map's camera and a feature's `minZoom` use, from 0 (the world). */
export const MAP_ZOOM_MAX = 22;
/** The camera's largest tilt, in degrees (MapLibre's limit). */
export const MAP_PITCH_MAX = 85;
/** A raised area's largest `height` (and `base`), in metres. */
export const MAP_HEIGHT_MAX = 1000;

/**
 * The layers features are drawn in, bottom to top: areas, raised areas, paths, then icons and
 * labels. Within a layer, by `position`, ascending. A polygon draws in `areas` (or `raisedAreas`,
 * `isRaised`) and its icon and label in `icons`; a point draws in `icons` only.
 */
export const MAP_LAYERS = ["areas", "raisedAreas", "paths", "icons"] as const;
export type MapLayer = (typeof MAP_LAYERS)[number];

// Icons

/**
 * The built-in icons, one SDF sprite every surface draws in the theme's colours. A fixed set: an
 * unknown value decodes to `unknown` and draws `pin`.
 */
export const MAP_ICONS = [
  "pin",
  "venue",
  "stage",
  "room",
  "pitch",
  "booth",
  "info",
  "entrance",
  "exit",
  "tickets",
  "bar",
  "food",
  "water",
  "toilets",
  "firstAid",
  "accessibility",
  "lockers",
  "charging",
  "atm",
  "merch",
  "parking",
  "camping",
  "transport",
] as const;
export type MapIcon = (typeof MAP_ICONS)[number];
export const mapIconSchema = named("MapIcon", z.enum(MAP_ICONS));

/** A place's icon when neither its feature nor its tags name one. */
export const MAP_PLACE_ICONS = {
  venue: "venue",
  stage: "stage",
  room: "room",
  pitch: "pitch",
  poi: "pin",
} as const satisfies Record<PlaceKind, MapIcon>;

/** The default icon of a place of `kind`; `pin` for a kind this build does not know. */
export function placeMapIcon(kind: string): MapIcon {
  return (PLACE_KINDS as readonly string[]).includes(kind)
    ? MAP_PLACE_ICONS[kind as PlaceKind]
    : "pin";
}

// Coordinates and geometry

/** `n` rounded to `MAP_COORDINATE_DECIMALS` decimals, the way coordinates are stored. */
export function roundCoordinate(n: number): number {
  const r = Math.round(n * 1e7) / 1e7;
  return r === 0 ? 0 : r; // no -0
}

const isRounded = (n: number) => roundCoordinate(n) === n;

/** `[longitude, latitude]` in WGS 84, each rounded to `MAP_COORDINATE_DECIMALS` decimals. */
export type MapPosition = [longitude: number, latitude: number];

/** A GeoJSON position: `[longitude, latitude]`, in range and rounded. */
export const mapPositionSchema = z
  .array(z.number())
  .length(2)
  .refine(([lng, lat]) => lng! >= -180 && lng! <= 180 && lat! >= -90 && lat! <= 90, {
    message: "coordinate_out_of_range",
  })
  .refine((p) => p.every(isRounded), { message: "coordinate_not_rounded" });

const samePosition = (a: readonly number[], b: readonly number[]) => a[0] === b[0] && a[1] === b[1];

/** A ring closed GeoJSON's way: its last point repeats its first. An already closed ring is kept. */
export function closeRing(points: readonly (readonly number[])[]): MapPosition[] {
  const first = points[0];
  const last = points[points.length - 1];
  const copy = points.map((p): MapPosition => [p[0]!, p[1]!]);
  if (!first || !last || samePosition(first, last)) return copy;
  return [...copy, [first[0]!, first[1]!]];
}

/**
 * A polygon's ring as stored: closed (the last point is the first), with `MAP_POLYGON_POINTS_MIN`
 * to `MAP_POLYGON_POINTS_MAX` points before the closing one. GeoJSON-valid, so the
 * renderers take it as it is.
 */
const ringSchema = z
  .array(mapPositionSchema)
  .min(MAP_POLYGON_POINTS_MIN + 1)
  .max(MAP_POLYGON_POINTS_MAX + 1)
  .refine((ring) => samePosition(ring[0]!, ring[ring.length - 1]!), { message: "ring_not_closed" });

export const mapPointSchema = named(
  "MapPoint",
  z.object({ type: z.literal("Point"), coordinates: mapPositionSchema }),
);
export const mapLineStringSchema = named(
  "MapLineString",
  z.object({
    type: z.literal("LineString"),
    coordinates: z.array(mapPositionSchema).min(MAP_LINE_POINTS_MIN).max(MAP_LINE_POINTS_MAX),
  }),
);
/** One ring, without holes: `coordinates` holds exactly one ring, as GeoJSON nests it. */
export const mapPolygonSchema = named(
  "MapPolygon",
  z.object({ type: z.literal("Polygon"), coordinates: z.array(ringSchema).length(1) }),
);

/**
 * A GeoJSON geometry, tagged by `type`: `Point`, `LineString` or `Polygon`. Generated decoders
 * read a `type` they do not know as `unknown`, keeping the object as sent; renderers skip it.
 */
export const mapGeometrySchema = named(
  "MapGeometry",
  z.discriminatedUnion("type", [mapPointSchema, mapLineStringSchema, mapPolygonSchema]),
);
export type MapPoint = z.infer<typeof mapPointSchema>;
export type MapLineString = z.infer<typeof mapLineStringSchema>;
export type MapPolygon = z.infer<typeof mapPolygonSchema>;
export type MapGeometry = z.infer<typeof mapGeometrySchema>;
export const MAP_GEOMETRY_TYPES = ["Point", "LineString", "Polygon"] as const;
export type MapGeometryType = (typeof MAP_GEOMETRY_TYPES)[number];

const roundPosition = (p: readonly number[]): MapPosition => [
  roundCoordinate(p[0]!),
  roundCoordinate(p[1]!),
];

/**
 * A geometry as it is stored: every coordinate rounded, and a polygon's ring closed. The API runs
 * it on what a write gives before validating. Rounding can make neighbouring points equal; they
 * are kept.
 */
export function roundGeometry(g: MapGeometry): MapGeometry {
  switch (g.type) {
    case "Point":
      return { type: "Point", coordinates: roundPosition(g.coordinates) };
    case "LineString":
      return { type: "LineString", coordinates: g.coordinates.map(roundPosition) };
    case "Polygon":
      return {
        type: "Polygon",
        // Every ring is kept, so a polygon with holes is still refused.
        coordinates: g.coordinates.map((ring) => closeRing(ring.map(roundPosition))),
      };
  }
}

// Bounds

const EARTH_RADIUS = 6_371_008.8;
const rad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance between two positions, in metres. */
export function mapDistance(a: readonly number[], b: readonly number[]): number {
  const [aLng, aLat] = [a[0]!, a[1]!];
  const [bLng, bLat] = [b[0]!, b[1]!];
  const dLat = rad(bLat - aLat);
  const dLng = rad(bLng - aLng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface MapBounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

/**
 * The width and height of `bounds`, in metres: the width along its edge nearer the equator (the
 * longer one), the height along its western edge.
 */
export function mapBoundsSize(b: MapBounds): { width: number; height: number } {
  const lat = b.south <= 0 && b.north >= 0 ? 0 : Math.min(Math.abs(b.south), Math.abs(b.north));
  return {
    width: mapDistance([b.west, lat], [b.east, lat]),
    height: mapDistance([b.west, b.south], [b.west, b.north]),
  };
}

const lngField = (label: ReturnType<typeof msg>) =>
  field(z.number().min(-180).max(180).refine(isRounded, { message: "coordinate_not_rounded" }), {
    kind: "number",
    label,
    min: -180,
    max: 180,
  });
const latField = (label: ReturnType<typeof msg>) =>
  field(z.number().min(-90).max(90).refine(isRounded, { message: "coordinate_not_rounded" }), {
    kind: "number",
    label,
    min: -90,
    max: 90,
  });

/**
 * The area a map shows: the camera's limit and the area its tiles are cut for. `west` is less than
 * `east` (bounds never cross the antimeridian) and `south` less than `north`; each side is at most
 * `MAP_BOUNDS_SIDE_MAX` metres.
 */
export const mapBoundsSchema = named(
  "MapBounds",
  z
    .object({
      west: lngField(msg("field.mapBounds.west.label", "West")),
      south: latField(msg("field.mapBounds.south.label", "South")),
      east: lngField(msg("field.mapBounds.east.label", "East")),
      north: latField(msg("field.mapBounds.north.label", "North")),
    })
    .refine((b) => b.west < b.east, { path: ["east"], message: "bounds_inverted" })
    .refine((b) => b.south < b.north, { path: ["north"], message: "bounds_inverted" })
    .refine(
      (b) => {
        const { width, height } = mapBoundsSize(b);
        return width <= MAP_BOUNDS_SIDE_MAX && height <= MAP_BOUNDS_SIDE_MAX;
      },
      { message: "bounds_too_large" },
    ),
);

/** Where the camera looks when the map opens. */
export const mapCenterSchema = named(
  "MapCenter",
  z.object({
    latitude: latField(msg("field.mapCenter.latitude.label", "Latitude")),
    longitude: lngField(msg("field.mapCenter.longitude.label", "Longitude")),
  }),
);

// Overlays

/**
 * An image from the media library drawn under the features, placed by its four corners: top-left,
 * top-right, bottom-right, bottom-left, each `[longitude, latitude]`. A floor plan, a hall, a drawn
 * site plan. `id` is unique in the map.
 */
export const mapOverlaySchema = named(
  "MapOverlay",
  z.object({
    id: itemId,
    imageId: field(uuid, {
      kind: "media",
      label: msg("field.mapOverlay.imageId.label", "Image"),
      // The width a plan is drawn from on the map.
      image: { width: 2048 },
    }),
    corners: field(z.array(mapPositionSchema).length(4), {
      kind: "list",
      label: msg("field.mapOverlay.corners.label", "Corners"),
      help: msg(
        "field.mapOverlay.corners.help",
        "Where the image's top-left, top-right, bottom-right and bottom-left corners are on the map.",
      ),
    }),
    opacity: field(z.number().min(0).max(1).optional(), {
      kind: "number",
      label: msg("field.mapOverlay.opacity.label", "Opacity"),
      help: msg("field.mapOverlay.opacity.help", "From 0, invisible, to 1. Empty means 1."),
      min: 0,
      max: 1,
    }),
  }),
);
export type MapOverlay = z.infer<typeof mapOverlaySchema>;

// Tiles and styles (set by the server)

export const MAP_BASEMAPS = ["streets", "none"] as const;
export type MapBasemap = (typeof MAP_BASEMAPS)[number];
export const mapBasemapSchema = named("MapBasemap", z.enum(MAP_BASEMAPS));

export const MAP_TILES_STATES = ["none", "building", "ready", "failed"] as const;
export type MapTilesState = (typeof MAP_TILES_STATES)[number];
export const mapTilesStateSchema = named("MapTilesState", z.enum(MAP_TILES_STATES));

const sha256Name = z.string().regex(/^[0-9a-f]{64}$/);

/**
 * The map's tile file, written by the `map.tiles` job when `bounds` or `basemap` change: a PMTiles
 * archive cut to `bounds`. `name` is its sha256, served at `/v1/map-tiles/<org>/<name>.pmtiles`
 * (an item's `tilesUrl`) and `/_/map/<org>/<name>.pmtiles` on a site's host; `size` in bytes;
 * `attribution` is the source's, drawn on every surface. Absent `tiles` means `state: none`.
 *
 * `name` is the file to draw whatever `state` says: while `building`, and after `failed`, it is
 * the previous file, still served. `code` says why the last build failed (`MAP_TILES_CODES`).
 */
export const mapTilesSchema = named(
  "MapTiles",
  z.object({
    state: field(mapTilesStateSchema, {
      kind: "enum",
      readOnly: true,
      label: msg("field.mapTiles.state.label", "State"),
      options: [
        { value: "none", label: msg("enum.MapTilesState.none", "No streets") },
        { value: "building", label: msg("enum.MapTilesState.building", "Preparing") },
        { value: "ready", label: msg("enum.MapTilesState.ready", "Ready") },
        { value: "failed", label: msg("enum.MapTilesState.failed", "Failed") },
      ],
    }),
    name: field(sha256Name.optional(), {
      kind: "id",
      readOnly: true,
      label: msg("field.mapTiles.name.label", "File"),
    }),
    size: field(z.int().min(0).optional(), {
      kind: "number",
      readOnly: true,
      label: msg("field.mapTiles.size.label", "Size in bytes"),
    }),
    attribution: field(z.string().optional(), {
      kind: "text",
      readOnly: true,
      label: msg("field.mapTiles.attribution.label", "Attribution"),
    }),
    code: field(z.string().optional(), {
      kind: "text",
      readOnly: true,
      label: msg("field.mapTiles.code.label", "Why it failed"),
    }),
  }),
);
export type MapTiles = z.infer<typeof mapTilesSchema>;

/**
 * Why a map's last tile build failed (`tiles.code` with `state: failed`). A code this list does
 * not name may come later; show it as it is.
 *
 * - `tiles_too_large`: the file would pass 64 MB. The map's bounds must be smaller.
 * - `tiles_outside_source`: the install's street source holds nothing in the bounds.
 * - `tiles_source_unavailable`, `tiles_source_changed`: the source could not be read, or changed
 *   while it was, after every retry.
 * - `tiles_source_invalid`: the source is not an archive the server reads.
 * - `limit_reached`: the file would take the organization past its `storage_bytes` limit.
 * - `internal`: anything else; the server log says more.
 */
export const MAP_TILES_CODES = [
  "tiles_too_large",
  "limit_reached",
  "tiles_outside_source",
  "tiles_source_unavailable",
  "tiles_source_changed",
  "tiles_source_invalid",
  "internal",
] as const;

/**
 * The MapLibre styles the server built for the map, by name (the sha256 of their canonical JSON),
 * served at `GET /v1/map-styles/<name>`: `web` from the site's theme, `app` from the app's palette.
 * Only items carry it: it is derived from the map and the themes, never written by a client.
 */
export const mapStylesSchema = named(
  "MapStyles",
  z.object({ web: sha256Name.optional(), app: sha256Name.optional() }),
);
export type MapStyles = z.infer<typeof mapStylesSchema>;

// The map

/** A map of the edition: the whole event, or one venue (`placeId`). */
export const EventMap = defineEntity({
  name: "EventMap",
  schemaVersion: 1,
  shape: {
    id: uuid,
    name: nameField(),
    placeId: field(uuid.optional(), {
      kind: "relation",
      ref: "place",
      label: msg("field.map.placeId.label", "Venue"),
      help: msg(
        "field.map.placeId.help",
        "The place this map shows. Leave empty for the whole event.",
      ),
    }),
    bounds: field(mapBoundsSchema.optional(), {
      kind: "object",
      label: msg("field.map.bounds.label", "Area"),
      help: msg(
        "field.map.bounds.help",
        "How far visitors can move the map, at most 20 km on a side. Streets are prepared for this area.",
      ),
    }),
    center: field(mapCenterSchema.optional(), {
      kind: "object",
      label: msg("field.map.center.label", "Center"),
    }),
    zoom: field(z.number().min(0).max(MAP_ZOOM_MAX).optional(), {
      kind: "number",
      label: msg("field.map.zoom.label", "Zoom"),
      min: 0,
      max: MAP_ZOOM_MAX,
    }),
    bearing: field(z.number().min(0).lt(360).optional(), {
      kind: "number",
      label: msg("field.map.bearing.label", "Rotation"),
      help: msg("field.map.bearing.help", "Degrees clockwise from north."),
      min: 0,
      max: 360,
    }),
    pitch: field(z.number().min(0).max(MAP_PITCH_MAX).optional(), {
      kind: "number",
      label: msg("field.map.pitch.label", "Tilt"),
      help: msg("field.map.pitch.help", "Degrees from straight down."),
      min: 0,
      max: MAP_PITCH_MAX,
    }),
    // What the map opens on: the area the organizer's camera showed (looking straight down)
    // when they chose "Use this view". Each client fits it into its own viewport with `bearing`
    // and `pitch` (`mapOpeningView`); `center` and `zoom` are only where that camera was.
    view: field(mapBoundsSchema.optional(), {
      kind: "object",
      label: msg("field.map.view.label", "Opening view"),
      help: msg(
        "field.map.view.help",
        "The area the map opens on. Every screen fits it, wide or narrow. Empty means every shape on the map.",
      ),
    }),
    basemap: field(mapBasemapSchema, {
      kind: "enum",
      label: msg("field.map.basemap.label", "Background"),
      options: [
        { value: "streets", label: msg("enum.MapBasemap.streets", "Streets") },
        { value: "none", label: msg("enum.MapBasemap.none", "None") },
      ],
    }),
    overlays: field(
      z
        .array(mapOverlaySchema)
        .max(MAP_OVERLAYS_MAX)
        .refine((os) => new Set(os.map((o) => o.id)).size === os.length, {
          message: "duplicate_overlay_id",
        })
        .optional(),
      {
        kind: "list",
        itemKind: "object",
        label: msg("field.map.overlays.label", "Plans"),
        help: msg(
          "field.map.overlays.help",
          "Images drawn under the map's shapes: floor or site plans.",
        ),
      },
    ),
    tiles: field(mapTilesSchema.optional(), {
      kind: "object",
      readOnly: true,
      label: msg("field.map.tiles.label", "Streets"),
    }),
    position: positionField(),
    ...publication(),
  },
  // `tilesUrl`: where the file `tiles.name` names is served, `<base URL>/v1/map-tiles/<org>/<name>.pmtiles`.
  // Absent without a file, or when the server has no public URL (as a media item's `url`).
  itemShape: {
    styles: mapStylesSchema.optional(),
    tilesUrl: z.url({ protocol: /^https?$/ }).optional(),
  },
});
export type EventMap = z.infer<typeof EventMap.schema>;
export type EventMapItem = Flattened<EventMap, "name"> & { styles?: MapStyles; tilesUrl?: string };

// Features

export const MAP_FEATURE_SIZES = ["s", "m", "l"] as const;
export type MapFeatureSize = (typeof MAP_FEATURE_SIZES)[number];
export const mapFeatureSizeSchema = named("MapFeatureSize", z.enum(MAP_FEATURE_SIZES));

/** `place` or `collection:<key>`, the vocabulary of `x-odeon-ref`. */
export function isMapTargetEntity(value: string): boolean {
  return value === "place" || customFeedKey(value) !== null;
}

/** What a feature stands for: a place, or an item of a custom collection. */
export const mapTargetSchema = named(
  "MapTarget",
  z.object({
    entity: field(z.string().refine(isMapTargetEntity), {
      kind: "text",
      label: msg("field.mapTarget.entity.label", "Kind"),
      help: msg("field.mapTarget.entity.help", "`place`, or `collection:` and a collection's key."),
    }),
    id: field(uuid, { kind: "id", label: msg("field.mapTarget.id.label", "Item") }),
  }),
);
export type MapTarget = z.infer<typeof mapTargetSchema>;

const metres = (label: ReturnType<typeof msg>, help: ReturnType<typeof msg>) =>
  field(z.number().min(0).max(MAP_HEIGHT_MAX).optional(), {
    kind: "number",
    label,
    help,
    min: 0,
    max: MAP_HEIGHT_MAX,
  });

/**
 * A shape on a map: a point, an area or a path. `height` and `base` raise an area (a polygon only),
 * from `base` to `height` metres. `name` is for scenery only: a feature with a `target` takes the
 * item's.
 */
export const MapFeature = defineEntity({
  name: "MapFeature",
  schemaVersion: 1,
  shape: {
    id: uuid,
    mapId: field(uuid, {
      kind: "relation",
      ref: "map",
      label: msg("field.mapFeature.mapId.label", "Map"),
    }),
    geometry: field(mapGeometrySchema, {
      kind: "geometry",
      label: msg("field.mapFeature.geometry.label", "Shape"),
    }),
    target: field(mapTargetSchema.optional(), {
      kind: "object",
      label: msg("field.mapFeature.target.label", "Stands for"),
      help: msg(
        "field.mapFeature.target.help",
        "A place or an item of a collection. Its name, picture and page are the shape's.",
      ),
    }),
    name: field(translatable(text).optional(), {
      kind: "text",
      label: msg("field.mapFeature.name.label", "Name"),
      help: msg(
        "field.mapFeature.name.help",
        "Only for a shape that stands for nothing, such as a path or a lake.",
      ),
      searchable: true,
    }),
    icon: field(mapIconSchema.optional(), {
      kind: "enum",
      label: msg("field.mapFeature.icon.label", "Icon"),
      options: [
        { value: "pin", label: msg("enum.MapIcon.pin", "Pin") },
        { value: "venue", label: msg("enum.MapIcon.venue", "Venue") },
        { value: "stage", label: msg("enum.MapIcon.stage", "Stage") },
        { value: "room", label: msg("enum.MapIcon.room", "Room") },
        { value: "pitch", label: msg("enum.MapIcon.pitch", "Pitch") },
        { value: "booth", label: msg("enum.MapIcon.booth", "Booth") },
        { value: "info", label: msg("enum.MapIcon.info", "Information") },
        { value: "entrance", label: msg("enum.MapIcon.entrance", "Entrance") },
        { value: "exit", label: msg("enum.MapIcon.exit", "Exit") },
        { value: "tickets", label: msg("enum.MapIcon.tickets", "Tickets") },
        { value: "bar", label: msg("enum.MapIcon.bar", "Bar") },
        { value: "food", label: msg("enum.MapIcon.food", "Food") },
        { value: "water", label: msg("enum.MapIcon.water", "Drinking water") },
        { value: "toilets", label: msg("enum.MapIcon.toilets", "Toilets") },
        { value: "firstAid", label: msg("enum.MapIcon.firstAid", "First aid") },
        { value: "accessibility", label: msg("enum.MapIcon.accessibility", "Accessibility") },
        { value: "lockers", label: msg("enum.MapIcon.lockers", "Lockers") },
        { value: "charging", label: msg("enum.MapIcon.charging", "Phone charging") },
        { value: "atm", label: msg("enum.MapIcon.atm", "Cash machine") },
        { value: "merch", label: msg("enum.MapIcon.merch", "Merchandise") },
        { value: "parking", label: msg("enum.MapIcon.parking", "Parking") },
        { value: "camping", label: msg("enum.MapIcon.camping", "Camping") },
        { value: "transport", label: msg("enum.MapIcon.transport", "Transport") },
      ],
    }),
    iconId: field(uuid.optional(), {
      kind: "media",
      label: msg("field.mapFeature.iconId.label", "Own icon"),
      image: { width: 128, height: 128 },
      help: msg(
        "field.mapFeature.iconId.help",
        "An image from the library, drawn instead of the icon.",
      ),
    }),
    color: field(hexColor.optional(), {
      kind: "color",
      label: msg("field.mapFeature.color.label", "Color"),
    }),
    opacity: field(z.number().min(0).max(1).optional(), {
      kind: "number",
      label: msg("field.mapFeature.opacity.label", "Opacity"),
      help: msg("field.mapFeature.opacity.help", "From 0, invisible, to 1. Empty means 0.6."),
      min: 0,
      max: 1,
    }),
    height: metres(
      msg("field.mapFeature.height.label", "Height"),
      msg("field.mapFeature.height.help", "In metres. An area with a height is raised."),
    ),
    base: metres(
      msg("field.mapFeature.base.label", "Raised from"),
      msg("field.mapFeature.base.help", "In metres above the ground. Empty means 0."),
    ),
    size: field(mapFeatureSizeSchema.optional(), {
      kind: "enum",
      label: msg("field.mapFeature.size.label", "Icon size"),
      options: [
        { value: "s", label: msg("enum.MapFeatureSize.s", "Small") },
        { value: "m", label: msg("enum.MapFeatureSize.m", "Medium") },
        { value: "l", label: msg("enum.MapFeatureSize.l", "Large") },
      ],
    }),
    showLabel: field(z.boolean().optional(), {
      kind: "boolean",
      label: msg("field.mapFeature.showLabel.label", "Show the name"),
      help: msg("field.mapFeature.showLabel.help", "Empty means yes."),
    }),
    minZoom: field(z.number().min(0).max(MAP_ZOOM_MAX).optional(), {
      kind: "number",
      label: msg("field.mapFeature.minZoom.label", "Shown from zoom"),
      min: 0,
      max: MAP_ZOOM_MAX,
    }),
    position: positionField(),
    ...publication(),
  },
  refine: [
    // A feature with a target takes the item's name.
    { path: "name", check: (f) => f.target === undefined || f.name === undefined },
    // Only an area is raised.
    {
      path: "height",
      check: (f) =>
        (f.height === undefined && f.base === undefined) || f.geometry.type === "Polygon",
    },
    // A raised area starts below its top.
    { path: "base", check: (f) => !f.base || (f.height ?? 0) > f.base },
  ],
});
export type MapFeature = z.infer<typeof MapFeature.schema>;
export type MapFeatureItem = Flattened<MapFeature, "name">;

/** Whether a feature is drawn raised: an area whose `height` is greater than 0. */
export function isRaised(feature: Pick<MapFeature, "geometry" | "height">): boolean {
  return feature.geometry.type === "Polygon" && (feature.height ?? 0) > 0;
}

/** The layers a feature draws in, of `MAP_LAYERS`. */
export function mapFeatureLayers(feature: Pick<MapFeature, "geometry" | "height">): MapLayer[] {
  switch (feature.geometry.type) {
    case "Point":
      return ["icons"];
    case "LineString":
      return ["paths"];
    case "Polygon":
      return [isRaised(feature) ? "raisedAreas" : "areas", "icons"];
  }
}

/** A feature's opacity, its own or the default. */
export function mapFeatureOpacity(feature: Pick<MapFeature, "opacity">): number {
  return feature.opacity ?? MAP_FEATURE_OPACITY_DEFAULT;
}
