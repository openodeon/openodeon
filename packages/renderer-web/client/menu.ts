/**
 * The header menu. Two disclosures share one pattern: the menu button (its `aria-controls` names
 * the menu) and each submenu button. `aria-expanded` is the state and CSS shows or hides from it.
 * While the menu is open `<html>` has `nav-open`, the menu has `is-open` and the page outside the
 * header is inert. Escape, a click outside the header, a link in the menu and the button going
 * away (a resize to the wide layout) close it. The header's height is published as `--header-h`.
 *
 * Listeners sit on the document and look elements up when an event fires, so the menu keeps
 * working after the preview morph replaced it.
 */
import { all, closest, documentOf, once, type Root } from "./dom.ts";
import {
  HEADER,
  HEADER_HEIGHT,
  INERT_ATTR,
  LANGUAGES,
  MENU_BUTTON,
  NAV_OPEN_CLASS,
  OPEN_CLASS,
  SUBMENU_BUTTON,
} from "./hooks.ts";

const expanded = (el: Element | null): boolean => el?.getAttribute("aria-expanded") === "true";

function parts(doc: Document) {
  const button = doc.querySelector<HTMLElement>(MENU_BUTTON);
  const nav = button && doc.getElementById(button.getAttribute("aria-controls") ?? "");
  return button && nav ? { button, nav, header: button.closest<HTMLElement>(HEADER) ?? nav } : null;
}

function setMenu(doc: Document, open: boolean): void {
  const menu = parts(doc);
  if (!menu) return;
  menu.button.setAttribute("aria-expanded", String(open));
  menu.nav.classList.toggle(OPEN_CLASS, open);
  doc.documentElement.classList.toggle(NAV_OPEN_CLASS, open);
  for (const el of all(doc, `[${INERT_ATTR}]`)) {
    el.inert = false;
    el.removeAttribute(INERT_ATTR);
  }
  if (!open) return;
  for (const el of Array.from(doc.body.children)) {
    if (!(el instanceof HTMLElement) || el.contains(menu.header) || el.inert) continue;
    el.inert = true;
    el.setAttribute(INERT_ATTR, "");
  }
}

function closeSubmenus(doc: Document, except?: Element | null): void {
  for (const b of all(doc, SUBMENU_BUTTON))
    if (b !== except) b.setAttribute("aria-expanded", "false");
}

function closeLanguages(doc: Document, except?: Element | null): HTMLElement | null {
  let closed: HTMLElement | null = null;
  for (const d of all<HTMLDetailsElement>(doc, `${LANGUAGES}[open]`)) {
    if (d === except) continue;
    d.open = false;
    closed = d.querySelector("summary");
  }
  return closed;
}

function measure(doc: Document): void {
  const header = doc.querySelector<HTMLElement>(HEADER);
  if (header) doc.documentElement.style.setProperty(HEADER_HEIGHT, `${header.offsetHeight}px`);
}

function onClick(e: MouseEvent): void {
  const doc = (e.currentTarget as Document) ?? document;
  const menu = parts(doc);
  closeLanguages(doc, closest(e.target, LANGUAGES));
  const button = closest(e.target, MENU_BUTTON);
  if (button) return setMenu(doc, !expanded(button));
  const sub = closest(e.target, SUBMENU_BUTTON);
  if (sub) {
    closeSubmenus(doc, sub);
    sub.setAttribute("aria-expanded", String(!expanded(sub)));
    return;
  }
  if (menu?.header.contains(e.target as Node)) {
    if (expanded(menu.button) && menu.nav.contains(closest(e.target, "a"))) setMenu(doc, false);
    return;
  }
  closeSubmenus(doc);
  if (menu && expanded(menu.button)) setMenu(doc, false);
}

function onKey(e: KeyboardEvent): void {
  if (e.key !== "Escape") return;
  const doc = (e.currentTarget as Document) ?? document;
  const menu = parts(doc);
  const sub = all(doc, SUBMENU_BUTTON).find(expanded);
  let focus: HTMLElement | null | undefined;
  if (sub) {
    closeSubmenus(doc);
    focus = sub;
  } else if ((focus = closeLanguages(doc))) {
    // The language list closed.
  } else if (menu && expanded(menu.button)) {
    setMenu(doc, false);
    focus = menu.button;
  }
  if (!focus) return;
  // Handled: the preview bridge then keeps the key to the page.
  e.preventDefault();
  focus.focus();
}

export function enhance(root: Root): void {
  const doc = documentOf(root);
  measure(doc);
  if (!once("menu", doc)) return;
  doc.addEventListener("click", onClick);
  doc.addEventListener("keydown", onKey);
  doc.defaultView?.addEventListener("resize", () => {
    measure(doc);
    const menu = parts(doc);
    if (menu && expanded(menu.button) && !menu.button.getClientRects().length) setMenu(doc, false);
  });
}
