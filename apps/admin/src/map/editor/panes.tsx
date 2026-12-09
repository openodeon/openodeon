/** The editor's regions around the canvas: three columns, or one column of tabs. */
import { Button, Tabs, TabsContent, TabsList, TabsTrigger, Tooltip, cn } from "@openodeon/ui";
import { PanelLeftClose, PanelRightClose } from "lucide-react";
import type { ReactNode } from "react";
import { FoldedPane } from "../../editor/panes.tsx";
import { useT } from "../../i18n/i18n.tsx";
import { AddList, FeatureList, Library } from "../library.tsx";
import type { MapStore } from "../store.ts";
import { MS } from "../strings.ts";
import type { EditorState } from "./use-editor-state.ts";

interface PanesProps {
  store: MapStore;
  state: EditorState;
  canvasPane: ReactNode;
  inspector: ReactNode;
}

export function ThreeColumns({ store, state, canvasPane, inspector }: PanesProps) {
  const t = useT();
  const { fill, panes, setPanes, libraryTab, setLibraryTab } = state;
  return (
    <div ref={fill} className="flex items-stretch gap-3">
      {panes.library ? (
        <Pane label={t(MS.library)} className="flex min-h-0 w-68 shrink-0 flex-col">
          <Library
            store={store}
            tab={libraryTab}
            onTab={setLibraryTab}
            end={
              <IconButton
                label={t(MS.hideLibrary)}
                onClick={() => setPanes((p) => ({ ...p, library: false }))}
              >
                <PanelLeftClose />
              </IconButton>
            }
          />
        </Pane>
      ) : (
        <FoldedPane
          side="start"
          title={t(MS.library)}
          label={t(MS.showLibrary)}
          onClick={() => setPanes((p) => ({ ...p, library: true }))}
        />
      )}
      {canvasPane}
      {panes.inspector ? (
        <Pane
          label={t(MS.inspector)}
          className="relative -me-6 flex min-h-0 w-80 shrink-0 flex-col overflow-y-auto border-s ps-3 pe-6 2xl:w-88"
        >
          <PaneHeader>
            <IconButton
              label={t(MS.hideInspector)}
              onClick={() => setPanes((p) => ({ ...p, inspector: false }))}
            >
              <PanelRightClose />
            </IconButton>
          </PaneHeader>
          {inspector}
        </Pane>
      ) : (
        <FoldedPane
          side="end"
          title={t(MS.inspector)}
          label={t(MS.showInspector)}
          onClick={() => setPanes((p) => ({ ...p, inspector: true }))}
        />
      )}
    </div>
  );
}

// One column beside the canvas (or, narrow, tabs with the canvas among them): the
// lists and the inspector take turns, and selecting a shape opens the inspector.
export function TabbedPanes({ store, state, canvasPane, inspector }: PanesProps) {
  const t = useT();
  const { fill, layout, tab, setTab, features } = state;
  return (
    <Tabs
      value={tab}
      onValueChange={setTab}
      className={layout === "column" ? "contents" : undefined}
    >
      <div ref={fill} className={cn("flex items-stretch gap-3", layout === "tabs" && "flex-col")}>
        {layout === "column" ? canvasPane : null}
        <div
          className={cn(
            "flex min-h-0 flex-col gap-3",
            layout === "column" ? "w-80 shrink-0 border-s ps-3" : "min-w-0 flex-1",
          )}
        >
          <TabsList className="shrink-0">
            <TabsTrigger value="add">{t(MS.tabAdd)}</TabsTrigger>
            <TabsTrigger value="features">
              {t(MS.tabOnMap)}
              <span className="ms-1.5 rounded-full bg-muted px-1.5 text-xs tabular-nums">
                {features.length}
              </span>
            </TabsTrigger>
            {layout === "tabs" ? <TabsTrigger value="canvas">{t(MS.tabCanvas)}</TabsTrigger> : null}
            <TabsTrigger value="edit">{t(MS.tabEdit)}</TabsTrigger>
          </TabsList>
          <TabsContent value="add" className="min-h-0 flex-1 overflow-y-auto">
            <Pane label={t(MS.library)}>
              <AddList store={store} />
            </Pane>
          </TabsContent>
          <TabsContent value="features" className="min-h-0 flex-1 overflow-y-auto">
            <Pane label={t(MS.tabOnMap)}>
              <FeatureList store={store} />
            </Pane>
          </TabsContent>
          {layout === "tabs" ? (
            <TabsContent
              value="canvas"
              forceMount
              className="flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden"
            >
              {canvasPane}
            </TabsContent>
          ) : null}
          <TabsContent value="edit" className="relative -me-6 min-h-0 flex-1 overflow-y-auto pe-6">
            <Pane label={t(MS.inspector)}>{inspector}</Pane>
          </TabsContent>
        </div>
      </div>
    </Tabs>
  );
}

function Pane({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section aria-label={label} className={cn("min-w-0", className)}>
      {children}
    </section>
  );
}

function PaneHeader({ children }: { children: ReactNode }) {
  return <div className="sticky top-0 z-10 -mb-8 flex shrink-0 justify-end">{children}</div>;
}

function IconButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip content={label}>
      <Button variant="ghost" size="icon-sm" aria-label={label} onClick={onClick}>
        {children}
      </Button>
    </Tooltip>
  );
}
