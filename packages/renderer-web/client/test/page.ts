/** What the client tests share: loading a document into the test window, and real shell markup. */
import { forget } from "../storage.ts";

/**
 * A document of the fixture site as the renderer writes it, rendered here, so the runtime is
 * tested against the markup the shell emits and not against a copy of it.
 */
export { stateDocument } from "../../test/documents.ts";

/** Loads a whole document into the test window, at `path` of its origin. */
export function load(html: string, path = "/"): void {
  const next = new DOMParser().parseFromString(html, "text/html");
  const root = document.documentElement;
  for (const a of Array.from(root.attributes)) root.removeAttribute(a.name);
  for (const a of Array.from(next.documentElement.attributes)) root.setAttribute(a.name, a.value);
  document.head.innerHTML = next.head.innerHTML;
  document.body.innerHTML = next.body.innerHTML;
  history.replaceState(null, "", path);
}

/** A clean visitor: nothing stored, in the browser or in the runtime's memory. */
export function freshVisitor(): void {
  localStorage.clear();
  sessionStorage.clear();
  forget();
}

export function setLanguages(...languages: string[]): void {
  Object.defineProperty(navigator, "languages", { value: languages, configurable: true });
}

/**
 * Clicks an element and says whether the page handled the click. jsdom cannot follow a link, so
 * the click is stopped at the window, after every listener of the page has seen it.
 */
export function click(
  el: Element | null,
  init: MouseEventInit = {},
): { defaultPrevented: boolean } {
  if (!el) throw new Error("nothing to click");
  const result = { defaultPrevented: false };
  const last = (e: Event) => {
    result.defaultPrevented = e.defaultPrevented;
    e.preventDefault();
  };
  window.addEventListener("click", last);
  el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init }));
  window.removeEventListener("click", last);
  return result;
}

export const $ = <E extends HTMLElement = HTMLElement>(selector: string): E => {
  const el = document.querySelector<E>(selector);
  if (!el) throw new Error(`no ${selector}`);
  return el;
};
