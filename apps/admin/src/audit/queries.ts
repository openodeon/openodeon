/** The keys and queries of the audit log and of the links that open the item an entry names. */
import { infiniteQueryOptions } from "@tanstack/react-query";
import { api } from "../api/client.ts";

export const auditKeys = {
  /** The item an id of the log names, read by itself when no lookup holds it. */
  ref: (orgId: string, target: string, id: string) => [orgId, "audit", "ref", target, id] as const,
  /** The fields of a custom collection, by the collection's id or by an item's. */
  itemFields: (orgId: string, id: string | null) => [orgId, "audit", "item-fields", id] as const,
  /** The admin path of an item, by its type and id. */
  go: (orgId: string, type: string, id: string) => [orgId, "go", type, id] as const,
};

/**
 * The log's entries matching `params`, page by page. `locale` is the language of the entries'
 * labels.
 */
export const auditLogQuery = (orgId: string, params: Record<string, unknown>, locale: string) =>
  infiniteQueryOptions({
    queryKey: [orgId, "audit", params] as const,
    queryFn: ({ pageParam }) =>
      api.audit.list({
        ...params,
        locale,
        limit: 50,
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
