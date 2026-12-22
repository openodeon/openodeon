/**
 * The media items that fields, lists and maps name by id. Each is read by its id and cached on its
 * own, and those a screen names together are asked for together, so a screen reads the items it
 * shows whatever the size of the library.
 */
import type { MediaResource } from "@openodeon/sdk";
import {
  queryOptions,
  useQueries,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { api } from "../api/client.ts";
import { useOrg } from "../auth/session.tsx";
import type { Resource } from "../content/resources.ts";
import { useByContent } from "../shell/by-content.ts";
import { IDS_MAX, rowReader } from "./batch.ts";
import { mediaKeys } from "./queries.ts";

const read = rowReader<Resource>(
  async (ids) =>
    (await api.media.list({ ids: ids.join(","), limit: IDS_MAX })).items as unknown as Resource[],
);

const rowQuery = (orgId: string, id: string) =>
  queryOptions({
    queryKey: mediaKeys.row(orgId, id),
    queryFn: () => read(id),
    staleTime: 30_000,
  });

/** One media item by its id; nothing is read without one. */
export function useMedia(id: string | null | undefined): {
  media: Resource | undefined;
  isLoading: boolean;
  /** The server answered that no live item has this id. */
  missing: boolean;
  /** The read failed: whether the item exists is not known. */
  error: Error | null;
} {
  const { org } = useOrg();
  const q = useQuery({ ...rowQuery(org.id, id ?? ""), enabled: Boolean(id) });
  return {
    media: q.data ?? undefined,
    isLoading: q.isLoading,
    missing: Boolean(id) && q.data === null,
    error: q.data === undefined ? q.error : null,
  };
}

/** Several media items by their ids, those that are loaded. */
export function useMediaByIds(ids: readonly string[]): {
  byId: ReadonlyMap<string, Resource>;
  /** The ids the server answered no live item has. */
  missing: ReadonlySet<string>;
} {
  const { org } = useOrg();
  const wanted = useByContent([...new Set(ids)]);
  // As plain rows, which stay the same objects for as long as what they hold does.
  const rows = useQueries({
    queries: wanted.map((id) => rowQuery(org.id, id)),
    combine: rowsOf,
  });
  return useMemo(() => {
    const byId = new Map<string, Resource>();
    const missing = new Set<string>();
    wanted.forEach((id, i) => {
      const row = rows[i];
      if (row) byId.set(id, row);
      else if (row === null) missing.add(id);
    });
    return { byId, missing };
  }, [wanted, rows]);
}

const rowsOf = (results: UseQueryResult<Resource | null>[]) => results.map((r) => r.data);

/** Keeps an item at hand (just picked, uploaded or saved) as the one its id names. */
export function useKeepMedia(): (m: MediaResource) => void {
  const qc = useQueryClient();
  const { org } = useOrg();
  return useCallback(
    (m) => qc.setQueryData(mediaKeys.row(org.id, m.id), m as unknown as Resource),
    [qc, org.id],
  );
}
