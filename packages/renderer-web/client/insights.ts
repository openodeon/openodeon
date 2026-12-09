/**
 * The site's own page counters, the module `insights.{hash}.js`. It reads
 * `script#odeon-insights` and posts one hit to the site's own origin (`/_/hit`) for each of:
 *
 * - the page view, with the path the page was served at (`path`, from the data block, so a
 *   query or a fragment never goes), the entity of a detail page (`view`) and the referrer: the
 *   page's `utm_source`, else the referring host when it is not this one;
 * - an impression: a partner's logo (`[data-odeon-partner]`) at least half visible for one second
 *   without a break, once per page view; a promo (`[data-odeon-promo]`) the same, once per page
 *   view and slot, sent twice: kind `promo` by its id and kind `promo_slot` by `{id}:{slot}`. The
 *   second starts once the element's image has loaded, and an image that fails never counts;
 * - a click: a click on a link inside a partner's element or a promo, middle clicks included,
 *   a promo's sent under both kinds;
 * - a ticket click: a click on a link to one of the ticket shops of the data block;
 * - a map open: a map's frame (`[data-odeon-map]`) at least half visible, once per page view.
 *
 * It sets no cookie and reads or writes no storage, so nothing identifies the visitor from one
 * page to the next. It sends nothing when `navigator.webdriver` is set. It measures no session
 * and no time on a page: that needs storage in the browser, or an unload beacon, which browsers
 * drop.
 */
import { closest } from "./dom.ts";
import { HIT_PATH, INSIGHTS, MAP, PARTNER_ATTR, PROMO_ATTR, PROMO_SLOT_ATTR } from "./hooks.ts";
import { isTicketLink } from "./ticket-click.ts";

/** What a hit names. `v` is added when it is sent. */
export interface Hit {
  m: "page_view" | "impression" | "click" | "ticket_click" | "map_open";
  k?: string;
  id?: string;
  view?: { k: string; id: string };
  ref?: { k: "host" | "utm"; id: string };
  path?: string;
}

interface Config {
  page: string;
  path?: string;
  view?: { k: string; id: string };
  tickets: string[];
}

/** The window's own constructor, so a document of another window is observed by its own. */
type WinIO = Window & { IntersectionObserver: typeof IntersectionObserver };

/** How long a logo or a promo stays half visible before it counts. */
export const IMPRESSION_MS = 1000;
/** The share of a logo or a map that has to be visible. */
export const VISIBLE_RATIO = 0.5;
/** The longest referrer value sent; the server counts longer ones as `other`. */
const REF_MAX = 256;

/** Posts a hit, without waiting for an answer: a beacon, else a `fetch` that outlives the page. */
export function beacon(win: Window, body: string): void {
  try {
    if (win.navigator.sendBeacon?.(HIT_PATH, body)) return;
  } catch {
    // Fall through to fetch.
  }
  try {
    void win
      .fetch(HIT_PATH, {
        method: "POST",
        body,
        keepalive: true,
        credentials: "omit",
        headers: { "content-type": "application/json" },
      })
      .catch(() => undefined);
  } catch {
    // A hit is never worth an error.
  }
}

export function readConfig(doc: Document): Config | null {
  const text = doc.querySelector(INSIGHTS)?.textContent;
  if (!text) return null;
  try {
    const config = JSON.parse(text) as Partial<Config>;
    if (typeof config.page !== "string" || !config.page) return null;
    return {
      page: config.page,
      ...(typeof config.path === "string" && config.path ? { path: config.path } : {}),
      ...(config.view ? { view: config.view } : {}),
      tickets: Array.isArray(config.tickets) ? config.tickets : [],
    };
  } catch {
    return null;
  }
}

/** The page view's referrer: its `utm_source`, else the referring host when it is another. */
export function referrerOf(location: Location, referrer: string): Hit["ref"] | undefined {
  const utm = new URLSearchParams(location.search).get("utm_source")?.trim();
  if (utm) return { k: "utm", id: utm.slice(0, REF_MAX) };
  if (!referrer) return undefined;
  let host: string;
  try {
    host = new URL(referrer).hostname.toLowerCase();
  } catch {
    return undefined;
  }
  if (!host || host === location.hostname.toLowerCase()) return undefined;
  return { k: "host", id: host.slice(0, REF_MAX) };
}

const NOTHING = () => undefined;

/**
 * What a partner's or a promo's element counts under: the hits of one impression or click, with
 * the key it is counted once per page view by. Null for any other element.
 */
function counted(el: Element): { key: string; hits: { k: string; id: string }[] } | null {
  const partner = el.getAttribute(PARTNER_ATTR);
  if (partner) return { key: partner, hits: [{ k: "partner", id: partner }] };
  const promo = el.getAttribute(PROMO_ATTR);
  const slot = el.getAttribute(PROMO_SLOT_ATTR);
  if (!promo || !slot) return null;
  return {
    key: `${promo}:${slot}`,
    hits: [
      { k: "promo", id: promo },
      { k: "promo_slot", id: `${promo.toLowerCase()}:${slot}` },
    ],
  };
}

const COUNTED = `[${PARTNER_ATTR}],[${PROMO_ATTR}]`;

/**
 * Starts counting the page. `send` posts a hit's JSON; tests replace it. Returns what stops the
 * counting, for tests that load page after page into one document.
 */
export function startInsights(
  doc: Document,
  send: (body: string) => void = (body) => beacon(doc.defaultView!, body),
): () => void {
  const win = doc.defaultView;
  if (!win || win.navigator.webdriver) return NOTHING;
  const config = readConfig(doc);
  if (!config) return NOTHING;
  const hit = (h: Hit) => send(JSON.stringify({ v: 1, ...h }));

  const ref = referrerOf(win.location, doc.referrer);
  hit({
    m: "page_view",
    k: "page",
    id: config.page,
    ...(config.path ? { path: config.path } : {}),
    ...(config.view ? { view: config.view } : {}),
    ...(ref ? { ref } : {}),
  });

  const onClick = (e: MouseEvent) => {
    if (e.type === "auxclick" && e.button !== 1) return;
    const a = closest<HTMLAnchorElement>(e.target, "a[href]");
    if (!a) return;
    const owner = a.closest(COUNTED);
    for (const h of (owner && counted(owner)?.hits) || []) hit({ m: "click", ...h });
    if (isTicketLink(a.href, config.tickets, win.location.href)) hit({ m: "ticket_click" });
  };
  doc.addEventListener("click", onClick, true);
  doc.addEventListener("auxclick", onClick, true);
  const unwatch =
    typeof (win as WinIO).IntersectionObserver === "function"
      ? watchVisibility(doc, win, hit)
      : NOTHING;
  return () => {
    doc.removeEventListener("click", onClick, true);
    doc.removeEventListener("auxclick", onClick, true);
    unwatch();
  };
}

/** Impressions of the partners' logos and the promos, and the first map seen, by an IntersectionObserver. */
function watchVisibility(doc: Document, win: Window, hit: (h: Hit) => void): () => void {
  /** Logos half visible now, with the timer that counts them. */
  const timers = new Map<Element, number>();
  const visible = new Set<Element>();
  const seen = new Set<string>();
  let mapSeen = false;

  const start = (el: Element) => {
    if (timers.has(el) || doc.visibilityState === "hidden") return;
    // Its image is what is seen: the count starts once it has loaded, never if it fails.
    const img = el.querySelector("img");
    if (img && !img.naturalWidth) {
      if (!img.complete)
        img.addEventListener("load", () => visible.has(el) && start(el), { once: true });
      return;
    }
    timers.set(
      el,
      win.setTimeout(() => {
        timers.delete(el);
        const what = counted(el);
        if (!what || seen.has(what.key)) return;
        seen.add(what.key);
        for (const h of what.hits) hit({ m: "impression", ...h });
      }, IMPRESSION_MS),
    );
  };
  const stop = (el: Element) => {
    const timer = timers.get(el);
    if (timer !== undefined) win.clearTimeout(timer);
    timers.delete(el);
  };

  const observer = new (win as WinIO).IntersectionObserver(
    (entries: IntersectionObserverEntry[]) => {
      for (const entry of entries) {
        const el = entry.target;
        const shown = entry.isIntersecting && entry.intersectionRatio >= VISIBLE_RATIO;
        if (el.matches(MAP)) {
          if (shown && !mapSeen) {
            mapSeen = true;
            hit({ m: "map_open" });
          }
          if (mapSeen) for (const map of doc.querySelectorAll(MAP)) observer.unobserve(map);
          continue;
        }
        if (shown) {
          visible.add(el);
          start(el);
        } else {
          visible.delete(el);
          stop(el);
        }
      }
    },
    { threshold: [0, VISIBLE_RATIO] },
  );
  for (const el of doc.querySelectorAll(COUNTED)) observer.observe(el);
  for (const el of doc.querySelectorAll(MAP)) observer.observe(el);

  // A hidden tab breaks the second: the count starts again when the page is seen again.
  const onVisibility = () => {
    if (doc.visibilityState === "hidden") for (const el of timers.keys()) stop(el);
    else for (const el of visible) start(el);
  };
  doc.addEventListener("visibilitychange", onVisibility);
  return () => {
    doc.removeEventListener("visibilitychange", onVisibility);
    observer.disconnect();
    for (const el of timers.keys()) stop(el);
  };
}
