/**
 * The frame's half of the editor's live preview. Only in `preview.js`, never in the
 * public `site.js`.
 *
 * The editor renders the draft itself and posts `odeon:render` with the whole document. The page
 * is morphed in place (`morph.ts`), `odeon:enhance` is fired on the document so the runtime sets
 * up what is new, and the frame answers `odeon:rendered`, or `odeon:render-error` when the morph
 * threw. `odeon:reveal` scrolls to a block or a region and outlines it. An app screen
 * (`data-app-screen` on the document) tells the editor how far it is scrolled (`odeon:scroll`).
 *
 * Who talks to whom. The frame is sandboxed, its origin is opaque. `preview.html` is served with
 * `frame-ancestors 'self'`, so the one window that can be its parent is a page of the origin the
 * document came from. The frame therefore takes messages only when `event.source` is
 * `window.parent` and `event.origin` is the origin of its own address, and posts to that origin
 * and no other. A document without such an address (`about:srcdoc`, `blob:`) falls back to the
 * source check alone and posts with `*`: its messages hold ids and paths only.
 */
import {
  isPreviewRenderMessage,
  isPreviewRevealMessage,
  PREVIEW_READY,
  PREVIEW_RENDER_ERROR,
  PREVIEW_RENDERED,
  PREVIEW_SCROLL,
  type PreviewFrameMessage,
  type PreviewRevealMessage,
} from "../src/preview-messages.ts";
import { all, motionAllowed, once } from "./dom.ts";
import { ENHANCE_EVENT, RUNTIME_ATTR } from "./hooks.ts";
import { APP_SCREEN_ATTR, morphDocument, REVEALED_ATTR } from "./morph.ts";
import { elementOf, initPreviewClicks } from "./preview.ts";

const OUTLINE = `[${REVEALED_ATTR}]{outline:2px solid #2f6fed;outline-offset:-2px}`;

/** The origin of the page that frames this one, or `*` when the document's address names none. */
export function parentOrigin(win: Window): string {
  try {
    const url = new URL(win.location.href);
    return /^https?:$/.test(url.protocol) ? url.origin : "*";
  } catch {
    return "*";
  }
}

function reveal(doc: Document, message: PreviewRevealMessage): void {
  const el = elementOf(doc, message);
  for (const old of all(doc, `[${REVEALED_ATTR}]`))
    if (old !== el) old.removeAttribute(REVEALED_ATTR);
  if (!el) return;
  el.setAttribute(REVEALED_ATTR, "");
  el.scrollIntoView?.({ block: "nearest", behavior: motionAllowed(doc) ? "smooth" : "auto" });
}

/** Starts the bridge. Does nothing when the page is not framed, or a second time. */
export function initBridge(win: Window): void {
  if (win.parent === win || !once("bridge", win)) return;
  const doc = win.document;
  const origin = parentOrigin(win);
  const post = (message: PreviewFrameMessage) => win.parent.postMessage(message, origin);

  // What `preview.html` itself holds stays through every morph, with the outline's rule.
  for (const el of Array.from(doc.head.children)) el.setAttribute(RUNTIME_ATTR, "");
  const style = doc.createElement("style");
  style.setAttribute(RUNTIME_ATTR, "");
  style.textContent = OUTLINE;
  doc.head.append(style);

  // An app screen says how far it is scrolled: once a frame while it moves, and after a render.
  const appScreen = () => doc.documentElement.getAttribute(APP_SCREEN_ATTR);
  let told = false;
  const tellScroll = () => {
    told = false;
    if (appScreen() !== null) post({ type: PREVIEW_SCROLL, y: Math.round(win.scrollY) });
  };
  win.addEventListener(
    "scroll",
    () => {
      if (told) return;
      told = true;
      win.requestAnimationFrame(tellScroll);
    },
    { passive: true },
  );

  win.addEventListener("message", (event: MessageEvent) => {
    if (event.source !== win.parent || (origin !== "*" && event.origin !== origin)) return;
    const data: unknown = event.data;
    if (isPreviewRevealMessage(data)) return reveal(doc, data);
    if (!isPreviewRenderMessage(data)) return;
    try {
      morphDocument(doc, data.html);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return post({ type: PREVIEW_RENDER_ERROR, id: data.id, message });
    }
    tellScroll();
    // A listener that throws is the browser's to report: the DOM is the new render by then.
    doc.dispatchEvent(new (win as Window & typeof globalThis).CustomEvent(ENHANCE_EVENT));
    post({ type: PREVIEW_RENDERED, id: data.id });
  });
  initPreviewClicks(win, post);
  post({ type: PREVIEW_READY });
}
