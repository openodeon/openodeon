/**
 * The map canvas for React, the one module of the admin that imports MapLibre and terra-draw. It is
 * reached only through `import()` (`../lazy-canvas.tsx`), so its chunk loads the first time a map
 * is shown: the map editor, or a place's coordinates.
 *
 * - `MapCanvas`: the editor's canvas (`controller.ts`), with a handle to the camera.
 * - `PointPicker`: a small map that sets one position: a click puts the pin, a drag moves it.
 */
import "maplibre-gl/dist/maplibre-gl.css";
import "./canvas.css";
import * as maplibregl from "maplibre-gl";
import type { MapPosition } from "@openodeon/schema";
import {
  forwardRef,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
} from "react";
import { useLatest } from "../../shell/latest.ts";
import { MapController } from "./controller.ts";
import type { Camera, CanvasEvents, CanvasHandle, OverlayEditing, Scene, Tool } from "./types.ts";

export interface MapCanvasProps {
  scene: Scene;
  tool: Tool;
  /** The feature an area is being drawn for (a point that becomes an area). */
  drawFor: string | null;
  overlay: OverlayEditing | null;
  events: CanvasEvents;
  start: { camera?: Partial<Camera>; frame?: [MapPosition, MapPosition] | null };
  label: string;
  /** MapLibre's interface strings, translated. */
  uiStrings?: Record<string, string>;
  className?: string;
}

export const MapCanvas = forwardRef<CanvasHandle, MapCanvasProps>(function MapCanvas(props, ref) {
  const el = useRef<HTMLDivElement>(null);
  const ctl = useRef<MapController | null>(null);
  // The latest handlers, so the controller made once calls the current ones.
  const events = useLatest(props.events);

  // Made once, from the scene and the start as they are then; the scene and the tool follow
  // through the effects below.
  const make = useEffectEvent(
    (container: HTMLDivElement, proxy: CanvasEvents) =>
      new MapController({
        container,
        scene: props.scene,
        events: proxy,
        start: props.start,
        ...(props.uiStrings ? { uiStrings: props.uiStrings } : {}),
      }),
  );
  useLayoutEffect(() => {
    if (!el.current) return;
    const proxy: CanvasEvents = {
      onSelect: (id) => events.current.onSelect(id),
      onDraw: (tool, g) => events.current.onDraw(tool, g),
      onGeometry: (id, g) => events.current.onGeometry(id, g),
      onDrop: (d, at) => events.current.onDrop(d, at),
      onLimit: (c) => events.current.onLimit(c),
      onOverlay: (id, c) => events.current.onOverlay(id, c),
      onAlignStep: (s) => events.current.onAlignStep(s),
      onMove: () => events.current.onMove?.(),
      onFailed: (r) => events.current.onFailed?.(r),
    };
    const c = make(el.current, proxy);
    ctl.current = c;
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => c.resize());
    ro?.observe(el.current);
    return () => {
      ro?.disconnect();
      c.dispose();
      ctl.current = null;
    };
  }, [events]);

  useEffect(() => ctl.current?.update(props.scene), [props.scene]);
  useEffect(() => ctl.current?.setTool(props.tool, props.drawFor), [props.tool, props.drawFor]);
  useEffect(() => ctl.current?.editOverlay(props.overlay), [props.overlay]);

  useImperativeHandle(
    ref,
    (): CanvasHandle => ({
      camera: () => ctl.current!.camera(),
      size: () => ctl.current!.size(),
      project: (p) => ctl.current!.project(p),
      unproject: (p) => ctl.current!.unproject(p),
      frame: (b, z) => ctl.current?.frame(b, z),
      flyTo: (c, z) => ctl.current?.flyTo(c, z),
      cancel: () => ctl.current?.cancel() ?? false,
      finish: () => ctl.current?.finish() ?? false,
      setCamera: (c) => ctl.current?.setCamera(c),
    }),
    [],
  );

  return (
    <div
      ref={el}
      role="application"
      aria-label={props.label}
      className={props.className}
      data-map-canvas=""
    />
  );
});

export interface PointPickerProps {
  /** The map around the place: its style, without editing. */
  scene: Scene;
  value: MapPosition | null;
  onChange: (p: MapPosition) => void;
  disabled: boolean;
  label: string;
  start: { camera?: Partial<Camera>; frame?: [MapPosition, MapPosition] | null };
  uiStrings?: Record<string, string>;
  className?: string;
}

const noop = () => {};

export function PointPicker(props: PointPickerProps) {
  const el = useRef<HTMLDivElement>(null);
  const ctl = useRef<MapController | null>(null);
  const marker = useRef<maplibregl.Marker | null>(null);
  const latest = useLatest(props);

  // Made once, around the place as it is then.
  const make = useEffectEvent(
    (container: HTMLDivElement) =>
      new MapController({
        container,
        scene: props.scene,
        drawing: false,
        ...(props.uiStrings ? { uiStrings: props.uiStrings } : {}),
        start: props.value ? { camera: { center: props.value, zoom: 16 } } : props.start,
        events: {
          onSelect: noop,
          onDraw: noop,
          onGeometry: noop,
          onDrop: noop,
          onLimit: noop,
          onOverlay: noop,
          onAlignStep: noop,
        },
      }),
  );
  useLayoutEffect(() => {
    if (!el.current) return;
    const c = make(el.current);
    ctl.current = c;
    c.map.on("click", (e) => {
      if (latest.current.disabled) return;
      latest.current.onChange([e.lngLat.lng, e.lngLat.lat]);
    });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => c.resize());
    ro?.observe(el.current);
    return () => {
      ro?.disconnect();
      marker.current?.remove();
      marker.current = null;
      c.dispose();
      ctl.current = null;
    };
  }, [latest]);

  useEffect(() => ctl.current?.update(props.scene), [props.scene]);

  const lng = props.value?.[0];
  const lat = props.value?.[1];
  useEffect(() => {
    const c = ctl.current;
    if (!c) return;
    if (lng === undefined || lat === undefined) {
      marker.current?.remove();
      marker.current = null;
      return;
    }
    if (!marker.current) {
      const m = new maplibregl.Marker({ draggable: !props.disabled, color: "#2563eb" })
        .setLngLat([lng, lat])
        .addTo(c.map);
      m.on("dragend", () => {
        const p = m.getLngLat();
        latest.current.onChange([p.lng, p.lat]);
      });
      marker.current = m;
    } else marker.current.setLngLat([lng, lat]);
    marker.current.setDraggable(!props.disabled);
    if (!c.map.getBounds().contains([lng, lat])) c.flyTo([lng, lat]);
  }, [lng, lat, props.disabled, latest]);

  return <div ref={el} role="application" aria-label={props.label} className={props.className} />;
}
