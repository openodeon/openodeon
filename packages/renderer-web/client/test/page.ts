/** What the client tests share: loading a document into the test window, and real shell markup. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { forget } from "../storage.ts";

/**
 * A document the renderer wrote: a golden file of the shell's own tests (`test/golden/`), so the
 * runtime is tested against the markup the shell emits and not against a copy of it.
 */
export function golden(name: string): string {
  return readFileSync(join(import.meta.dirname, `../../test/golden/${name}.html.golden`), "utf8");
}

/**
 * The home page in a state the runtime acts on, rendered here: such a document has no golden
 * file.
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

/** Makes both storages throw on access, as in a sandboxed frame. Returns the way back. */
export function denyStorage(): () => void {
  const saved = (["localStorage", "sessionStorage"] as const).map(
    (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
  );
  for (const [name] of saved)
    Object.defineProperty(globalThis, name, {
      configurable: true,
      get() {
        throw new DOMException("The operation is insecure.", "SecurityError");
      },
    });
  return () => {
    for (const [name, descriptor] of saved)
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
  };
}
