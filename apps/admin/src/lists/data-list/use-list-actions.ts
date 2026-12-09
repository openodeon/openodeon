/** What the list writes: the selection's bulk actions, a deleted item's restore, and the order. */
import { useToast } from "@openodeon/ui";
import type { Dispatch, SetStateAction } from "react";
import { OdeonApiError } from "../../api/client.ts";
import { useWrite } from "../../api/write.ts";
import { runEach } from "../../audience/forms/submissions-model.ts";
import { listAll } from "../../content/context.tsx";
import type { Resource } from "../../content/resources.ts";
import { ST } from "../../content/status.tsx";
import { errorMessage } from "../../i18n/errors.ts";
import { useT } from "../../i18n/i18n.tsx";
import { DL } from "./strings.ts";
import type { Bulk, DataListProps } from "./types.ts";

/** Deletes of a selection in flight at once. */
const BULK_DELETES = 4;
const BULK_DONE = {
  publish: DL.bulkPublished,
  unpublish: DL.bulkUnpublished,
  schedule: DL.bulkScheduled,
  delete: DL.bulkDeleted,
};

export function useListActions(
  props: DataListProps,
  {
    picked,
    refresh,
    setSelected,
    setReordering,
  }: {
    picked: Resource[];
    refresh: () => Promise<void>;
    setSelected: Dispatch<SetStateAction<Set<string>>>;
    setReordering: Dispatch<SetStateAction<Resource[] | null>>;
  },
) {
  const t = useT();
  const toast = useToast();
  const { ops, params } = props;

  const runBulk = async (action: Bulk, publishedAt?: string) => {
    const items = picked;
    // Publication is one write for the whole selection: every item changes, or none does.
    if (action !== "delete") {
      try {
        await ops.publication!({
          action,
          ...(publishedAt ? { publishedAt } : {}),
          items: items.map((i) => ({ id: i.id, ifMatch: i.updatedAt })),
        });
        toast({ title: t(BULK_DONE[action], { count: items.length }), tone: "success" });
      } catch (err) {
        const index = err instanceof OdeonApiError ? err.details.index : undefined;
        const item = typeof index === "number" ? items[index] : undefined;
        toast({
          title: item
            ? t(DL.bulkNothing, {
                name: props.title(item) || t(DL.untitled),
                reason: errorMessage(t, err),
              })
            : errorMessage(t, err),
          tone: "danger",
        });
      }
      setSelected(new Set());
      await refresh();
      return;
    }
    const failures: unknown[] = [];
    const { done } = await runEach(items, BULK_DELETES, (item) =>
      ops.delete(item.id, { ifMatch: item.updatedAt }).catch((err: unknown) => {
        failures.push(err);
        throw err;
      }),
    );
    if (done.length)
      toast({ title: t(BULK_DONE[action], { count: done.length }), tone: "success" });
    if (failures.length)
      toast({
        title: t(DL.bulkFailed, { count: failures.length, reason: errorMessage(t, failures[0]) }),
        tone: "danger",
      });
    setSelected(new Set());
    await refresh();
  };

  const restore = useWrite({
    run: (item: Resource) => ops.restore(item.id, { ifMatch: item.updatedAt }),
    done: t(ST.done.restore),
    invalidates: [props.queryKey],
  });

  const startReorder = async () => {
    const all = await listAll(ops.list as never, { ...params, sort: "position" });
    setReordering(all);
  };
  const saveOrder = useWrite({
    run: async (order: Resource[]) => {
      // Keep the positions the items had, in the new order: unloaded siblings keep their place.
      const positions = order.map((i) => Number(i.position ?? 0)).sort((a, b) => a - b);
      const distinct = positions.every((p, i) => i === 0 || p > positions[i - 1]!);
      const items = order.map((i, k) => ({
        id: i.id,
        position: distinct ? positions[k]! : k,
      }));
      await ops.reorder!({ items });
      setReordering(null);
    },
    done: t(DL.orderSaved),
    invalidates: [props.queryKey],
  });
  return { runBulk, restore, startReorder, saveOrder };
}
