/**
 * What the open map editor holds and does: the selection, the tool, the overlay being aligned,
 * the panes, the data around the map, what the canvas draws, and the keys. The components beside
 * this file draw it.
 */
import type { MapPosition, MapTarget } from "@openodeon/schema";
import { useSearch } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { useOrg } from "../../auth/session.tsx";
import { pickText, useEventCtx } from "../../content/context.tsx";
import { useAnnounce } from "../../editor/announce.tsx";
import type { EditAccess } from "../../editor/widgets/context.ts";
import { useT } from "../../i18n/i18n.tsx";
import { useDocumentTitle, useFillViewport } from "../../shell/page.tsx";
import type { CanvasEvents, CanvasHandle, Tool } from "../canvas/types.ts";
import { useMapRevision } from "../context.ts";
import type { ColorSource } from "../data.ts";
import type { MapEditor, OverlayState } from "../editor-context.ts";
import { frameOf, positionsOf } from "../geometry.ts";
import type { MapStore } from "../store.ts";
import { MS } from "../strings.ts";
import { onEditorKey } from "./keys.ts";
import { useCanvasEvents } from "./use-canvas-events.ts";
import { useFeedback } from "./use-feedback.ts";
import { useLayout } from "./use-layout.ts";
import { useMapData } from "./use-map-data.ts";
import { useAddFromAddress, useMapRefresh } from "./use-refresh.ts";
import { useCameraStart, useScene } from "./use-scene.ts";

function useAccess(): EditAccess {
  const { can } = useOrg();
  if (can("content:write")) return "edit";
  if (can("translations:write")) return "translate";
  return "read";
}

export function useEditorState(store: MapStore) {
  const t = useT();
  const announce = useAnnounce();
  const { can } = useOrg();
  const ctx = useEventCtx();
  const search = useSearch({ strict: false }) as { feature?: string; add?: string };
  useMapRevision(store);
  const map = store.map();
  const features = store.features();
  const access = useAccess();
  const canPublish = can("content:publish");

  const [locale, setLocale] = useState(ctx.defaultLocale);
  const [selection, setSelection] = useState<string | null>(search.feature ?? null);
  const [tool, setToolState] = useState<Tool>("select");
  const [drawFor, setDrawFor] = useState<string | null>(null);
  const [overlay, setOverlay] = useState<OverlayState | null>(null);
  const [colorSource, setColorSource] = useState<ColorSource>("site");
  const [zoom, setZoom] = useState(map?.zoom ?? 1);
  const [panes, setPanes] = useState({ library: true, inspector: true });
  const [tab, setTab] = useState(features.length ? "features" : "add");
  const [libraryTab, setLibraryTab] = useState(features.length ? "features" : "add");
  const [shown, setShown] = useState<string[]>(() => [
    ...new Set(
      features.flatMap((f) =>
        f.target?.entity.startsWith("collection:")
          ? [f.target.entity.slice("collection:".length)]
          : [],
      ),
    ),
  ]);
  const canvas = useRef<CanvasHandle | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const layout = useLayout(root);
  const fill = useFillViewport<HTMLDivElement>({ key: layout });

  // Data around the map
  const data = useMapData(store, { locale, shown, colorSource });
  const { places, items, collections, colors, localesFirst, library, targetLabel } = data;

  // The selection follows what exists.
  useEffect(() => {
    if (!selection || selection.startsWith("place:")) return;
    if (!store.feature(selection)) setSelection(null);
  }, [selection, features, store]);

  const select = useCallback(
    (id: string | null, options: { reveal?: boolean } = {}) => {
      setSelection(id);
      void store.flush();
      if (layout !== "three" && id) setTab("edit");
      if (options.reveal && id) {
        const f = store.feature(id);
        const pts = f ? positionsOf(f.geometry) : [];
        const b = frameOf(pts);
        const c = canvas.current;
        if (b && c) {
          const z = c.camera().zoom;
          if (pts.length === 1) c.flyTo(pts[0]!, Math.max(z, 17));
          else c.frame(b, Math.max(z, 17));
        }
      }
    },
    [store, layout],
  );

  const setTool = useCallback((next: Tool, forId: string | null = null) => {
    setToolState(next);
    setDrawFor(forId);
    if (next !== "select") setOverlay(null);
  }, []);

  const { notify, run } = useFeedback();

  const center = (): MapPosition => canvas.current?.camera().center ?? [0, 0];

  const place = useCallback(
    (target: MapTarget, at?: [number, number]) => {
      const existing = store.featureOf(target);
      if (existing) return select(existing.id, { reveal: true });
      let id = "";
      const ok = run(() => {
        id = store.createFeature({
          geometry: { type: "Point", coordinates: at ?? center() },
          target,
        });
      });
      if (!ok) return;
      setTool("select");
      select(id);
      setLibraryTab((tab) => tab);
      announce(t(MS.dropped, { name: targetLabel(target) ?? "" }));
    },
    [store, run, select, setTool, announce, t, targetLabel],
  );

  // `?add=place:<id>` (a place's form) puts it on the map once open.
  useAddFromAddress(search, places, place);

  // Reading the map again: on focus, every 30 s, every 3 s while its streets are prepared.
  const building = map?.tiles?.state === "building";
  useMapRefresh(store, building);

  const name = map ? (pickText(map.name, localesFirst) ?? t(MS.untitled)) : "";
  useDocumentTitle(name || t(MS.maps));

  // The canvas
  const selected = selection && !selection.startsWith("place:") ? store.feature(selection) : null;
  const { scene, overlayEdit } = useScene({
    map,
    features,
    data,
    locale,
    selection,
    selected,
    access,
    overlay,
  });
  const events: CanvasEvents = {
    ...useCanvasEvents({
      store,
      access,
      overlay,
      setOverlay,
      drawFor,
      setTool,
      select,
      place,
      run,
      notify,
      announce,
    }),
    onMove: () => {
      const c = canvas.current?.camera();
      if (c) setZoom(c.zoom);
    },
  };
  const camera = useCameraStart(map, features, places);

  // Keys
  const undo = useCallback(
    (redo: boolean) => {
      if (redo ? store.redoLast() : store.undoLast()) announce(t(redo ? MS.redone : MS.undone));
    },
    [store, announce, t],
  );
  useEffect(() => {
    const onKey = (e: KeyboardEvent) =>
      onEditorKey(e, {
        undo,
        overlay,
        setOverlay,
        tool,
        setTool,
        selection,
        setSelection,
        selected,
        access,
        store,
        run,
        announce,
        t,
        canvas,
      });
    // Capture, so the canvas's own arrow-key panning does not move the map under a nudged point.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [undo, overlay, tool, selection, selected, access, store, run, setTool, announce, t]);

  const editor: MapEditor = {
    access,
    canPublish,
    locale,
    setLocale,
    colors,
    selection,
    select,
    tool,
    drawFor,
    setTool,
    canvas: () => canvas.current,
    zoom,
    overlay,
    setOverlay: (o) => {
      if (o) setTool("select");
      setOverlay(o);
      if (o) setSelection(null);
    },
    announce,
    notify,
    places: places.items,
    items,
    collections,
    shown,
    setShown,
    library,
    targetLabel,
    place,
  };

  return {
    ...camera,
    editor,
    map,
    features,
    name,
    selected,
    collection: data.collection,
    scene,
    overlayEdit,
    events,
    undo,
    canvas,
    headingRef,
    setRoot,
    layout,
    fill,
    panes,
    setPanes,
    tab,
    setTab,
    libraryTab,
    setLibraryTab,
    colorSource,
    setColorSource,
  };
}

export type EditorState = ReturnType<typeof useEditorState>;
