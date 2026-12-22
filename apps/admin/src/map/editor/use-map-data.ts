/** The data around the map: what the library offers, the names of targets, and what is drawn. */
import type { MapTarget } from "@openodeon/schema";
import { useCallback, useMemo } from "react";
import { editionFirst, useEventCtx, useInEdition, useLookup } from "../../content/context.tsx";
import {
  libraryItems,
  mapMediaIds,
  useCollection,
  useCollections,
  useMapColors,
  useMediaUrls,
  type ColorSource,
} from "../data.ts";
import type { MapStore } from "../store.ts";

export function useMapData(
  store: MapStore,
  { locale, shown, colorSource }: { locale: string; shown: string[]; colorSource: ColorSource },
) {
  const ctx = useEventCtx();
  const map = store.map();
  const features = store.features();
  const places = useLookup("place");
  const tags = useLookup("tag");
  const { collections, items, schemas } = useCollections(shown);
  const colors = useMapColors(colorSource);
  const localesFirst = useMemo(
    () => [locale, ...ctx.locales.filter((l) => l !== locale)],
    [locale, ctx.locales],
  );
  // The library offers what the edition holds, in its order. A shape may stand for a place the
  // edition does not hold yet (a map copied from another year's): it is named all the same.
  const held = useInEdition("place");
  const library = useMemo(
    () =>
      libraryItems(
        editionFirst(places.items, held.order).filter((p) => held.order?.has(p.id) ?? true),
        items,
        schemas,
        localesFirst,
      ),
    [places.items, held.order, items, schemas, localesFirst],
  );
  const labels = useMemo(
    () =>
      new Map(
        libraryItems(places.items, items, schemas, localesFirst).map((i) => [
          `${i.target.entity}:${i.target.id}`,
          i.label,
        ]),
      ),
    [places.items, items, schemas, localesFirst],
  );
  const targetLabel = useCallback(
    (target: MapTarget) => labels.get(`${target.entity}:${target.id}`) ?? null,
    [labels],
  );

  // The map's parts each on its own: what is made from one is made again when that one changes,
  // not on every edit of the map.
  const mapId = map?.id;
  const mapPlaceId = map?.placeId;
  const mapRef = useMemo(
    () => (mapId ? { id: mapId, ...(mapPlaceId ? { placeId: mapPlaceId } : {}) } : null),
    [mapId, mapPlaceId],
  );
  const collection = useCollection({
    map: mapRef,
    features,
    places: places.items,
    tags: tags.items,
    items,
    schemas,
    locales: localesFirst,
  });
  const media = useMediaUrls(mapMediaIds(map?.overlays, collection));
  return {
    places,
    collections,
    items,
    media,
    colors,
    localesFirst,
    library,
    targetLabel,
    collection,
  };
}

export type MapData = ReturnType<typeof useMapData>;
