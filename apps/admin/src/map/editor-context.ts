/**
 * What the map editor's panes share besides the store: the selection, the tool, the canvas, the
 * overlay being aligned, what the role may do, and the data around the map (places, collection
 * items, media). Made by `editor/use-editor-state.ts`.
 */
import type { MapColors } from "@openodeon/map-style";
import type { MapTarget } from "@openodeon/schema";
import { createContext, useContext } from "react";
import type { Resource } from "../content/resources.ts";
import type { EditAccess } from "../editor/widgets/context.ts";
import type { CanvasHandle, Tool } from "./canvas/types.ts";
import type { MapItem } from "./model.ts";

export interface OverlayState {
  id: string;
  aligning: boolean;
  /** The step of the two-point alignment, 1 to 4; 0 when not matching. */
  step: number;
}

export interface MapEditor {
  access: EditAccess;
  canPublish: boolean;
  /** The content locale translatable fields are edited in. */
  locale: string;
  /** The colours the map is drawn in now (the website's or the app's). */
  colors: MapColors;
  setLocale(locale: string): void;
  selection: string | null;
  select(id: string | null, options?: { reveal?: boolean }): void;
  tool: Tool;
  drawFor: string | null;
  setTool(tool: Tool, drawFor?: string | null): void;
  canvas(): CanvasHandle | null;
  zoom: number;
  overlay: OverlayState | null;
  setOverlay(o: OverlayState | null): void;
  /** Says a short text to screen readers. */
  announce(text: string): void;
  /** Shows a short message over the map (a refused edit, a limit). */
  notify(text: string, tone?: "info" | "danger"): void;
  places: readonly Resource[];
  /** Items of the collections the library lists, by feed name. */
  items: Record<string, Resource[]>;
  collections: readonly Resource[];
  /** The collections whose items the library lists, by key. */
  shown: readonly string[];
  setShown(keys: string[]): void;
  library: readonly MapItem[];
  /** A target's name in the content locale. */
  targetLabel(target: MapTarget): string | null;
  /** Puts an item of the library on the map at a position, or the map's centre. */
  place(target: MapTarget, at?: [number, number]): void;
}

export const MapEditorContext = createContext<MapEditor | null>(null);

export function useMapEditor(): MapEditor {
  const v = useContext(MapEditorContext);
  if (!v) throw new Error("useMapEditor outside the map editor");
  return v;
}
