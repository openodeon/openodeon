/**
 * The preview's re-render: brings the framed page in line with a freshly rendered document
 * without loading it, so the scroll position, the focus, an open menu and a carousel's position
 * survive an edit.
 *
 * - The `<html>` attributes are set from the new document. The runtime's own stay: the `js` and
 *   `nav-open` classes and `--header-h`.
 * - `<head>` children are matched by `outerHTML`. An unchanged one (the stylesheet, a font) is not
 *   touched, so nothing flashes. A changed one is replaced in place. A script that is not a data
 *   block is never taken over.
 * - `<body>` is morphed with idiomorph, which keeps elements and patches what differs. State the
 *   runtime owns (`RUNTIME_STATE`) is carried onto the incoming node first, so the morph does not
 *   reset it. Elements marked `data-odeon-runtime` are never removed.
 *
 * - What the visitor entered in a form of the runtime stays: the text of a field, a ticked box, a
 *   chosen option (`answered`). The incoming document holds none of it, and taking its state would
 *   empty the form at every edit.
 *
 * What the runtime writes into the page (the language banner, the countdown's clock, the carousel's buttons) is not carried: the `odeon:enhance` event that follows a morph writes it again.
 */
import { Idiomorph } from "idiomorph";
import { isRestorable } from "./forms.ts";
import { FORM, RUNTIME_ATTR, RUNTIME_STATE } from "./hooks.ts";

/** Set by the bridge on the element the editor asked to outline. Carried like runtime state. */
export const REVEALED_ATTR = "data-odeon-revealed";

const isRuntime = (node: Node): boolean =>
  node.nodeType === 1 && (node as Element).hasAttribute(RUNTIME_ATTR);

function copyAttribute(from: Element, to: Element, name: string): void {
  const value = from.getAttribute(name);
  if (value === null) to.removeAttribute(name);
  else if (to.getAttribute(name) !== value) to.setAttribute(name, value);
}

/** Copies the runtime's state of `live` onto `incoming`, before the morph applies `incoming`. */
export function carryState(live: Element, incoming: Element): void {
  if (live.tagName !== incoming.tagName) return;
  for (const name of [...RUNTIME_STATE.attributes, REVEALED_ATTR]) {
    if (live.hasAttribute(name) || incoming.hasAttribute(name)) copyAttribute(live, incoming, name);
  }
  for (const c of RUNTIME_STATE.classes) incoming.classList.toggle(c, live.classList.contains(c));
  // `classList.toggle` leaves an empty `class` behind on an element that had none.
  if (incoming.getAttribute("class") === "" && !live.hasAttribute("class"))
    incoming.removeAttribute("class");
}

const CONTROLS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

/**
 * Whether `attr` of `el` is the visitor's answer in a form of the runtime: the value of a text
 * field, `checked` of a box or a radio button, `selected` of an option. The `value` of a box or a
 * radio button says which choice it is, and is the page's.
 */
export function answered(el: Element, attr: string): boolean {
  const control = (el.tagName === "OPTION" ? el.closest("select") : el) as HTMLInputElement | null;
  // Only a control holds an answer. On the `<form>` itself, `name` is not its name but the
  // control called "name", when the form has a field with that key.
  if (!control || !CONTROLS.has(control.tagName)) return false;
  if (!control.closest(FORM) || !isRestorable(control.name ?? "") || control.type === "hidden")
    return false;
  if (el.tagName === "OPTION") return attr === "selected";
  const checkable = control.type === "checkbox" || control.type === "radio";
  return attr === (checkable ? "checked" : "value");
}

function syncRoot(root: HTMLElement, next: HTMLElement): void {
  const classes = RUNTIME_STATE.root.classes.filter((c) => root.classList.contains(c));
  const props = RUNTIME_STATE.root.properties.map(
    (p) => [p, root.style.getPropertyValue(p)] as const,
  );
  for (const a of Array.from(root.attributes))
    if (!next.hasAttribute(a.name)) root.removeAttribute(a.name);
  for (const a of Array.from(next.attributes))
    if (root.getAttribute(a.name) !== a.value) root.setAttribute(a.name, a.value);
  for (const c of classes) root.classList.add(c);
  for (const [p, v] of props) if (v) root.style.setProperty(p, v);
}

const isData = (el: Element): boolean => /json/i.test(el.getAttribute("type") ?? "");

/**
 * Makes `head` hold `next`'s children. A child with the same `outerHTML` is kept as it is, the
 * others are inserted after the previous kept one, and what `next` lacks is removed, elements of
 * the runtime excepted. The page's children go after the runtime's leading ones, so the page's
 * own styles (the theme's custom properties) come after the stylesheet `preview.html` links, as
 * they come after it on the site.
 */
export function syncHead(head: HTMLHeadElement, next: HTMLHeadElement): void {
  const doc = head.ownerDocument;
  const pool = new Map<string, Element[]>();
  for (const el of Array.from(head.children)) {
    if (isRuntime(el)) continue;
    const list = pool.get(el.outerHTML);
    if (list) list.push(el);
    else pool.set(el.outerHTML, [el]);
  }
  const wanted = new Set<Element>();
  let prev: Element | null = null;
  for (const el of Array.from(head.children)) {
    if (!isRuntime(el)) break;
    prev = el;
  }
  for (const el of Array.from(next.children)) {
    if (el.tagName === "SCRIPT" && !isData(el)) continue;
    let node = pool.get(el.outerHTML)?.shift();
    if (!node) {
      node = doc.importNode(el, true);
      if (prev) prev.after(node);
      else head.prepend(node);
    }
    wanted.add(node);
    prev = node;
  }
  for (const el of Array.from(head.children)) {
    if (!wanted.has(el) && !isRuntime(el)) el.remove();
  }
}

/** On the document of an app screen (`renderAppScreen`): the screen's id. */
export const APP_SCREEN_ATTR = "data-app-screen";

/**
 * Applies a whole HTML document (a `renderSite` or `renderAppScreen` result) to `doc` in place.
 * Throws when it cannot. The page stays scrolled where it was, but when the document becomes
 * another screen of the app, which opens at its top as a tab of the app does.
 */
export function morphDocument(doc: Document, html: string): void {
  const win = doc.defaultView;
  if (!win) throw new Error("document has no window");
  const next = new win.DOMParser().parseFromString(html, "text/html");
  const shown = doc.documentElement.getAttribute(APP_SCREEN_ATTR);
  const other = shown !== null && next.documentElement.getAttribute(APP_SCREEN_ATTR) !== shown;
  const { scrollX, scrollY } = other ? { scrollX: 0, scrollY: 0 } : win;

  syncRoot(doc.documentElement, next.documentElement);
  syncHead(doc.head, next.head);
  Idiomorph.morph(doc.body, next.body, {
    morphStyle: "outerHTML",
    restoreFocus: true,
    callbacks: {
      beforeNodeMorphed: (live: Node, incoming: Node) => {
        if (live.nodeType === 1 && incoming.nodeType === 1)
          carryState(live as Element, incoming as Element);
        return true;
      },
      beforeNodeRemoved: (node: Node) => !isRuntime(node),
      beforeAttributeUpdated: (attr: string, el: Element) => !answered(el, attr),
    },
  });

  // The morph keeps elements, but content that shrinks under the viewport can move the scroll.
  const restore = () => {
    if (win.scrollX !== scrollX || win.scrollY !== scrollY) win.scrollTo(scrollX, scrollY);
  };
  restore();
  win.requestAnimationFrame?.(restore);
}
