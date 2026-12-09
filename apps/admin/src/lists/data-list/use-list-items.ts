/** The list's items: the pages loaded for its search, filters and sort, and those of them shown. */
import { keepPreviousData, useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { contentKeys } from "../../content/queries.ts";
import { publicationState } from "../../content/status.tsx";
import type { ListView } from "../list-search.ts";
import type { DataListProps } from "./types.ts";

/** `view.query` is what is searched for; `activeTag` the tag filtered by, if the event has it. */
export function useListItems(props: DataListProps, view: ListView, activeTag: string) {
  const qc = useQueryClient();
  const { ops, params } = props;
  const { query: search, status, sortKey, desc, deleted, extra } = view;
  const serverStatus = status === "scheduled" ? "published" : status;
  const serverFilters = (props.filters ?? []).flatMap((flt) =>
    flt.server ? [flt.server(extra[flt.id] ?? "")] : [],
  );
  const listParams = {
    ...params,
    ...Object.assign({}, ...serverFilters),
    sort: `${desc ? "-" : ""}${sortKey}`,
    ...(search && props.search !== false
      ? { [typeof props.search === "object" ? props.search.param : "q"]: search }
      : {}),
    ...(serverStatus ? { status: serverStatus } : {}),
    ...(activeTag ? { tag: activeTag } : {}),
    ...(deleted ? { deleted: "true" } : {}),
  };
  const key = contentKeys.listView(props.queryKey, listParams);
  const q = useInfiniteQuery({
    queryKey: key,
    // The signal aborts the request when a newer search or filter replaces it.
    queryFn: ({ pageParam, signal }) =>
      ops.list(
        { ...listParams, limit: 100, ...(pageParam ? { cursor: pageParam } : {}) },
        { signal },
      ),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    // While a new search loads, the previous results stay instead of a spinner.
    placeholderData: keepPreviousData,
  });
  const searching = q.isFetching && !q.isFetchingNextPage && q.isPlaceholderData;
  const loaded = useMemo(() => q.data?.pages.flatMap((p) => p.items) ?? [], [q.data]);
  // Filters the server does not have: scheduled versus published now, and the screen's own.
  const shown = useMemo(
    () =>
      loaded.filter((item) => {
        if (status === "scheduled" && publicationState(item) !== "scheduled") return false;
        if (status === "published" && publicationState(item) !== "published") return false;
        for (const flt of props.filters ?? []) {
          const v = extra[flt.id];
          if (v && flt.test && !flt.server && !flt.test(item, v)) return false;
        }
        return true;
      }),
    [loaded, status, extra, props.filters],
  );
  const refresh = () => qc.invalidateQueries({ queryKey: props.queryKey });
  return { q, searching, loaded, shown, refresh };
}
