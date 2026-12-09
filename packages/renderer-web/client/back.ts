/**
 * The back link of a detail page. The renderer points it at the page that lists the item, which
 * is right for a visitor who lands from a search or a shared link. A visitor who came from
 * another page of the site goes back there instead: the link is named after that page and a
 * plain click steps back in history, so the page returns with its filters and its scroll.
 *
 * The name is that page's link in the header, else the `<h1>` the runtime remembered when the
 * page was shown. Without either the link keeps its listing page. Left alone in a frame.
 */
import { all, documentOf, framed, isPlainClick, once, type Root } from "./dom.ts";
import { BACK, BACK_LABEL, HEADER, PAGE_KEY } from "./hooks.ts";
import { readJson, write } from "./storage.ts";

interface Remembered {
  url: string;
  title: string;
}

/** Keeps this page's address and `<h1>` for the next page's back link. Run after `enhance`. */
export function rememberPage(doc: Document): void {
  const title = doc.querySelector("h1")?.textContent?.trim();
  if (title) write("session", PAGE_KEY, JSON.stringify({ url: doc.location.href, title }));
}

function remembered(): Remembered | null {
  const v = readJson("session", PAGE_KEY) as Remembered | null;
  return typeof v?.url === "string" && typeof v.title === "string" ? v : null;
}

/** The page the visitor came from and its name, or null when it is not a named page of this site. */
export function previousPage(
  doc: Document,
  referrer: string,
  last: Remembered | null,
): { href: string; label: string } | null {
  let from: URL;
  try {
    from = new URL(referrer);
  } catch {
    return null;
  }
  const here = new URL(doc.location.href);
  if (from.origin !== here.origin || from.pathname === here.pathname) return null;
  for (const a of all<HTMLAnchorElement>(doc, `${HEADER} a[href]`)) {
    const label = a.textContent?.trim();
    if (label && new URL(a.getAttribute("href") ?? "", here).pathname === from.pathname)
      return { href: referrer, label };
  }
  return last?.url === referrer ? { href: referrer, label: last.title } : null;
}

export function enhance(root: Root): void {
  const doc = documentOf(root);
  const win = doc.defaultView;
  if (!win || framed(doc)) return;
  for (const link of all<HTMLAnchorElement>(root, BACK)) {
    if (!once("back", link)) continue;
    const prev = previousPage(doc, doc.referrer, remembered());
    if (!prev) continue;
    link.href = prev.href;
    (link.querySelector(BACK_LABEL) ?? link).textContent = prev.label;
    link.addEventListener("click", (e) => {
      if (!isPlainClick(e) || win.history.length < 2) return;
      e.preventDefault();
      win.history.back();
    });
  }
}
