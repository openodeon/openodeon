/**
 * The language banner and the memory of the language switcher. The page embeds its
 * alternates with the banner's text in each language. The runtime matches the visitor's languages
 * against them and, when another locale fits better than the page's, fills the banner in that
 * language and shows it. A language picked in the switcher or in the banner replaces the
 * browser's list. A dismissal ends the banner. Both live in `localStorage`. Nothing redirects and
 * no cookie is set: the choice is made in the browser, so one cached page serves every visitor
 * whatever their language. A framed page (the editor's preview) never shows the banner.
 */
import { all, closest, documentOf, framed, once, type Root } from "./dom.ts";
import {
  ALTERNATES,
  LANGUAGE_BANNER,
  LANGUAGE_BANNER_LINK,
  LANGUAGE_DISMISS,
  LANGUAGE_KEY,
  LANGUAGE_LINK,
  LANGUAGE_TEXT,
  LANGUAGES,
  LOCALE_ATTR,
} from "./hooks.ts";
import { readJson, write } from "./storage.ts";

export interface Alternate {
  locale: string;
  href: string;
  text?: string;
  action?: string;
  dismiss?: string;
}

export interface Alternates {
  locale: string;
  alternates: Alternate[];
}

interface Memory {
  choice?: string;
  dismissed?: boolean;
}

const base = (tag: string): string => tag.toLowerCase().split("-")[0] ?? "";

/**
 * The locale among `others` that suits the visitor better than the page's, or null. Preferences
 * are tried in order, each by its exact tag first and then by its base language. The page's own
 * locale wins a tie, so `en-GB` on an `en` page suggests nothing.
 */
export function betterLocale(
  preferred: readonly string[],
  page: string,
  others: readonly string[],
): string | null {
  const candidates = [page, ...others];
  for (const wanted of preferred) {
    const tag = wanted.toLowerCase();
    const hit =
      candidates.find((c) => c.toLowerCase() === tag) ??
      candidates.find((c) => base(c) === base(tag));
    if (hit !== undefined) return hit === page ? null : hit;
  }
  return null;
}

/** The page's alternates from its data block, or null when it has none or they do not parse. */
export function readAlternates(doc: Document): Alternates | null {
  try {
    const data = JSON.parse(doc.querySelector(ALTERNATES)?.textContent ?? "null") as Alternates;
    if (typeof data?.locale !== "string" || !Array.isArray(data.alternates)) return null;
    const alternates = data.alternates.filter(
      (a) => typeof a?.locale === "string" && typeof a.href === "string",
    );
    return { locale: data.locale, alternates };
  } catch {
    return null;
  }
}

function memory(): Memory {
  const m = readJson("local", LANGUAGE_KEY) as Memory | null;
  return {
    choice: typeof m?.choice === "string" ? m.choice : undefined,
    dismissed: m?.dismissed === true || undefined,
  };
}

const remember = (change: Memory): void =>
  write("local", LANGUAGE_KEY, JSON.stringify({ ...memory(), ...change }));

function preferred(doc: Document): readonly string[] {
  const { choice } = memory();
  if (choice) return [choice];
  const nav = doc.defaultView?.navigator;
  return nav?.languages?.length ? nav.languages : nav?.language ? [nav.language] : [];
}

function sync(doc: Document): void {
  for (const banner of all(doc, LANGUAGE_BANNER)) {
    const text = banner.querySelector<HTMLElement>(LANGUAGE_TEXT);
    const link = banner.querySelector<HTMLAnchorElement>(LANGUAGE_BANNER_LINK);
    const dismiss = banner.querySelector<HTMLElement>(LANGUAGE_DISMISS);
    const data = framed(doc) || memory().dismissed ? null : readAlternates(doc);
    const locale =
      data &&
      betterLocale(
        preferred(doc),
        data.locale,
        data.alternates.map((a) => a.locale),
      );
    const alt = data?.alternates.find((a) => a.locale === locale);
    // An alternate without its texts cannot be offered: the runtime holds no text of its own.
    if (!alt?.text || !alt.action || !alt.dismiss || !text || !link || !dismiss) {
      banner.hidden = true;
      continue;
    }
    text.textContent = alt.text;
    link.textContent = alt.action;
    link.setAttribute("href", alt.href);
    link.setAttribute("hreflang", alt.locale);
    dismiss.textContent = alt.dismiss;
    banner.setAttribute("lang", alt.locale);
    banner.hidden = false;
  }
}

export function enhance(root: Root): void {
  const doc = documentOf(root);
  if (once("languages", doc)) {
    // Every kind of click counts as the choice, a new tab included. The link is followed as usual.
    const choose = (e: Event) => {
      const banner = closest<HTMLAnchorElement>(e.target, LANGUAGE_BANNER_LINK);
      const picked = closest(e.target, `${LANGUAGES} ${LANGUAGE_LINK}`);
      const choice = banner?.getAttribute("hreflang") ?? picked?.getAttribute(LOCALE_ATTR);
      if (choice) remember({ choice });
    };
    doc.addEventListener("click", (e) => {
      choose(e);
      const dismiss = closest(e.target, LANGUAGE_DISMISS);
      if (!dismiss) return;
      remember({ dismissed: true });
      sync(doc);
    });
    doc.addEventListener("auxclick", choose);
  }
  sync(doc);
}
