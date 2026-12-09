/**
 * The map editor, the site editor's sibling: the library (what can
 * go on the map, and what is on it), the canvas, and the inspector, three labelled regions. Wide
 * enough, they sit side by side; on a laptop the lists and the inspector share one column; narrower,
 * they become tabs.
 *
 * Every change goes through the map's draft store (`store.ts`): drawn at once on the canvas from
 * the store, saved 600 ms later (structural edits at once), undone with Mod+Z whatever shape it
 * touched. Keys, outside text fields: V, P, A, L pick a tool; Esc cancels a drawing, then the tool,
 * then the selection; Enter finishes a path; Delete removes the selected shape; the arrow keys move
 * a selected point while the canvas has the focus (Shift for bigger steps).
 */
import { Alert } from "@openodeon/ui";
import { useEffect, useState } from "react";
import { useEventCtx } from "../content/context.tsx";
import type { Resource } from "../content/resources.ts";
import { StatusBadge } from "../content/status.tsx";
import { Announcer } from "../editor/announce.tsx";
import { EditorFieldProvider } from "../editor/widgets/context.ts";
import { useT } from "../i18n/i18n.tsx";
import { LeaveGuard } from "../shell/leave-guard.tsx";
import { Loading, LoadError, PageHeader, useWideMain } from "../shell/page.tsx";
import { mapApi } from "./api.ts";
import { MapEditorContext } from "./editor-context.ts";
import { CanvasPane } from "./editor/canvas-pane.tsx";
import { TabbedPanes, ThreeColumns } from "./editor/panes.tsx";
import { Conflicts, EditorActions, SaveState, TopBar } from "./editor/top-bar.tsx";
import { useEditorState } from "./editor/use-editor-state.ts";
import { Inspector } from "./inspector.tsx";
import { mapsPath, useEditionBase } from "./paths.ts";
import { MapStore } from "./store.ts";
import { MS } from "./strings.ts";

export function MapEditorScreen({ mapId }: { mapId: string }) {
  const [store] = useState(() => new MapStore(mapApi, mapId));
  const [state, setState] = useState<"loading" | "ready" | Error>("loading");
  useEffect(() => {
    let live = true;
    store.load().then(
      () => live && setState("ready"),
      (err: unknown) => live && setState(err instanceof Error ? err : new Error(String(err))),
    );
    return () => {
      live = false;
      void store.flush().finally(() => store.dispose());
    };
  }, [store]);
  useWideMain();
  if (state === "loading") return <Loading />;
  if (state instanceof Error) return <LoadError error={state} />;
  return (
    <Announcer>
      <Editor store={store} />
    </Announcer>
  );
}

function Editor({ store }: { store: MapStore }) {
  const t = useT();
  const ctx = useEventCtx();
  const base = useEditionBase();
  const state = useEditorState(store);
  const { editor, map, scene, name, layout, headingRef, undo } = state;
  const { locale, access, canPublish } = editor;

  if (!map || !scene) {
    return <Alert tone="warning">{t(MS.missing)}</Alert>;
  }

  const canvasPane = <CanvasPane state={state} map={map} scene={scene} />;
  const inspector = (
    <div
      onBlur={() => void store.flush()}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented) return;
        (document.querySelector("[data-map-canvas]") as HTMLElement | null)?.focus();
      }}
    >
      <Inspector store={store} headingRef={headingRef} />
    </div>
  );

  return (
    <MapEditorContext.Provider value={editor}>
      <EditorFieldProvider
        value={{ locales: ctx.locales, defaultLocale: ctx.defaultLocale, locale, access }}
      >
        <div ref={state.setRoot} className="flex min-w-0 flex-col gap-3" data-map-editor="">
          <PageHeader
            title={<span lang={locale}>{name}</span>}
            back={{ to: mapsPath(base), label: t(MS.back) }}
            badge={<StatusBadge item={map as unknown as Resource} timeZone={ctx.timeZone} />}
          />
          <TopBar>
            <SaveState store={store} />
            <EditorActions
              store={store}
              map={map}
              name={name}
              canPublish={canPublish}
              undo={undo}
            />
          </TopBar>
          <Conflicts store={store} />
          <LeaveGuard unsaved={() => store.hasUnsaved()} />
          {layout === "three" ? (
            <ThreeColumns
              store={store}
              state={state}
              canvasPane={canvasPane}
              inspector={inspector}
            />
          ) : (
            <TabbedPanes
              store={store}
              state={state}
              canvasPane={canvasPane}
              inspector={inspector}
            />
          )}
        </div>
      </EditorFieldProvider>
    </MapEditorContext.Provider>
  );
}
