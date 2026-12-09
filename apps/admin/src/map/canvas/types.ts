/**
 * What the map editor gives its canvas and hears back from it. This module
 * imports nothing of the renderer, so the editor's own chunk stays free of MapLibre and terra-draw,
 * which load with `canvas/index.tsx` only when a map is shown.
 */
import type { MapColors, MapFeatureCollection, MapStyleMap } from "@openodeon/map-style";
import type { MapBounds, MapGeometry, MapPosition } from "@openodeon/schema";
import type { Corners, Pixel } from "../geometry.ts";

/** What the pointer does on the canvas. */
export type Tool = "select" | "point" | "polygon" | "linestring" | "bounds";

export interface Scene {
  colors: MapColors;
  /** The map drawn; its `id` and `placeId` say which features and places belong to it. */
  map: MapStyleMap & { id: string };
  /** Basemap labels' locale. */
  locale: string;
  /** `pmtiles://<absolute url>` of the map's tile file, when it has one. */
  tiles?: string;
  /** An overlay image's URL by media id; an overlay without one is not drawn yet. */
  overlayUrl: (imageId: string) => string | null;
  /** An uploaded icon's URL by media id (a small square variant). */
  iconUrl: (mediaId: string) => string | null;
  collection: MapFeatureCollection;
  selectedId: string | null;
  /** The selected feature, whose shape the pointer edits; null for nothing editable. */
  editing: { id: string; geometry: MapGeometry } | null;
  /** The shapes a pointer snaps to while drawing or editing. */
  snapTo: readonly MapGeometry[];
  /** Drawn as a dashed frame: the map's area. */
  bounds: MapBounds | null;
}

/** An overlay being aligned: its corners shown as handles, and the two-point mode. */
export interface OverlayEditing {
  id: string;
  corners: Corners;
  /** The image's width over its height, for the two-point alignment. */
  aspect: number;
  /** Matching two pairs of points: image, map, image, map. */
  aligning: boolean;
}

export interface CanvasEvents {
  /** A feature (its id, or `place:<id>` for a place drawn from its coordinates) or nothing. */
  onSelect(id: string | null): void;
  /** A shape drawn with a tool, finished. `bounds` gives the rectangle as a polygon. */
  onDraw(tool: Tool, geometry: MapGeometry): void;
  /** The edited feature's shape after a drag, a vertex added, moved or removed. */
  onGeometry(id: string, geometry: MapGeometry): void;
  /** A library row dropped on the map: its drag data and where. */
  onDrop(data: string, at: MapPosition): void;
  /** A drawing reached a limit of the schema (500 points). */
  onLimit(code: "too_many_points"): void;
  /** The overlay's corners after its handles moved. */
  onOverlay(id: string, corners: Corners): void;
  /** The two-point alignment went one step further (1 to 4), or was finished (0). */
  onAlignStep(step: number): void;
  /** The camera moved (for the zoom shown and "use this view"). */
  onMove?(): void;
  /** The renderer could not start (no WebGL). */
  onFailed?(reason: string): void;
}

export interface Camera {
  center: MapPosition;
  zoom: number;
  bearing: number;
  pitch: number;
}

/** What the editor asks of the canvas directly. */
export interface CanvasHandle {
  camera(): Camera;
  /** The canvas's size in CSS pixels. */
  size(): { width: number; height: number };
  project(p: MapPosition): Pixel;
  unproject(p: Pixel): MapPosition;
  /** Frames bounds, or flies to a position at a zoom. */
  frame(b: MapBounds, maxZoom?: number): void;
  flyTo(center: MapPosition, zoom?: number): void;
  /** Cancels a drawing in progress. Returns whether there was one. */
  cancel(): boolean;
  /** Finishes a drawing in progress (a path, with Enter). Returns whether there was one. */
  finish(): boolean;
  /** Puts the camera back to the stored view. */
  setCamera(c: Partial<Camera>): void;
}
