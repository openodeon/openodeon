/** Small helpers every feature shares. */

/** What `enhance` takes: the document, or an element inside it. */
export type Root = Document | Element;

export function documentOf(root: Root): Document {
  return root.nodeType === 9 ? (root as Document) : (root.ownerDocument as Document);
}

export function all<E extends Element = HTMLElement>(root: ParentNode, selector: string): E[] {
  return Array.from(root.querySelectorAll<E>(selector));
}

/** The nearest ancestor of an event's target that matches, or null. */
export function closest<E extends Element = HTMLElement>(
  target: EventTarget | null,
  selector: string,
): E | null {
  const el = target as Element | null;
  return typeof el?.closest === "function" ? el.closest<E>(selector) : null;
}

/** A value as a quoted string of a selector: `[data-x=${quoted(value)}]`. */
export function quoted(value: string): string {
  return `"${value.replace(/["\\]/g, "\\$&")}"`;
}

/**
 * True the first time it is asked about `key` under `name`. Features bind their listeners on the
 * document once and find elements when an event fires, so enhancing again adds nothing and an
 * element the preview morph swapped in works at once.
 */
const seen = new Map<string, WeakSet<object>>();
export function once(name: string, key: object): boolean {
  let set = seen.get(name);
  if (!set) seen.set(name, (set = new WeakSet()));
  if (set.has(key)) return false;
  set.add(key);
  return true;
}

/** A click that should follow the link in place: no modifier, main button, not handled yet. */
export function isPlainClick(e: {
  button?: number;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  defaultPrevented?: boolean;
}): boolean {
  return !e.defaultPrevented && !e.button && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}

/** Animation is welcome: the theme's motion is not off and the visitor did not ask for less. */
export function motionAllowed(doc: Document): boolean {
  if (doc.documentElement.getAttribute("data-motion") === "off") return false;
  return !(doc.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
}

/** Whether the page runs in a frame (the editor's preview). */
export function framed(doc: Document): boolean {
  const win = doc.defaultView;
  return !!win && win.parent !== win;
}
