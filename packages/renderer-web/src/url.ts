/**
 * Addresses. Every internal `href` goes through `href`, so a page in another locale keeps its
 * prefix, a preview keeps its base (`/_/preview/{token}`) and its forced moment, and the home page
 * of a locale keeps its trailing slash.
 *
 * Host-level paths under `/_/` (media, assets, forms) are never scoped: they stay root-relative.
 */
import { MOMENTS, type Moment } from "@openodeon/schema";
import type { RenderContext } from "./types.ts";

interface EventLocales {
  defaultLocale: string;
  enabledLocales: readonly string[];
}

/** What `href` needs of the render context. */
export type UrlContext = Pick<RenderContext, "locale" | "event" | "preview">;

/** `""` for the default locale, `/fr` for another: what a site path starts with. */
export function localePrefix(locale: string, defaultLocale: string): string {
  return locale === defaultLocale ? "" : `/${locale}`;
}

export interface LocaleSplit {
  /** The locale whose snapshot renders the path, spelled as the event stores it. */
  locale: string;
  /** The rest of the path, starting with `/`: what `renderSite` takes as `path`. */
  path: string;
  /**
   * Set when the path is not the canonical spelling: answer `301` to it (after the preview base,
   * with the request's query) instead of rendering.
   */
  redirect?: string;
}

/**
 * The locale a path names and the path under it. A first segment is a locale only when
 * it is an enabled locale, compared without case. `/FR/x` redirects to `/fr/x`, the default
 * locale's prefix to the path without it, and `/fr` to `/fr/`. Anything else belongs to the
 * default locale. `pathname` is the request path after the preview base, undecoded.
 */
export function splitLocale(pathname: string, event: EventLocales): LocaleSplit {
  const path = pathname.startsWith("/") ? pathname : `/${pathname}`;
  const first = path.split("/")[1] ?? "";
  const tag = first
    ? event.enabledLocales.find((l) => l.toLowerCase() === first.toLowerCase())
    : undefined;
  if (tag === undefined) return { locale: event.defaultLocale, path };
  const rest = path.slice(1 + first.length);
  if (tag === event.defaultLocale) {
    // `/en//host` names `/host`: a redirect to `//host` would leave the site.
    const bare = `/${rest.replace(/^[/\\]+/, "")}`;
    return { locale: tag, path: bare, redirect: bare };
  }
  if (first !== tag || rest === "") {
    return { locale: tag, path: rest || "/", redirect: `/${tag}${rest || "/"}` };
  }
  return { locale: tag, path: rest };
}

/**
 * `location` when a browser reads it as a path on the host that sent it, else null: it starts
 * with a single `/`, and holds no backslash (browsers read `\` as `/`, so `/\host` is `//host`)
 * and no control character (a header cannot carry one, and browsers drop tabs and newlines).
 * Every relative `Location` the site sends passes through it.
 */
export function sameOriginPath(location: string): string | null {
  if (!location.startsWith("/") || location.startsWith("//")) return null;
  // oxlint-disable-next-line no-control-regex -- control characters must not reach a header
  if (/[\\\u0000-\u001f\u007f]/.test(location)) return null;
  return location;
}

/**
 * `url` when it is an absolute `https://` address a browser can go to, else null. What a form
 * stores as an address to leave the site for (`redirectUrl`, `successButtonUrl`) passes through
 * it before it is written into a page.
 */
export function httpsUrl(url: unknown): string | null {
  if (typeof url !== "string" || !url.startsWith("https://")) return null;
  try {
    return new URL(url).protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

/** The parameters every internal link of this request carries: the preview's forced moment. */
function carried(ctx: UrlContext): [string, string][] {
  return ctx.preview?.as ? [["as", ctx.preview.as]] : [];
}

function scoped(base: string, prefix: string, path: string): string {
  // The home of a locale ends with a slash: `/`, `/fr/`, `/_/preview/{token}/`.
  return path === "/" ? `${base}${prefix}/` : `${base}${prefix}${path}`;
}

function build(
  ctx: UrlContext,
  locale: string,
  path: string,
  params?: Record<string, string | undefined>,
): string {
  const hashAt = path.indexOf("#");
  const hash = hashAt === -1 ? "" : path.slice(hashAt);
  const noHash = hashAt === -1 ? path : path.slice(0, hashAt);
  const q = noHash.indexOf("?");
  const pathname = q === -1 ? noHash : noHash.slice(0, q);
  const search = new URLSearchParams(q === -1 ? "" : noHash.slice(q + 1));
  for (const [k, v] of Object.entries(params ?? {})) {
    if (v === undefined || v === "") search.delete(k);
    else search.set(k, v);
  }
  for (const [k, v] of carried(ctx)) if (!search.has(k)) search.set(k, v);
  const qs = search.toString();
  const prefix = localePrefix(locale, ctx.event.defaultLocale);
  return `${scoped(ctx.preview?.base ?? "", prefix, pathname)}${qs ? `?${qs}` : ""}${hash}`;
}

/**
 * The address of a site path (`/`, `/programme`, `/artistes/les-etoiles?day=…#late`) for this
 * request: preview base, locale prefix, then the path, with `params` set on its query (an empty
 * value removes one).
 */
export function href(
  ctx: UrlContext,
  path: string,
  params?: Record<string, string | undefined>,
): string {
  return build(ctx, ctx.locale, path, params);
}

/** The address of a site path in another locale. The path's slugs are the caller's to translate. */
export function hrefInLocale(ctx: UrlContext, locale: string, path: string): string {
  return build(ctx, locale, path);
}

/** True for paths the host serves outside the site's own path space. */
export function isHostPath(path: string): boolean {
  return path === "/_" || path.startsWith("/_/");
}

/**
 * An absolute URL on the canonical host, for the head: no preview base and no carried parameter,
 * so a preview token never reaches a shareable URL. Without an origin it stays root-relative.
 */
export function absoluteUrl(
  ctx: Pick<RenderContext, "origin" | "event">,
  locale: string,
  path: string,
): string {
  if (isHostPath(path)) return `${ctx.origin}${path}`;
  return `${ctx.origin}${scoped("", localePrefix(locale, ctx.event.defaultLocale), path)}`;
}

/**
 * The `Location` of an organizer redirect (`redirects.ts`). A site path is scoped like any link,
 * so a redirect followed under a locale prefix or in a preview stays there. An `https://` address
 * is kept. The result is percent-encoded, since a header cannot carry what an organizer typed.
 * Null when it cannot be parsed.
 */
export function redirectLocation(ctx: UrlContext, to: string): string | null {
  try {
    if (!to.startsWith("/")) {
      const url = new URL(to);
      return url.protocol === "https:" ? url.href : null;
    }
    if (sameOriginPath(to) === null || isHostPath(to)) return null;
    const url = new URL(href(ctx, to), "https://site.invalid");
    return sameOriginPath(url.pathname + url.search + url.hash);
  } catch {
    return null;
  }
}

export function isMoment(value: string | null | undefined): value is Moment {
  return (MOMENTS as readonly (string | null | undefined)[]).includes(value);
}
