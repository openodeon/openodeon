/** The selection's actions, floating at the bottom of the screen. */
import { Button } from "@openodeon/ui";
import { CalendarClock, Eye, EyeOff, Trash2, X } from "lucide-react";
import { ST } from "../../content/status.tsx";
import { useT } from "../../i18n/i18n.tsx";
import { DL } from "./strings.ts";
import type { DataListProps } from "./types.ts";
import type { ListState } from "./use-data-list.ts";

export function SelectionBar({ spec, list }: { spec: DataListProps; list: ListState }) {
  const t = useT();
  const { hasStatus, canPublish } = spec;
  const { bar, barHeight, picked, mayDelete, setBulk, setScheduling, setSelected } = list;
  return (
    <>
      {/* Room under the last rows, so the bar never hides them. */}
      <div aria-hidden="true" style={{ height: barHeight }} />
      <div
        ref={bar}
        role="region"
        aria-label={t(DL.selected, { count: picked.length })}
        className="fixed inset-x-0 bottom-[max(1rem,calc(env(safe-area-inset-bottom)+0.5rem))] z-40 mx-auto flex w-max max-w-[calc(100vw-2rem)] flex-wrap items-center justify-center gap-x-1 gap-y-1 rounded-xl border bg-surface px-2 py-1.5 text-surface-foreground shadow-lg"
      >
        <span className="px-2 text-sm font-medium tabular-nums" aria-live="polite">
          {t(DL.selected, { count: picked.length })}
        </span>
        {hasStatus && canPublish ? (
          <>
            <span aria-hidden="true" className="h-4 w-px bg-border" />
            <Button size="sm" variant="ghost" onClick={() => setBulk("publish")}>
              <Eye aria-hidden="true" />
              {t(ST.publish)}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setScheduling(true)}>
              <CalendarClock aria-hidden="true" />
              {t(DL.publishAt)}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setBulk("unpublish")}>
              <EyeOff aria-hidden="true" />
              {t(ST.unpublish)}
            </Button>
          </>
        ) : null}
        {spec.selectionActions ? (
          <>
            <span aria-hidden="true" className="h-4 w-px bg-border" />
            {spec.selectionActions(picked, () => setSelected(new Set()))}
          </>
        ) : null}
        {picked.every(mayDelete) ? (
          <>
            <span aria-hidden="true" className="h-4 w-px bg-border" />
            <Button
              size="sm"
              variant="ghost"
              className="text-destructive hover:bg-destructive/10"
              onClick={() => setBulk("delete")}
            >
              <Trash2 aria-hidden="true" />
              {t(ST.delete)}
            </Button>
          </>
        ) : null}
        <span aria-hidden="true" className="h-4 w-px bg-border" />
        <Button
          size="icon-sm"
          variant="ghost"
          onClick={() => setSelected(new Set())}
          aria-label={t(DL.clearSelection)}
          title={t(DL.clearSelection)}
        >
          <X aria-hidden="true" />
        </Button>
      </div>
    </>
  );
}
