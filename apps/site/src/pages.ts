/**
 * One path of a site to a response,
 * shared by the live site and the draft preview: the locale prefix, the snapshot of that locale,
 * the feeds the path reads, the time key, the page cache, then the renderer. Also the fixed
 * files: sitemaps, `robots.txt`, the web manifest and the favicon's address. And the form's own
 * page, which needs no site.
 */
import { randomBytes } from "node:crypto";
import * as core from "@openodeon/core-node";
import { createI18n } from "@openodeon/i18n";
import {
  detailFeedNames,
  iconUrl,
  renderFormPage,
  pageQuery,
  renderSite,
  robotsTxt,
  dataFeeds,
  routeFeeds,
  sitemap,
  sitemapIndex,
  splitLocale,
  webManifest,
  type LocaleSplit,
  type RenderPreview,
  type TicketCatalog,
  type Translate,
} from "@openodeon/renderer-web";
import { trackerPolicy, type LayoutSnapshot, type TrackerPolicy } from "@openodeon/schema";
import type { Assets } from "./assets.ts";
import {
  boundedCacheControl,
  CACHE_NOT_FOUND,
  etagOf,
  NO_STORE,
  PAGE_FRESHNESS,
  pageKey,
  SITEMAP_FRESHNESS,
  type PageCache,
} from "./cache.ts";
import type { SiteStore } from "./data.ts";
import { eventClock, pathUsesWhen, withBoundaries } from "./time.ts";

export const URLS = { media: "/_/media", assets: "/_/assets/" };

type Log = (event: string, fields: Record<string, unknown>) => void;

export interface PageDeps {
  store: SiteStore;
  cache: PageCache;
  assets: Assets;
  now: () => Date;
  log: Log;
}

export interface PageRequest {
  /** The snapshot of a locale (the default one when absent): the live one, or a draft. */
  snapshotOf: (locale?: string) => Promise<LayoutSnapshot>;
  /** Scheme and host of the canonical host. */
  origin: string;
  /** The request path after the preview base, undecoded. */
  pathname: string;
  query: URLSearchParams;
  /** A draft preview: its base, and the moment `?as=` forces. Never cached. */
  preview?: RenderPreview;
  /** Where the page loads resized images from, when not from its own host (`RenderUrls.images`). */
  images?: string;
  /** The page goes without the "Built with openodeon" attribution (`SiteHost.attribution`). */
  whiteLabel?: boolean;
  /**
   * The checkout's catalog of a snapshot's edition, when it sells natively (`tickets.ts`): its
   * sessions' ticket buttons lead to the checkout, and the basket link shows. Undefined: none.
   */
  tickets?: (
    snapshot: LayoutSnapshot,
  ) => Promise<{ catalog: TicketCatalog; version: string } | undefined>;
}

export type PageOutcome =
  | {
      kind: "redirect";
      /** A path on this host, or with `external`, the https URL of an organizer redirect. */
      location: string;
      external?: true;
    }
  | {
      kind: "page";
      status: 200 | 404;
      body: Buffer;
      contentType: string;
      etag?: string;
      cacheControl: string;
      locale: string;
      /** What the site's trackers add to the page's Content-Security-Policy. */
      trackers?: TrackerPolicy;
    };

const HTML = "text/html; charset=utf-8";
const XML = "application/xml; charset=utf-8";

const translators = new WeakMap<LayoutSnapshot, Translate>();
const catalogs = new Map<string, Translate>();

/** Site strings in the snapshot's locale, with the organizer's overrides. */
function translatorOf(snapshot: LayoutSnapshot): Translate {
  let t = translators.get(snapshot);
  if (!t) {
    const i18n = createI18n("site", snapshot.locale, snapshot.strings);
    t = (message, values) => i18n.t(message, values);
    translators.set(snapshot, t);
  }
  return t;
}

/** Site strings of another locale, for the language banner. */
function translate(locale: string): Translate {
  let t = catalogs.get(locale);
  if (!t) {
    const i18n = createI18n("site", locale);
    t = (message, values) => i18n.t(message, values);
    catalogs.set(locale, t);
  }
  return t;
}

const search = (query: URLSearchParams) => (query.size ? `?${query}` : "");

/**
 * The feeds each path of a snapshot reads, as `routeFeeds` found them: every request asks, a page
 * served from the cache too, and the answer is the snapshot's alone.
 */
const routeFeedsKept = new WeakMap<LayoutSnapshot, Map<string, string[]>>();

function feedsOf(snapshot: LayoutSnapshot, path: string): string[] {
  let byPath = routeFeedsKept.get(snapshot);
  if (!byPath) routeFeedsKept.set(snapshot, (byPath = new Map()));
  let feeds = byPath.get(path);
  if (!feeds) {
    // A visitor chooses the path: the paths kept are bounded.
    if (byPath.size >= 2_000) byPath.clear();
    feeds = routeFeeds(snapshot, path);
    byPath.set(path, feeds);
  }
  return feeds;
}

export async function servePage(deps: PageDeps, req: PageRequest): Promise<PageOutcome> {
  const base = req.preview?.base ?? "";
  const first = await req.snapshotOf(undefined);
  const split = splitLocale(req.pathname, first.event);
  if (split.redirect) {
    return { kind: "redirect", location: `${base}${split.redirect}${search(req.query)}` };
  }
  const snapshot =
    split.locale === first.event.defaultLocale ? first : await req.snapshotOf(split.locale);

  // A detail page names its alternates, and a slug of another locale redirects, from the other
  // locales' items.
  const detail = split.path.split("/").filter(Boolean).length >= 2 ? detailFeedNames(snapshot) : [];
  const others = detail.length
    ? { locales: snapshot.event.enabledLocales, feeds: detail }
    : undefined;
  const feeds = feedsOf(snapshot, split.path);
  let view = await deps.store.view(snapshot, feeds, others);
  // The custom collections a map's features stand for are named by the features.
  const more = dataFeeds(feeds, view.at(deps.now()));
  if (more.length) view = await deps.store.view(snapshot, [...feeds, ...more], others);

  const tickets = req.tickets ? await req.tickets(snapshot) : undefined;

  // Nothing is awaited from here on: the data is read as it is now.
  const now = deps.now();
  const clock = eventClock(snapshot.event, now);
  const timeOf = (usesWhen: boolean) =>
    usesWhen ? withBoundaries(clock, view.boundaries(), now.getTime()) : clock;
  let time = timeOf(pathUsesWhen(snapshot, split.path));
  const data = view.at(now);
  // What the page reads of the query, as the renderer does: any other value shares the plain entry.
  const query = pageQuery(snapshot, split.path, data, req.query).toString();
  const name = deps.store.nameOf(snapshot);
  const keyAt = (timeKey: string) =>
    name === undefined || req.preview
      ? undefined
      : pageKey({
          snapshot: name,
          data: tickets ? `${view.version}:${tickets.version}` : String(view.version),
          time: timeKey,
          // The images' host is in the page, as the origin is, and so is the attribution.
          origin: `${req.images ? `${req.origin} ${req.images}` : req.origin}${req.whiteLabel ? " white-label" : ""}`,
          path: `${split.locale} ${split.path}`,
          query,
        });

  // A preview never counts as a visit: it is rendered without the trackers and insights modules.
  const { trackers: trackersModule, insights: _insights, ...previewAssets } = deps.assets.render;
  const assets = req.preview ? previewAssets : deps.assets.render;
  const trackers =
    req.preview || !trackersModule ? undefined : trackerPolicy(snapshot.site?.trackers);

  const key = keyAt(time.key);
  const hit = key === undefined ? undefined : deps.cache.get(key, now.getTime());
  if (hit) {
    return {
      kind: "page",
      status: 200,
      body: hit.body,
      contentType: hit.contentType,
      etag: hit.etag,
      cacheControl: boundedCacheControl(
        PAGE_FRESHNESS,
        now.getTime(),
        earliest(time.next, hit.nextChange ?? null),
      ),
      locale: snapshot.locale,
      ...(trackers ? { trackers } : {}),
    };
  }

  const result = renderSite({
    snapshot,
    data,
    path: split.path,
    query: req.query,
    now,
    moment: req.preview?.as ?? clock.moment,
    origin: req.origin,
    urls: req.images ? { ...URLS, images: req.images } : URLS,
    assets,
    ...(req.whiteLabel ? { whiteLabel: true } : {}),
    ...(req.preview ? { preview: req.preview } : {}),
    t: translatorOf(snapshot),
    translate,
    // A fresh seed per render: the page cache then shows one minute's visitors the same promos.
    promos: { draw: core.drawPromos, seed: randomBytes(4).readUInt32BE(0) },
    ...(tickets ? { tickets: tickets.catalog } : {}),
    onError: (e) =>
      deps.log("site.block_failed", {
        path: req.pathname,
        blockId: e.blockId,
        blockType: e.blockType,
        error: String(e.error),
      }),
  });
  if (result.status === 301) {
    return {
      kind: "redirect",
      location: result.location ?? `${base}/`,
      ...(result.external ? { external: true as const } : {}),
    };
  }

  const body = Buffer.from(result.html);
  if (result.status === 404) {
    return {
      kind: "page",
      status: 404,
      body,
      contentType: HTML,
      cacheControl: req.preview ? NO_STORE : CACHE_NOT_FOUND,
      locale: snapshot.locale,
      ...(trackers ? { trackers } : {}),
    };
  }
  // The renderer has the last word on whether the page holds a `when` query.
  time = timeOf(result.usesWhen);
  // A promo that starts or stops changes the page; one drawn at random is drawn again after a
  // minute, so the weights hold over the day.
  // So does a form that closes: both are instants no copy of the page may outlive.
  const nextChange = earliest(
    result.promos?.nextChange ? Date.parse(result.promos.nextChange) : null,
    result.nextChange ? Date.parse(result.nextChange) : null,
  );
  const next = earliest(time.next, nextChange);
  const expires = earliest(
    nextChange,
    result.promos?.shown ? now.getTime() + PAGE_FRESHNESS.maxAge * 1000 : null,
  );
  const etag = etagOf(body);
  const store = keyAt(time.key);
  if (store !== undefined && !result.noStore) {
    deps.cache.set(store, {
      body,
      etag,
      contentType: HTML,
      ...(expires !== null ? { expires } : {}),
      ...(nextChange !== null ? { nextChange } : {}),
    });
  }
  return {
    kind: "page",
    status: 200,
    body,
    contentType: HTML,
    etag,
    cacheControl:
      result.noStore || req.preview
        ? NO_STORE
        : boundedCacheControl(PAGE_FRESHNESS, now.getTime(), next),
    locale: snapshot.locale,
    ...(trackers ? { trackers } : {}),
  };
}

const earliest = (a: number | null, b: number | null): number | null =>
  a === null ? b : b === null ? a : Math.min(a, b);

export interface FormPageRequest {
  /**
   * The snapshot of a locale (the default one when absent): the event's live web snapshot, else
   * its app snapshot.
   */
  snapshotOf: (locale?: string) => Promise<LayoutSnapshot>;
  /** What the page's addresses start with: `""`, or `/form/{eventId}` on a host of no event. */
  base: string;
  /** The request path after `base`, undecoded. */
  pathname: string;
  /** The form's key from the path under the locale prefix, or null when it names none. */
  keyOf: (path: string) => string | null;
  /** Where the locale prefix ends (`splitLocale`, or `splitFormPath` under `/form/{eventId}`). */
  split?: typeof splitLocale;
  query: URLSearchParams;
}

/**
 * The locale of a form's path under `/form/{eventId}`, where no `form` segment follows the locale:
 * one segment is a key in the default locale and two are a locale and a key, so a form whose key
 * is a locale's tag (`/fr`) is that form.
 */
export function splitFormPath(
  pathname: string,
  event: Parameters<typeof splitLocale>[1],
): LocaleSplit {
  const segments = pathname.split("/").filter(Boolean);
  return segments.length === 1 && pathname === `/${segments[0]}`
    ? { locale: event.defaultLocale, path: pathname }
    : splitLocale(pathname, event);
}

/**
 * The form's own page: `/form/{key}` and `/{locale}/form/{key}` (under `/form/{eventId}` on a host
 * that names no event, `/{key}` and `/{locale}/{key}`). Null when the path names no form, or one
 * that is not public. Rendered on every request: it is one form and a logo.
 */
export async function serveFormPage(
  deps: PageDeps,
  req: FormPageRequest,
): Promise<PageOutcome | null> {
  const first = await req.snapshotOf(undefined);
  const split = (req.split ?? splitLocale)(req.pathname, first.event);
  if (split.redirect) {
    return { kind: "redirect", location: `${req.base}${split.redirect}${search(req.query)}` };
  }
  const key = req.keyOf(split.path);
  if (key === null) return null;
  const snapshot =
    split.locale === first.event.defaultLocale ? first : await req.snapshotOf(split.locale);
  const view = await deps.store.view(snapshot, ["forms", "media"]);
  const now = deps.now();
  const data = view.at(now);
  const form = data.list?.("forms").find((f) => f.key === key);
  if (!form) return null;
  const { js, css, fonts } = deps.assets.render;
  const result = renderFormPage({
    snapshot,
    form,
    data,
    base: req.base,
    path: split.path,
    query: req.query,
    now,
    urls: URLS,
    assets: {
      ...(js ? { js } : {}),
      ...(css ? { css } : {}),
      ...(fonts ? { fonts } : {}),
    },
    // An app snapshot's strings are the app catalog's overrides: the site's catalog alone.
    t: snapshot.site ? translatorOf(snapshot) : translate(snapshot.locale),
  });
  const body = Buffer.from(result.html);
  return {
    kind: "page",
    status: 200,
    body,
    contentType: HTML,
    etag: etagOf(body),
    cacheControl: result.noStore
      ? NO_STORE
      : boundedCacheControl(
          PAGE_FRESHNESS,
          now.getTime(),
          result.nextChange ? Date.parse(result.nextChange) : null,
        ),
    locale: snapshot.locale,
  };
}

/** `/sitemap.xml`: the index of the per-locale sitemaps. */
export function serveSitemapIndex(snapshot: LayoutSnapshot, origin: string): string {
  return sitemapIndex({ snapshot, origin });
}

/**
 * `/sitemap-{locale}.xml`, kept in the page cache like a page. The set follows the clock only
 * through what feeds serve, so its freshness stops at the next moment or day boundary.
 */
export async function serveSitemap(
  deps: PageDeps,
  snapshot: LayoutSnapshot,
  origin: string,
): Promise<Extract<PageOutcome, { kind: "page" }>> {
  // A custom item's address is made from its title, which its collection's schema names.
  const feeds = detailFeedNames(snapshot);
  const own = feeds.some((f) => f.startsWith("collection:")) ? [...feeds, "collections"] : feeds;
  const view = await deps.store.view(snapshot, own, {
    locales: snapshot.event.enabledLocales,
    feeds,
  });
  const now = deps.now();
  const clock = eventClock(snapshot.event, now);
  const cacheControl = boundedCacheControl(SITEMAP_FRESHNESS, now.getTime(), clock.next);
  const name = deps.store.nameOf(snapshot);
  const key =
    name === undefined
      ? undefined
      : pageKey({
          snapshot: name,
          data: view.version,
          time: clock.key,
          origin,
          path: `${snapshot.locale} sitemap`,
          query: "",
        });
  const hit = key === undefined ? undefined : deps.cache.get(key);
  const base = { kind: "page", status: 200, cacheControl, locale: snapshot.locale } as const;
  if (hit) return { ...base, body: hit.body, contentType: hit.contentType, etag: hit.etag };
  const body = Buffer.from(sitemap({ snapshot, data: view.at(now), origin }));
  const etag = etagOf(body);
  if (key !== undefined) deps.cache.set(key, { body, etag, contentType: XML });
  return { ...base, body, contentType: XML, etag };
}

export function serveRobots(origin: string, sitemaps: boolean): string {
  return robotsTxt({ origin, sitemaps });
}

/** `/site.webmanifest`, from the default locale's snapshot. */
export async function serveManifest(deps: PageDeps, snapshot: LayoutSnapshot): Promise<string> {
  const view = await deps.store.view(snapshot, ["media"]);
  return JSON.stringify(webManifest({ snapshot, data: view.at(deps.now()), urls: URLS }));
}

/** The path under `/_/media` of the site icon at 32 pixels, or null when the site has none. */
export async function faviconPath(
  deps: PageDeps,
  snapshot: LayoutSnapshot,
): Promise<string | null> {
  const view = await deps.store.view(snapshot, ["media"]);
  const url = iconUrl({ data: view.at(deps.now()), urls: URLS }, snapshot.site?.iconId, 32);
  return url?.startsWith(`${URLS.media}/`) ? url.slice(URLS.media.length) : null;
}
