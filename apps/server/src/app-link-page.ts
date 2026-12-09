/**
 * App links: the address that opens an event's app, outside `/v1`.
 *
 *   GET  /app[/{target}]                          the page a browser shows when the app did not open
 *   POST /app/store/ios                           the App Store button: notes the tap, then the store
 *   GET  /.well-known/apple-app-site-association  the iOS app's claim of `/app` on this host
 *   GET  /.well-known/assetlinks.json             the Android app's claim of this host
 *
 * On an event's hostnames (Caddy sends these paths of every site host here, with its `Host`) the
 * link is `/app[/{target}]`. On an install without a base domain it is
 * `{ODEON_BASE_URL}/app/{eventId}[/{target}]` on the API host, with the button at
 * `/app/{eventId}/store/ios`, and the API host's association files name every app of the install,
 * each with its own path. An install with a base domain answers 404 for that form. Nothing here
 * redirects to the canonical host: Apple and Google refuse an association file behind a redirect,
 * and a link shared on any verified name keeps working.
 *
 * A link to an order or a ticket (`/app/order/{token}`, `/app/ticket/{ticketToken}`) that reaches
 * a browser, the app not opening it, is redirected at once to the order's or the ticket's page on
 * the website, in the order's locale, whether or not the event has an app: it never shows this
 * page, so its token is never in a store button, Google Play's `referrer` or `apple-itunes-app`.
 *
 * The page is rendered here, without script, like the Go page. It picks its buttons from the
 * `User-Agent`, and its text from `Accept-Language` among the event's locales, else the event's
 * default one, in the site catalog. It never sends anyone to a store by itself: in-app browsers do
 * not hand links to the system, so people who have the app land here too.
 */
import {
  apiLinkAddress,
  intentUrl,
  playStoreUrl,
  type AppLinkEvent,
  type AppLinkPage,
  type AppLinkService,
  type MediaUrls,
} from "@openodeon/core";
import { createI18n, msg, type Translator } from "@openodeon/i18n";
import {
  APP_LINK_PATH,
  formatAppLinkTarget,
  isSecretAppLinkTarget,
  parseAppLinkTarget,
} from "@openodeon/schema";
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { toSvgPath } from "lean-qr/extras/svg";
import { correction, generate } from "lean-qr/nano";
import { clientAddress } from "./client-address.ts";
import { fail } from "./v1/errors.ts";

const M = {
  app: msg("site.appLink.app", "The event's app"),
  open: msg("site.appLink.open", "Open in the app"),
  appStore: msg("site.appLink.appStore", "Get it on the App Store"),
  googlePlay: msg("site.appLink.googlePlay", "Get it on Google Play"),
  website: msg("site.appLink.website", "Continue on the website"),
  scan: msg("site.appLink.scan", "Scan this code with your phone's camera to open the app."),
  qr: msg("site.appLink.qr", "QR code of this link"),
  missing: msg("site.appLink.missing", "The app is not on this phone."),
  notListed: msg("site.appLink.notListed", "The app is not in this phone's store yet."),
  safari: msg("site.appLink.safari", "Open in Safari"),
  webview: msg(
    "site.appLink.webview",
    "Nothing happens? Open this app's menu and choose to open the page in your browser.",
  ),
};

/** The App Store's address of an app. */
export const appStoreUrl = (ascAppId: string) => `https://apps.apple.com/app/id${ascAppId}`;

export type Platform = "ios" | "android" | "other";

/** Which phone a `User-Agent` names; an iPad that asks for desktop pages is `other`. */
export function platformOf(userAgent: string): Platform {
  if (/\b(iPhone|iPad|iPod)\b/.test(userAgent)) return "ios";
  if (/\bAndroid\b/.test(userAgent)) return "android";
  return "other";
}

/**
 * The webviews of Instagram, Threads (`Barcelona`), Facebook, Messenger and TikTok, which do not
 * all reach the App Store on iOS.
 */
export const isInAppBrowser = (userAgent: string) =>
  /\b(Instagram|Barcelona|FBAN|FBAV|FB_IAB|FBIOS|Messenger|MessengerForiOS|musical_ly|BytedanceWebview|TikTok)\b/i.test(
    userAgent,
  );

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!,
  );

/** A request's `Host`, as a name: lowercase, without a port or a trailing dot. */
const hostOf = (c: Context) =>
  (c.req.header("host") ?? new URL(c.req.url).host)
    .trim()
    .toLowerCase()
    .replace(/:\d+$/, "")
    .replace(/\.$/, "");

/** The locale of the page: the first of the browser's the event has, else its default one. */
function translator(c: Context, page: AppLinkPage): Translator {
  const enabled = page.enabledLocales.map((l) => l.toLowerCase());
  const pick = (tag: string) => {
    const exact = enabled.indexOf(tag);
    if (exact !== -1) return page.enabledLocales[exact]!;
    const base = enabled.indexOf(tag.split("-")[0]!);
    return base !== -1 ? page.enabledLocales[base]! : null;
  };
  const wanted = (c.req.header("accept-language") ?? "")
    .split(",")
    .map((p) => p.split(";")[0]!.trim().toLowerCase())
    .filter((t) => t && t !== "*");
  const locale = wanted.map(pick).find((l) => l !== null) ?? page.defaultLocale;
  return createI18n("site", locale);
}

/** The app's name in a locale: that locale's, its language's, the default locale's, else any. */
function nameIn(page: AppLinkPage, locale: string): string | null {
  const names = page.displayName;
  return (
    names[locale] ??
    names[locale.split("-")[0]!] ??
    names[page.defaultLocale] ??
    Object.values(names)[0] ??
    null
  );
}

export interface AppLinkPageOptions {
  links: AppLinkService;
  /** The API host (`ODEON_BASE_URL`'s): links on it name their event in the path. */
  apiHost: string;
  /** `ODEON_BASE_URL`. */
  baseUrl: string;
  /** Media URLs, for the app's icon, and the origin they are on; without them the page shows none. */
  media?: { urls: MediaUrls; origin: string };
}

/** Where a request for a link landed: its event, the link's base address and the button's path. */
interface Landing {
  ev: AppLinkEvent;
  /** The link to the app's home on the host asked: `https://{host}/app`, or the API host form. */
  base: string;
  /** Where the App Store button posts. */
  storeAction: string;
  /** The rest of the path after the link's own: `""` or `/{target path}`. */
  rest: string;
}

export function appLinkPage(app: Hono, o: AppLinkPageOptions) {
  const mediaOrigin = o.media?.origin ?? null;

  /** The event and the link's form for a request under `/app`; null when nothing answers there. */
  async function landing(c: Context): Promise<Landing | null> {
    const host = hostOf(c);
    // The path as sent: the grammar decodes each segment itself.
    const path = new URL(c.req.url).pathname.slice(APP_LINK_PATH.length);
    if (host === o.apiHost) {
      const m = /^\/([0-9a-fA-F-]{36})(\/.*)?$/.exec(path);
      const ev = m ? await o.links.eventOfApiPath(m[1]!.toLowerCase()) : null;
      if (!ev) return null;
      const base = apiLinkAddress(o.baseUrl, ev.eventId);
      return {
        ev,
        base: base.url!,
        storeAction: `${base.path}/store/ios`,
        rest: m![2] ?? "",
      };
    }
    const ev = await o.links.eventOfHost(host);
    if (!ev) return null;
    return {
      ev,
      base: `https://${host}${APP_LINK_PATH}`,
      storeAction: `${APP_LINK_PATH}/store/ios`,
      rest: path,
    };
  }

  async function serve(c: Context) {
    const at = await landing(c);
    if (!at) return fail(c, 404, "not_found");
    // The grammar reads what the apps read: the query too, of which it keeps a map's feature.
    const parsed = parseAppLinkTarget(at.rest + new URL(c.req.url).search);
    if (!parsed) return fail(c, 404, "not_found");
    if (isSecretAppLinkTarget(parsed)) {
      const to = await o.links.buyerPage(at.ev, parsed);
      if (!to) return fail(c, 404, "not_found");
      return c.body(null, 302, {
        location: to,
        "cache-control": "private, no-store",
        "referrer-policy": "no-referrer",
        "x-robots-tag": "noindex",
      });
    }
    const page = await o.links.page(at.ev, parsed);
    if (!page) return fail(c, 404, "not_found");
    const target = formatAppLinkTarget(parsed);
    return render(c, page, at, target, c.req.query("missing") === "1");
  }

  function render(c: Context, page: AppLinkPage, at: Landing, target: string, missing: boolean) {
    const t = translator(c, page);
    const ua = c.req.header("user-agent") ?? "";
    const platform = platformOf(ua);
    // The link's own address, without the page's marker: what the QR code, the banner and
    // Safari get.
    const address = at.base + (target ? `/${target}` : "");
    const name = nameIn(page, t.locale) ?? t.t(M.app);
    const ios = page.ios;
    const android = page.android;
    const storeForm = ios?.listed
      ? `<form method="post" action="${esc(at.storeAction)}"><input type="hidden" name="target" value="${esc(target)}"><button class="button" type="submit">${esc(t.t(M.appStore))}</button></form>`
      : "";
    const playLink = android?.listed
      ? `<p><a class="button" href="${esc(playStoreUrl(android.applicationId, target))}">${esc(t.t(M.googlePlay))}</a></p>`
      : "";
    const parts: string[] = [];
    if (platform === "ios") {
      if (ios && page.urlScheme) {
        parts.push(
          `<p><a class="button primary" href="${esc(`${page.urlScheme}://${target}`)}">${esc(t.t(M.open))}</a></p>`,
        );
      }
      parts.push(storeForm);
      if (!ios?.listed) parts.push(`<p class="note">${esc(t.t(M.notListed))}</p>`);
      if (isInAppBrowser(ua) && address.startsWith("https://")) {
        parts.push(
          `<p><a class="button" href="${esc(address.replace(/^https:/, "x-safari-https:"))}">${esc(t.t(M.safari))}</a></p>`,
          `<p class="note">${esc(t.t(M.webview))}</p>`,
        );
      }
    } else if (platform === "android") {
      if (missing && !android?.listed) parts.push(`<p class="note">${esc(t.t(M.missing))}</p>`);
      if (android && page.urlScheme) {
        const fallback = android.listed
          ? playStoreUrl(android.applicationId, target)
          : `${address}${target.includes("?") ? "&" : "?"}missing=1`;
        const intent = intentUrl(
          { scheme: page.urlScheme, applicationId: android.applicationId, target },
          fallback,
        );
        parts.push(
          `<p><a class="button primary" href="${esc(intent)}">${esc(t.t(M.open))}</a></p>`,
        );
      }
      parts.push(playLink);
      if (!android?.listed && !missing) parts.push(`<p class="note">${esc(t.t(M.notListed))}</p>`);
    } else {
      const qr = generate(address, { minCorrectionLevel: correction.M });
      const box = qr.size + 8;
      parts.push(
        `<svg class="qr" role="img" aria-label="${esc(t.t(M.qr))}" viewBox="-4 -4 ${box} ${box}" shape-rendering="crispEdges"><rect x="-4" y="-4" width="${box}" height="${box}" fill="#fff"/><path d="${toSvgPath(qr)}" fill="#000"/></svg>`,
        `<p class="note">${esc(t.t(M.scan))}</p>`,
        storeForm,
        playLink,
      );
    }
    if (page.siteUrl) {
      // The target's own page on the website when it has one, else the website's home.
      const path = page.sitePaths?.[t.locale] ?? "/";
      parts.push(
        `<p><a class="link" href="${esc(`${page.siteUrl}${path}`)}">${esc(t.t(M.website))}</a></p>`,
      );
    }
    const icon =
      page.icon && o.media
        ? `<img class="icon" src="${esc(`${o.media.urls.url(page.icon)}/w192-h192-cover.png`)}" alt="" width="96" height="96">`
        : "";
    // Safari's banner: "Open" when the app is installed, which hands it this address.
    const banner =
      ios?.listed && ios.ascAppId
        ? `<meta name="apple-itunes-app" content="${esc(`app-id=${ios.ascAppId}, app-argument=${address}`)}">\n`
        : "";
    c.header(
      "content-security-policy",
      `default-src 'none'; style-src 'unsafe-inline'; img-src ${mediaOrigin ?? "'none'"}; form-action 'self' https://apps.apple.com; frame-ancestors 'none'; base-uri 'none'`,
    );
    c.header("x-frame-options", "DENY");
    c.header("referrer-policy", "no-referrer");
    c.header("cache-control", "no-store");
    c.header("x-robots-tag", "noindex");
    c.header("content-language", t.locale);
    return c.html(
      `<!doctype html>
<html lang="${esc(t.locale)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
${banner}<title>${esc(name)}</title>
<style>
body{font:16px/1.5 system-ui,sans-serif;margin:0;background:#f6f6f4;color:#1d1d1b}
main{max-width:24rem;margin:3rem auto;padding:1.5rem;background:#fff;border-radius:16px;box-shadow:0 1px 3px #0002;text-align:center}
h1{font-size:1.4rem;margin:.5rem 0 1rem}
.icon{display:block;margin:0 auto;border-radius:22%}
form{margin:0}
.button{display:block;box-sizing:border-box;width:100%;font:inherit;font-weight:600;padding:.75rem 1.25rem;margin:.5rem 0;border:2px solid #1d1d1b;border-radius:10px;background:#fff;color:#1d1d1b;text-decoration:none;cursor:pointer}
.button.primary{background:#1d1d1b;color:#fff}
.link{color:inherit}
.qr{display:block;width:12rem;margin:0 auto 1rem}
:focus-visible{outline:3px solid #2557d6;outline-offset:2px}
.note{color:#555;font-size:.9rem}
@media (prefers-color-scheme:dark){body{background:#151514;color:#eee}main{background:#222}.button{background:#222;color:#eee;border-color:#eee}.button.primary{background:#eee;color:#151514}.note{color:#bbb}}
</style>
</head>
<body><main>${icon}<h1>${esc(name)}</h1>${parts.join("")}</main></body>
</html>`,
      200,
    );
  }

  /**
   * The App Store button: a form post, so crawlers and link previews never write a tap. Notes
   * the tap for the app's first launch, then sends the browser to the store. A post another site
   * made (`Sec-Fetch-Site` other than `same-origin`) goes to the store without a note.
   */
  async function storeIos(c: Context, ev: AppLinkEvent | null) {
    if (!ev) return fail(c, 404, "not_found");
    let target = "";
    try {
      const body = await c.req.parseBody();
      target = typeof body.target === "string" ? body.target : "";
    } catch {
      return fail(c, 400, "invalid_body");
    }
    const site = c.req.header("sec-fetch-site");
    const ascAppId = await o.links.tapIos(ev, target, clientAddress(c), {
      record: site === undefined || site === "same-origin",
    });
    if (!ascAppId) return fail(c, 404, "not_found");
    return c.body(null, 303, { location: appStoreUrl(ascAppId), "cache-control": "no-store" });
  }

  /** The event of an association file's host, `api` for the API host; null when none. */
  async function fileHost(c: Context): Promise<AppLinkEvent | "api" | null> {
    const host = hostOf(c);
    return host === o.apiHost ? "api" : o.links.eventOfHost(host);
  }

  const small = bodyLimit({ maxSize: 2048, onError: (c) => fail(c, 413, "payload_too_large") });

  app.get(APP_LINK_PATH, serve);
  app.get(`${APP_LINK_PATH}/*`, serve);
  app.post(`${APP_LINK_PATH}/store/ios`, small, async (c) => {
    const host = hostOf(c);
    return storeIos(c, host === o.apiHost ? null : await o.links.eventOfHost(host));
  });
  app.post(`${APP_LINK_PATH}/:eventId/store/ios`, small, async (c) =>
    storeIos(
      c,
      hostOf(c) === o.apiHost ? await o.links.eventOfApiPath(c.req.param("eventId")) : null,
    ),
  );

  app.get("/.well-known/apple-app-site-association", async (c) => {
    const at = await fileHost(c);
    const body = at ? await o.links.appleAppSiteAssociation(at) : null;
    if (!body) return fail(c, 404, "not_found");
    c.header("cache-control", "public, max-age=300");
    return c.json(body, 200);
  });
  app.get("/.well-known/assetlinks.json", async (c) => {
    const at = await fileHost(c);
    const body = at ? await o.links.assetLinks(at) : null;
    if (!body) return fail(c, 404, "not_found");
    c.header("cache-control", "public, max-age=300");
    return c.json(body, 200);
  });
}
