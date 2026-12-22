/**
 * What the map editor draws besides the map's own documents: the edition's places, the event's
 * tags (a place's icon falls back to its first tag's), the custom collections whose items can stand
 * on the map, the media (overlays and uploaded icons) and the colours of the site's or the app's
 * draft theme. Everything is read through the admin's lookups, so names and lists are shared with
 * the other screens' caches.
 */
import {
  appMapColors,
  mapFeatureCollection,
  siteMapColors,
  type MapColors,
} from "@openodeon/map-style";
import {
  flattenCollectionItem,
  type CustomItem,
  type MapFeatureItem,
  type PlaceItem,
  type TagItem,
} from "@openodeon/schema";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { api } from "../api/client.ts";
import { useOrg } from "../auth/session.tsx";
import { customItemTitle, itemLabel, listAll, pickText, useEventCtx } from "../content/context.tsx";
import { contentKeys } from "../content/queries.ts";
import type { Page, Resource } from "../content/resources.ts";
import { useMediaByIds } from "../media/by-id.ts";
import { previewSource, thumbSources, type MediaLike } from "../media/variants.ts";
import type { FeatureValue, MapItem } from "./model.ts";
import { appThemeQuery, siteThemeQuery } from "./queries.ts";

export type ColorSource = "site" | "app";

/** Whether the install has a source to build streets from (`GET /v1/me`). */
export function useStreetsSource(): boolean {
  const { me } = useOrg();
  return (me as { instance?: { mapTiles?: boolean } }).instance?.mapTiles === true;
}

/**
 * Whether a canvas is the theme's plain colour because the install has no source for streets: the
 * map asks for streets, has none built and no plan either. Without a map (a place's picker before
 * the first map), streets are what a new one would ask for.
 */
export function lacksStreets(map: object | null, source: boolean): boolean {
  if (source) return false;
  if (!map) return true;
  const m = map as { basemap?: unknown; tiles?: { name?: unknown } | null; overlays?: unknown };
  const plans = Array.isArray(m.overlays) ? m.overlays.length : 0;
  return m.basemap === "streets" && !m.tiles?.name && plans === 0;
}

/** The colours a map is drawn in on the website or in the app, from their drafts' themes. */
export function useMapColors(source: ColorSource): MapColors {
  const { org } = useOrg();
  const { event } = useEventCtx();
  const site = useQuery({ ...siteThemeQuery(org.id, event.id), enabled: source === "site" });
  const app = useQuery({ ...appThemeQuery(org.id, event.id), enabled: source === "app" });
  const theme = (source === "site" ? site.data : app.data) as
    | { theme?: { colors?: never } }
    | null
    | undefined;
  return useMemo(
    () => (source === "site" ? siteMapColors(theme?.theme) : appMapColors(theme?.theme)),
    [source, theme],
  );
}

type ListFn = (p: Record<string, unknown>) => Promise<Page>;

/**
 * The event's custom collections, the items of those asked for and their JSON Schemas, by feed
 * name.
 */
export function useCollections(keys: readonly string[]) {
  const { org } = useOrg();
  const { event } = useEventCtx();
  const collections = useQuery({
    queryKey: contentKeys.lookup(org.id, "collection", event.id),
    queryFn: () => listAll(api.collections.list as unknown as ListFn, { event: event.id }),
    staleTime: 30_000,
  });
  const wanted = (collections.data ?? []).filter((c) => keys.includes(String(c.key)));
  // The lists by feed name. What `combine` answers is shared with what it answered before, so the
  // object stays the same one while the lists do.
  const byFeed = useQueries({
    queries: wanted.map((c) => ({
      queryKey: contentKeys.lookup(org.id, `collection:${String(c.key)}`, c.id),
      queryFn: () => listAll(api.collectionItems.list as unknown as ListFn, { collection: c.id }),
      staleTime: 30_000,
    })),
    combine: (results) => {
      const out: Record<string, Resource[]> = {};
      wanted.forEach((c, i) => {
        const data = results[i]?.data;
        if (data) out[`collection:${String(c.key)}`] = data;
      });
      return out;
    },
  });
  const schemas = useMemo(
    () =>
      Object.fromEntries(
        (collections.data ?? []).map((c) => [`collection:${String(c.key)}`, c.jsonSchema]),
      ) as Record<string, unknown>,
    [collections.data],
  );
  return { collections: collections.data ?? [], items: byFeed, schemas };
}

/** An image's width over its height; null for one without a size. */
export function aspectOf(m: MediaLike | undefined): number | null {
  const w = Number(m?.width);
  const h = Number(m?.height);
  return w > 0 && h > 0 ? w / h : null;
}

/** The media items a map draws: its overlays' images, and the uploaded icons of its features. */
export function mapMediaIds(
  overlays: readonly { imageId: string }[] | undefined,
  collection: ReturnType<typeof mapFeatureCollection>,
): string[] {
  return [
    ...(overlays ?? []).map((o) => o.imageId),
    ...collection.features.flatMap((f) =>
      f.properties.iconKind === "media" && f.properties.icon ? [f.properties.icon] : [],
    ),
  ];
}

/** The URLs of the media items `ids`, for an overlay (wide) or an icon (a small square). */
export function useMediaUrls(ids: readonly string[]) {
  const media = useMediaByIds(ids);
  return useMemo(
    () => ({
      overlay: (id: string) => {
        const m = media.byId.get(id);
        return m ? previewSource(m, 1280) : null;
      },
      icon: (id: string) => {
        const m = media.byId.get(id);
        return m ? (thumbSources(m, 32)?.src ?? null) : null;
      },
      aspect: (id: string) => aspectOf(media.byId.get(id)),
    }),
    [media],
  );
}

const text = (v: unknown, locales: readonly string[]) => pickText(v, locales);

/** Places as the `places` feed carries them, in one locale: what `mapFeatureCollection` reads. */
export function placeItems(places: readonly Resource[], locales: readonly string[]): PlaceItem[] {
  return places.map(
    (p) =>
      ({
        ...p,
        name: text(p.name, locales) ?? "",
        position: Number(p.position ?? 0),
      }) as unknown as PlaceItem,
  );
}

export function tagItems(tags: readonly Resource[], locales: readonly string[]): TagItem[] {
  return tags.map((t) => ({ ...t, name: text(t.name, locales) ?? "" }) as unknown as TagItem);
}

/** Custom items as their feed carries them: translatable values in one locale, by the schema. */
export function customItems(
  items: readonly Resource[],
  schema: unknown,
  locales: readonly string[],
): CustomItem[] {
  return items.map((i) => {
    const data = flattenCollectionItem(schema, (i.data ?? {}) as Record<string, unknown>, (v) =>
      text(v, locales),
    );
    return { ...i, data } as unknown as CustomItem;
  });
}

export function featureItems(
  features: readonly FeatureValue[],
  locales: readonly string[],
): MapFeatureItem[] {
  return features.map((f) => {
    const name = text(f.name, locales);
    const { name: _n, ...rest } = f;
    return { ...rest, ...(name ? { name } : {}) } as unknown as MapFeatureItem;
  });
}

/** The editor's `features` source: the store's features over the edition's places. */
export function useCollection(o: {
  map: { id: string; placeId?: string } | null;
  features: readonly FeatureValue[];
  places: readonly Resource[];
  tags: readonly Resource[];
  items: Record<string, Resource[]>;
  schemas: Record<string, unknown>;
  locales: readonly string[];
}) {
  const { map, features, places, tags, items, schemas, locales } = o;
  return useMemo(
    () =>
      mapFeatureCollection({
        map,
        features: featureItems(features, locales),
        places: placeItems(places, locales),
        tags: tagItems(tags, locales),
        collections: Object.fromEntries(
          Object.entries(items).map(([k, v]) => [k, customItems(v, schemas[k], locales)]),
        ),
        collectionSchemas: schemas,
      }),
    [map, features, places, tags, items, schemas, locales],
  );
}

/** What the library offers: places, then the items of the collections asked for. */
export function libraryItems(
  places: readonly Resource[],
  items: Record<string, Resource[]>,
  schemas: Record<string, unknown>,
  locales: readonly string[],
): MapItem[] {
  const out: MapItem[] = places.map((p) => ({
    target: { entity: "place", id: p.id },
    label: itemLabel("place", p, [...locales]) || String(p.slug ?? p.id),
    ...(typeof p.latitude === "number" && typeof p.longitude === "number"
      ? { position: [p.longitude, p.latitude] as [number, number] }
      : {}),
  }));
  for (const [feed, list] of Object.entries(items)) {
    for (const i of list) {
      out.push({
        target: { entity: feed, id: i.id },
        label: customItemTitle(schemas[feed], i, locales) || i.id.slice(0, 8),
      });
    }
  }
  return out;
}
