/**
 * The website of every event of the install. One process finds the event from the
 * `Host` header, reads its live snapshot and feeds from the API server, keeps them in memory and
 * renders pages with `@openodeon/renderer-web`. It has no database access and holds no secret.
 *
 *   /healthz                         before the host is resolved
 *   /_/assets/*  /_/media/*          hashed files, media streamed from the server
 *   /_/map/{org}/{name}.pmtiles      a map's tile file streamed from the server
 *   /_/map/styles/{name}.json        a map's style
 *   /_/host                          what this hostname serves
 *   /_/forms/{id}[/challenge]        form posts
 *   /_/hit                           the insights module's hits
 *   /_/preview/{token}/...           the draft, for someone with a link
 *   /form/{key}  /{locale}/form/{key}  a form's own page, with or without a published site
 *   /form/{eventId}/...              the same, and its posts, on a host that names no event
 *   /tickets  /{locale}/tickets      the checkout, with or without a published site (`tickets.ts`)
 *   /order/{token}  /ticket/{token}  a buyer's order and ticket, and under `/{locale}`
 *   /tickets/{eventId}/...  /order/{eventId}/...  /ticket/{eventId}/...
 *                                    the same, on a host that names no event
 *   /robots.txt /sitemap.xml /sitemap-{locale}.xml /site.webmanifest /favicon.ico
 *   everything else                  pages and detail pages, `/{locale}/...` for other locales
 */
import type { BlockList } from "node:net";
import { isMoment, sameOriginPath, splitLocale } from "@openodeon/renderer-web";
import { APP_API_PREFIX, type LayoutSnapshot } from "@openodeon/schema";
import { Hono, type Context, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { ApiError, apiClient, type EventRef, type Fetch, type SiteHost } from "./api.ts";
import { loadAssets, type Assets } from "./assets.ts";
import { CACHE_HOUR, CACHE_IMMUTABLE, etagMatches, NO_STORE, PageCache } from "./cache.ts";
import {
  DEFAULT_TRUSTED_PROXIES,
  forwardedFor,
  fromTrustedProxy,
  peerAddress,
  trustedProxyList,
} from "./client-address.ts";
import { NotPublishedError, SiteStore, SuspendedError, UnavailableError } from "./data.ts";
import {
  FORM_BODY_MAX,
  HONEYPOT_FIELD,
  LOCALE_FIELD,
  NEXT_FIELD,
  outcomeLocation,
  safeNext,
  submit,
} from "./forms.ts";
import { adminOrigins, allowTrackers, PREVIEW_PREFIX, securityHeaders } from "./headers.ts";
import { relayAppApi } from "./app-api.ts";
import { forwardHit, HIT_BODY_MAX, hitOf } from "./hits.ts";
import { HostCache, hostName } from "./hosts.ts";
import type { LiveOptions } from "./live.ts";
import { mapStyles } from "./map.ts";
import { serveMapTiles, serveMedia } from "./media.ts";
import {
  faviconPath,
  serveManifest,
  serveFormPage,
  servePage,
  serveRobots,
  serveSitemap,
  serveSitemapIndex,
  splitFormPath,
  type PageDeps,
  type PageOutcome,
} from "./pages.ts";
import {
  CatalogCache,
  addressLocale,
  pageToken,
  PRIVATE_PAGE,
  fromAppSource,
  serveCheckoutPage,
  serveOrderPage,
  type TicketsPlace,
} from "./tickets.ts";
import { unavailablePage } from "./unavailable.ts";

export const PAGE_CACHE_MAX_BYTES_DEFAULT = 64 * 1024 * 1024;

export interface SiteOptions {
  /** Base URL of the API server, e.g. `http://server:3000`. */
  apiUrl: string;
  /**
   * Slug of the event a host that resolves to nothing serves (`ODEON_SITE_EVENT`): dev and
   * single-site installs.
   */
  event?: string;
  /** `ODEON_SITE_DATA_MAX_BYTES`: the bound on feed data held, 256 MiB by default. */
  dataMaxBytes?: number;
  /** `ODEON_SITE_PAGE_CACHE_MAX_BYTES`: the bound on rendered pages, 64 MiB by default, 0 for none. */
  pageCacheMaxBytes?: number;
  /** `ODEON_TRUSTED_PROXIES`: loopback and the private ranges by default. */
  trustedProxies?: readonly string[];
  /** `ODEON_SITE_ADMIN_ORIGINS`: the origins that may frame a preview. */
  adminOrigins?: readonly string[];
  /** The files of `/_/assets/`. The renderer's client build by default. */
  assets?: Assets;
  /** Used for every API request; `fetch` by default. */
  fetch?: Fetch;
  /** The clock pages render at. */
  now?: () => Date;
  log?: (event: string, fields: Record<string, unknown>) => void;
  /** False keeps the site from opening live streams: it polls. */
  streams?: boolean;
  live?: LiveOptions;
}

const defaultLog = (event: string, fields: Record<string, unknown>) =>
  process.stderr.write(`${JSON.stringify({ time: new Date().toISOString(), event, ...fields })}\n`);

/** What a `/_/` route's middleware sets on the context. */
type Env = { Variables: { site: Site } };

/** The event a request is for, and how its host stands to the canonical one. */
interface Site {
  ref: EventRef;
  /** Scheme and host of the canonical host: what pages name in their head. */
  origin: string;
  /**
   * Whether search engines may list what this host answers: only the event's primary name, one of
   * the organizer's own. A platform hostname, the fallback's host and a verified name that is not
   * the primary one answer with `X-Robots-Tag: noindex` and serve no sitemap.
   */
  indexed: boolean;
  /** Whether `origin` serves sitemaps, for `robots.txt` to name: it is the primary name. */
  sitemaps: boolean;
  /** The event has an app: its names answer `/app`, which the server serves. */
  app: boolean;
  /** The event has the `tickets` product: its home leads to `/tickets` without a site and an app. */
  tickets: boolean;
  /** Where its pages load resized images from, when not from their own host (`SiteHost`). */
  images?: string;
  /** The event's pages go without the "Built with openodeon" attribution (`SiteHost`). */
  whiteLabel?: true;
}

const TEXT = "text/plain; charset=utf-8";

/**
 * `path` as it is logged: a preview's token opens the draft, and an order's or a ticket's opens
 * it, so none ever is: the order and ticket pages', and the ticketing endpoints' under `/_/api`.
 */
export function loggedPath(path: string): string {
  return path
    .replace(/^(\/_\/preview\/)[^/]+/, "$1{token}")
    .replace(
      /^(\/(?:[a-z]{2,3}(?:-[a-z0-9]{2,8})*\/)?(?:order|ticket)\/(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/)?(?:[a-z]{2,3}(?:-[a-z0-9]{2,8})*\/)?)[^/]+/i,
      "$1{token}",
    )
    .replace(
      /^(\/_\/api\/v1\/events\/[^/]+\/(?:orders|tickets)\/)(?!challenge$|lookup$)[^/]+/,
      "$1{token}",
    );
}

/** The event a preview token names: its first part. */
const tokenEvent = (token: string) => token.split(".")[0] ?? "";

/** A buffer's bytes as a response body: a view of them, not a copy. */
const bytesOf = (b: Buffer) => new Uint8Array(b.buffer as ArrayBuffer, b.byteOffset, b.byteLength);

/** A technical status in plain text: not a page, and not a translated string. */
function status(c: Context, code: number, text: string, headers: Record<string, string> = {}) {
  return c.body(`${text}\n`, code as 404, {
    "content-type": TEXT,
    "cache-control": NO_STORE,
    ...headers,
  });
}

export function createSite(opts: SiteOptions) {
  const api = apiClient(opts.apiUrl, opts.fetch);
  const log = opts.log ?? defaultLog;
  const now = opts.now ?? (() => new Date());
  const trusted: BlockList = trustedProxyList(opts.trustedProxies ?? DEFAULT_TRUSTED_PROXIES);
  const framers = adminOrigins(opts.adminOrigins ?? []);
  const assets = opts.assets ?? loadAssets();
  const store = new SiteStore({
    api,
    log,
    ...(opts.dataMaxBytes !== undefined ? { maxBytes: opts.dataMaxBytes } : {}),
    ...(opts.streams !== undefined ? { streams: opts.streams } : {}),
    ...(opts.live ? { live: opts.live } : {}),
  });
  const cache = new PageCache(opts.pageCacheMaxBytes ?? PAGE_CACHE_MAX_BYTES_DEFAULT);
  const hosts = new HostCache({ lookup: (name) => api.host(name) });
  const deps: PageDeps = { store, cache, assets, now, log };
  const catalogs = new CatalogCache(api, () => now().getTime());
  /**
   * The checkout's catalog a page of the site renders with. A page renders without it when it
   * cannot be read: its sessions then show their own ticket links.
   */
  const pageTickets = async (snapshot: LayoutSnapshot) => {
    try {
      return await catalogs.of(snapshot);
    } catch (err) {
      if (err instanceof ApiError && err.suspended) throw err;
      log("site.tickets_catalog_failed", { error: String(err) });
      return undefined;
    }
  };
  const fallback: EventRef | undefined = opts.event ? { slug: opts.event } : undefined;

  /** An error of the data layer as a response, or rethrown. */
  function failed(c: Context, err: unknown): Response {
    // A suspended organization's site is dark: the neutral page, nothing of theirs.
    if (err instanceof SuspendedError || (err instanceof ApiError && err.suspended)) {
      return unavailablePage(c);
    }
    if (err instanceof NotPublishedError) return status(c, 404, "site_not_published");
    if (err instanceof UnavailableError || (err instanceof ApiError && err.unavailable)) {
      log("site.unavailable", { path: loggedPath(c.req.path), error: String(err) });
      return status(c, 503, "site_unavailable", { "retry-after": "5" });
    }
    throw err;
  }

  /** Scheme and host of the request as the visitor made it, behind the trusted proxies. */
  function requestOrigin(c: Context): { proto: string; host: string } {
    const url = new URL(c.req.url);
    const forwarded = fromTrustedProxy(peerAddress(c), trusted)
      ? c.req.header("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase()
      : undefined;
    const proto =
      forwarded === "https" || forwarded === "http" ? forwarded : url.protocol.slice(0, -1);
    return { proto, host: (c.req.header("host") ?? url.host).trim().toLowerCase() };
  }

  /** What the server says of the request's host, or the 404 or 503 that ends the request. */
  async function lookupHost(
    c: Context,
  ): Promise<{ proto: string; host: string; name: string; found: SiteHost | null } | Response> {
    const { proto, host } = requestOrigin(c);
    const name = hostName(host);
    if (!name) return status(c, 404, "host_not_found");
    try {
      return { proto, host, name, found: await hosts.resolve(name) };
    } catch (err) {
      log("site.host_failed", { host: name, error: String(err) });
      return status(c, 503, "site_unavailable", { "retry-after": "5" });
    }
  }

  /**
   * The site of the request's host, or the response that ends the request: a plain 404 for a
   * host no event answers at, 503 when the server cannot say, and for a page request on a name
   * that is not the event's primary one, the `301` to it.
   */
  async function siteOf(c: Context, page: boolean): Promise<Site | Response> {
    const looked = await lookupHost(c);
    if (looked instanceof Response) return looked;
    const { proto, host, name, found } = looked;
    if (!found) {
      if (!fallback) return status(c, 404, "host_not_found");
      c.header("x-robots-tag", "noindex");
      return {
        ref: fallback,
        origin: `${proto}://${host}`,
        indexed: false,
        sitemaps: false,
        app: false,
        tickets: false,
      };
    }
    if (found.suspended) return unavailablePage(c);
    const canonical = found.canonicalHost === name;
    if (found.redirect && !canonical && page) {
      const url = new URL(c.req.url);
      // Absolute on purpose, and not `redirect`: it names the canonical host.
      return c.body(null, 301, {
        location: `${proto}://${found.canonicalHost}${url.pathname}${url.search}`,
        "cache-control": CACHE_HOUR,
        "x-robots-tag": "noindex",
      });
    }
    // The request's own host keeps its port (a trial without a domain, tests).
    const origin = `${proto}://${canonical ? host : found.canonicalHost}`;
    const indexed = canonical && found.customDomain;
    if (!indexed) c.header("x-robots-tag", "noindex");
    return {
      ref: { eventId: found.eventId },
      origin,
      indexed,
      sitemaps: found.customDomain,
      app: found.app,
      tickets: found.tickets,
      // Only an https address: a page's policy allows images from https hosts and its own.
      ...(found.imagesUrl?.startsWith("https://") ? { images: found.imagesUrl } : {}),
      ...(found.attribution === false ? { whiteLabel: true as const } : {}),
    };
  }

  /**
   * A redirect to a path on this host. Every relative `Location` goes through here: a target a
   * browser would read as another host (`//host`, `/\\host`) is refused with a 404.
   */
  function redirect(c: Context, code: 301 | 302 | 303, location: string, cacheControl: string) {
    const target = sameOriginPath(location);
    if (target === null) return status(c, 404, "not_found");
    return c.body(null, code, { location: target, "cache-control": cacheControl });
  }

  /** The response of a rendered page or file, answering a conditional request with 304. */
  function respond(c: Context, out: PageOutcome, redirectCache = CACHE_HOUR): Response {
    if (out.kind === "redirect") {
      // An organizer's redirect may name another site, as an https URL the renderer checked.
      if (out.external) {
        return c.body(null, 301, { location: out.location, "cache-control": redirectCache });
      }
      return redirect(c, 301, out.location, redirectCache);
    }
    allowTrackers(c, out.trackers);
    c.header("cache-control", out.cacheControl);
    c.header("content-language", out.locale);
    if (out.etag) {
      c.header("etag", out.etag);
      if (etagMatches(c.req.header("if-none-match"), out.etag)) return c.body(null, 304);
    }
    c.header("content-type", out.contentType);
    return c.body(bytesOf(out.body), out.status);
  }

  /**
   * What the form's own page and every form post read: the event's live web snapshot, else its
   * app snapshot, whose `forms` feed is the same and whose theme the page takes. The web pointer
   * is asked first, so a suspended organization stops there.
   */
  const formSnapshotOf =
    (ref: EventRef) =>
    async (locale?: string): Promise<LayoutSnapshot> => {
      try {
        return await store.snapshot(ref, locale);
      } catch (err) {
        if (!(err instanceof NotPublishedError)) throw err;
        return store.appSnapshot(ref, locale);
      }
    };

  /**
   * The form's own page of `ref`: `pathname` after `base`, the form's key as `keyOf` finds it under
   * the locale prefix. Never indexed; a form that is not public, or an event the server does not
   * know, is a plain 404.
   */
  async function formPage(
    c: Context,
    ref: EventRef,
    base: string,
    pathname: string,
    keyOf: (path: string) => string | null,
    split = splitLocale,
  ): Promise<Response> {
    const url = new URL(c.req.url);
    try {
      const out = await serveFormPage(deps, {
        snapshotOf: formSnapshotOf(ref),
        base,
        pathname,
        keyOf,
        split,
        query: url.searchParams,
      });
      if (!out) return status(c, 404, "form_not_found");
      c.header("x-robots-tag", "noindex");
      return respond(c, out);
    } catch (err) {
      if (err instanceof NotPublishedError) return status(c, 404, "form_not_found");
      return failed(c, err);
    }
  }

  /**
   * The public form `id` of a site, with what a post needs: its key, the page's locale, its
   * `multiselect` fields and where a post that worked goes.
   */
  async function formOf(
    snapshotOf: (locale?: string) => Promise<LayoutSnapshot>,
    id: string,
    next: string,
    base: string,
    split = splitLocale,
  ): Promise<{ key: string; locale: string; lists: string[] } | null> {
    const first = await snapshotOf(undefined);
    const view = await store.view(first, ["forms"]);
    const form = view.form(id);
    if (!form || typeof form.key !== "string") return null;
    const path = next.slice(base.length).split(/[?#]/)[0] || "/";
    const fields = Array.isArray(form.fields) ? (form.fields as Record<string, unknown>[]) : [];
    return {
      key: form.key,
      locale: split(path, first.event).locale,
      lists: fields.flatMap((f) =>
        f?.type === "multiselect" && typeof f.key === "string" ? [f.key] : [],
      ),
    };
  }

  async function formChallenge(
    c: Context,
    snapshotOf: (locale?: string) => Promise<LayoutSnapshot>,
  ): Promise<Response> {
    const id = c.req.param("id")!;
    try {
      if (!(await formOf(snapshotOf, id, "/", ""))) return status(c, 404, "form_not_found");
      const challenge = await api.formChallenge(id);
      return c.json(challenge, 200, { "cache-control": NO_STORE });
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return status(c, 404, "form_not_found");
      return failed(c, err);
    }
  }

  async function formPost(
    c: Context,
    snapshotOf: (locale?: string) => Promise<LayoutSnapshot>,
    base: string,
    split = splitLocale,
  ): Promise<Response> {
    const id = c.req.param("id")!;
    const type = c.req.header("content-type") ?? "";
    if (!/^(application\/x-www-form-urlencoded|multipart\/form-data)\b/i.test(type)) {
      return status(c, 400, "invalid_body");
    }
    let form: FormData;
    try {
      form = await c.req.formData();
    } catch {
      return status(c, 400, "invalid_body");
    }
    const next = safeNext(form.get(NEXT_FIELD), base);
    try {
      const found = await formOf(snapshotOf, id, next, base, split);
      if (!found) return status(c, 404, "form_not_found");
      const back = (location: string) => redirect(c, 303, location, NO_STORE);
      // A bot filled the field no visitor sees: answered as if the post had worked.
      if (form.get(HONEYPOT_FIELD))
        return back(outcomeLocation(next, found.key, { state: "sent" }));
      const userAgent = c.req.header("user-agent");
      const posted = form.get(LOCALE_FIELD);
      const xff = forwardedFor(c.req.header("x-forwarded-for"), peerAddress(c));
      const outcome = await submit(
        api,
        id,
        form,
        {
          // The form names its page's locale; an older page or a bare post gets the one of `_next`.
          locale: typeof posted === "string" && posted ? posted : found.locale,
          ...(xff ? { forwardedFor: xff } : {}),
          ...(userAgent ? { userAgent } : {}),
        },
        log,
        found.lists,
      );
      if (outcome === "not_found") return status(c, 404, "form_not_found");
      // Always back to the page, which `form-action 'self'` allows: the sent page of a form with
      // a `redirectUrl` sends the visitor on.
      return back(outcomeLocation(next, found.key, outcome));
    } catch (err) {
      return failed(c, err);
    }
  }

  const formBody = bodyLimit({
    maxSize: FORM_BODY_MAX,
    onError: (c) => status(c, 413, "payload_too_large"),
  });

  /** Resolves the request's host for a `/_/` route of the live site: `c.var.site`. */
  const onSite: MiddlewareHandler<Env> = async (c, next) => {
    const site = await siteOf(c, false);
    if (site instanceof Response) return site;
    c.set("site", site);
    await next();
  };

  /**
   * A preview answers on a host of the token's event, or on a host no event answers at (the
   * fallback's, or `ODEON_SITE_URL` where links are made without a hostname): never under
   * another organization's name.
   */
  const onPreviewHost: MiddlewareHandler<Env> = async (c, next) => {
    const looked = await lookupHost(c);
    if (looked instanceof Response) return looked;
    if (looked.found?.suspended) return unavailablePage(c);
    const token = c.req.path.slice(PREVIEW_PREFIX.length).split("/")[0] ?? "";
    if (looked.found && looked.found.eventId !== tokenEvent(token)) {
      return status(c, 404, "preview_not_found");
    }
    await next();
  };

  const app = new Hono<Env>();
  app.use(securityHeaders(framers));
  app.onError((err, c) => {
    log("site.error", {
      path: loggedPath(c.req.path),
      error: String(err),
      stack: (err as Error).stack,
    });
    return status(c, 500, "internal_error");
  });

  app.get("/healthz", (c) => c.json({ status: "ok" }, 200, { "cache-control": NO_STORE }));

  // Internal paths.

  app.get("/_/assets/*", (c) => {
    const file = assets.get(c.req.path.slice("/_/assets/".length));
    if (!file) return status(c, 404, "not_found");
    return c.body(bytesOf(file.body), 200, {
      "content-type": file.contentType,
      "cache-control": CACHE_IMMUTABLE,
    });
  });

  const serveMapStyle = mapStyles(api);
  app.get("/_/map/styles/:file", (c) => serveMapStyle(c.req.param("file")));

  app.get("/_/media/*", (c) =>
    serveMedia(api, c.req.path.slice("/_/media".length), c.req.raw.headers),
  );

  app.get("/_/map/*", (c) =>
    serveMapTiles(api, c.req.path.slice("/_/map".length), c.req.raw.headers, c.req.method),
  );

  app.get("/_/host", async (c) => {
    // The admin asks from the browser whether HTTPS works on a name.
    const asker = c.req.header("origin");
    if (asker && framers.includes(asker)) {
      c.header("access-control-allow-origin", asker);
      c.header("vary", "Origin");
    }
    const { host } = requestOrigin(c);
    const name = hostName(host);
    let found = null;
    try {
      found = name ? await hosts.resolve(name) : null;
    } catch {
      return status(c, 503, "site_unavailable", { "retry-after": "5" });
    }
    c.header("cache-control", NO_STORE);
    if (!found) {
      return c.json(
        { host: name, eventId: null, fallback: fallback !== undefined },
        name && fallback ? 200 : 404,
      );
    }
    return c.json({ host: name, ...found }, 200);
  });

  app.use("/_/forms/*", onSite);
  app.use("/_/hit", onSite);
  // A form posts whether or not the site is published: the form's own page needs none.
  app.get("/_/forms/:id/challenge", async (c) => formChallenge(c, formSnapshotOf(c.var.site.ref)));
  app.post("/_/forms/:id", formBody, async (c) => formPost(c, formSnapshotOf(c.var.site.ref), ""));

  app.post(
    "/_/hit",
    bodyLimit({ maxSize: HIT_BODY_MAX, onError: (c) => status(c, 413, "payload_too_large") }),
    async (c) => {
      const site = c.var.site;
      // `sendBeacon` posts text: the body is read as JSON whatever its type says.
      const hit = hitOf(await c.req.text());
      if (!hit) return status(c, 400, "invalid_body");
      const userAgent = c.req.header("user-agent");
      const xff = forwardedFor(c.req.header("x-forwarded-for"), peerAddress(c));
      try {
        await forwardHit(
          api,
          await store.snapshot(site.ref),
          hit,
          { ...(xff ? { forwardedFor: xff } : {}), ...(userAgent ? { userAgent } : {}) },
          log,
        );
      } catch {
        // Not published, suspended or unavailable: the hit is lost, and the page never knows.
      }
      return c.body(null, 204, { "cache-control": NO_STORE });
    },
  );

  // The draft preview: the event comes from the token, on a host that does not name another.

  /** The draft of a token, read once per locale and request, never kept. */
  const draftOf = (token: string) => {
    const read = new Map<string, Promise<LayoutSnapshot>>();
    return (locale?: string) => {
      let draft = read.get(locale ?? "");
      if (!draft) {
        draft = api.draft(token, locale).then((snapshot) => {
          if (!snapshot.site || !snapshot.event) throw new NotPublishedError("draft");
          return snapshot;
        });
        read.set(locale ?? "", draft);
      }
      return draft;
    };
  };
  const previewFailed = (c: Context, err: unknown) => {
    // 401 for a token that is malformed, forged or expired, 404 for an event without a site.
    if (err instanceof NotPublishedError || (err instanceof ApiError && !err.unavailable)) {
      return status(c, 404, "preview_not_found");
    }
    return failed(c, err);
  };
  const TOKEN = "/:token{[A-Za-z0-9._~-]+}";

  app.use(`${PREVIEW_PREFIX}*`, async (c, next) => {
    await next();
    c.res.headers.set("cache-control", NO_STORE);
    c.res.headers.set("x-robots-tag", "noindex");
  });
  app.use(`${PREVIEW_PREFIX}*`, onPreviewHost);
  app.get(`/_/preview${TOKEN}/_/forms/:id/challenge`, async (c) => {
    try {
      return await formChallenge(c, draftOf(c.req.param("token")));
    } catch (err) {
      return previewFailed(c, err);
    }
  });
  app.post(`/_/preview${TOKEN}/_/forms/:id`, formBody, async (c) => {
    const token = c.req.param("token");
    try {
      return await formPost(c, draftOf(token), `/_/preview/${token}`);
    } catch (err) {
      return previewFailed(c, err);
    }
  });
  app.get(`/_/preview${TOKEN}/*`, async (c) => {
    const token = c.req.param("token");
    const base = `/_/preview/${token}`;
    const url = new URL(c.req.url);
    const { proto, host } = requestOrigin(c);
    const as = url.searchParams.get("as");
    if (url.pathname === base) {
      return redirect(c, 301, `${base}/${url.search}`, NO_STORE);
    }
    try {
      const out = await servePage(deps, {
        snapshotOf: draftOf(token),
        origin: `${proto}://${host}`,
        pathname: url.pathname.slice(base.length) || "/",
        query: url.searchParams,
        preview: { base, ...(isMoment(as) ? { as } : {}) },
      });
      return respond(c, out, NO_STORE);
    } catch (err) {
      return previewFailed(c, err);
    }
  });
  // The apps' API on the event's names, when the proxy in front sends it here.
  app.all(`${APP_API_PREFIX}/*`, (c) => {
    const url = new URL(c.req.url);
    const { proto, host } = requestOrigin(c);
    return relayAppApi(
      opts.apiUrl,
      {
        method: c.req.method,
        pathAndQuery: `${url.pathname}${url.search}`,
        headers: c.req.raw.headers,
        body: c.req.raw.body,
        forwardedFor: forwardedFor(c.req.header("x-forwarded-for"), peerAddress(c)),
        proto,
        host,
      },
      opts.fetch,
    );
  });
  app.all("/_/*", (c) => status(c, 404, "not_found"));
  app.all("/_", (c) => status(c, 404, "not_found"));

  // A form's own page, on the event's names whether or not its site is published.

  const FORM_PATH = /^\/form\/([^/]+)$/;
  const formOnHost = async (c: Context) => {
    const site = await siteOf(c, true);
    if (site instanceof Response) return site;
    const keyOf = (path: string) => FORM_PATH.exec(path)?.[1] ?? null;
    return formPage(c, site.ref, "", new URL(c.req.url).pathname, keyOf);
  };
  app.get("/form/:key", formOnHost);
  app.get("/:locale/form/:key", formOnHost);

  /**
   * An event with no hostname of its own (an install without `ODEON_SITE_BASE_DOMAIN`) has its
   * forms' pages under `/form/{eventId}` on a host that names no event: `ODEON_SITE_URL`, where its
   * preview links are too. The event's id stands where the host would, as a preview's token does,
   * and on a host of an event the path is a 404. No `form` segment follows the locale here, so the
   * number of segments tells a key (`/{key}`) from a locale and a key (`/{locale}/{key}`).
   */
  const BY_EVENT = "/form/:event{[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}}";
  const KEY_PATH = /^\/([^/]+)$/;
  app.use(`${BY_EVENT}/*`, async (c, next) => {
    const looked = await lookupHost(c);
    if (looked instanceof Response) return looked;
    if (looked.found?.suspended) return unavailablePage(c);
    if (looked.found) return status(c, 404, "not_found");
    await next();
  });
  const byEvent = (c: Context) => {
    const eventId = c.req.param("event")!;
    return { ref: { eventId }, base: `/form/${eventId}` };
  };
  app.get(`${BY_EVENT}/_/forms/:id/challenge`, async (c) =>
    formChallenge(c, formSnapshotOf(byEvent(c).ref)),
  );
  app.post(`${BY_EVENT}/_/forms/:id`, formBody, async (c) => {
    const { ref, base } = byEvent(c);
    return formPost(c, formSnapshotOf(ref), base, splitFormPath);
  });
  app.get(`${BY_EVENT}/*`, async (c) => {
    const { ref, base } = byEvent(c);
    const pathname = new URL(c.req.url).pathname.slice(base.length) || "/";
    return formPage(
      c,
      ref,
      base,
      pathname,
      (path) => KEY_PATH.exec(path)?.[1] ?? null,
      splitFormPath,
    );
  });

  // The checkout, order and ticket pages, on the event's names whether or not its site is
  // published (`tickets.ts`).

  /** The checkout of `ref`. */
  async function checkoutPage(
    c: Context,
    ref: EventRef,
    origin: string,
    place: TicketsPlace,
    locale: string | undefined,
    whiteLabel = false,
  ): Promise<Response> {
    try {
      const testKey = c.req.query("test");
      const out = await serveCheckoutPage(deps, {
        snapshotOf: formSnapshotOf(ref),
        fromApp: fromAppSource(c.req.query("source")),
        appSnapshotOf: (tag) => store.appSnapshot(ref, tag),
        catalogs,
        ...(locale ? { locale } : {}),
        ...(testKey ? { testKey } : {}),
        testCatalog: async (eventId, edition, tag, key) =>
          (await api.checkout(eventId, edition, tag, key)).catalog,
        place,
        origin,
        whiteLabel,
      });
      c.header("x-robots-tag", "noindex");
      return respond(c, out);
    } catch (err) {
      if (err instanceof NotPublishedError) return status(c, 404, "not_found");
      return failed(c, err);
    }
  }

  /**
   * An order's or a ticket's page of `ref`, in the locale `tag` names (the default without one): a
   * 404 for a token that cannot be one, or a tag that is no locale of the event's but its default.
   */
  async function orderPage(
    c: Context,
    ref: EventRef,
    place: TicketsPlace,
    kind: "order" | "ticket",
    token: string,
    tag?: string,
    whiteLabel = false,
  ): Promise<Response> {
    for (const [k, v] of Object.entries(PRIVATE_PAGE)) c.header(k, v);
    if (!pageToken(kind, token)) return status(c, 404, "not_found", PRIVATE_PAGE);
    try {
      const snapshotOf = formSnapshotOf(ref);
      let locale: string | undefined;
      if (tag !== undefined) {
        const found = addressLocale(`/${tag}`, (await snapshotOf(undefined)).event);
        if (!found?.locale) return status(c, 404, "not_found", PRIVATE_PAGE);
        locale = found.locale;
      }
      const out = await serveOrderPage(deps, {
        snapshotOf,
        fromApp: fromAppSource(c.req.query("source")),
        appSnapshotOf: (tag) => store.appSnapshot(ref, tag),
        kind,
        token,
        ...(locale ? { locale } : {}),
        place,
        whiteLabel,
      });
      return respond(c, out);
    } catch (err) {
      if (err instanceof NotPublishedError) return status(c, 404, "not_found", PRIVATE_PAGE);
      return failed(c, err);
    }
  }

  const onHost: TicketsPlace = { byEvent: "" };
  app.get("/tickets", async (c) => {
    const site = await siteOf(c, true);
    if (site instanceof Response) return site;
    return checkoutPage(c, site.ref, site.origin, onHost, undefined, site.whiteLabel);
  });
  app.get("/:locale/tickets", async (c, next) => {
    const site = await siteOf(c, true);
    if (site instanceof Response) return site;
    let first: LayoutSnapshot;
    try {
      first = await formSnapshotOf(site.ref)(undefined);
    } catch (err) {
      if (err instanceof NotPublishedError) return status(c, 404, "not_found");
      return failed(c, err);
    }
    const tag = c.req.param("locale");
    // Any other first segment is a page's, whose item may be called `tickets`.
    if (tag === first.event.defaultLocale || !first.event.enabledLocales.includes(tag)) {
      return next();
    }
    return checkoutPage(c, site.ref, site.origin, onHost, tag, site.whiteLabel);
  });
  for (const kind of ["order", "ticket"] as const) {
    app.get(`/${kind}/:token`, async (c) => {
      const site = await siteOf(c, true);
      if (site instanceof Response) return site;
      return orderPage(c, site.ref, onHost, kind, c.req.param("token"), undefined, site.whiteLabel);
    });
    app.get(`/:locale/${kind}/:token`, async (c, next) => {
      const site = await siteOf(c, true);
      if (site instanceof Response) return site;
      let first: LayoutSnapshot;
      try {
        first = await formSnapshotOf(site.ref)(undefined);
      } catch (err) {
        if (err instanceof NotPublishedError) return status(c, 404, "not_found", PRIVATE_PAGE);
        return failed(c, err);
      }
      const tag = c.req.param("locale");
      // Any other first segment is a page's.
      if (tag === first.event.defaultLocale || !first.event.enabledLocales.includes(tag)) {
        return next();
      }
      return orderPage(c, site.ref, onHost, kind, c.req.param("token"), tag, site.whiteLabel);
    });
  }

  /** The same pages under the event's id, on a host that names no event (see the forms'). */
  const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
  const onNoEventHost: MiddlewareHandler = async (c, next) => {
    const looked = await lookupHost(c);
    if (looked instanceof Response) return looked;
    if (looked.found?.suspended) return unavailablePage(c);
    if (looked.found) return status(c, 404, "not_found");
    await next();
  };
  app.use(`/tickets/:event{${UUID}}`, onNoEventHost);
  app.use(`/tickets/:event{${UUID}}/*`, onNoEventHost);
  app.use(`/order/:event{${UUID}}/*`, onNoEventHost);
  app.use(`/ticket/:event{${UUID}}/*`, onNoEventHost);
  const checkoutByEvent = async (c: Context) => {
    const eventId = c.req.param("event")!;
    const ref = { eventId };
    const { proto, host } = requestOrigin(c);
    let locale: string | undefined;
    const tag = c.req.param("locale");
    if (tag !== undefined) {
      try {
        const first = await formSnapshotOf(ref)(undefined);
        const found = addressLocale(`/${tag}`, first.event);
        if (!found) return status(c, 404, "not_found");
        locale = found.locale;
      } catch (err) {
        if (err instanceof NotPublishedError) return status(c, 404, "not_found");
        return failed(c, err);
      }
    }
    return checkoutPage(c, ref, `${proto}://${host}`, { byEvent: `/${eventId}` }, locale);
  };
  app.get(`/tickets/:event{${UUID}}`, checkoutByEvent);
  app.get(`/tickets/:event{${UUID}}/:locale`, checkoutByEvent);
  for (const kind of ["order", "ticket"] as const) {
    app.get(`/${kind}/:event{${UUID}}/:token`, async (c) => {
      const eventId = c.req.param("event");
      return orderPage(c, { eventId }, { byEvent: `/${eventId}` }, kind, c.req.param("token"));
    });
    app.get(`/${kind}/:event{${UUID}}/:locale/:token`, async (c) => {
      const eventId = c.req.param("event");
      const place = { byEvent: `/${eventId}` };
      return orderPage(c, { eventId }, place, kind, c.req.param("token"), c.req.param("locale"));
    });
  }

  // Fixed files.

  app.get("/robots.txt", async (c) => {
    const site = await siteOf(c, true);
    if (site instanceof Response) return site;
    return c.body(serveRobots(site.origin, site.sitemaps), 200, {
      "content-type": TEXT,
      "cache-control": CACHE_HOUR,
    });
  });

  app.get("/sitemap.xml", async (c) => {
    const site = await siteOf(c, true);
    if (site instanceof Response) return site;
    // Only a host search engines may list serves the sitemaps.
    if (!site.indexed) return status(c, 404, "not_found");
    try {
      const snapshot = await store.snapshot(site.ref);
      return c.body(serveSitemapIndex(snapshot, site.origin), 200, {
        "content-type": "application/xml; charset=utf-8",
        "cache-control": CACHE_HOUR,
      });
    } catch (err) {
      return failed(c, err);
    }
  });

  app.get("/:file{sitemap-[A-Za-z0-9-]+\\.xml}", async (c, next) => {
    const site = await siteOf(c, true);
    if (site instanceof Response) return site;
    if (!site.indexed) return status(c, 404, "not_found");
    try {
      const first = await store.snapshot(site.ref);
      const locale = c.req.param("file").slice("sitemap-".length, -".xml".length);
      // Any other name is a path like any other: the 404 page.
      if (!first.event.enabledLocales.includes(locale)) return await next();
      const snapshot =
        locale === first.event.defaultLocale ? first : await store.snapshot(site.ref, locale);
      return respond(c, await serveSitemap(deps, snapshot, site.origin));
    } catch (err) {
      return failed(c, err);
    }
  });

  app.get("/site.webmanifest", async (c) => {
    const site = await siteOf(c, true);
    if (site instanceof Response) return site;
    try {
      const manifest = await serveManifest(deps, await store.snapshot(site.ref));
      return c.body(manifest, 200, {
        "content-type": "application/manifest+json",
        "cache-control": CACHE_HOUR,
      });
    } catch (err) {
      return failed(c, err);
    }
  });

  app.get("/favicon.ico", async (c) => {
    const site = await siteOf(c, true);
    if (site instanceof Response) return site;
    try {
      const path = await faviconPath(deps, await store.snapshot(site.ref));
      if (!path) return c.body(null, 204, { "cache-control": CACHE_HOUR });
      const res = await serveMedia(api, path, c.req.raw.headers, CACHE_HOUR);
      if (!site.indexed) res.headers.set("x-robots-tag", "noindex");
      return res;
    } catch (err) {
      return failed(c, err);
    }
  });

  // Pages.

  app.get("*", async (c) => {
    const site = await siteOf(c, true);
    if (site instanceof Response) return site;
    const url = new URL(c.req.url);
    try {
      const out = await servePage(deps, {
        snapshotOf: (locale) => store.snapshot(site.ref, locale),
        origin: site.origin,
        pathname: url.pathname,
        query: url.searchParams,
        ...(site.images ? { images: site.images } : {}),
        ...(site.whiteLabel ? { whiteLabel: true } : {}),
        tickets: pageTickets,
      });
      return respond(c, out);
    } catch (err) {
      // An event without a website: its home is the app's link, else its checkout.
      if (err instanceof NotPublishedError && url.pathname === "/") {
        if (site.app) return redirect(c, 302, "/app", NO_STORE);
        if (site.tickets) return redirect(c, 302, "/tickets", NO_STORE);
      }
      return failed(c, err);
    }
  });

  /**
   * Looks at the fallback event once at start, so a slug that several organizations use is
   * logged as the configuration error it is before the first visitor arrives.
   */
  const warm = async () => {
    if (!fallback) return;
    try {
      await store.snapshot(fallback);
    } catch {
      // Not published yet, or the server is not up: pages say so until it is.
    }
  };

  return Object.assign(app, {
    warm,
    /** Ends the live streams and timers. */
    close: () => store.close(),
    stats: () => ({
      ...store.stats(),
      hosts: hosts.size,
      pages: cache.size,
      pageBytes: cache.bytes,
    }),
  });
}
