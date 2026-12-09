/**
 * Everything the `<head>` says about a page: title and description, the canonical link,
 * `hreflang` alternates with `x-default`, Open Graph and Twitter cards, robots, the site icon and
 * structured data. Resolved once per render; the layout only places it.
 */
import { raw } from "hono/html";
import { DESIGN_COLORS } from "./design/manifest.ts";
import { themeColor } from "./design/theme.ts";
import { iconUrl, socialImageUrl } from "./media.ts";
import { isFormOutcome } from "./query.ts";
import type { RenderContext } from "./types.ts";
import { absoluteUrl } from "./url.ts";

export interface HeadOptions {
  /** The page's own title, without the site's name. Empty: the site's SEO title or its name. */
  title: string;
  /** The whole `<title>`, when the organizer set one (`seoTitle`). */
  fullTitle?: string;
  description?: string;
  /** Media ids for the social card, best first. The site's default image is tried last. */
  images?: (string | undefined)[];
  type?: "website" | "article";
  /** False on a page with no canonical address (the 404 page). */
  canonical?: boolean;
  noindex?: boolean;
  /** schema.org objects, each one JSON-LD block. */
  jsonLd?: unknown[];
  /** An `https://` address the page sends the visitor on to at once (a sent form's `redirectUrl`). */
  refresh?: string | null;
}

export interface HeadModel {
  title: string;
  fullTitle: string;
  description: string;
  canonical: string | null;
  /** One entry per enabled locale that has the page, then `x-default` for the default locale. */
  alternates: { hreflang: string; href: string }[];
  ogType: "website" | "article";
  ogLocale: string;
  image: string | null;
  noindex: boolean;
  themeColor: string;
  icons: { icon32: string; icon180: string } | null;
  /** The web manifest's address, on public pages of a site with an icon. */
  manifest: string | null;
  jsonLd: unknown[];
  /** The address of a `<meta http-equiv="refresh">`, or null. */
  refresh: string | null;
}

/** `fr` is `fr_FR`, `pt-BR` is `pt_BR`: the `language_TERRITORY` form `og:locale` wants. */
export function ogLocale(tag: string): string {
  try {
    const l = new Intl.Locale(tag).maximize();
    return l.region ? `${l.language}_${l.region}` : l.language;
  } catch {
    return tag.replace(/-/g, "_");
  }
}

export function headModel(ctx: RenderContext, options: HeadOptions): HeadModel {
  const { site } = ctx;
  const fullTitle =
    options.fullTitle ||
    (options.title ? `${options.title} · ${site.title}` : site.seo.title || site.title);
  // A preview is not the canonical copy of anything.
  const hasCanonical = (options.canonical ?? true) && !ctx.preview;
  const canonical = hasCanonical ? absoluteUrl(ctx, ctx.locale, ctx.path) : null;
  const alternates = hasCanonical
    ? ctx.alternates.map((a) => ({
        hreflang: a.locale,
        href: absoluteUrl(ctx, a.locale, a.path),
      }))
    : [];
  const fallback = alternates.find((a) => a.hreflang === ctx.event.defaultLocale);
  if (fallback) alternates.push({ hreflang: "x-default", href: fallback.href });
  let image: string | null = null;
  for (const id of [...(options.images ?? []), site.seo.imageId]) {
    image = socialImageUrl(ctx, id);
    if (image) break;
  }
  const icon32 = iconUrl(ctx, site.iconId, 32);
  const icon180 = iconUrl(ctx, site.iconId, 180);
  return {
    title: options.title,
    fullTitle,
    description: options.description || site.seo.description || "",
    canonical,
    alternates,
    ogType: options.type ?? "website",
    ogLocale: ogLocale(ctx.locale),
    image,
    noindex: !!ctx.preview || !!options.noindex || isFormOutcome(ctx.query),
    themeColor: themeColor(ctx.snapshot.theme, DESIGN_COLORS.background),
    icons: icon32 && icon180 ? { icon32, icon180 } : null,
    manifest: icon32 && !ctx.preview ? "/site.webmanifest" : null,
    jsonLd: options.jsonLd ?? [],
    refresh: options.refresh ?? null,
  };
}

/** The origin resized images are read from, when it is not the page's own (`urls.images`). */
function imagesOrigin(ctx: RenderContext): string | null {
  try {
    return ctx.urls.images ? new URL(ctx.urls.images).origin : null;
  } catch {
    return null;
  }
}

/**
 * The `content` of a `<meta http-equiv="refresh">` that goes to `url` at once. The address is
 * written as `URL` serializes it, so no quote or space of it ends the value early.
 */
export function refreshContent(url: string): string {
  return `0;url=${new URL(url).href}`;
}

/** The shared `<head>` content. The layout adds the fonts and the styles after it. */
export function Head({ ctx, head }: { ctx: RenderContext; head: HeadModel }) {
  return (
    <>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      {head.refresh ? <meta http-equiv="refresh" content={refreshContent(head.refresh)} /> : null}
      {imagesOrigin(ctx) ? <link rel="preconnect" href={imagesOrigin(ctx)!} /> : null}
      <title>{head.fullTitle}</title>
      {head.description ? <meta name="description" content={head.description} /> : null}
      {head.canonical ? <link rel="canonical" href={head.canonical} /> : null}
      {head.alternates.map((a) => (
        <link rel="alternate" hreflang={a.hreflang} href={a.href} />
      ))}
      <meta property="og:site_name" content={ctx.site.title} />
      <meta property="og:locale" content={head.ogLocale} />
      <meta property="og:type" content={head.ogType} />
      {head.canonical ? <meta property="og:url" content={head.canonical} /> : null}
      <meta property="og:title" content={head.fullTitle} />
      {head.description ? <meta property="og:description" content={head.description} /> : null}
      {head.image ? <meta property="og:image" content={head.image} /> : null}
      {head.image ? <meta property="og:image:width" content="1200" /> : null}
      {head.image ? <meta property="og:image:height" content="630" /> : null}
      <meta name="twitter:card" content={head.image ? "summary_large_image" : "summary"} />
      <meta name="twitter:title" content={head.fullTitle} />
      {head.description ? <meta name="twitter:description" content={head.description} /> : null}
      {head.image ? <meta name="twitter:image" content={head.image} /> : null}
      {head.noindex ? <meta name="robots" content="noindex" /> : null}
      <meta name="theme-color" content={head.themeColor} />
      {head.icons ? (
        <>
          <link rel="icon" type="image/png" sizes="32x32" href={head.icons.icon32} />
          <link rel="apple-touch-icon" href={head.icons.icon180} />
        </>
      ) : null}
      {head.manifest ? <link rel="manifest" href={head.manifest} /> : null}
    </>
  );
}

/** JSON for a data block: `<` escaped, so the text can never close its `<script>`. */
export function dataJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

/**
 * Structured data as JSON-LD blocks. A data block is not script, so `script-src 'self'` does not
 * govern it.
 */
export function JsonLd({ head }: { head: HeadModel }) {
  return (
    <>
      {head.jsonLd.map((data) => (
        <script type="application/ld+json">{raw(dataJson(data))}</script>
      ))}
    </>
  );
}
