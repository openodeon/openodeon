/**
 * The keys of the content cache, and the organization's events and an event's editions, shared by
 * the shell and the pages.
 *
 * Every key of the admin starts with the organization's id, then the area. The only other root is
 * `auth` (`auth/queries.ts`), which outlives a change of organization. A list's key is
 * `[orgId, "list", resource, scope, ...]`: `scope` is the edition, event or collection the list is
 * of, and what follows names a variant of it, defined in the `queries.ts` of the area that reads
 * it. Invalidating a prefix refreshes everything under it.
 */
import type { EditionResource, EventResource } from "@openodeon/sdk";
import { queryOptions } from "@tanstack/react-query";
import { api } from "../api/client.ts";
import { listAll } from "./context.tsx";
import { resourceApi, type Resource, type ResourceApi } from "./resources.ts";

/** The part that names `contentKeys.tagsInUse` among a resource's lists. */
export const TAGS_IN_USE = "tags-in-use";

export const contentKeys = {
  /** A resource's lists: all of them, those of one scope, or one variant of a scope. */
  list: (orgId: string, resource: string, ...rest: readonly unknown[]) =>
    [orgId, "list", resource, ...rest] as const,
  /** A resource's items: all of them, or one by id. */
  item: (orgId: string, resource: string, ...rest: readonly unknown[]) =>
    [orgId, "item", resource, ...rest] as const,
  /** Every lookup (the names in pickers and columns). */
  lookups: (orgId: string) => [orgId, "lookup"] as const,
  /** The lookups of one target, in every scope. */
  lookupsOf: (orgId: string, target: string) => [orgId, "lookup", target] as const,
  /** The items of one lookup target in a scope (an event, an edition, a collection). */
  lookup: (orgId: string, target: string, scope: string | null) =>
    [orgId, "lookup", target, scope] as const,
  /** What a picker's server search found in a lookup. */
  lookupSearch: (orgId: string, target: string, scope: string | null, q: string) =>
    [orgId, "lookup", target, scope, "search", q] as const,
  /** One view of a list (its sort, search and filters), under the list's key. */
  listView: (list: readonly unknown[], params: Record<string, unknown>) =>
    [...list, params] as const,
  /** Every entry of an edition, in order, under the entries' list key. */
  allOf: (orgId: string, resource: string, scope: string | null) =>
    [orgId, "list", resource, scope, "all"] as const,
  /** The published entries of an event's items, under the entries' list key. */
  publishedEntries: (orgId: string, resource: string | undefined, eventId: string) =>
    [orgId, "list", resource, "published", eventId] as const,
  /** The items of a kind read for the tags they carry, under the kind's list key. */
  tagsInUse: (orgId: string, resource: string | undefined, scope: string | undefined) =>
    [orgId, "list", resource, scope, TAGS_IN_USE] as const,
  /** Whether a list holds a draft, under the list's key. */
  hasDrafts: (orgId: string, resource: string, scope: string) =>
    [orgId, "list", resource, scope, "has-drafts"] as const,
  /** The deleted collections of an event, under the collections' list key. */
  deletedCollections: (orgId: string, eventId: string) =>
    [orgId, "list", "collections", eventId, "deleted"] as const,
  /**
   * The calendar's months of an edition, each at `[..., month]`. The fifth part names the
   * calendar: a move refreshes the other session lists and leaves these, which it wrote itself.
   */
  sessionCalendar: (orgId: string, editionId: string) =>
    [orgId, "list", "sessions", editionId, "calendar"] as const,
  sessionMonth: (orgId: string, editionId: string, month: string) =>
    [orgId, "list", "sessions", editionId, "calendar", month] as const,
  /** The sessions around a day in a place, for the overlap warning of a session's form. */
  sessionOverlaps: (
    orgId: string,
    editionId: string | undefined,
    placeId: string | null,
    day: string | null,
  ) => [orgId, "list", "sessions", editionId, "overlaps", placeId, day] as const,
  events: (orgId: string) => [orgId, "events"] as const,
  /** Every list of editions: an event's, and the organization's. */
  editions: (orgId: string) => [orgId, "editions"] as const,
};

export const eventsQuery = (orgId: string) =>
  queryOptions({
    queryKey: contentKeys.events(orgId),
    queryFn: () => listAll(api.events.list as never, {}) as unknown as Promise<EventResource[]>,
    staleTime: 15_000,
  });

export const editionsQuery = (orgId: string, eventId: string) =>
  queryOptions({
    queryKey: [...contentKeys.editions(orgId), eventId] as const,
    queryFn: () =>
      listAll(api.editions.list as never, {
        event: eventId,
        sort: "-startsOn",
      }) as unknown as Promise<EditionResource[]>,
    enabled: Boolean(eventId),
    staleTime: 15_000,
  });

/** The editions of every event of the organization, newest first. */
export const allEditionsQuery = (orgId: string) =>
  queryOptions({
    queryKey: [...contentKeys.editions(orgId), "all"] as const,
    queryFn: () =>
      listAll(api.editions.list as never, { sort: "-startsOn" }) as unknown as Promise<
        EditionResource[]
      >,
  });

/** One item of a resource by id. */
export const itemQuery = (orgId: string, resource: string, ops: ResourceApi, id: string | null) =>
  queryOptions({
    queryKey: contentKeys.item(orgId, resource, id),
    queryFn: (): Promise<Resource> => ops.get(id!),
    enabled: id !== null,
  });

/** Every entry of an edition, in the order the edition shows them. */
export const allEntriesQuery = (
  orgId: string,
  resource: string,
  ops: ResourceApi,
  editionId: string | null,
) =>
  queryOptions({
    queryKey: contentKeys.allOf(orgId, resource, editionId),
    queryFn: () => listAll(ops.list as never, { edition: editionId, sort: "position" }),
  });

/** An event's collections, or its deleted ones. */
export const collectionsQuery = (orgId: string, eventId: string, deleted = false) =>
  queryOptions({
    queryKey: deleted
      ? contentKeys.deletedCollections(orgId, eventId)
      : contentKeys.list(orgId, "collections", eventId),
    queryFn: () =>
      listAll(resourceApi("collections").list as never, {
        event: eventId,
        ...(deleted ? { deleted: "true" } : {}),
      }),
  });

/** Every item of a collection, read before the collection is deleted with them. */
export const allCollectionItemsQuery = (orgId: string, collectionId: string) =>
  queryOptions({
    queryKey: contentKeys.allOf(orgId, "collection-items", collectionId),
    queryFn: () => listAll(resourceApi("collectionItems").list, { collection: collectionId }),
  });

/** An edition's sessions still to come, soonest first. */
export const upcomingSessionsQuery = (orgId: string, editionId: string) =>
  queryOptions({
    queryKey: [...contentKeys.list(orgId, "sessions", editionId), "upcoming"] as const,
    queryFn: () =>
      listAll(resourceApi("sessions").list, {
        edition: editionId,
        when: "upcoming",
        sort: "startsAt",
      }),
    staleTime: 30_000,
  });
