/**
 * The map's hook in the runtime. The map itself is `map.{hash}.js`, a module of its own
 * outside the runtime's budget, which `[data-odeon-map-module]` names. The runtime imports it
 * when a `[data-odeon-map]` frame comes within a screen of the viewport, or at once when the
 * address selects a feature (`?feature=`). A page without a map never loads it.
 *
 * Without WebGL, without the module's address, or when the module fails to load, the frames are
 * hidden and the list under each is the page, as without script.
 */
import { all, documentOf, type Root } from "./dom.ts";
import { MAP, MAP_MODULE_ATTR } from "./hooks.ts";

/** What `map.{hash}.js` exports. */
export interface MapModule {
  enhance(doc: Document): void;
}

const FEATURE_PARAM = "feature";

const modules = new WeakMap<Document, Promise<MapModule | null>>();
const failed = new WeakSet<Document>();
const watching = new WeakMap<Document, IntersectionObserver>();

/** Whether the browser can draw a map. */
export function canDraw(doc: Document): boolean {
  try {
    const canvas = doc.createElement("canvas");
    return !!(canvas.getContext("webgl2") ?? canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

/** Forgets what the hook knows of a document: tests load page after page into one. */
export function forgetMap(doc: Document): void {
  modules.delete(doc);
  failed.delete(doc);
  watching.get(doc)?.disconnect();
  watching.delete(doc);
}

function hide(doc: Document): void {
  failed.add(doc);
  for (const frame of all(doc, MAP)) frame.hidden = true;
}

/** Imports the module once per document; `import` is the dynamic import, swapped in tests. */
function load(
  doc: Document,
  url: string,
  importer: (url: string) => Promise<unknown>,
): Promise<MapModule | null> {
  let module = modules.get(doc);
  if (!module) {
    module = importer(url).then(
      (m) => m as MapModule,
      () => null,
    );
    modules.set(doc, module);
  }
  return module;
}

export function enhance(
  root: Root,
  importer: (url: string) => Promise<unknown> = (url) => import(/* @vite-ignore */ url),
): void {
  const doc = documentOf(root);
  const frames = all(doc, MAP);
  if (!frames.length) return;
  if (failed.has(doc)) return hide(doc);
  const url = frames.map((f) => f.getAttribute(MAP_MODULE_ATTR)).find(Boolean);
  if (!url || !canDraw(doc)) return hide(doc);
  const start = () =>
    void load(doc, url, importer).then((m) => {
      if (!m) return hide(doc);
      try {
        m.enhance(doc);
      } catch {
        hide(doc);
      }
    });
  const win = doc.defaultView;
  const asked = new URLSearchParams(win?.location.search ?? "").has(FEATURE_PARAM);
  if (modules.has(doc) || asked || !win || !("IntersectionObserver" in win)) return start();
  let observer = watching.get(doc);
  if (!observer) {
    observer = new win.IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        observer!.disconnect();
        start();
      },
      { rootMargin: "100% 0px" },
    );
    watching.set(doc, observer);
  }
  for (const frame of frames) observer.observe(frame);
}
