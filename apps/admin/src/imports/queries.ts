/** The keys and queries of the imports. Everything is under `all`. */
import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import { api } from "../api/client.ts";

type ItemsParams = NonNullable<Parameters<typeof api.imports.listItems>[1]>;

export const importKeys = {
  all: (orgId: string) => [orgId, "imports"] as const,
  list: (orgId: string, eventId: string) => [orgId, "imports", eventId] as const,
  item: (orgId: string, id: string) => [orgId, "imports", "item", id] as const,
};

/** The imports of an event, the latest hundred. */
export const importsQuery = (orgId: string, eventId: string) =>
  queryOptions({
    queryKey: importKeys.list(orgId, eventId),
    queryFn: () => api.imports.list({ event: eventId, limit: 100 }),
  });

/** One import, followed while it applies. */
export const importQuery = (orgId: string, id: string) =>
  queryOptions({
    queryKey: importKeys.item(orgId, id),
    queryFn: () => api.imports.get(id),
    refetchInterval: (query) => (query.state.data?.status === "applying" ? 1500 : false),
  });

/** What an applied import did to each item, fifty at a time; `filter` names what `params` keep. */
export const importItemsQuery = (
  orgId: string,
  importId: string,
  filter: string,
  params: ItemsParams,
) =>
  infiniteQueryOptions({
    queryKey: [...importKeys.all(orgId), "items", importId, filter] as const,
    queryFn: ({ pageParam }) =>
      api.imports.listItems(importId, {
        ...params,
        limit: 50,
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
