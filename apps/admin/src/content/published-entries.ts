/**
 * Whether an item of the event may be deleted by a role that cannot publish. Deleting a
 * participant, place, partner or promo deletes its entries in every edition, so the server asks
 * `content:publish` to delete one with a published entry (scheduled included). The published
 * entries of the event are read only for a role without it, the only one the answer changes.
 */
import { useQuery } from "@tanstack/react-query";
import { useOrg } from "../auth/session.tsx";
import { listAll, useEventCtx } from "./context.tsx";
import { contentKeys } from "./queries.ts";
import { RESOURCES, resourceApi, type ResourceApi } from "./resources.ts";

/** The entries of an item: their resource's key (`promo-entries`), its API, the field naming the item. */
export interface EntriesOf {
  key: string;
  ops: ResourceApi;
  field: string;
}

/** The entries of the items of the resource `key`, if an edition shows them through entries. */
export function entriesOf(key: string): EntriesOf | undefined {
  const r = RESOURCES.find((c) => c.entryOf?.resource === key);
  return r?.entryOf ? { key: r.key, ops: resourceApi(r.group), field: r.entryOf.field } : undefined;
}

/**
 * `(id) => boolean`: whether the entries `entries` let the caller delete the item `id`, besides
 * the permission to write it. Without entries, always. While they load, an item counts as
 * published.
 */
export function useMayDelete(entries: EntriesOf | undefined): (id: string) => boolean {
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const publish = can("content:publish");
  const needed = entries !== undefined && !publish;
  // Under the entries' list key: what refreshes their lists refreshes this.
  const q = useQuery({
    queryKey: contentKeys.publishedEntries(org.id, entries?.key, ctx.event.id),
    queryFn: async () => {
      const found = await listAll(entries!.ops.list as never, {
        event: ctx.event.id,
        status: "published",
      });
      return new Set(found.map((e) => String(e[entries!.field])));
    },
    enabled: needed,
  });
  return (id) => !needed || (q.data !== undefined && !q.data.has(id));
}
