/** The map's save state and actions, and the edits that met someone else's. */
import { Alert, Button, Tooltip, cn } from "@openodeon/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Redo2, Undo2 } from "lucide-react";
import { useContext, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { resourceApi, type Resource } from "../../content/resources.ts";
import { StatusActions } from "../../content/status.tsx";
import { isMac } from "../../editor/history.tsx";
import { errorMessage } from "../../i18n/errors.ts";
import { useT } from "../../i18n/i18n.tsx";
import { HeaderEndSlotContext } from "../../shell/page.tsx";
import type { MapValue } from "../model.ts";
import { mapKeys } from "../queries.ts";
import type { MapStore } from "../store.ts";
import { MS } from "../strings.ts";

/** From this width the save state and the actions fit in the shell's top bar beside the title. */
const TOP_BAR_FROM = "(min-width: 1100px)";

function useWide(): boolean {
  return useSyncExternalStore(
    (on) => {
      const m = matchMedia(TOP_BAR_FROM);
      m.addEventListener("change", on);
      return () => m.removeEventListener("change", on);
    },
    () => matchMedia(TOP_BAR_FROM).matches,
    () => true,
  );
}

/** The map's state and actions: in the top bar when it has room, else a row of the page. */
export function TopBar({ children }: { children: ReactNode }) {
  const end = useContext(HeaderEndSlotContext);
  const wide = useWide();
  const bar = <div className="flex flex-wrap items-center justify-end gap-1.5">{children}</div>;
  if (end === undefined || !wide) return bar;
  return end ? createPortal(bar, end) : null;
}

export function SaveState({ store }: { store: MapStore }) {
  const t = useT();
  const s = useSyncExternalStore(store.subscribe, () => store.save());
  const text =
    s.status === "saving"
      ? t(MS.saving)
      : s.status === "pending"
        ? t(MS.pending)
        : s.status === "error" && s.error
          ? t(s.error.retrying ? MS.retrying : MS.notSaved, {
              reason: errorMessage(
                t,
                Object.assign(new Error(s.error.code), { code: s.error.code, status: 0 }),
              ),
            })
          : s.status === "saved"
            ? t(MS.saved)
            : "";
  return (
    <span
      role="status"
      aria-live="polite"
      data-save-state={s.status}
      className={cn(
        "me-1 max-w-64 truncate text-xs text-muted-foreground",
        s.status === "error" && "text-destructive",
      )}
      title={text}
    >
      {text}
    </span>
  );
}

export function Conflicts({ store }: { store: MapStore }) {
  const t = useT();
  const s = useSyncExternalStore(store.subscribe, () => store.save());
  if (!s.conflicts.length) return null;
  return (
    <div className="flex flex-col gap-2">
      {s.conflicts.map((c) => (
        <Alert key={c.key} tone="warning">
          <span className="flex flex-wrap items-center gap-3" role="alert">
            {t(c.key === "map" ? MS.conflictMap : MS.conflict)}
            <Button size="sm" variant="outline" onClick={() => store.resolve(c.key, "theirs")}>
              {t(MS.theirs)}
            </Button>
            <Button size="sm" onClick={() => store.resolve(c.key, "mine")}>
              {t(MS.mine)}
            </Button>
          </span>
        </Alert>
      ))}
    </div>
  );
}

/** Undo, redo, and the map's publication. */
export function EditorActions({
  store,
  map,
  name,
  canPublish,
  undo,
}: {
  store: MapStore;
  map: MapValue;
  name: string;
  canPublish: boolean;
  undo: (redo: boolean) => void;
}) {
  const t = useT();
  const qc = useQueryClient();
  const { org } = useOrg();
  const ctx = useEventCtx();
  return (
    <>
      <Tooltip content={`${t(MS.undo)} (${isMac() ? "⌘Z" : "Ctrl+Z"})`}>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t(MS.undo)}
          disabled={!store.canUndo()}
          onClick={() => undo(false)}
        >
          <Undo2 />
        </Button>
      </Tooltip>
      <Tooltip content={`${t(MS.redo)} (${isMac() ? "⇧⌘Z" : "Ctrl+Shift+Z"})`}>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t(MS.redo)}
          disabled={!store.canRedo()}
          onClick={() => undo(true)}
        >
          <Redo2 />
        </Button>
      </Tooltip>
      <StatusActions
        item={map as unknown as Resource}
        name={name}
        ops={resourceApi("maps")}
        hasStatus
        canPublish={canPublish}
        canDelete={false}
        canRestore={false}
        timeZone={ctx.timeZone}
        onDone={async (next) => {
          if (next) store.takeMap(next as unknown as MapValue);
          else await store.refreshAll();
          await qc.invalidateQueries({ queryKey: mapKeys.lists(org.id) });
        }}
      />
    </>
  );
}
