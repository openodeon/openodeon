/** The keys and queries of the media library. Everything is under `all`, which a change refreshes. */
import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import { api } from "../api/client.ts";
import { promoKeys } from "../audience/promos/queries.ts";
import { listAll } from "../content/context.tsx";
import { contentKeys } from "../content/queries.ts";

export const mediaKeys = {
  all: (orgId: string) => [orgId, "media"] as const,
  /** One item as what names it by its id reads it (`by-id.ts`): null when no live item has it. */
  row: (orgId: string, id: string) => [...mediaKeys.all(orgId), "row", id] as const,
  /**
   * What a new item or new texts make stale: everything that lists media, and the banners (a
   * banner carries its image's alt text, so a write of it gives the banner a new version).
   */
  changed: (orgId: string) =>
    [
      mediaKeys.all(orgId),
      promoKeys.items(orgId),
      promoKeys.lists(orgId),
      promoKeys.entryLists(orgId),
      contentKeys.lookupsOf(orgId, "promo"),
      contentKeys.lookupsOf(orgId, "promo-entries"),
    ] as const,
  /** What deleting or restoring items makes stale: any item may have named one, so every lookup. */
  removed: (orgId: string) => [...mediaKeys.changed(orgId), contentKeys.lookups(orgId)] as const,
};

/** The library a hundred at a time: the live items of a scope, or the deleted ones. */
export const mediaListQuery = (
  orgId: string,
  view: { deleted: boolean; scope: "event" | "all"; eventId: string },
) =>
  infiniteQueryOptions({
    queryKey: [
      ...mediaKeys.all(orgId),
      "list",
      view.deleted ? "deleted" : "live",
      view.scope,
    ] as const,
    queryFn: ({ pageParam }) =>
      api.media.list({
        // Deleted items by when they were deleted, the latest first.
        sort: view.deleted ? "-updatedAt" : "-createdAt",
        limit: 100,
        ...(view.scope === "event" ? { usedInEvent: view.eventId } : {}),
        ...(view.deleted ? { deleted: "true" as never } : {}),
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

export const mediaItemQuery = (orgId: string, id: string) =>
  queryOptions({
    queryKey: [...mediaKeys.all(orgId), "item", id] as const,
    queryFn: () => api.media.get(id),
  });

/** Where a media item is used, a page at a time, labelled in `locale`. */
export const mediaUsageQuery = (orgId: string, id: string, pageSize: number, locale: string) =>
  infiniteQueryOptions({
    queryKey: [...mediaKeys.all(orgId), "usage", id, pageSize] as const,
    queryFn: ({ pageParam }) =>
      api.media.listUsage(id, {
        locale,
        limit: pageSize,
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

/** Live media no live row refers to, by id (`GET /v1/media/unused`). */
export const unusedMediaQuery = (orgId: string) =>
  queryOptions({
    queryKey: [...mediaKeys.all(orgId), "unused"] as const,
    queryFn: async () => new Set((await listAll(api.media.unused as never, {})).map((m) => m.id)),
    staleTime: 10_000,
  });

/** The media an event uses, by id. */
export const eventMediaIdsQuery = (orgId: string, eventId: string | undefined) =>
  queryOptions({
    queryKey: [...mediaKeys.all(orgId), "used-in", eventId] as const,
    queryFn: async () =>
      new Set((await listAll(api.media.list as never, { usedInEvent: eventId })).map((m) => m.id)),
    enabled: Boolean(eventId),
    staleTime: 10_000,
  });

/** The picker's list: the newest first, of an event (`eventId`) or of the library, searched. */
export const mediaPickerQuery = (
  orgId: string,
  eventId: string | undefined,
  search: string,
  pageSize: number,
) =>
  infiniteQueryOptions({
    queryKey: [...mediaKeys.all(orgId), "picker", eventId ?? "", search] as const,
    // The signal aborts the request when a newer search replaces it.
    queryFn: ({ pageParam, signal }) =>
      api.media.list(
        {
          sort: "-createdAt",
          limit: pageSize,
          ...(eventId ? { usedInEvent: eventId } : {}),
          ...(search ? { q: search } : {}),
          ...(pageParam ? { cursor: pageParam } : {}),
        },
        { signal },
      ),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
