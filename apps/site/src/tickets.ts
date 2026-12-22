/**
 * The website's side of native ticket sales: the checkout's catalog every page renders with, and
 * the buyer's three pages, which the site serves on the event's hostnames whether or not its site
 * is published (built like a form's own page):
 *
 *   /tickets  /{locale}/tickets                the checkout, the same for every visitor, cached a minute
 *   /order/{token}  /{locale}/order/{token}    an order, private and never stored
 *   /ticket/{token}  /{locale}/ticket/{token}  one ticket, with a view or a manage token
 *
 * On a host that names no event (an install without `ODEON_SITE_BASE_DOMAIN`) the event's id stands
 * where the host would, the locale after it, as for a form's page: `/tickets/{eventId}[/{locale}]`,
 * `/order/{eventId}[/{locale}]/{token}`, `/ticket/{eventId}[/{locale}]/{token}`.
 *
 * Every page speaks the locale its address names, as the site's pages do: none is the event's
 * default locale. The addresses the server gives for an order (the return from Stripe, the mails'
 * links) name the order's locale, and the checkout leads to the order page in its own, so a buyer
 * reads their order in the language they bought in.
 *
 * The pages call the ticketing endpoints from the browser at `/_/api/v1/events/{eventId}/...` on
 * their own origin, which a proxy (or `app-api.ts`) passes to the server: no order goes through
 * the site.
 *
 * `?source=app` or `?source=go` (the in-app browser of the event's app or of openodeon Go) draws
 * each page as part of the app, in the theme of the event's live app (`fromApp` of the renderer).
 * The checkout keeps two copies, the site's and the app's, keyed by that alone: still the same for
 * every visitor, and nothing else of the address changes the page.
 */
import { createHash } from "node:crypto";
import { createI18n } from "@openodeon/i18n";
import {
  renderCheckoutPage,
  renderOrderPage,
  renderTicketPage,
  splitLocale,
  type TicketCatalog,
  type Translate,
} from "@openodeon/renderer-web";
import {
  APP_API_PREFIX,
  parseAccessToken,
  type AppTheme,
  type LayoutSnapshot,
} from "@openodeon/schema";
import { ApiError, type ApiClient } from "./api.ts";
import { boundedCacheControl, etagOf, PAGE_FRESHNESS, pageKey } from "./cache.ts";
import type { PageDeps, PageOutcome } from "./pages.ts";
import { URLS } from "./pages.ts";
import { HELD_MAX_AGE_MS, Refresher } from "./refresh.ts";

/** How often a catalog is read again: as often as a page that shows it is. */
export const CATALOG_TTL_MS = 60_000;

/** The headers of an order or ticket page: never kept, never sent on, never listed. */
export const PRIVATE_PAGE = {
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex",
};

export interface Catalog {
  catalog: TicketCatalog;
  /** A short hash of it, in the key of every page rendered with it. */
  version: string;
}

interface HeldCatalog {
  value?: Catalog;
  /** Why the last read failed. */
  error?: unknown;
  refresh: Refresher;
}

/**
 * The checkout's catalog of each event, edition and locale, read at most once a minute and once
 * at a time however many pages wait for it. Pages are served the catalog held while it is read
 * again and when that fails, up to `HELD_MAX_AGE_MS`. A buyer is never charged by it: the server
 * prices an order, and refuses one while sales are closed, from its own data.
 */
export class CatalogCache {
  readonly #api: ApiClient;
  readonly #now: () => number;
  readonly #log: PageDeps["log"];
  readonly #entries = new Map<string, HeldCatalog>();

  constructor(api: ApiClient, now: () => number = Date.now, log: PageDeps["log"] = () => {}) {
    this.#api = api;
    this.#now = now;
    this.#log = log;
  }

  /** The catalog of the edition a snapshot shows, in its locale. Throws an `ApiError`. */
  async of(snapshot: LayoutSnapshot): Promise<Catalog> {
    const { id, editionId } = snapshot.event;
    if (!editionId) {
      // An event without an edition sells nothing.
      return {
        catalog: {
          eventId: id,
          editionId: null,
          open: false,
          locale: snapshot.locale,
          questions: [],
          sessions: {},
        },
        version: "none",
      };
    }
    const key = `${id}:${editionId}:${snapshot.locale}`;
    let entry = this.#entries.get(key);
    if (!entry) {
      if (this.#entries.size > 5_000) {
        for (const [k, e] of this.#entries) {
          if (!e.refresh.pending && e.refresh.age >= HELD_MAX_AGE_MS) this.#entries.delete(k);
        }
      }
      entry = this.#entry(id, editionId, snapshot.locale);
      this.#entries.set(key, entry);
    }
    const { refresh } = entry;
    // Nothing held: a read that just failed is not asked again by the next page.
    if (entry.value) await refresh.ready(CATALOG_TTL_MS, HELD_MAX_AGE_MS);
    else if (!refresh.paused) await refresh.start();
    if (entry.value && refresh.age < HELD_MAX_AGE_MS) return entry.value;
    throw entry.error ?? new ApiError(0, "checkout");
  }

  #entry(id: string, editionId: string, locale: string): HeldCatalog {
    const entry: Omit<HeldCatalog, "refresh"> = {};
    const refresh = new Refresher(this.#now, async () => {
      try {
        const { catalog, text } = await this.#api.checkout(id, editionId, locale);
        const version = createHash("sha256").update(text).digest("hex").slice(0, 12);
        entry.value = { catalog, version };
        return true;
      } catch (err) {
        entry.error = err;
        // A refusal is an answer (a suspended organization, an edition that is gone): what was held
        // is not served any more.
        if (err instanceof ApiError && !err.unavailable) delete entry.value;
        this.#log("site.tickets_catalog_failed", { error: String(err) });
        return false;
      }
    });
    return Object.assign(entry, { refresh });
  }
}

const translators = new WeakMap<LayoutSnapshot, Translate>();

/** Site strings of a snapshot: its overrides when it is the site's, the catalog alone otherwise. */
function translatorOf(snapshot: LayoutSnapshot): Translate {
  let t = translators.get(snapshot);
  if (!t) {
    const i18n = createI18n("site", snapshot.locale, snapshot.site ? snapshot.strings : undefined);
    t = (message, values) => i18n.t(message, values);
    translators.set(snapshot, t);
  }
  return t;
}

/** Where a page's addresses are: on the event's hostnames, or under its id on a host of none. */
export interface TicketsPlace {
  /** `""` on the event's hostnames, `/{eventId}` after the page's first segment otherwise. */
  byEvent: string;
}

/** The addresses a page names, in the locale of `localePath` (`""` or `/{locale}`). */
const addresses = (eventId: string, place: TicketsPlace, localePath: string) => {
  const of = (page: string) =>
    place.byEvent ? `/${page}${place.byEvent}${localePath}` : `${localePath}/${page}`;
  return {
    api: `${APP_API_PREFIX}/v1/events/${eventId}`,
    orderBase: of("order"),
    ticketBase: of("ticket"),
    checkout: of("tickets"),
  };
};

/** Whether an address's `source` is an app's in-app browser: the event's app's, or openodeon Go's. */
export function fromAppSource(source: string | undefined | null): boolean {
  return source === "app" || source === "go";
}

/** The event's app as a page opened from it is drawn: its theme, and its snapshot's name. */
export interface AppLook {
  theme?: AppTheme;
  /** The app snapshot's name, in the key of a page drawn with it. */
  name?: string;
}

/**
 * The live app's look of `locale`: its snapshot's theme. Without an app published (or one that
 * cannot be read), nothing: the page takes the apps' shell colours.
 */
async function appLookOf(
  deps: PageDeps,
  appSnapshotOf: ((locale?: string) => Promise<LayoutSnapshot>) | undefined,
  locale: string,
): Promise<AppLook> {
  if (!appSnapshotOf) return {};
  try {
    const app = await appSnapshotOf(locale);
    const name = deps.store.nameOf(app);
    return {
      ...(app.app?.theme ? { theme: app.app.theme } : {}),
      ...(name !== undefined ? { name } : {}),
    };
  } catch {
    return {};
  }
}

/** The assets a ticket page loads: the stylesheet, the fonts, and the checkout's module or the order and ticket pages'. */
function pageAssets(deps: PageDeps) {
  const { css, fonts, checkout, tickets } = deps.assets.render;
  return {
    ...(css ? { css } : {}),
    ...(fonts ? { fonts } : {}),
    ...(checkout ? { checkout } : {}),
    ...(tickets ? { tickets } : {}),
  };
}

/** What every ticket page is drawn with beside its own data: addresses, assets, strings, look. */
function pageInput(
  deps: PageDeps,
  snapshot: LayoutSnapshot,
  req: { place: TicketsPlace; whiteLabel?: boolean },
  app: AppLook | null,
  now: Date,
) {
  const prefix = snapshot.locale === snapshot.event.defaultLocale ? "" : `/${snapshot.locale}`;
  return {
    ...addresses(snapshot.event.id, req.place, prefix),
    now,
    urls: URLS,
    assets: pageAssets(deps),
    t: translatorOf(snapshot),
    ...(app ? { fromApp: { theme: app.theme } } : {}),
    ...(req.whiteLabel ? { whiteLabel: true } : {}),
  };
}

export interface CheckoutPageRequest {
  /** The snapshot of a locale: the live web snapshot, else the app snapshot. */
  snapshotOf: (locale?: string) => Promise<LayoutSnapshot>;
  catalogs: CatalogCache;
  /**
   * `?test={key}`: the test checkout. With the edition's key the page is rendered for the request
   * from the test catalog (open whether or not sales are) and never kept; a key that is not the
   * edition's renders the page every visitor gets.
   */
  testKey?: string;
  /** Reads the test catalog (`GET /v1/events/{id}/checkout?testKey=`). Throws an `ApiError`. */
  testCatalog?: (
    eventId: string,
    edition: string,
    locale: string,
    key: string,
  ) => Promise<TicketCatalog>;
  /** The locale the address names, as an enabled tag; absent for the default. */
  locale?: string;
  place: TicketsPlace;
  origin: string;
  /** The page goes without the "Built with openodeon" attribution (`SiteHost.attribution`). */
  whiteLabel?: boolean;
  /** `?source=app|go`: the page is drawn as part of the app (`fromAppSource`). */
  fromApp?: boolean;
  /** The event's live app snapshot of a locale, for the app's look. */
  appSnapshotOf?: (locale?: string) => Promise<LayoutSnapshot>;
}

/**
 * `/tickets`: the same page for every visitor and query, kept in the page cache a minute (and no
 * longer than the next start or end of a pass's sale).
 */
export async function serveCheckoutPage(
  deps: PageDeps,
  req: CheckoutPageRequest,
): Promise<PageOutcome> {
  const snapshot = await req.snapshotOf(req.locale);
  const app = req.fromApp ? await appLookOf(deps, req.appSnapshotOf, snapshot.locale) : null;
  const test = await testCatalogOf(snapshot, req);
  if (test) return renderTestCheckout(deps, req, snapshot, test, app);
  const { catalog, version } = await req.catalogs.of(snapshot);
  const view = await deps.store.view(snapshot, ["ticket-types", "sessions", "places", "media"]);
  const now = deps.now();
  const name = deps.store.nameOf(snapshot);
  const key =
    name === undefined
      ? undefined
      : pageKey({
          snapshot: app ? `${name} ${app.name ?? ""}` : name,
          data: `${view.version}:${version}`,
          time: "",
          origin: req.whiteLabel ? `${req.origin} white-label` : req.origin,
          path: `${snapshot.locale} tickets${req.place.byEvent}`,
          // The one thing of the address the page depends on: drawn for an app or not.
          query: app ? "source=app" : "",
        });
  const hit = key === undefined ? undefined : deps.cache.get(key, now.getTime());
  const base = {
    kind: "page",
    status: 200,
    contentType: "text/html; charset=utf-8",
    locale: snapshot.locale,
  } as const;
  if (hit) {
    return {
      ...base,
      body: hit.body,
      etag: hit.etag,
      cacheControl: boundedCacheControl(PAGE_FRESHNESS, now.getTime(), hit.nextChange ?? null),
    };
  }
  const result = renderCheckoutPage({
    snapshot,
    data: view.at(now),
    catalog,
    ...pageInput(deps, snapshot, req, app, now),
  });
  const body = Buffer.from(result.html);
  const etag = etagOf(body);
  const nextChange = result.nextChange ? Date.parse(result.nextChange) : null;
  if (key !== undefined) {
    deps.cache.set(key, {
      body,
      etag,
      contentType: base.contentType,
      expires: Math.min(now.getTime() + PAGE_FRESHNESS.maxAge * 1000, nextChange ?? Infinity),
      ...(nextChange !== null ? { nextChange } : {}),
    });
  }
  return {
    ...base,
    body,
    etag,
    cacheControl: boundedCacheControl(PAGE_FRESHNESS, now.getTime(), nextChange),
  };
}

/** The test catalog for the page's `?test=` key, or null: no key, or one the edition refuses. */
async function testCatalogOf(
  snapshot: LayoutSnapshot,
  req: CheckoutPageRequest,
): Promise<TicketCatalog | null> {
  const { id, editionId } = snapshot.event;
  if (!req.testKey || !req.testCatalog || !editionId) return null;
  try {
    return await req.testCatalog(id, editionId, snapshot.locale, req.testKey);
  } catch (err) {
    if (err instanceof ApiError && (err.status === 403 || err.status === 409)) return null;
    throw err;
  }
}

/** The test checkout: rendered for this request, never kept. */
async function renderTestCheckout(
  deps: PageDeps,
  req: CheckoutPageRequest,
  snapshot: LayoutSnapshot,
  catalog: TicketCatalog,
  app: AppLook | null,
): Promise<PageOutcome> {
  const view = await deps.store.view(snapshot, ["ticket-types", "sessions", "places", "media"]);
  const now = deps.now();
  const result = renderCheckoutPage({
    snapshot,
    data: view.at(now),
    catalog,
    ...pageInput(deps, snapshot, req, app, now),
  });
  const body = Buffer.from(result.html);
  return {
    kind: "page",
    status: 200,
    contentType: "text/html; charset=utf-8",
    locale: snapshot.locale,
    body,
    etag: etagOf(body),
    cacheControl: PRIVATE_PAGE["cache-control"],
  };
}

/** Whether `token` is one the page takes: an order's on `/order`, a ticket's on `/ticket`. */
export function pageToken(kind: "order" | "ticket", token: string): boolean {
  const parsed = parseAccessToken(token);
  return parsed !== null && (kind === "order" ? parsed.kind === "order" : parsed.kind !== "order");
}

export interface OrderPageRequest {
  snapshotOf: (locale?: string) => Promise<LayoutSnapshot>;
  kind: "order" | "ticket";
  token: string;
  /** The locale the address names, as an enabled tag; absent for the default. */
  locale?: string;
  place: TicketsPlace;
  /** `?source=app|go`: the page is drawn as part of the app. */
  fromApp?: boolean;
  appSnapshotOf?: (locale?: string) => Promise<LayoutSnapshot>;
  /** The page goes without the "Built with openodeon" attribution (`SiteHost.attribution`). */
  whiteLabel?: boolean;
}

/**
 * `/order/{token}` or `/ticket/{token}`: rendered for each request, never kept. The order names
 * its sessions itself (title, time, place, in the locale asked for), so the page reads no feed of
 * them.
 */
export async function serveOrderPage(deps: PageDeps, req: OrderPageRequest): Promise<PageOutcome> {
  const snapshot = await req.snapshotOf(req.locale);
  const app = req.fromApp ? await appLookOf(deps, req.appSnapshotOf, snapshot.locale) : null;
  const view = await deps.store.view(snapshot, ["media"]);
  const now = deps.now();
  const input = {
    snapshot,
    data: view.at(now),
    token: req.token,
    eventId: snapshot.event.id,
    ...pageInput(deps, snapshot, req, app, now),
  };
  const result = req.kind === "order" ? renderOrderPage(input) : renderTicketPage(input);
  return {
    kind: "page",
    status: 200,
    body: Buffer.from(result.html),
    contentType: "text/html; charset=utf-8",
    cacheControl: PRIVATE_PAGE["cache-control"],
    locale: snapshot.locale,
  };
}

/**
 * The locale an address names in a segment of its own (after `/tickets/{eventId}`, or before
 * `/order/{token}`), or null for one that is none: not an enabled locale, or the default, whose
 * pages have no prefix.
 */
export function addressLocale(
  rest: string,
  event: { defaultLocale: string; enabledLocales: readonly string[] },
): { locale?: string } | null {
  if (rest === "" || rest === "/") return {};
  const split = splitLocale(`${rest}/`, event);
  if (split.redirect || split.path !== "/") return null;
  return { locale: split.locale };
}
