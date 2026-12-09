/**
 * The map canvas, loaded when first shown (`canvas/index.tsx`, MapLibre and terra-draw), so neither
 * the admin's entry nor a screen without a map carries the renderer. A browser without WebGL gets a
 * notice instead of the canvas; everything around it keeps working.
 */
import { Spinner } from "@openodeon/ui";
import { forwardRef, lazy, Suspense, useMemo, useState } from "react";
import { useT } from "../i18n/i18n.tsx";
import type { MapCanvasProps, PointPickerProps } from "./canvas/index.tsx";
import type { CanvasHandle } from "./canvas/types.ts";
import { MS } from "./strings.ts";

const load = () => import("./canvas/index.tsx");
const Canvas = lazy(() => load().then((m) => ({ default: m.MapCanvas })));
const Picker = lazy(() => load().then((m) => ({ default: m.PointPicker })));

/** Whether the browser can draw WebGL, asked once. */
let gl: boolean | null = null;
function hasWebgl(): boolean {
  if (gl === null) {
    try {
      const c = document.createElement("canvas");
      gl = !!(c.getContext("webgl2") ?? c.getContext("webgl"));
    } catch {
      gl = false;
    }
  }
  return gl;
}

function Fallback({ className }: { className?: string }) {
  return (
    <div className={`flex items-center justify-center bg-muted/40 ${className ?? ""}`}>
      <Spinner />
    </div>
  );
}

function NoWebgl({ className }: { className?: string }) {
  const t = useT();
  return (
    <div
      className={`flex items-center justify-center bg-muted/40 p-6 text-center text-sm text-muted-foreground ${className ?? ""}`}
      role="note"
    >
      {t(MS.noWebgl)}
    </div>
  );
}

/** MapLibre's own strings (its controls' labels), from the admin's catalog. */
function useUiStrings(): Record<string, string> {
  const t = useT();
  return useMemo(
    () => ({
      "NavigationControl.ZoomIn": t(MS.zoomIn),
      "NavigationControl.ZoomOut": t(MS.zoomOut),
      "NavigationControl.ResetBearing": t(MS.resetBearing),
      "AttributionControl.ToggleAttribution": t(MS.toggleAttribution),
      "Map.Title": t(MS.tabCanvas),
      "Marker.Title": t(MS.marker),
    }),
    [t],
  );
}

export const LazyMapCanvas = forwardRef<CanvasHandle, MapCanvasProps>(
  function LazyMapCanvas(props, ref) {
    const [failed, setFailed] = useState(!hasWebgl());
    const uiStrings = useUiStrings();
    if (failed) return <NoWebgl className={props.className} />;
    return (
      <Suspense fallback={<Fallback className={props.className} />}>
        <Canvas
          ref={ref}
          {...props}
          uiStrings={uiStrings}
          events={{ ...props.events, onFailed: () => setFailed(true) }}
        />
      </Suspense>
    );
  },
);

export function LazyPointPicker(props: PointPickerProps) {
  const uiStrings = useUiStrings();
  if (!hasWebgl()) return <NoWebgl className={props.className} />;
  return (
    <Suspense fallback={<Fallback className={props.className} />}>
      <Picker {...props} uiStrings={uiStrings} />
    </Suspense>
  );
}
