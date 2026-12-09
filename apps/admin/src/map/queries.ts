/** The keys and queries of the maps: an edition's maps, a place's shapes, the colours they are drawn in. */
import { queryOptions } from "@tanstack/react-query";
import { api } from "../api/client.ts";
import { contentKeys } from "../content/queries.ts";

export const mapKeys = {
  /** Every list of maps, of every edition: a new, copied, published or deleted map refreshes them. */
  lists: (orgId: string) => contentKeys.list(orgId, "maps"),
  /** The maps screen's list of an edition. */
  list: (orgId: string, editionId: string | undefined) =>
    contentKeys.list(orgId, "maps", editionId),
};

/**
 * An edition's maps in order, as choices: where a place is put on a map, and the maps of another
 * edition to copy from. Under the maps' list key, so a change to a map refreshes it.
 */
export const mapChoicesQuery = (orgId: string, editionId: string | undefined) =>
  queryOptions({
    queryKey: [...mapKeys.list(orgId, editionId), "choices"] as const,
    queryFn: () => api.maps.list({ edition: editionId!, sort: "position", limit: 100 }),
  });

/** The shapes that show a place, on any map. */
export const placeFeaturesQuery = (orgId: string, placeId: string) =>
  queryOptions({
    queryKey: [orgId, "map", "features-of", placeId] as const,
    queryFn: () => api.mapFeatures.list({ target: placeId, limit: 100 }),
    staleTime: 10_000,
  });

/** The website's draft, read for its theme; null when the event has no site or it cannot be read. */
export const siteThemeQuery = (orgId: string, eventId: string) =>
  queryOptions({
    queryKey: [orgId, "map", "theme", "site", eventId] as const,
    queryFn: () => api.site.get({ event: eventId }).catch(() => null),
    staleTime: 60_000,
  });

/** The app's draft, read for its theme; null when it cannot be read. */
export const appThemeQuery = (orgId: string, eventId: string) =>
  queryOptions({
    queryKey: [orgId, "map", "theme", "app", eventId] as const,
    queryFn: () => api.app.get({ event: eventId }).catch(() => null),
    staleTime: 60_000,
  });
