/**
 * The editor's keys, outside text fields: Mod+Z undoes; V, P, A, L pick a tool; Esc cancels a
 * drawing, then the tool, then the selection; Enter finishes a path; Delete removes the selected
 * shape; the arrow keys move a selected point while the canvas has the focus.
 */
import type { MapPosition } from "@openodeon/schema";
import type { Dispatch, RefObject, SetStateAction } from "react";
import type { EditAccess } from "../../editor/widgets/context.ts";
import type { useT } from "../../i18n/i18n.tsx";
import type { CanvasHandle, Tool } from "../canvas/types.ts";
import type { OverlayState } from "../editor-context.ts";
import { nudge } from "../geometry.ts";
import type { MapStore } from "../store.ts";
import { MS } from "../strings.ts";

export const isMac = () =>
  typeof navigator !== "undefined" && /Mac|iP(hone|ad)/.test(navigator.platform);

const inTextField = (el: Element | null) =>
  !!el &&
  (el instanceof HTMLTextAreaElement ||
    el instanceof HTMLSelectElement ||
    (el instanceof HTMLInputElement &&
      !["checkbox", "radio", "button", "range"].includes(el.type)) ||
    (el as HTMLElement).isContentEditable);

export interface KeyContext {
  undo: (redo: boolean) => void;
  overlay: OverlayState | null;
  setOverlay: Dispatch<SetStateAction<OverlayState | null>>;
  tool: Tool;
  setTool: (next: Tool, forId?: string | null) => void;
  selection: string | null;
  setSelection: Dispatch<SetStateAction<string | null>>;
  selected: ReturnType<MapStore["feature"]>;
  access: EditAccess;
  store: MapStore;
  run: (fn: () => void) => boolean;
  announce: (text: string) => void;
  t: ReturnType<typeof useT>;
  canvas: RefObject<CanvasHandle | null>;
}

export function onEditorKey(e: KeyboardEvent, k: KeyContext) {
  const { undo, overlay, setOverlay, tool, setTool, selection, setSelection } = k;
  const { selected, access, store, run, announce, t, canvas } = k;
  if (e.defaultPrevented) return;
  const target = document.activeElement;
  const mod = isMac() ? e.metaKey : e.ctrlKey;
  // Inside a dialog (the media picker), keys are the dialog's.
  if (target?.closest("[role=dialog],[role=alertdialog]")) return;
  if (mod && e.key.toLowerCase() === "z" && !inTextField(target)) {
    e.preventDefault();
    undo(e.shiftKey);
    return;
  }
  if (mod && e.key.toLowerCase() === "y" && !isMac() && !inTextField(target)) {
    e.preventDefault();
    undo(true);
    return;
  }
  if (inTextField(target) || mod || e.altKey) return;
  if (e.key === "Escape") {
    if (overlay?.aligning) return setOverlay({ ...overlay, aligning: false, step: 0 });
    if (overlay) return setOverlay(null);
    if (tool !== "select") {
      canvas.current?.cancel();
      setTool("select");
      return;
    }
    if (selection && target?.closest("[data-map-canvas]")) setSelection(null);
    return;
  }
  if (e.key === "Enter" && tool !== "select" && target?.closest("[data-map-canvas]")) {
    if (canvas.current?.finish()) e.preventDefault();
    return;
  }
  if (access !== "edit") return;
  const inEditor = !!target?.closest("[data-map-editor]") || target === document.body;
  if (!inEditor) return;
  if ((e.key === "Delete" || e.key === "Backspace") && selected && tool === "select") {
    if (target?.closest("[role=tablist],[role=radiogroup]")) return;
    e.preventDefault();
    run(() => store.deleteFeature(selected.id));
    setSelection(null);
    announce(t(MS.removed));
    return;
  }
  const tools: Record<string, Tool> = {
    v: "select",
    p: "point",
    a: "polygon",
    l: "linestring",
  };
  const next = tools[e.key.toLowerCase()];
  if (next && !e.shiftKey) {
    e.preventDefault();
    canvas.current?.cancel();
    setTool(next);
    return;
  }
  if (
    e.key.startsWith("Arrow") &&
    selected?.geometry.type === "Point" &&
    target?.closest("[data-map-canvas]")
  ) {
    e.preventDefault();
    e.stopPropagation();
    const c = canvas.current;
    if (!c) return;
    const step = e.shiftKey ? 10 : 1;
    const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
    const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
    const p = selected.geometry.coordinates as MapPosition;
    run(() =>
      store.updateFeature(selected.id, {
        geometry: {
          type: "Point",
          coordinates: nudge(
            p,
            dx,
            dy,
            (x) => c.project(x),
            (x) => c.unproject(x),
          ),
        },
      }),
    );
  }
}
