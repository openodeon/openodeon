/**
 * What the editor does with what happens on the canvas: a selection, a drawn shape, a drop.
 * The camera moving is the editor state's own (`use-editor-state.ts`).
 */
import type { MapGeometry, MapTarget } from "@openodeon/schema";
import type { Dispatch, SetStateAction } from "react";
import type { EditAccess } from "../../editor/widgets/context.ts";
import { useFormat } from "../../i18n/format.ts";
import { useT } from "../../i18n/i18n.tsx";
import type { CanvasEvents, Tool } from "../canvas/types.ts";
import type { OverlayState } from "../editor-context.ts";
import { boundsSizeKm, frameOf } from "../geometry.ts";
import { readDragPayload } from "../model.ts";
import type { MapStore } from "../store.ts";
import { MS } from "../strings.ts";

export function useCanvasEvents({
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
}: {
  store: MapStore;
  access: EditAccess;
  overlay: OverlayState | null;
  setOverlay: Dispatch<SetStateAction<OverlayState | null>>;
  drawFor: string | null;
  setTool: (next: Tool, forId?: string | null) => void;
  select: (id: string | null, options?: { reveal?: boolean }) => void;
  place: (target: MapTarget, at?: [number, number]) => void;
  run: (fn: () => void) => boolean;
  notify: (text: string, tone?: "info" | "danger") => void;
  announce: (text: string) => void;
}): Omit<CanvasEvents, "onMove"> {
  const t = useT();
  const fmt = useFormat();
  return {
    onSelect: (id) => {
      if (overlay) return;
      select(id);
    },
    onDraw: (drawn, geometry) => {
      if (drawn === "bounds") {
        const ring = (geometry as Extract<MapGeometry, { type: "Polygon" }>).coordinates[0] ?? [];
        const b = frameOf(ring.map((p) => [p[0]!, p[1]!]));
        setTool("select");
        if (!b) return;
        const size = boundsSizeKm(b);
        if (size.tooLarge) {
          notify(
            t(MS.boundsTooLarge, {
              width: fmt.number(Math.round(size.width * 10) / 10),
              height: fmt.number(Math.round(size.height * 10) / 10),
            }),
            "danger",
          );
          return;
        }
        run(() => store.updateMap({ bounds: b }));
        return;
      }
      let id = "";
      if (!run(() => (id = store.createFeature({ geometry })))) return;
      setTool("select");
      select(id);
      announce(t(MS.added));
    },
    onGeometry: (id, geometry) => {
      run(() => store.updateFeature(id, { geometry }));
      if (drawFor === id) setTool("select");
    },
    onDrop: (data, at) => {
      const target = readDragPayload(data);
      if (target && access === "edit") place(target, at);
    },
    onLimit: () => notify(t(MS.tooManyPoints), "danger"),
    onOverlay: (id, corners) => {
      const list = store.map()?.overlays ?? [];
      run(() =>
        store.updateMap({ overlays: list.map((o) => (o.id === id ? { ...o, corners } : o)) }),
      );
    },
    onAlignStep: (step) => {
      setOverlay((o) => (o ? { ...o, step, aligning: step > 0 } : o));
      if (step === 0) announce(t(MS.matched));
    },
  };
}
