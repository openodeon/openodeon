/**
 * The three panes of a visual editor, the same for the website's page editor and the app's screens
 * editor: the structure (the blocks, the app's screen picker) at the inline start, then for a web
 * page the live preview in the middle and the inspector at the inline end, and for the app the
 * inspector in the middle and the phone at the inline end, in the column every app screen shows
 * it in. Each is as tall as the window allows and scrolls by itself, with a shadow at an edge that hides more. A side pane folds away from the button in its
 * header into a rail that opens it again, and the choice is kept in this browser for the signed-in user. An editor too narrow for
 * the three shows them as tabs, the preview first, and offers to hide the shell's section navigation
 * when that is what takes the room.
 */
import { msg } from "@openodeon/i18n";
import { Button, Tabs, TabsContent, TabsList, TabsTrigger, Tooltip, cn } from "@openodeon/ui";
import { PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useT } from "../i18n/i18n.tsx";
import { useFillViewport } from "../shell/page.tsx";
import { useMediaQuery, useSidebarCollapsed } from "../shell/sidebar.ts";

export const PN = {
  hideInspector: msg("admin.site.editor.hide_inspector", "Hide the inspector"),
  showInspector: msg("admin.site.editor.show_inspector", "Show the inspector"),
  hideNav: msg("admin.editor.panes.hide_nav", "Hide the navigation to see the panes side by side"),
};

/**
 * How the panes are laid out in an editor this wide: three tabs or three columns. From
 * `THREE_PANES_FROM` the two side panes leave the preview 300 px at least, the phone's width at
 * about 80%. An unmeasured editor (no `ResizeObserver`) has three columns.
 */
export type PaneLayout = "tabs" | "three";
export const THREE_PANES_FROM = 840;
/** From this width the inspector beside a preview that takes the rest gets a wider column. */
export const ROOMY_FROM = 1100;
/** The column of the phone preview, the same width on every app screen that shows it. */
export const PHONE_COLUMN = "w-[18rem] xl:w-[22rem]";

export function paneLayout(width: number | null): PaneLayout {
  return width === null || width >= THREE_PANES_FROM ? "three" : "tabs";
}

/** The tab of the narrow layout a pane is shown in. */
export type PaneTab = "outline" | "preview" | "inspector";

/** The width of an element as it changes; null until measured, or without `ResizeObserver`. */
export function useElementWidth<T extends HTMLElement>(): [(el: T | null) => void, number | null] {
  const [el, setEl] = useState<T | null>(null);
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([entry]) => entry && setWidth(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, width];
}

export interface Panes {
  outline: boolean;
  inspector: boolean;
}

/** The panes the user folded, as this browser remembers them under `key`; both open by default. */
export function readPanes(key: string): Panes {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key) ?? "{}");
    const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
    return { outline: o.outline !== false, inspector: o.inspector !== false };
  } catch {
    return { outline: true, inspector: true };
  }
}

function writePanes(key: string, panes: Panes) {
  try {
    localStorage.setItem(key, JSON.stringify(panes));
  } catch {
    // Storage refused (a private window): the choice lasts for the page.
  }
}

/**
 * A box that scrolls its content, with a soft shadow at the top or the bottom edge while there is
 * more that way: a row cut by the edge reads as "scroll", not as the end.
 */
export function ScrollArea({
  className,
  scrollerClassName,
  children,
}: {
  className?: string;
  /** For the scrolling element: its padding, a bleed to the window's edge. */
  scrollerClassName?: string;
  children: ReactNode;
}) {
  const scroller = useRef<HTMLDivElement | null>(null);
  const content = useRef<HTMLDivElement | null>(null);
  const [more, setMore] = useState({ above: false, below: false });
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => {
      const above = el.scrollTop > 1;
      const below = el.scrollTop + el.clientHeight < el.scrollHeight - 1;
      setMore((m) => (m.above === above && m.below === below ? m : { above, below }));
    };
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    // The box resized (the window), or what it holds did (a section opened, another block's form).
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(el);
    if (content.current) ro?.observe(content.current);
    return () => {
      el.removeEventListener("scroll", measure);
      ro?.disconnect();
    };
  }, []);
  const edge =
    "pointer-events-none absolute inset-x-0 z-10 h-4 from-black/15 to-transparent transition-opacity";
  return (
    <div className={cn("relative flex min-h-0 flex-col", className)}>
      {/* `relative`: a visually hidden label inside (absolute) scrolls with it. */}
      <div
        ref={scroller}
        data-more-above={more.above || undefined}
        data-more-below={more.below || undefined}
        className={cn(
          "relative min-h-0 flex-1 overflow-y-auto overscroll-contain",
          scrollerClassName,
        )}
      >
        <div ref={content}>{children}</div>
      </div>
      <div
        aria-hidden="true"
        className={cn(edge, "top-0 bg-gradient-to-b", more.above ? "opacity-100" : "opacity-0")}
      />
      <div
        aria-hidden="true"
        className={cn(edge, "bottom-0 bg-gradient-to-t", more.below ? "opacity-100" : "opacity-0")}
      />
    </div>
  );
}

export interface EditorPanesProps {
  layout: PaneLayout;
  /** The editor's measured width, for the inspector's column. */
  width: number | null;
  /** Where this browser keeps the folded panes: one key per editor and user. */
  storageKey: string;
  /** The tab shown in the narrow layout. */
  tab: PaneTab;
  onTabChange(tab: PaneTab): void;
  labels: {
    /** The names of the panes: their tabs, and the small titles over the side panes. */
    structure: string;
    preview: string;
    inspector: string;
    hideStructure: string;
    showStructure: string;
  };
  structure: ReactNode;
  /**
   * Beside the other panes, the structure fills its pane and scrolls its own part (the blocks
   * under the app's screen picker) instead of scrolling as one.
   */
  structureScrollsItself?: boolean;
  /** The structure pane as a region of this name; without it, what it holds names itself. */
  structureRegion?: string;
  preview: ReactNode;
  /**
   * `fill`: the preview takes the room the side panes leave (a web page). `phone`: it keeps a
   * phone's width at the inline end and the inspector takes the rest.
   */
  previewSize?: "fill" | "phone";
  inspector: ReactNode;
  inspectorRegion: string;
}

export function EditorPanes(p: EditorPanesProps) {
  const t = useT();
  const { layout, labels } = p;
  const phone = p.previewSize === "phone";
  // The panes end at the bottom of the window: the frame and each pane scroll, the page does not.
  const fill = useFillViewport<HTMLDivElement>({ key: `${layout}:${p.tab}` });
  const [panes, setPanes] = useState(() => readPanes(p.storageKey));
  const toggle = (pane: keyof Panes) =>
    setPanes((s) => {
      const next = { ...s, [pane]: !s[pane] };
      writePanes(p.storageKey, next);
      return next;
    });
  const [navCollapsed, setNavCollapsed] = useSidebarCollapsed();
  const desktop = useMediaQuery("(min-width: 1024px)");
  const structureLabel = panes.outline ? labels.hideStructure : labels.showStructure;
  const inspectorLabel = t(panes.inspector ? PN.hideInspector : PN.showInspector);

  if (layout === "tabs") {
    return (
      <Tabs value={p.tab} onValueChange={(v) => p.onTabChange(v as PaneTab)}>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <TabsList>
            <TabsTrigger value="outline">{labels.structure}</TabsTrigger>
            <TabsTrigger value="preview">{labels.preview}</TabsTrigger>
            <TabsTrigger value="inspector">{labels.inspector}</TabsTrigger>
          </TabsList>
          {/* The open section navigation is what keeps a desktop window from the three panes:
              without it they fit from 1024 px. */}
          {desktop && !navCollapsed ? (
            <Button variant="ghost" size="sm" onClick={() => setNavCollapsed(true)}>
              <PanelLeftClose aria-hidden="true" />
              {t(PN.hideNav)}
            </Button>
          ) : null}
        </div>
        <TabsContent value="outline">
          <Region label={p.structureRegion}>{p.structure}</Region>
        </TabsContent>
        <TabsContent value="preview" forceMount className="data-[state=inactive]:hidden">
          <div ref={fill} className="flex flex-col">
            {p.preview}
          </div>
        </TabsContent>
        <TabsContent value="inspector">
          <Region label={p.inspectorRegion}>{p.inspector}</Region>
        </TabsContent>
      </Tabs>
    );
  }

  const structurePane = panes.outline ? (
    <Region
      label={p.structureRegion}
      className={cn("flex min-h-0 w-52 shrink-0 flex-col border-e pe-2", phone && "xl:w-60")}
    >
      <PaneHeader title={labels.structure}>
        <IconButton label={structureLabel} onClick={() => toggle("outline")}>
          <PanelLeftClose />
        </IconButton>
      </PaneHeader>
      {p.structureScrollsItself ? (
        <div className="flex min-h-0 flex-1 flex-col">{p.structure}</div>
      ) : (
        <ScrollArea className="flex-1" scrollerClassName="pe-1">
          {p.structure}
        </ScrollArea>
      )}
    </Region>
  ) : (
    <FoldedPane
      side="start"
      title={labels.structure}
      label={structureLabel}
      onClick={() => toggle("outline")}
    />
  );

  if (phone) {
    // The phone ends the row, where the app's other screens show it: the form of what is selected
    // sits between the blocks and the phone, and takes the room they leave.
    return (
      <div ref={fill} className="flex items-stretch gap-3">
        {structurePane}
        {panes.inspector ? (
          <Region label={p.inspectorRegion} className="flex min-h-0 min-w-0 flex-1 flex-col">
            <PaneHeader title={labels.inspector}>
              <IconButton label={inspectorLabel} onClick={() => toggle("inspector")}>
                <PanelLeftClose />
              </IconButton>
            </PaneHeader>
            <ScrollArea className="-mx-1 flex-1" scrollerClassName="px-1 pb-1">
              <div className="max-w-2xl">{p.inspector}</div>
            </ScrollArea>
          </Region>
        ) : (
          <>
            <FoldedPane
              side="start"
              title={labels.inspector}
              label={inspectorLabel}
              onClick={() => toggle("inspector")}
            />
            <div className="min-w-0 flex-1" />
          </>
        )}
        <div className={cn("ms-3 flex min-h-0 shrink-0 flex-col", PHONE_COLUMN)}>{p.preview}</div>
      </div>
    );
  }

  return (
    <div ref={fill} className="flex items-stretch gap-3">
      {structurePane}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">{p.preview}</div>
      {panes.inspector ? (
        <Region
          label={p.inspectorRegion}
          className={cn(
            "flex min-h-0 flex-col border-s ps-3",
            p.width !== null && p.width < ROOMY_FROM ? "w-72 shrink-0" : "w-78 shrink-0 2xl:w-86",
          )}
        >
          <PaneHeader title={labels.inspector} buttonFirst>
            <IconButton label={inspectorLabel} onClick={() => toggle("inspector")}>
              <PanelRightClose />
            </IconButton>
          </PaneHeader>
          {/* The scrollbar at the window's edge, over the main column's padding. */}
          <ScrollArea className="-me-6 flex-1" scrollerClassName="pe-6 pb-1">
            {p.inspector}
          </ScrollArea>
        </Region>
      ) : (
        <FoldedPane
          side="end"
          title={labels.inspector}
          label={inspectorLabel}
          onClick={() => toggle("inspector")}
        />
      )}
    </div>
  );
}

/**
 * A folded side pane: a rail as tall as the panes that keeps the pane's border and says its name
 * down its length. All of it is the button that opens the pane again.
 */
export function FoldedPane({
  side,
  title,
  label,
  onClick,
}: {
  /** Where the pane sits: at the inline start of the editor, or at its inline end. */
  side: "start" | "end";
  title: string;
  label: string;
  onClick: () => void;
}) {
  const Icon = side === "start" ? PanelLeftOpen : PanelRightOpen;
  return (
    <div
      className={cn(
        "flex min-h-0 shrink-0 flex-col",
        side === "start" ? "border-e pe-2" : "border-s ps-2",
      )}
    >
      <button
        type="button"
        aria-label={label}
        title={label}
        onClick={onClick}
        className="flex min-h-0 w-8 flex-1 flex-col items-center gap-3 rounded-md py-2 text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Icon className="size-4 shrink-0" aria-hidden="true" />
        <span
          aria-hidden="true"
          className="min-h-0 truncate text-xs font-medium [writing-mode:vertical-rl]"
        >
          {title}
        </span>
      </button>
    </div>
  );
}

/** A labelled region, or a plain box when what it holds names itself. */
function Region({
  label,
  className,
  children,
}: {
  label: string | undefined;
  className?: string;
  children: ReactNode;
}) {
  return label ? (
    <section aria-label={label} className={cn("min-w-0", className)}>
      {children}
    </section>
  ) : (
    <div className={cn("min-w-0", className)}>{children}</div>
  );
}

/** The name of a side pane and the button that folds it, above what scrolls. */
function PaneHeader({
  title,
  buttonFirst,
  children,
}: {
  title: string;
  /** The button at the inline start: the pane sits at the inline end of the preview. */
  buttonFirst?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex shrink-0 items-center gap-1 pb-1",
        buttonFirst ? "flex-row-reverse justify-end" : "justify-between",
      )}
    >
      <span className="truncate text-xs font-medium text-muted-foreground" aria-hidden="true">
        {title}
      </span>
      {children}
    </div>
  );
}

/** A pane's icon button, named by its tooltip. */
export function IconButton({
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
