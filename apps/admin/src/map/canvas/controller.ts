/**
 * The map editor's canvas: MapLibre GL JS drawing the style `buildMapStyle`
 * builds in the browser, so an edit shows before it is saved, and terra-draw for the pointer's
 * shapes. Plain TypeScript over the renderer; `index.tsx` gives it to React.
 *
 * - MapLibre's worker is a file of the admin's build (`setWorkerUrl`), same-origin, so the admin's
 *   `script-src 'self'` lets it start. Tiles come through the PMTiles protocol from the API's own
 *   origin, sprite and glyphs from the admin's assets (`map-assets.ts`).
 * - A new style (colours, background, overlays) replaces the old one by diff, keeping the
 *   features' data and terra-draw's own layers (`transformStyle`).
 * - terra-draw holds only what the pointer works on: the selected feature, in its select mode
 *   (drag it, drag a vertex, add one from a midpoint, remove one with a right click), or the shape
 *   being drawn. The features are drawn by the style, from the store. While a drag runs, the
 *   feature is drawn where the pointer has it; the store gets the shape when the drag ends.
 * - Snapping is ours (`snapPosition`): to the vertices and edges of every other shape on the map,
 *   which terra-draw's own snapping (to shapes of its store) does not reach.
 * - An overlay being aligned has DOM handles: its corners, its centre (move), and a handle that
 *   turns and scales it; and the two-point alignment, four clicks.
 */
import {
  FEATURES_SOURCE,
  MAP_FEATURE_LAYER_IDS,
  buildMapStyle,
  mapSelectionFilters,
  MEDIA_ICON_PREFIX,
  type MapFeatureCollection,
} from "@openodeon/map-style";
import {
  MAP_LINE_POINTS_MAX,
  MAP_POLYGON_POINTS_MAX,
  type MapGeometry,
  type MapPosition,
} from "@openodeon/schema";
import * as maplibregl from "maplibre-gl";
import type {
  GeoJSONSource,
  ImageSource,
  LayerSpecification,
  StyleSpecification,
} from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { Protocol } from "pmtiles";
import {
  TerraDraw,
  TerraDrawLineStringMode,
  TerraDrawPointMode,
  TerraDrawPolygonMode,
  TerraDrawRectangleMode,
  TerraDrawSelectMode,
  type GeoJSONStoreFeatures,
  type TerraDrawMouseEvent,
} from "terra-draw";
import { TerraDrawMapLibreGLAdapter } from "terra-draw-maplibre-gl-adapter";
import assets from "virtual:odeon-map-assets";
import {
  alignCorners,
  cornersCenter,
  imagePointAt,
  moveCorners,
  rotateScaleCorners,
  rotationBetween,
  snapPosition,
  storedGeometry,
  type Corners,
} from "../geometry.ts";
import { DRAG_TYPE } from "../model.ts";
import type { Camera, CanvasEvents, CanvasHandle, OverlayEditing, Scene, Tool } from "./types.ts";

let started = false;
/** The worker and the PMTiles protocol, set once per page. */
function setUp() {
  if (started) return;
  started = true;
  maplibregl.setWorkerUrl(new URL(workerUrl, location.href).href);
  const protocol = new Protocol();
  maplibregl.addProtocol("pmtiles", protocol.tile);
}

/** A URL of this origin made absolute, its `{tokens}` left as they are (`new URL` would escape them). */
const absolute = (path: string) => (path.startsWith("/") ? `${location.origin}${path}` : path);

/** Layers and sources the editor adds over the style: kept when the style changes. */
const OWN = /^(td-|editor-)/;
const BOUNDS_SOURCE = "editor-bounds";

/** terra-draw's mode for each geometry type. */
const MODE_OF: Record<MapGeometry["type"], string> = {
  Point: "point",
  LineString: "linestring",
  Polygon: "polygon",
};

const ACCENT = "#2563eb";

/** The layers a click selects from, top first. */
const PICKABLE = [
  MAP_FEATURE_LAYER_IDS.selectedIcon,
  MAP_FEATURE_LAYER_IDS.icons,
  MAP_FEATURE_LAYER_IDS.mediaIcons,
  MAP_FEATURE_LAYER_IDS.paths,
  MAP_FEATURE_LAYER_IDS.raisedAreas,
  MAP_FEATURE_LAYER_IDS.areas,
];

export interface ControllerOptions {
  container: HTMLElement;
  scene: Scene;
  events: CanvasEvents;
  /** Where the camera starts: the stored view, else these bounds, else the world. */
  start: { camera?: Partial<Camera>; frame?: [MapPosition, MapPosition] | null };
  /** Whether the canvas draws (a mini map for a place's coordinates draws nothing). */
  drawing?: boolean;
  /** MapLibre's interface strings, translated (`Map.locale`). */
  uiStrings?: Record<string, string>;
}

export class MapController implements CanvasHandle {
  readonly map: maplibregl.Map;
  private scene: Scene;
  private events: CanvasEvents;
  private draw: TerraDraw | null = null;
  private tool: Tool = "select";
  /** The feature terra-draw holds for editing, and its shape as last given. */
  private editing: { id: string; key: string } | null = null;
  /** The shape of the edited feature while a drag runs, drawn instead of the stored one. */
  private live: { id: string; geometry: MapGeometry } | null = null;
  private loaded = false;
  private styleKey = "";
  private icons = new Set<string>();
  private overlay: { edit: OverlayEditing; markers: maplibregl.Marker[]; corners: Corners } | null =
    null;
  private align: { image: [number, number][]; map: MapPosition[] } | null = null;
  /** For drawing: what the shape being drawn is for (a new feature, or the area of one). */
  private drawFor: string | null = null;
  private disposed = false;
  /** The click that finished a drawing, which selects nothing. */
  private finishedAt = 0;

  constructor(o: ControllerOptions) {
    setUp();
    this.scene = o.scene;
    this.events = o.events;
    const style = this.style();
    const camera = o.start.camera;
    this.map = new maplibregl.Map({
      container: o.container,
      style,
      ...(camera?.center ? { center: camera.center } : {}),
      ...(camera?.zoom !== undefined ? { zoom: camera.zoom } : { zoom: 1 }),
      ...(camera?.bearing !== undefined ? { bearing: camera.bearing } : {}),
      ...(camera?.pitch !== undefined ? { pitch: camera.pitch } : {}),
      ...(!camera?.center && o.start.frame
        ? { bounds: o.start.frame, fitBoundsOptions: { padding: 48, maxZoom: 17 } }
        : {}),
      attributionControl: { compact: true },
      maxPitch: 85,
      // The editor's own keys (arrows nudge a point) come first: MapLibre's keyboard pans only
      // when the canvas has the focus and nothing is selected (see `keyboardPan`).
      keyboard: true,
      cooperativeGestures: false,
      ...(o.uiStrings ? { locale: o.uiStrings } : {}),
      // For screenshots and tests: what was drawn stays readable.
      canvasContextAttributes: { preserveDrawingBuffer: true },
    });
    // For the end-to-end tests: what the canvas drew is read from the renderer itself.
    Object.defineProperty(o.container, "odeonMap", { value: this.map, configurable: true });
    this.map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");
    this.map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-left");
    this.map.on("error", (e) => {
      // A missing tile or image is not fatal; the console has it.
      const message = e.error?.message ?? "";
      if (message.includes("WebGL")) this.events.onFailed?.(message);
    });
    this.map.on("styleimagemissing", (e) => this.loadIcon(e.id));
    this.map.on("load", () => {
      this.loaded = true;
      this.addOwnLayers();
      this.pushData();
      if (o.drawing !== false) this.startDraw();
      this.applySelection();
      this.syncEditing();
    });
    this.map.on("moveend", () => this.events.onMove?.());
    this.map.on("click", (e) => this.click(e));
    const canvas = this.map.getCanvasContainer();
    canvas.addEventListener("dragover", (e) => {
      if (e.dataTransfer?.types.includes(DRAG_TYPE)) {
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }
    });
    canvas.addEventListener("drop", (e) => {
      const data = e.dataTransfer?.getData(DRAG_TYPE);
      if (!data) return;
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const at = this.unproject({ x: e.clientX - rect.left, y: e.clientY - rect.top });
      this.events.onDrop(data, at);
    });
  }

  // The style

  private style(): StyleSpecification {
    const s = this.scene;
    const style = buildMapStyle({
      colors: s.colors,
      map: s.map,
      locale: s.locale,
      urls: {
        glyphs: absolute(assets.glyphs),
        sprite: absolute(assets.sprite),
        ...(s.tiles ? { tiles: s.tiles } : {}),
        overlay: "odeon-overlay:{imageId}",
      },
    });
    // Overlays point at their media's own address, once it is known.
    const drop = new Set<string>();
    for (const [id, src] of Object.entries(style.sources)) {
      if (src.type !== "image" || !src.url?.startsWith("odeon-overlay:")) continue;
      const url = s.overlayUrl(src.url.slice("odeon-overlay:".length));
      if (url) src.url = absolute(url);
      else drop.add(id);
    }
    if (drop.size) {
      for (const id of drop) delete style.sources[id];
      style.layers = style.layers.filter((l) => !("source" in l) || !drop.has(l.source as string));
    }
    return style;
  }

  /** Puts a new style in place when what it is built from changed. */
  private restyle() {
    const style = this.style();
    const { center: _c, zoom: _z, bearing: _b, pitch: _p, ...rest } = style;
    const key = JSON.stringify(rest);
    if (key === this.styleKey) return;
    this.styleKey = key;
    if (!this.loaded) return;
    this.map.setStyle(rest as StyleSpecification, {
      diff: true,
      transformStyle: (prev, next) => {
        if (!prev) return next;
        const keepSources = Object.fromEntries(
          Object.entries(prev.sources).filter(([id]) => OWN.test(id) || id === FEATURES_SOURCE),
        );
        const keepLayers = prev.layers.filter((l) => OWN.test(l.id));
        return {
          ...next,
          sources: { ...next.sources, ...keepSources },
          layers: [...next.layers, ...keepLayers],
        };
      },
    });
    this.map.once("styledata", () => {
      this.applySelection();
      this.pushData();
    });
  }

  private addOwnLayers() {
    if (this.map.getSource(BOUNDS_SOURCE)) return;
    this.map.addSource(BOUNDS_SOURCE, {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });
    const layer: LayerSpecification = {
      id: "editor-bounds-line",
      type: "line",
      source: BOUNDS_SOURCE,
      paint: { "line-color": ACCENT, "line-width": 1.5, "line-dasharray": [3, 2] },
    };
    this.map.addLayer(layer);
  }

  // Data

  private collection(): MapFeatureCollection {
    const c = this.scene.collection;
    const live = this.live;
    if (!live) return c;
    return {
      ...c,
      features: c.features.map((f) => {
        if (f.properties.id !== live.id) return f;
        if (live.geometry.type === "Polygon" && f.geometry.type === "Point") {
          // An area's label point follows the area only after the drag; it stays meanwhile.
          return f;
        }
        return { ...f, geometry: live.geometry as typeof f.geometry };
      }),
    };
  }

  private pushData() {
    if (!this.loaded) return;
    const src = this.map.getSource<GeoJSONSource>(FEATURES_SOURCE);
    src?.setData(this.collection() as GeoJSON.FeatureCollection);
    const b = this.scene.bounds;
    this.map.getSource<GeoJSONSource>(BOUNDS_SOURCE)?.setData({
      type: "FeatureCollection",
      features: b
        ? [
            {
              type: "Feature",
              properties: {},
              geometry: {
                type: "LineString",
                coordinates: [
                  [b.west, b.south],
                  [b.east, b.south],
                  [b.east, b.north],
                  [b.west, b.north],
                  [b.west, b.south],
                ],
              },
            },
          ]
        : [],
    });
  }

  private applySelection() {
    if (!this.loaded) return;
    for (const [layer, filter] of Object.entries(mapSelectionFilters(this.scene.selectedId))) {
      if (this.map.getLayer(layer)) this.map.setFilter(layer, filter);
    }
  }

  /** An uploaded icon, drawn on a 64 px square at pixel ratio 2, as the style expects. */
  private loadIcon(name: string) {
    if (!name.startsWith(MEDIA_ICON_PREFIX) || this.icons.has(name)) return;
    this.icons.add(name);
    const url = this.scene.iconUrl(name.slice(MEDIA_ICON_PREFIX.length));
    if (!url) return;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (this.disposed) return;
      const c = document.createElement("canvas");
      c.width = 64;
      c.height = 64;
      const ctx = c.getContext("2d")!;
      const s = Math.min(64 / img.width, 64 / img.height);
      ctx.drawImage(
        img,
        (64 - img.width * s) / 2,
        (64 - img.height * s) / 2,
        img.width * s,
        img.height * s,
      );
      if (!this.map.hasImage(name))
        this.map.addImage(name, ctx.getImageData(0, 0, 64, 64), { pixelRatio: 2 });
    };
    img.src = absolute(url);
  }

  /** Takes a new scene: restyles, refills the data, reselects, re-edits as needed. */
  update(scene: Scene) {
    const prev = this.scene;
    this.scene = scene;
    this.restyle();
    if (prev.collection !== scene.collection || prev.bounds !== scene.bounds) {
      // A stored shape replaced the dragged one.
      if (this.live && scene.editing?.id === this.live.id) this.live = null;
      this.pushData();
    }
    if (prev.selectedId !== scene.selectedId) this.applySelection();
    this.syncEditing();
    for (const id of scene.collection.features.flatMap((f) =>
      f.properties.iconKind === "media" ? [f.properties.icon!] : [],
    ))
      if (this.loaded && !this.map.hasImage(id)) this.loadIcon(id);
  }

  // Drawing

  private snapping() {
    return {
      toCustom: (event: TerraDrawMouseEvent) =>
        snapPosition(
          { x: event.containerX, y: event.containerY },
          this.scene.snapTo,
          (p) => this.project(p),
          (p) => this.unproject(p),
        ),
    };
  }

  private startDraw() {
    const adapter = new TerraDrawMapLibreGLAdapter({ map: this.map, coordinatePrecision: 7 });
    const snapping = this.snapping();
    const maxPoints = (max: number) => (f: GeoJSONStoreFeatures) => {
      const g = f.geometry as MapGeometry;
      const n =
        g.type === "Polygon"
          ? (g.coordinates[0]?.length ?? 1) - 1
          : g.type === "LineString"
            ? g.coordinates.length
            : 1;
      if (n > max) {
        this.events.onLimit("too_many_points");
        return { valid: false, reason: "too_many_points" };
      }
      return { valid: true };
    };
    const editFlags = {
      feature: {
        draggable: true,
        coordinates: {
          draggable: true,
          midpoints: true,
          deletable: true,
          snappable: snapping,
        },
      },
    };
    this.draw = new TerraDraw({
      adapter,
      modes: [
        new TerraDrawSelectMode({
          allowManualSelection: false,
          allowManualDeselection: false,
          keyEvents: { deselect: null, delete: null, rotate: null, scale: null },
          flags: {
            point: { feature: { draggable: true } },
            polygon: {
              ...editFlags,
              feature: { ...editFlags.feature, validation: maxPoints(MAP_POLYGON_POINTS_MAX) },
            },
            linestring: {
              ...editFlags,
              feature: { ...editFlags.feature, validation: maxPoints(MAP_LINE_POINTS_MAX) },
            },
          },
          styles: {
            selectedPolygonColor: ACCENT,
            selectedPolygonFillOpacity: 0,
            selectedPolygonOutlineColor: ACCENT,
            selectedPolygonOutlineWidth: 2,
            selectedLineStringColor: ACCENT,
            selectedLineStringWidth: 2,
            selectedLineStringOpacity: 0.6,
            selectedPointColor: ACCENT,
            selectedPointWidth: 6,
            selectedPointOpacity: 0.35,
            selectedPointOutlineColor: "#ffffff",
            selectedPointOutlineWidth: 2,
            selectionPointColor: "#ffffff",
            selectionPointOutlineColor: ACCENT,
            selectionPointWidth: 5,
            selectionPointOutlineWidth: 2,
            midPointColor: ACCENT,
            midPointOutlineColor: "#ffffff",
            midPointWidth: 3,
            midPointOutlineWidth: 1,
          },
        }),
        new TerraDrawPointMode({ editable: false }),
        new TerraDrawPolygonMode({
          snapping,
          validation: maxPoints(MAP_POLYGON_POINTS_MAX),
          keyEvents: { cancel: null, finish: null },
          styles: {
            fillColor: ACCENT,
            fillOpacity: 0.15,
            outlineColor: ACCENT,
            outlineWidth: 2,
            closingPointColor: "#ffffff",
            closingPointOutlineColor: ACCENT,
            closingPointWidth: 5,
            closingPointOutlineWidth: 2,
            snappingPointColor: ACCENT,
            snappingPointWidth: 5,
            snappingPointOutlineColor: "#ffffff",
            snappingPointOutlineWidth: 2,
          },
        }),
        new TerraDrawLineStringMode({
          snapping,
          validation: maxPoints(MAP_LINE_POINTS_MAX),
          keyEvents: { cancel: null, finish: null },
          styles: {
            lineStringColor: ACCENT,
            lineStringWidth: 3,
            closingPointColor: "#ffffff",
            closingPointOutlineColor: ACCENT,
            closingPointWidth: 5,
            closingPointOutlineWidth: 2,
            snappingPointColor: ACCENT,
            snappingPointWidth: 5,
            snappingPointOutlineColor: "#ffffff",
            snappingPointOutlineWidth: 2,
          },
        }),
        new TerraDrawRectangleMode({
          keyEvents: { cancel: null, finish: null },
          styles: { fillColor: ACCENT, fillOpacity: 0.08, outlineColor: ACCENT, outlineWidth: 2 },
        }),
      ],
    });
    this.draw.start();
    this.draw.setMode("select");
    this.draw.on("change", (ids, type, ctx) => {
      if (ctx && "origin" in ctx && ctx.origin === "api") return;
      const ed = this.editing;
      if (!ed || type !== "update" || !ids.includes(ed.id) || !this.draw) return;
      const f = this.draw.getSnapshotFeature(ed.id);
      if (!f) return;
      this.live = { id: ed.id, geometry: f.geometry as MapGeometry };
      this.pushData();
    });
    this.draw.on("finish", (id, ctx) => {
      if (!this.draw) return;
      const f = this.draw.getSnapshotFeature(id);
      if (!f) return;
      const geometry = storedGeometry(f.geometry as MapGeometry);
      if (ctx.action === "draw") {
        this.finishedAt = performance.now();
        const tool = this.tool;
        const target = this.drawFor;
        this.draw.removeFeatures([id]);
        if (tool === "bounds" || !target) this.events.onDraw(tool, geometry);
        else this.events.onGeometry(target, geometry);
        return;
      }
      if (this.editing?.id === String(id)) {
        this.live = { id: String(id), geometry };
        this.pushData();
        this.events.onGeometry(String(id), geometry);
      }
    });
  }

  /** Puts the selected feature in terra-draw for editing, or takes it out. */
  private syncEditing() {
    const draw = this.draw;
    if (!draw || !this.loaded) return;
    const want = this.tool === "select" ? this.scene.editing : null;
    const key = want ? `${want.id}:${JSON.stringify(want.geometry)}` : "";
    if (this.editing?.key === key) return;
    if (this.editing && want && this.editing.id === want.id && draw.hasFeature(want.id)) {
      // The same feature with a new shape: its own drag's answer (already there), or an undo.
      const held = draw.getSnapshotFeature(want.id)?.geometry as MapGeometry | undefined;
      if (!held || JSON.stringify(storedGeometry(held)) !== JSON.stringify(want.geometry)) {
        draw.updateFeatureGeometry(want.id, want.geometry as GeoJSONStoreFeatures["geometry"]);
      }
      this.editing = { id: want.id, key };
      return;
    }
    if (this.editing && draw.hasFeature(this.editing.id)) draw.removeFeatures([this.editing.id]);
    this.editing = null;
    if (!want) return;
    if (draw.getMode() !== "select") draw.setMode("select");
    const [result] = draw.addFeatures([
      {
        id: want.id,
        type: "Feature",
        geometry: want.geometry as GeoJSONStoreFeatures["geometry"],
        properties: { mode: MODE_OF[want.geometry.type] },
      },
    ]);
    if (!result?.valid) return;
    draw.selectFeature(want.id);
    this.editing = { id: want.id, key };
  }

  /**
   * What the pointer does: select, or draw a point, an area, a path or the map's area. `drawFor`
   * names the feature an area is drawn for (a point becoming an area).
   */
  setTool(tool: Tool, drawFor: string | null = null) {
    this.tool = tool;
    this.drawFor = drawFor;
    const draw = this.draw;
    this.map.getCanvas().style.cursor = tool === "select" ? "" : "crosshair";
    if (!draw) return;
    this.live = null;
    if (this.editing && draw.hasFeature(this.editing.id)) draw.removeFeatures([this.editing.id]);
    this.editing = null;
    const mode =
      tool === "polygon"
        ? "polygon"
        : tool === "linestring"
          ? "linestring"
          : tool === "bounds"
            ? "rectangle"
            : "select";
    if (draw.getMode() !== mode) draw.setMode(mode);
    if (mode === "select") this.syncEditing();
  }

  cancel(): boolean {
    const draw = this.draw;
    if (!draw || this.tool === "select") return false;
    const state = draw.getModeState();
    draw.setMode("select");
    for (const f of draw.getSnapshot()) if (f.id !== this.editing?.id) draw.removeFeatures([f.id!]);
    draw.setMode(
      this.tool === "polygon"
        ? "polygon"
        : this.tool === "linestring"
          ? "linestring"
          : this.tool === "bounds"
            ? "rectangle"
            : "select",
    );
    return state === "drawing";
  }

  finish(): boolean {
    const draw = this.draw;
    if (!draw || (this.tool !== "linestring" && this.tool !== "polygon")) return false;
    const drawing = draw
      .getSnapshot()
      .find((f) => f.properties.mode === this.tool && f.id !== this.editing?.id);
    if (!drawing) return false;
    const g = drawing.geometry as MapGeometry;
    // The point under the pointer is not one the organizer placed.
    let geometry: MapGeometry | null = null;
    if (g.type === "LineString" && g.coordinates.length > 2)
      geometry = { type: "LineString", coordinates: g.coordinates.slice(0, -1) };
    if (g.type === "Polygon") {
      const ring = g.coordinates[0]!;
      if (ring.length > 4)
        geometry = { type: "Polygon", coordinates: [[...ring.slice(0, -2), ring[0]!]] };
    }
    if (!geometry) return false;
    draw.removeFeatures([drawing.id!]);
    const target = this.drawFor;
    if (target) this.events.onGeometry(target, storedGeometry(geometry));
    else this.events.onDraw(this.tool, storedGeometry(geometry));
    return true;
  }

  private click(e: maplibregl.MapMouseEvent) {
    if (this.align) return this.alignClick(e);
    if (performance.now() - this.finishedAt < 400) return;
    if (this.tool === "point") {
      const at = snapPosition(
        e.point,
        this.scene.snapTo,
        (p) => this.project(p),
        (p) => this.unproject(p),
      );
      this.events.onDraw(
        "point",
        storedGeometry({ type: "Point", coordinates: at ?? [e.lngLat.lng, e.lngLat.lat] }),
      );
      return;
    }
    if (this.tool !== "select") return;
    const layers = PICKABLE.filter((l) => this.map.getLayer(l));
    const pad = 4;
    const hit = this.map.queryRenderedFeatures(
      [
        [e.point.x - pad, e.point.y - pad],
        [e.point.x + pad, e.point.y + pad],
      ],
      { layers },
    );
    const id = hit[0]?.properties?.id as string | undefined;
    // A click on the edited shape itself (a vertex, a midpoint) keeps it.
    if (!id && this.editing && this.draw) {
      const near = this.draw.getFeaturesAtLngLat(e.lngLat, { pointerDistance: 12 });
      if (near.some((f) => String(f.id) === this.editing!.id)) return;
    }
    this.events.onSelect(id ?? null);
  }

  // Overlays

  /** Shows an overlay's handles, or none. */
  editOverlay(edit: OverlayEditing | null) {
    const prev = this.overlay;
    if (prev && edit && prev.edit.id === edit.id && sameCorners(prev.corners, edit.corners)) {
      prev.edit = edit;
      this.setAligning(edit.aligning);
      return;
    }
    for (const m of prev?.markers ?? []) m.remove();
    this.overlay = null;
    this.setAligning(edit?.aligning ?? false);
    if (!edit) return;
    const markers: maplibregl.Marker[] = [];
    // Pointer handles; the keyboard's way is the two-point alignment and the plan's settings.
    const handle = (cls: string) => {
      const el = document.createElement("div");
      el.className = `odeon-map-handle ${cls}`;
      el.setAttribute("aria-hidden", "true");
      return el;
    };
    const state = { edit, markers, corners: edit.corners };
    this.overlay = state;
    const place = () => {
      const c = state.corners;
      c.forEach((p, i) => markers[i]?.setLngLat(p));
      markers[4]?.setLngLat(cornersCenter(c));
      markers[5]?.setLngLat(rotateHandle(c));
      const src = this.map.getSource<ImageSource>(`overlay-${edit.id}`);
      src?.setCoordinates(c);
    };
    const commit = () => this.events.onOverlay(edit.id, state.corners);
    edit.corners.forEach((p, i) => {
      const m = new maplibregl.Marker({
        element: handle("corner"),
        draggable: true,
      })
        .setLngLat(p)
        .addTo(this.map);
      m.on("drag", () => {
        const { lng, lat } = m.getLngLat();
        state.corners = state.corners.map((c, j) => (j === i ? [lng, lat] : c)) as Corners;
        place();
      });
      m.on("dragend", commit);
      markers.push(m);
    });
    const center = new maplibregl.Marker({ element: handle("move"), draggable: true })
      .setLngLat(cornersCenter(edit.corners))
      .addTo(this.map);
    center.on("drag", () => {
      const { lng, lat } = center.getLngLat();
      state.corners = moveCorners(state.corners, [lng, lat]);
      place();
    });
    center.on("dragend", commit);
    markers.push(center);
    let from: { corners: Corners; at: MapPosition } | null = null;
    const turn = new maplibregl.Marker({ element: handle("rotate"), draggable: true })
      .setLngLat(rotateHandle(edit.corners))
      .addTo(this.map);
    turn.on("dragstart", () => {
      from = { corners: state.corners, at: rotateHandle(state.corners) };
    });
    turn.on("drag", () => {
      if (!from) return;
      const { lng, lat } = turn.getLngLat();
      const { angle, scale } = rotationBetween(from.corners, from.at, [lng, lat]);
      state.corners = rotateScaleCorners(from.corners, angle, scale);
      place();
    });
    turn.on("dragend", () => {
      from = null;
      commit();
    });
    markers.push(turn);
  }

  private setAligning(on: boolean) {
    if (on && !this.align) {
      this.align = { image: [], map: [] };
      this.map.getCanvas().style.cursor = "crosshair";
      this.events.onAlignStep(1);
    } else if (!on && this.align) {
      this.align = null;
      this.map.getCanvas().style.cursor = this.tool === "select" ? "" : "crosshair";
    }
  }

  private alignClick(e: maplibregl.MapMouseEvent) {
    const a = this.align!;
    const o = this.overlay;
    if (!o) return;
    const at: MapPosition = [e.lngLat.lng, e.lngLat.lat];
    const step = a.image.length + a.map.length;
    if (step % 2 === 0) a.image.push(imagePointAt(o.corners, at));
    else a.map.push(at);
    const next = step + 1;
    if (next < 4) {
      this.events.onAlignStep(next + 1);
      return;
    }
    const corners = alignCorners([a.image[0]!, a.image[1]!], [a.map[0]!, a.map[1]!], o.edit.aspect);
    this.align = null;
    this.map.getCanvas().style.cursor = this.tool === "select" ? "" : "crosshair";
    this.events.onAlignStep(0);
    if (corners) this.events.onOverlay(o.edit.id, corners);
  }

  // The camera

  /** The canvas's size in CSS pixels: what "Use this view" measures the view on. */
  size(): { width: number; height: number } {
    const c = this.map.getContainer();
    return { width: c.clientWidth, height: c.clientHeight };
  }

  camera(): Camera {
    const c = this.map.getCenter();
    return {
      center: [c.lng, c.lat],
      zoom: this.map.getZoom(),
      bearing: this.map.getBearing(),
      pitch: this.map.getPitch(),
    };
  }

  setCamera(c: Partial<Camera>) {
    this.map.easeTo({
      ...(c.center ? { center: c.center } : {}),
      ...(c.zoom !== undefined ? { zoom: c.zoom } : {}),
      ...(c.bearing !== undefined ? { bearing: c.bearing } : {}),
      ...(c.pitch !== undefined ? { pitch: c.pitch } : {}),
      duration: matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 400,
    });
  }

  project(p: MapPosition) {
    const { x, y } = this.map.project(p);
    return { x, y };
  }

  unproject(p: { x: number; y: number }): MapPosition {
    const { lng, lat } = this.map.unproject([p.x, p.y]);
    return [lng, lat];
  }

  frame(b: { west: number; south: number; east: number; north: number }, maxZoom = 17) {
    this.map.fitBounds(
      [
        [b.west, b.south],
        [b.east, b.north],
      ],
      { padding: 48, maxZoom, duration: 0 },
    );
  }

  flyTo(center: MapPosition, zoom?: number) {
    this.map.easeTo({ center, ...(zoom !== undefined ? { zoom } : {}), duration: 300 });
  }

  resize() {
    this.map.resize();
  }

  dispose() {
    this.disposed = true;
    for (const m of this.overlay?.markers ?? []) m.remove();
    try {
      this.draw?.stop();
    } catch {
      // Stopped with the map.
    }
    this.map.remove();
  }
}

const sameCorners = (a: Corners, b: Corners) =>
  a.every((p, i) => p[0] === b[i]![0] && p[1] === b[i]![1]);

/** Where the turn-and-scale handle sits: past the middle of the top edge. */
function rotateHandle(c: Corners): MapPosition {
  const top: MapPosition = [(c[0][0] + c[1][0]) / 2, (c[0][1] + c[1][1]) / 2];
  const mid = cornersCenter(c);
  return [top[0] + (top[0] - mid[0]) * 0.25, top[1] + (top[1] - mid[1]) * 0.25];
}
