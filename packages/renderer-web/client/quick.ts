/**
 * The quick view. A link marked `data-odeon-quick` leads to a detail page. A plain
 * click fetches that page, takes its `[data-odeon-detail]` and shows it in the `<dialog>` the
 * link's block rendered, so a visitor reads about one artist after another without losing their
 * place in the lineup. The dialog names the page with a link of its own.
 *
 * It is the page itself that is fetched: there is no second rendering of an item, and the page is
 * then in the browser's cache if the visitor opens it. Anything that goes wrong follows the link.
 * A modified click, a browser without `<dialog>` and a framed page follow it too.
 *
 * While the panel is open the address is the detail page's, on a history entry of its own: Back
 * closes the panel and stays on the page, a reload or a shared link shows the page itself, and
 * closing the panel steps back, so opening and closing leaves the history as it was.
 */
import { all, closest, documentOf, framed, isPlainClick, once, type Root } from "./dom.ts";
import {
  DETAIL,
  ENHANCE_EVENT,
  QUICK_BODY,
  QUICK_DIALOG,
  QUICK_LINK,
  QUICK_OPEN,
} from "./hooks.ts";

const pages = new Map<string, Promise<Element | null>>();

/** The detail of the page at `url`, parsed and inert, or null when there is none to show. */
function detail(doc: Document, url: string): Promise<Element | null> {
  let page = pages.get(url);
  if (!page) {
    const win = doc.defaultView;
    page = (async () => {
      if (!win) return null;
      const res = await win.fetch(url, { headers: { accept: "text/html" } });
      if (!res.ok || res.redirected) return null;
      const parsed = new win.DOMParser().parseFromString(await res.text(), "text/html");
      return parsed.querySelector(DETAIL);
    })().catch(() => null);
    pages.set(url, page);
    // A page that could not be read is asked for again next time.
    void page.then((found) => {
      if (!found) pages.delete(url);
    });
  }
  return page;
}

const asked = new WeakMap<Document, string>();

/** Whether the current history entry is one the quick view made. */
const entered = (win: Window): boolean =>
  !!(win.history.state as { odeonQuick?: 1 } | null)?.odeonQuick;

const dialogOf = (link: Element): HTMLDialogElement | null =>
  link.closest("[data-block-id]")?.querySelector<HTMLDialogElement>(QUICK_DIALOG) ?? null;

/** `enter` is false when the history entry is already there: the visitor stepped forward to it. */
async function open(
  doc: Document,
  link: HTMLAnchorElement,
  dialog: HTMLDialogElement,
  follow: (url: string) => void,
  enter = true,
) {
  const url = link.href;
  asked.set(doc, url);
  link.setAttribute("aria-busy", "true");
  const found = await detail(doc, url);
  link.removeAttribute("aria-busy");
  // The visitor asked for another one meanwhile.
  if (asked.get(doc) !== url) return;
  const body = dialog.querySelector(QUICK_BODY);
  if (!found || !body) {
    follow(url);
    return;
  }
  const copy = doc.importNode(found, true);
  // The page under the panel keeps the document's only `<h1>`.
  for (const h1 of all(copy, "h1")) {
    const h2 = doc.createElement("h2");
    h2.className = h1.className;
    h2.append(...h1.childNodes);
    h1.replaceWith(h2);
  }
  body.replaceChildren(copy);
  dialog.querySelector(QUICK_OPEN)?.setAttribute("href", link.getAttribute("href") ?? url);
  if (!dialog.open) dialog.showModal();
  const win = doc.defaultView;
  // One entry however many are opened in a row, or before a close has stepped back.
  if (enter && win)
    win.history[entered(win) ? "replaceState" : "pushState"]({ odeonQuick: 1 }, "", url);
  dialog.scrollTop = 0;
  // What the panel now holds is enhanced like the page's own.
  doc.dispatchEvent(new CustomEvent(ENHANCE_EVENT, { detail: { root: dialog } }));
}

/** `follow` goes to a page that cannot be shown in the panel: tests pass their own. */
export function enhance(root: Root, follow?: (url: string) => void): void {
  const doc = documentOf(root);
  if (!once("quick", doc)) return;
  const go = follow ?? ((url: string) => doc.location.assign(url));
  doc.addEventListener("click", (e) => {
    // A click on the dialog itself is one on its backdrop: the content covers the rest.
    const backdrop = e.target as Element | null;
    if (backdrop?.matches?.(QUICK_DIALOG)) {
      (backdrop as HTMLDialogElement).close();
      return;
    }
    const link = closest<HTMLAnchorElement>(e.target, QUICK_LINK);
    if (!link || !isPlainClick(e) || framed(doc)) return;
    const dialog = dialogOf(link);
    if (!dialog || typeof dialog.showModal !== "function") return;
    e.preventDefault();
    void open(doc, link, dialog, go);
  });
  const win = doc.defaultView;
  if (!win) return;
  // Closed by its button, Escape or the backdrop: leave the entry the panel made. `close` does
  // not bubble, so it is caught on its way down.
  doc.addEventListener(
    "close",
    (e) => {
      if ((e.target as Element).matches?.(QUICK_DIALOG) && entered(win)) win.history.back();
    },
    true,
  );
  // Back closes the panel. Forward to its entry shows it again, or the page when it cannot.
  win.addEventListener("popstate", () => {
    if (!entered(win)) {
      for (const dialog of all<HTMLDialogElement>(doc, `${QUICK_DIALOG}[open]`)) dialog.close();
      return;
    }
    const link = all<HTMLAnchorElement>(doc, QUICK_LINK).find((a) => a.href === win.location.href);
    const dialog = link && dialogOf(link);
    if (link && dialog) void open(doc, link, dialog, go, false);
    else go(win.location.href);
  });
}
