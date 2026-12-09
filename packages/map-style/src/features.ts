/**
 * The GeoJSON of the style's `features` source, from feed items. Everything a layer reads is
 * resolved here into flat properties (`MapFeatureProperties`), so the style holds no lookup and
 * every client draws the same thing from the same items. The Rust core ports this function for
 * the apps (`crates/core/src/map/`), against `packages/schema/vectors/map.json`.
 *
 * Rules, in the order they apply:
 *
 * - Without a map, only places are drawn: each place with coordinates, as a point (the `places@1`
 *   block's `map` variant on an edition without a map).
 * - With a map, its features (`mapId` is the map's) in `position` order, then `id`. A feature is
 *   left out when its geometry type is not `Point`, `LineString` or `Polygon`, or its target is
 *   not among the items given (not public, or not asked for).
 * - Then each place with coordinates that no drawn feature targets, as a point, in `position`
 *   order, then `id`. The map's own place (`placeId`, the venue it shows) is not drawn on it.
 * - A polygon draws its area and, when it has an icon or a label, a point at `ringLabelPoint`
 *   carrying them. A line draws a path with its label along it. A point draws an icon.
 */
import {
  MAP_ICONS,
  mapFeatureLayers,
  mapFeatureOpacity,
  placeMapIcon,
  presentCollectionItem,
  roundCoordinate,
  type CustomItem,
  type EventMapItem,
  type MapFeatureItem,
  type MapFeatureSize,
  type MapLayer,
  type MapPosition,
  type PlaceItem,
  type TagItem,
} from "@openodeon/schema";
import { textOn } from "./colors.ts";
import { ringLabelPoint } from "./label-point.ts";
import { MEDIA_ICON_PREFIX, mediaIconName } from "./names.ts";

export { MEDIA_ICON_PREFIX, mediaIconName } from "./names.ts";

/** An icon's size when the feature names none. */
export const MAP_FEATURE_SIZE_DEFAULT: MapFeatureSize = "m";

/**
 * The properties of a feature of the `features` source. Absent keys are left out of the object,
 * never `null`.
 */
export interface MapFeatureProperties {
  /**
   * The map feature's id, or `place:<placeId>` for a place drawn without one. An area and its
   * label point share it: selecting one selects both.
   */
  id: string;
  /** The layer of `MAP_LAYERS` this geometry draws in. */
  layer: MapLayer;
  /** Draw order and collision priority: lower first, and wins. */
  position: number;
  /** Hidden below this zoom; 0 when the feature sets none. */
  minZoom: number;
  /** `#rrggbb`, lowercase; absent draws the theme's primary. */
  color?: string;
  /** What reads on `color` (white or `#111111`), present with it; absent draws `onPrimary`. */
  onColor?: string;
  /** Areas, raised areas and paths: 0 to 1, the default resolved. */
  opacity?: number;
  /** Raised areas: metres. */
  height?: number;
  base?: number;
  /** Icons: a built-in icon's sprite name, or `media:<mediaId>`. */
  icon?: string;
  /** Present with `icon`: `sprite` (SDF, tinted) or `media` (drawn as it is). */
  iconKind?: "sprite" | "media";
  /** Icons: the badge's size. */
  size?: MapFeatureSize;
  /** The feature's name, when it has one: for lists, search, a popup and assistive technology. */
  name?: string;
  /** The name to draw on the map, when there is one and `showLabel` is not false. */
  label?: string;
  /** What the feature stands for: `place` or `collection:<key>`, and the item's id. */
  targetEntity?: string;
  targetId?: string;
}

export interface MapGeoJsonFeature {
  type: "Feature";
  geometry:
    | { type: "Point"; coordinates: number[] }
    | { type: "LineString"; coordinates: number[][] }
    | { type: "Polygon"; coordinates: number[][][] };
  properties: MapFeatureProperties;
}

export interface MapFeatureCollection {
  type: "FeatureCollection";
  features: MapGeoJsonFeature[];
}

export interface MapFeatureCollectionInput {
  /** The map drawn; absent or null: no map, the places alone. */
  map?: Pick<EventMapItem, "id" | "placeId"> | null;
  /** Feed items of `map-features`; those of other maps are left out. */
  features?: readonly MapFeatureItem[];
  /** Feed items of `places`: the targets of features, and the places drawn as points. */
  places?: readonly PlaceItem[];
  /** Feed items of `tags`: a place's icon falls back to its first tag's. */
  tags?: readonly TagItem[];
  /** Items of custom collections that features target, by feed name (`collection:<key>`). */
  collections?: Readonly<Record<string, readonly CustomItem[]>>;
  /**
   * The JSON Schema of each of those collections, by the same feed name (the `collections` feed's
   * `jsonSchema`): a custom item is named by `presentCollectionItem`'s title.
   */
  collectionSchemas?: Readonly<Record<string, unknown>>;
}

interface Target {
  entity: string;
  id: string;
  name: string | undefined;
  /** The icon the item gives a feature without its own. */
  icon: { name: string; kind: "sprite" | "media" };
}

const byPositionThenId = (
  a: { position: number; id: string },
  b: { position: number; id: string },
) => a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const isMapIcon = (v: unknown): v is string =>
  typeof v === "string" && (MAP_ICONS as readonly string[]).includes(v);

const media = (mediaId: string) => ({ name: mediaIconName(mediaId), kind: "media" as const });
const sprite = (name: string) => ({ name, kind: "sprite" as const });

/** `[longitude, latitude]` of a place, or null without both. */
function placePosition(place: PlaceItem): MapPosition | null {
  if (typeof place.latitude !== "number" || typeof place.longitude !== "number") return null;
  return [roundCoordinate(place.longitude), roundCoordinate(place.latitude)];
}

export function mapFeatureCollection(input: MapFeatureCollectionInput): MapFeatureCollection {
  const places = new Map((input.places ?? []).map((p) => [p.id, p]));
  const tags = new Map((input.tags ?? []).map((t) => [t.id, t]));

  const placeTarget = (place: PlaceItem): Target => {
    const tagIcon = (place.tagIds ?? []).map((id) => tags.get(id)?.iconId).find(Boolean);
    return {
      entity: "place",
      id: place.id,
      name: place.name,
      icon: tagIcon ? media(tagIcon) : sprite(placeMapIcon(place.kind)),
    };
  };

  const target = (t: { entity: string; id: string }): Target | null => {
    if (t.entity === "place") {
      const place = places.get(t.id);
      return place ? placeTarget(place) : null;
    }
    const item = input.collections?.[t.entity]?.find((i) => i.id === t.id);
    if (!item) return null;
    const name = presentCollectionItem(input.collectionSchemas?.[t.entity], item).title;
    return { entity: t.entity, id: item.id, name, icon: sprite("pin") };
  };

  const out: MapGeoJsonFeature[] = [];
  const drawn = new Set<string>();
  const map = input.map ?? null;

  if (map) {
    const features = (input.features ?? [])
      .filter((f) => f.mapId === map.id)
      .slice()
      .sort(byPositionThenId);
    for (const f of features) {
      const type = (f.geometry as { type: string }).type;
      if (type !== "Point" && type !== "LineString" && type !== "Polygon") continue;
      const t = f.target ? target(f.target) : null;
      if (f.target && !t) continue;
      if (t?.entity === "place") drawn.add(t.id);

      const name = t ? t.name : f.name;
      const common: MapFeatureProperties = {
        id: f.id,
        layer: "icons",
        position: f.position,
        minZoom: f.minZoom ?? 0,
        ...(f.color
          ? { color: f.color.toLowerCase(), onColor: textOn(f.color.toLowerCase()) }
          : {}),
        ...(t ? { targetEntity: t.entity, targetId: t.id } : {}),
        ...(name ? { name } : {}),
      };
      const label = f.showLabel !== false && name ? { label: name } : {};
      const icon = f.iconId
        ? media(f.iconId)
        : isMapIcon(f.icon)
          ? sprite(f.icon)
          : t
            ? t.icon
            : type === "Polygon"
              ? null
              : sprite("pin");
      const iconProps = (): Partial<MapFeatureProperties> =>
        icon
          ? { icon: icon.name, iconKind: icon.kind, size: f.size ?? MAP_FEATURE_SIZE_DEFAULT }
          : {};

      const [layer] = mapFeatureLayers(f);
      switch (f.geometry.type) {
        case "Point":
          out.push({
            type: "Feature",
            geometry: { type: "Point", coordinates: f.geometry.coordinates },
            properties: { ...common, ...iconProps(), ...label },
          });
          break;
        case "LineString":
          out.push({
            type: "Feature",
            geometry: { type: "LineString", coordinates: f.geometry.coordinates },
            properties: { ...common, layer: "paths", opacity: mapFeatureOpacity(f), ...label },
          });
          break;
        case "Polygon": {
          out.push({
            type: "Feature",
            geometry: { type: "Polygon", coordinates: f.geometry.coordinates },
            properties: {
              ...common,
              layer: layer!,
              opacity: mapFeatureOpacity(f),
              ...(layer === "raisedAreas" ? { height: f.height!, base: f.base ?? 0 } : {}),
            },
          });
          if (icon || "label" in label) {
            out.push({
              type: "Feature",
              geometry: { type: "Point", coordinates: ringLabelPoint(f.geometry.coordinates[0]!) },
              properties: { ...common, ...iconProps(), ...label },
            });
          }
          break;
        }
      }
    }
  }

  const loose = (input.places ?? [])
    .filter((p) => !drawn.has(p.id) && p.id !== map?.placeId)
    .slice()
    .sort(byPositionThenId);
  for (const place of loose) {
    const coordinates = placePosition(place);
    if (!coordinates) continue;
    const t = placeTarget(place);
    out.push({
      type: "Feature",
      geometry: { type: "Point", coordinates },
      properties: {
        id: `place:${place.id}`,
        layer: "icons",
        position: place.position,
        minZoom: 0,
        targetEntity: "place",
        targetId: place.id,
        icon: t.icon.name,
        iconKind: t.icon.kind,
        size: MAP_FEATURE_SIZE_DEFAULT,
        ...(place.name ? { name: place.name, label: place.name } : {}),
      },
    });
  }

  return { type: "FeatureCollection", features: out };
}

/** The media ids of the uploaded icons a collection draws, sorted: the images a client adds. */
export function mapMediaIcons(collection: MapFeatureCollection): string[] {
  const ids = new Set<string>();
  for (const f of collection.features) {
    if (f.properties.iconKind === "media") {
      ids.add(f.properties.icon!.slice(MEDIA_ICON_PREFIX.length));
    }
  }
  return [...ids].sort();
}
