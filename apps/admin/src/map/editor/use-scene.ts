/** What the canvas draws, and where its camera starts. */
import type { MapPosition } from "@openodeon/schema";
import { useMemo, useState } from "react";
import { useOrg } from "../../auth/session.tsx";
import type { EditAccess } from "../../editor/widgets/context.ts";
import type { Scene } from "../canvas/types.ts";
import { useStreetsSource } from "../data.ts";
import type { OverlayState } from "../editor-context.ts";
import { frameOf, positionsOf, type Corners } from "../geometry.ts";
import type { MapStore } from "../store.ts";
import type { MapData } from "./use-map-data.ts";

type MapOf = ReturnType<MapStore["map"]>;
type Features = ReturnType<MapStore["features"]>;

export function useScene({
  map,
  features,
  data: { colors, media, collection },
  locale,
  selection,
  selected,
  access,
  overlay,
}: {
  map: MapOf;
  features: Features;
  data: MapData;
  locale: string;
  selection: string | null;
  selected: ReturnType<MapStore["feature"]>;
  access: EditAccess;
  overlay: OverlayState | null;
}) {
  const { org } = useOrg();
  // The map's parts each on its own: what is made from one is made again when that one changes,
  // not on every edit of the map.
  const mapId = map?.id;
  const basemap = map?.basemap;
  const mapBounds = map?.bounds;
  const overlays = map?.overlays;
  const tiles = map?.tiles;
  const tilesUrl = useMemo(() => {
    if (map?.basemap !== "streets" || !map.tiles?.name) return undefined;
    const path = map.tilesUrl
      ? new URL(map.tilesUrl).pathname
      : `/v1/map-tiles/${org.id}/${map.tiles.name}.pmtiles`;
    return `pmtiles://${location.origin}${path}`;
  }, [map?.basemap, map?.tiles?.name, map?.tilesUrl, org.id]);
  const snapTo = useMemo(
    () => features.filter((f) => f.id !== selection).map((f) => f.geometry),
    [features, selection],
  );
  const editId = selected?.id;
  const editGeometry = selected?.geometry;
  const scene = useMemo((): Scene | null => {
    if (!mapId || !basemap) return null;
    return {
      colors,
      map: {
        id: mapId,
        basemap,
        ...(mapBounds ? { bounds: mapBounds } : {}),
        ...(overlays ? { overlays } : {}),
        ...(tiles ? { tiles } : {}),
      },
      locale,
      ...(tilesUrl ? { tiles: tilesUrl } : {}),
      overlayUrl: media.overlay,
      iconUrl: media.icon,
      collection,
      selectedId: selection,
      editing:
        editId && editGeometry && access === "edit" && !overlay
          ? { id: editId, geometry: editGeometry }
          : null,
      snapTo,
      bounds: mapBounds ?? null,
    };
  }, [
    mapId,
    basemap,
    mapBounds,
    overlays,
    tiles,
    colors,
    locale,
    tilesUrl,
    media,
    collection,
    selection,
    editId,
    editGeometry,
    access,
    overlay,
    snapTo,
  ]);

  const overlayEdit = useMemo(() => {
    if (!overlay) return null;
    const o = overlays?.find((x) => x.id === overlay.id);
    if (!o) return null;
    return {
      id: o.id,
      corners: o.corners as Corners,
      aspect: media.aspect(o.imageId) ?? 1.414,
      aligning: overlay.aligning,
    };
  }, [overlay, overlays, media]);
  return { scene, overlayEdit };
}

export function useCameraStart(map: MapOf, features: Features, places: MapData["places"]) {
  // Where the camera starts: the saved view, the area, the places, else the world. The canvas
  // reads it once, as it is made.
  const start = useMemo(() => {
    if (!map) return {};
    if (map.center && map.zoom !== undefined) {
      return {
        camera: {
          center: [map.center.longitude, map.center.latitude] as MapPosition,
          zoom: map.zoom,
          bearing: map.bearing ?? 0,
          pitch: map.pitch ?? 0,
        },
      };
    }
    const pts = [
      ...features.flatMap((f) => positionsOf(f.geometry)),
      ...places.items.flatMap((p) =>
        typeof p.longitude === "number" && typeof p.latitude === "number"
          ? [[p.longitude, p.latitude] as MapPosition]
          : [],
      ),
    ];
    const b = map.bounds ?? frameOf(pts);
    return b
      ? {
          frame: [
            [b.west, b.south],
            [b.east, b.north],
          ] as [MapPosition, MapPosition],
        }
      : {};
  }, [map, features, places.items]);
  const source = useStreetsSource();
  // "Where is the event?" leaves once it has moved the map there.
  const [started, setStarted] = useState(false);
  const empty =
    !started &&
    !!map &&
    !map.center &&
    !map.bounds &&
    !features.length &&
    !places.isLoading &&
    !places.items.some((p) => typeof p.latitude === "number");
  return { start, source, empty, setStarted };
}
