/** The keys and queries of the app's builds. */
import type { Build } from "@openodeon/sdk";
import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import { api } from "../../api/client.ts";

type ListParams = Omit<NonNullable<Parameters<typeof api.builds.list>[0]>, "limit" | "cursor">;

export const buildKeys = {
  /** Every list of builds: a prepared, started or deleted build makes them stale. */
  lists: (orgId: string) => [orgId, "builds"] as const,
};

/** The builds of an event under a platform and a state, a page at a time. */
export const buildsQuery = (orgId: string, params: ListParams) =>
  infiniteQueryOptions({
    queryKey: [...buildKeys.lists(orgId), params] as const,
    queryFn: ({ pageParam, signal }) =>
      api.builds.list(
        { ...params, limit: 50, ...(pageParam ? { cursor: pageParam } : {}) },
        { signal },
      ),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

/** The latest hundred builds of an event, which the steps read for where each stands. */
export const latestBuildsQuery = (orgId: string, eventId: string) =>
  queryOptions({
    queryKey: [...buildKeys.lists(orgId), "latest", eventId] as const,
    queryFn: () => api.builds.list({ event: eventId, limit: 100 }),
  });

/**
 * The event's uploaded builds, the ones a phone can have from a store, highest build number
 * first. Dry runs are never uploaded, so none is here.
 */
export const uploadedBuildsQuery = (orgId: string, eventId: string) =>
  queryOptions({
    queryKey: [
      ...buildKeys.lists(orgId),
      { event: eventId, state: "uploaded", all: true },
    ] as const,
    queryFn: async ({ signal }) => {
      const items: Build[] = [];
      let cursor: string | null = null;
      do {
        const page = await api.builds.list(
          { event: eventId, state: "uploaded", limit: 100, ...(cursor ? { cursor } : {}) },
          { signal },
        );
        items.push(...page.items);
        cursor = page.nextCursor;
      } while (cursor);
      return items
        .filter((b) => b.buildNumber !== null)
        .sort((a, b) => b.buildNumber! - a.buildNumber!);
    },
    staleTime: 30_000,
  });
