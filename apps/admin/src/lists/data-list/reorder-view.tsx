/** The list while its order is changed: every item, to drag, then save. */
import { Alert, Button, SortableList } from "@openodeon/ui";
import type { Resource } from "../../content/resources.ts";
import { StatusBadge } from "../../content/status.tsx";
import { useFormat } from "../../i18n/format.ts";
import { useT } from "../../i18n/i18n.tsx";
import { DL } from "./strings.ts";
import type { DataListProps } from "./types.ts";
import type { ListState } from "./use-data-list.ts";

export function ReorderView({
  spec,
  list,
  reordering,
}: {
  spec: DataListProps;
  list: ListState;
  reordering: Resource[];
}) {
  const t = useT();
  const f = useFormat();
  const { hasStatus } = spec;
  const { setReordering, saveOrder } = list;
  const savingOrder = saveOrder.isPending;
  return (
    <div className="flex flex-col gap-4">
      <Alert tone="info" title={t(DL.reorder)}>
        {t(DL.reorderHelp)}
      </Alert>
      <SortableList
        items={reordering}
        getId={(i) => i.id}
        itemLabel={(i) => spec.title(i) || t(DL.untitled)}
        onReorder={setReordering}
        renderItem={({ item, index, handle, moveButtons }) => (
          <div className="flex items-center gap-3 rounded-md border bg-surface px-3 py-2">
            {handle}
            <span className="w-8 text-end font-mono text-xs text-muted-foreground tabular-nums">
              {f.number(index + 1)}
            </span>
            <span className="min-w-0 flex-1 truncate font-medium">
              {spec.title(item) || t(DL.untitled)}
            </span>
            {hasStatus ? <StatusBadge item={item} timeZone={spec.timeZone} /> : null}
            {moveButtons}
          </div>
        )}
      />
      <div className="flex gap-2">
        <Button onClick={() => reordering && saveOrder.mutate(reordering)} disabled={savingOrder}>
          {t(DL.saveOrder)}
        </Button>
        <Button variant="outline" onClick={() => setReordering(null)} disabled={savingOrder}>
          {t(DL.cancel)}
        </Button>
      </div>
    </div>
  );
}
