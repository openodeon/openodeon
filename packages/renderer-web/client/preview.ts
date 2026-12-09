/**
 * The frame's side of the editor's clicks and keys. A click inside a block, the header
 * or the footer tells the editor which one. Links never navigate the frame: a link to a path of
 * the site asks the editor to open it, a link to another site does nothing, and an anchor of the
 * page scrolls as usual. A click on a link the runtime already handled (the back link) stays with
 * it. Escape that nothing in the page used goes to the editor. A form posts nothing.
 */
import {
  PREVIEW_ESCAPE,
  PREVIEW_OPEN,
  PREVIEW_REGIONS,
  PREVIEW_SELECT,
  type PreviewFrameMessage,
  type PreviewRegion,
  type PreviewTarget,
} from "../src/preview-messages.ts";
import { closest, quoted } from "./dom.ts";

const BLOCK_ATTR = "data-block-id";
const REGION_ATTR = "data-odeon-region";

/** The innermost block around an event's target, else the header or the footer, else null. */
export function targetAt(target: EventTarget | null): PreviewTarget | null {
  const el = closest(target, `[${BLOCK_ATTR}],[${REGION_ATTR}]`);
  const blockId = el?.getAttribute(BLOCK_ATTR);
  if (blockId) return { blockId };
  const region = el?.getAttribute(REGION_ATTR) as PreviewRegion | null | undefined;
  return region && PREVIEW_REGIONS.includes(region) ? { region } : null;
}

/** The element a target names, or null. */
export function elementOf(doc: Document, target: Partial<PreviewTarget>): HTMLElement | null {
  if (typeof target.blockId === "string")
    return doc.querySelector(`[${BLOCK_ATTR}=${quoted(target.blockId)}]`);
  return target.region ? doc.querySelector(`[${REGION_ATTR}="${target.region}"]`) : null;
}

/**
 * Where a link followed from `current` would go: `"same"` for an anchor of this document,
 * `{ path, query }` for a path of the site, `"away"` for anything else. The site's own endpoints
 * (`/_/...`) are not pages.
 */
export function linkTarget(
  current: string,
  href: string,
): "same" | "away" | { path: string; query: string } {
  if (href.startsWith("#")) return "same";
  let from: URL;
  let to: URL;
  try {
    from = new URL(current);
    to = new URL(href, from);
  } catch {
    return "away";
  }
  if (to.origin !== from.origin || !/^https?:$/.test(to.protocol)) return "away";
  if (to.pathname === from.pathname && to.search === from.search && to.hash) return "same";
  if (to.pathname === "/_" || to.pathname.startsWith("/_/")) return "away";
  return { path: to.pathname, query: to.search.slice(1) };
}

/** Wires the frame's clicks, submits and Escape to `post`. */
export function initPreviewClicks(win: Window, post: (message: PreviewFrameMessage) => void): void {
  const doc = win.document;
  doc.addEventListener("click", (e) => {
    const target = targetAt(e.target);
    if (target) post({ type: PREVIEW_SELECT, ...target });
    if (e.defaultPrevented) return;
    const link = closest(e.target, "a[href]");
    if (!link) return;
    const to = linkTarget(win.location.href, link.getAttribute("href") ?? "");
    if (to === "same") return;
    e.preventDefault();
    if (to !== "away") post({ type: PREVIEW_OPEN, ...to });
  });
  // A middle click would open the link in a tab of its own.
  doc.addEventListener("auxclick", (e) => {
    if (closest(e.target, "a[href]")) e.preventDefault();
  });
  doc.addEventListener("submit", (e) => e.preventDefault());
  // On the window, after the document's listeners: the menu marks an Escape it used.
  win.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !e.defaultPrevented) post({ type: PREVIEW_ESCAPE });
  });
}
