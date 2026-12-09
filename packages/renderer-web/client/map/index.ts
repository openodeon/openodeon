/**
 * The map module, `map.{hash}.js`: MapLibre GL JS, the PMTiles protocol and the style
 * builder, imported by the runtime's map hook (`../map.ts`) when a map comes near the viewport.
 * Not part of the runtime's budget; it has its own (`scripts/client-size.ts`).
 *
 * Content Security Policy. MapLibre's worker is a file beside this one (`map-worker.{hash}.js`),
 * started as a module worker from this origin: `worker-src 'self'`, no `blob:`, no `eval`. Its
 * stylesheet is a file too (`map.{hash}.css`), linked once. Every request it makes is to this
 * origin: the style, tiles through `pmtiles://`, glyphs, the sprite and media.
 *
 * What it does with each `[data-odeon-map]` frame, from the frame's `MapConfig`:
 *
 * - draws the server's style (`style`), or the page's own (`fallback`, the feature layers on the
 *   theme's background) when the server named none; keeps the camera's centre in `bounds` and
 *   its zoom no further out than the whole of them; fills the
 *   `features` source and adds the uploaded icons (64 × 64 at pixel ratio 2); opens on
 *   `opening` (the map's view, else its features) fitted to the frame, with its bearing and pitch;
 * - controls: zoom and compass, locate (the position is asked for only when it is pressed) and
 *   the compact attribution; an `inline` map lets page scroll pass (cooperative gestures);
 * - selection: a click hit-tests `MAP_FEATURE_LAYER_IDS` and selects with `mapSelectionFilters`,
 *   marks the list's row, writes `?feature=<id>` with `replaceState`, and opens the item's quick
 *   view when its row links to a detail page (else a popup with its name). A row's "Show on map"
 *   flies to its feature and selects it. An address with `?feature=` opens the map on it.
 *
 * Anything that fails before the map is drawn (no WebGL context, a style that cannot load) hides
 * the frame: the list is the page.
 */
import type { MapFeatureCollection } from "@openodeon/map-style";
import {
  emptyGlyphRange,
  MAP_FEATURE_LAYER_IDS,
  mapClampCenter,
  mapFeatureBounds,
  mapMinZoom,
  mapSelectionFilters,
  type MapOpeningView,
} from "@openodeon/map-style/runtime";
import {
  addProtocol,
  GeolocateControl,
  LngLat,
  Map as MapLibre,
  NavigationControl,
  Popup,
  setWorkerUrl,
  type MapGeoJSONFeature,
  type StyleSpecification,
} from "maplibre-gl";
import { Protocol } from "pmtiles";
import type { MapConfig } from "../../src/map-config.ts";
import { all, closest, motionAllowed, once } from "../dom.ts";
import {
  MAP,
  MAP_CONFIG,
  MAP_FEATURE_ATTR,
  MAP_SELECTED_ATTR,
  MAP_SHOW,
  QUICK_LINK,
  RUNTIME_ATTR,
} from "../hooks.ts";
import { addIcons } from "./icons.ts";
import { FEATURE_PARAM, readStyleUrls, withFeature } from "./urls.ts";

/** File names beside this module, set by `scripts/build-client.ts`. */
declare const __ODEON_MAP_WORKER__: string;
declare const __ODEON_MAP_CSS__: string;

const GLYPHS_SCHEME = "odeon-glyphs";

interface Instance {
  frame: HTMLElement;
  config: string;
  map: MapLibre;
  features: MapFeatureCollection;
  popup: Popup | null;
  selected: string | null;
}

const instances = new Map<HTMLElement, Instance>();

/** Once per page: the stylesheet, the worker, the `pmtiles://` and glyph protocols. */
function setUp(doc: Document): void {
  if (!once("map-module", doc)) return;
  const link = doc.createElement("link");
  link.rel = "stylesheet";
  link.href = new URL(__ODEON_MAP_CSS__, import.meta.url).href;
  link.setAttribute(RUNTIME_ATTR, "");
  doc.head.append(link);
  setWorkerUrl(new URL(__ODEON_MAP_WORKER__, import.meta.url).href);
  addProtocol("pmtiles", new Protocol().tile);
  // A glyph range the server has no file for draws nothing, rather than failing the tile.
  addProtocol(GLYPHS_SCHEME, async (params, abort) => {
    const url = params.url.slice(`${GLYPHS_SCHEME}://`.length);
    const [, fontstack = "", range = ""] = /\/([^/]+)\/([0-9]+-[0-9]+)\.pbf$/.exec(url) ?? [];
    const res = await fetch(url, { signal: abort.signal }).catch(() => null);
    if (res?.ok) return { data: await res.arrayBuffer() };
    return { data: emptyGlyphRange(decodeURIComponent(fontstack), range).buffer as ArrayBuffer };
  });
  bindRows(doc);
}

function configOf(frame: HTMLElement): { text: string; config: MapConfig } | null {
  const text = frame.querySelector(MAP_CONFIG)?.textContent ?? "";
  try {
    return { text, config: JSON.parse(text) as MapConfig };
  } catch {
    return null;
  }
}

const blockOf = (frame: Element): ParentNode =>
  frame.closest("[data-block-id]") ?? frame.closest("section") ?? frame.parentElement ?? frame;

const rowsOf = (frame: Element) => all(blockOf(frame), `[${MAP_FEATURE_ATTR}]`);

/**
 * The style the frame draws, its URLs read here: the server's, or the one the page holds. Throws
 * when the server's cannot be read: the frame is hidden.
 */
async function styleOf(doc: Document, config: MapConfig): Promise<StyleSpecification> {
  const at = {
    base: doc.baseURI,
    rewrite: config.rewrite ?? [],
    glyphs: (url: string) => `${GLYPHS_SCHEME}://${url}`,
  };
  if (config.fallback) return readStyleUrls(config.fallback as StyleSpecification, at);
  const res = await fetch(config.style ?? "", { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`map style: ${res.status}`);
  return readStyleUrls((await res.json()) as StyleSpecification, at);
}

/** An uploaded icon at 128 × 128 pixels, or undefined when it cannot be had. */
async function readIcon(url: string): Promise<ImageBitmap | undefined> {
  const res = await fetch(url);
  if (!res.ok) return undefined;
  return createImageBitmap(await res.blob(), { resizeWidth: 128, resizeHeight: 128 });
}

function writeAddress(doc: Document, id: string | null): void {
  const win = doc.defaultView;
  if (!win) return;
  try {
    const url = withFeature(win.location.href, id);
    if (url !== win.location.href) win.history.replaceState(win.history.state, "", url);
  } catch {
    // A sandboxed frame may refuse; the selection still shows.
  }
}

function select(
  inst: Instance,
  id: string | null,
  how: { from: "map" | "row" | "address"; at?: [number, number]; instant?: boolean },
): void {
  const doc = inst.frame.ownerDocument;
  const known = id !== null && inst.features.features.some((f) => f.properties.id === id);
  const chosen = known ? id : null;
  inst.selected = chosen;
  for (const [layer, filter] of Object.entries(mapSelectionFilters(chosen))) {
    if (inst.map.getLayer(layer)) inst.map.setFilter(layer, filter);
  }
  inst.popup?.remove();
  inst.popup = null;
  let row: HTMLElement | null = null;
  for (const r of rowsOf(inst.frame)) {
    const mine = r.getAttribute(MAP_FEATURE_ATTR) === chosen;
    r.toggleAttribute(MAP_SELECTED_ATTR, mine);
    if (mine) row = r;
  }
  if (how.from !== "address") writeAddress(doc, chosen);
  if (!chosen) return;
  const area = mapFeatureBounds(inst.features, chosen);
  if (how.from !== "map" && area) {
    const animate = !how.instant && motionAllowed(doc);
    const [[w, s], [e, n]] = area;
    if (w === e && s === n) {
      inst.map.flyTo({
        center: [w, s],
        zoom: Math.max(inst.map.getZoom(), 17),
        animate,
        essential: false,
      });
    } else {
      inst.map.fitBounds(area, { padding: 48, maxZoom: 18, animate });
    }
  }
  if (how.from !== "map") return;
  const link = row?.querySelector<HTMLAnchorElement>(QUICK_LINK);
  if (link) {
    link.click();
    return;
  }
  // The name, whether or not the map draws it.
  const label = inst.features.features.find((f) => f.properties.id === chosen && f.properties.name)
    ?.properties.name;
  if (label && how.at) {
    inst.popup = new Popup({ closeButton: true, offset: 16 })
      .setLngLat(how.at)
      .setText(label)
      .addTo(inst.map);
  }
}

/** The camera's limit of `bounds` for a map drawn in `container` (`mapMinZoom`, `mapClampCenter`). */
function constrain(container: HTMLElement, bounds: [[number, number], [number, number]]) {
  return (at: LngLat, zoom: number) => {
    const [lng, lat] = mapClampCenter(bounds, [at.lng, at.lat]);
    const size = { width: container.clientWidth, height: container.clientHeight };
    return { center: new LngLat(lng, lat), zoom: Math.max(zoom, mapMinZoom(bounds, size)) };
  };
}

/**
 * Opens the map on `view`: the box fitted to the frame with the
 * map's bearing, then, under a tilt, zoomed out and moved until the box's four corners are inside
 * the padding. The camera's limit keeps it from zooming out past the map's whole area.
 */
function open(map: MapLibre, view: MapOpeningView): void {
  const { bounds, padding, maxZoom, bearing, pitch } = view;
  const camera = map.cameraForBounds(bounds, { padding, bearing, maxZoom });
  if (!camera) return;
  map.jumpTo({ ...camera, bearing, pitch });
  if (pitch <= 0) return;
  const { clientWidth: width, clientHeight: height } = map.getContainer();
  const [[w, s], [e, n]] = bounds;
  const corners: [number, number][] = [
    [w, s],
    [e, s],
    [e, n],
    [w, n],
  ];
  for (let i = 0; i < 6; i++) {
    const points = corners.map((c) => map.project(c));
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const room = Math.min(
      (width - 2 * padding) / Math.max(x1 - x0, 1),
      (height - 2 * padding) / Math.max(y1 - y0, 1),
    );
    const inX = x0 >= padding - 1 && x1 <= width - padding + 1;
    const inY = y0 >= padding - 1 && y1 <= height - padding + 1;
    if (room >= 0.99 && inX && inY) return;
    map.jumpTo({
      center: map.unproject([(x0 + x1) / 2, (y0 + y1) / 2]),
      zoom: Math.min(map.getZoom() + Math.log2(Math.min(room, 1)), maxZoom),
    });
  }
}

/** The clicked feature: the topmost of the feature layers under the pointer. */
function hit(map: MapLibre, point: { x: number; y: number }): MapGeoJSONFeature | undefined {
  const layers = Object.values(MAP_FEATURE_LAYER_IDS).filter((l) => map.getLayer(l));
  const box: [[number, number], [number, number]] = [
    [point.x - 4, point.y - 4],
    [point.x + 4, point.y + 4],
  ];
  return map.queryRenderedFeatures(box, { layers })[0];
}

/** Rows' "Show on map": once per document, found when clicked. */
function bindRows(doc: Document): void {
  doc.addEventListener("click", (e) => {
    const button = closest(e.target, MAP_SHOW);
    if (!button) return;
    const row = closest(button, `[${MAP_FEATURE_ATTR}]`);
    const id = row?.getAttribute(MAP_FEATURE_ATTR);
    const inst = [...instances.values()].find((i) => blockOf(i.frame).contains(button));
    if (!id || !inst) return;
    e.preventDefault();
    inst.frame.scrollIntoView({
      block: "nearest",
      behavior: motionAllowed(doc) ? "smooth" : "auto",
    });
    select(inst, id, { from: "row" });
  });
}

const NOTE_MS = 6000;
const noteTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

/** A short message over the map (the locate button's failures), gone after a few seconds. */
function note(frame: HTMLElement, text: string | undefined): void {
  if (!text) return;
  let el = frame.querySelector<HTMLElement>(".map-note");
  if (!el) {
    el = frame.ownerDocument.createElement("p");
    el.className = "map-note";
    el.setAttribute("role", "status");
    el.setAttribute(RUNTIME_ATTR, "");
    frame.append(el);
  }
  el.textContent = text;
  el.hidden = false;
  clearTimeout(noteTimers.get(frame));
  const shown = el;
  noteTimers.set(
    frame,
    setTimeout(() => {
      shown.hidden = true;
    }, NOTE_MS),
  );
}

function showRows(frame: HTMLElement, shown: boolean): void {
  for (const button of all(blockOf(frame), MAP_SHOW)) button.hidden = !shown;
}

async function draw(frame: HTMLElement, text: string, config: MapConfig): Promise<void> {
  const doc = frame.ownerDocument;
  const style = await styleOf(doc, config);
  // The frame was changed or removed while the style loaded.
  if (!frame.isConnected || configOf(frame)?.text !== text) return;
  const container = doc.createElement("div");
  container.setAttribute(RUNTIME_ATTR, "");
  frame.append(container);
  const inline = config.variant === "inline";
  let map: MapLibre;
  try {
    map = new MapLibre({
      container,
      style,
      // The camera's limit: the centre inside the bounds, so a feature at the edge can
      // be centred, and no further out than the whole area.
      ...(config.bounds ? { transformConstrain: constrain(container, config.bounds) } : {}),
      cooperativeGestures: inline,
      attributionControl: { compact: true },
      locale: config.locale,
      maplibreLogo: false,
      fadeDuration: motionAllowed(doc) ? 300 : 0,
      dragRotate: !inline,
      pitchWithRotate: !inline,
    });
  } catch {
    container.remove();
    frame.hidden = true;
    return;
  }
  const inst: Instance = {
    frame,
    config: text,
    map,
    features: config.features,
    popup: null,
    selected: null,
  };
  instances.set(frame, inst);
  // The MapLibre map, as a property of the frame (not in the markup): what a browser test or a
  // console reads the camera from.
  Object.defineProperty(frame, "odeonMap", { value: map, configurable: true });
  map.addControl(new NavigationControl({ visualizePitch: true }), "top-right");
  const locate = new GeolocateControl({
    positionOptions: { enableHighAccuracy: true },
    showAccuracyCircle: true,
  });
  map.addControl(locate, "top-right");
  // MapLibre only greys its button out: say why, briefly, in the frame.
  locate.on("error", () => note(frame, config.notes?.locateFailed));
  locate.on("outofmaxbounds", () => note(frame, config.notes?.locateOutside));
  // An icon a feature names that is not there yet draws nothing instead of a warning.
  map.on("styleimagemissing", (e) => {
    if (!map.hasImage(e.id)) map.addImage(e.id, { width: 1, height: 1, data: new Uint8Array(4) });
  });
  map.on("load", () => {
    const source = map.getSource("features") as { setData(d: unknown): void } | undefined;
    source?.setData(config.features);
    void addIcons(map, config.icons, readIcon);
    showRows(frame, true);
    const win = doc.defaultView;
    const asked = new URLSearchParams(win?.location.search ?? "").get(FEATURE_PARAM);
    // A selected feature (a shared link) wins over the map's opening view.
    const known = !!asked && config.features.features.some((f) => f.properties.id === asked);
    if (config.opening && !known) open(map, config.opening);
    if (asked) select(inst, asked, { from: "address", instant: true });
    frame.setAttribute("data-odeon-map-ready", "");
  });
  map.on("click", (e) => {
    const f = hit(map, e.point);
    const id = (f?.properties as { id?: string } | undefined)?.id ?? null;
    select(inst, id, { from: "map", at: [e.lngLat.lng, e.lngLat.lat] });
  });
  map.on("mousemove", (e) => {
    map.getCanvas().style.cursor = hit(map, e.point) ? "pointer" : "";
  });
}

/** Draws each frame once; a frame whose config changed (the preview's morph) is drawn again. */
export function enhance(doc: Document): void {
  setUp(doc);
  for (const [frame, inst] of instances) {
    if (!frame.isConnected) {
      inst.map.remove();
      instances.delete(frame);
    }
  }
  for (const frame of all(doc, MAP)) {
    const read = configOf(frame);
    if (!read) {
      frame.hidden = true;
      continue;
    }
    const inst = instances.get(frame);
    if (inst && inst.config === read.text && inst.map.getContainer().isConnected) {
      // A morph put the server's state back on the rows.
      showRows(frame, true);
      select(inst, inst.selected, { from: "address" });
      continue;
    }
    if (inst) {
      inst.map.remove();
      instances.delete(frame);
    }
    for (const old of all(frame, `[${RUNTIME_ATTR}]`)) old.remove();
    void draw(frame, read.text, read.config).catch(() => {
      frame.hidden = true;
    });
  }
}
