/**
 * The fixed files of a site: the sitemap index, one sitemap per locale, `robots.txt`
 * and the web manifest. Only the canonical host serves the sitemaps.
 */
import { editionData, listedEditions } from "./editions.ts";
import { presentCollectionItem, type LayoutSnapshot } from "@openodeon/schema";
import { collectionItems, collectionSchemas } from "./collections.tsx";
import { DESIGN_COLORS } from "./design/manifest.ts";
import { themeColor } from "./design/theme.ts";
import { collectionItemSegment } from "./links.ts";
import { iconUrl } from "./media.ts";
import { DETAIL_FEEDS, type RenderUrls, type SiteData } from "./types.ts";
import { localePrefix } from "./url.ts";

const xml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const trimOrigin = (origin: string) => origin.replace(/\/+$/, "");

/** `/sitemap.xml`: an index of `/sitemap-{locale}.xml`, one per enabled locale. */
export function sitemapIndex(input: { snapshot: LayoutSnapshot; origin: string }): string {
  const origin = trimOrigin(input.origin);
  const entries = input.snapshot.event.enabledLocales
    .map((l) => `<sitemap><loc>${xml(`${origin}/sitemap-${l}.xml`)}</loc></sitemap>`)
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries}</sitemapindex>`;
}

interface Entry {
  /** Site path per locale that has the page. */
  paths: Record<string, string>;
}

/**
 * `/sitemap-{locale}.xml` for the snapshot's locale: its pages and detail pages, custom items'
 * pages included, each with its `xhtml:link` alternates. Pages marked `noindex` and drafts are
 * left out. `data` is that locale's, with `collections` and the feeds of `detailFeedNames`, those
 * of the editions the snapshot lists included (`data.edition`): an item only a past edition holds
 * has its page too. Alternates of detail pages need `data.inLocale`.
 */
export function sitemap(input: {
  snapshot: LayoutSnapshot;
  data: SiteData;
  origin: string;
}): string {
  const { snapshot, data } = input;
  const { site, event, locale } = snapshot;
  const origin = trimOrigin(input.origin);
  const entries: Entry[] = [];
  if (site) {
    const pages = (snapshot.pages ?? []).filter((p) => !p.draft);
    for (const page of pages) {
      if (page.noindex) continue;
      const home = page.id === site.homePageId;
      entries.push({
        paths: Object.fromEntries(
          event.enabledLocales.flatMap((l) =>
            page.slugs[l] ? [[l, home ? "/" : `/${page.slugs[l]}`]] : [],
          ),
        ),
      });
    }
    for (const feed of DETAIL_FEEDS) {
      const parent = pages.find((p) => p.id === site.detailPages?.[feed]);
      if (!parent) continue;
      // The items of the edition shown, then those only a listed edition holds: each has one
      // page, whatever the editions it is in.
      const seen = new Set<string>();
      const editions = [data, ...listedEditions(event).map(([id]) => editionData(data, id))];
      for (const of of editions) {
        if (!of) continue;
        for (const item of of.query({ source: feed, sort: "title" }) as {
          id: string;
          slug?: string;
        }[]) {
          if (!item.slug || seen.has(item.id)) continue;
          seen.add(item.id);
          const paths: Record<string, string> = { [locale]: `/${parent.slug}/${item.slug}` };
          for (const l of event.enabledLocales) {
            if (l === locale) continue;
            const slug = of.inLocale?.(l)?.get(feed, item.id)?.slug;
            if (slug && parent.slugs[l]) paths[l] = `/${parent.slugs[l]}/${slug}`;
          }
          entries.push({ paths });
        }
      }
    }
    // Custom items: the segment is made from the title in each locale.
    const schemas = collectionSchemas(data);
    for (const [key, pageId] of Object.entries(site.detailPages?.collections ?? {})) {
      const parent = pages.find((p) => p.id === pageId);
      if (!parent || !schemas.has(key)) continue;
      const segment = (item: { id: string; data: unknown }) =>
        collectionItemSegment(presentCollectionItem(schemas.get(key), item).title, item.id);
      for (const item of collectionItems(data, key)) {
        const paths: Record<string, string> = { [locale]: `/${parent.slug}/${segment(item)}` };
        for (const l of event.enabledLocales) {
          if (l === locale || !parent.slugs[l]) continue;
          const other = data.inLocale?.(l);
          const same = other && collectionItems(other, key).find((i) => i.id === item.id);
          if (same) paths[l] = `/${parent.slugs[l]}/${segment(same)}`;
        }
        entries.push({ paths });
      }
    }
  }
  const loc = (l: string, path: string) =>
    xml(
      `${origin}${localePrefix(l, event.defaultLocale)}${path === "/" && l === event.defaultLocale ? "/" : path}`,
    );
  const body = entries
    .filter((e) => e.paths[locale] !== undefined)
    .map((e) => {
      const alternates = Object.entries(e.paths).map(
        ([l, path]) => `<xhtml:link rel="alternate" hreflang="${xml(l)}" href="${loc(l, path)}"/>`,
      );
      const fallback = e.paths[event.defaultLocale];
      if (fallback !== undefined) {
        alternates.push(
          `<xhtml:link rel="alternate" hreflang="x-default" href="${loc(event.defaultLocale, fallback)}"/>`,
        );
      }
      return `<url><loc>${loc(locale, e.paths[locale]!)}</loc>${alternates.join("")}</url>`;
    })
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">${body}</urlset>`;
}

/**
 * `/robots.txt`: everything but the internal paths, and the sitemap on the canonical host when it
 * serves one. A host search engines must not list still allows crawling: its answers say
 * `noindex`, which a crawler kept out would never read.
 */
export function robotsTxt(input: { origin: string; sitemaps: boolean }): string {
  return [
    "User-agent: *",
    "Allow: /",
    "Allow: /_/assets/",
    "Allow: /_/media/",
    "Disallow: /_/",
    "",
    ...(input.sitemaps ? [`Sitemap: ${trimOrigin(input.origin)}/sitemap.xml`, ""] : []),
  ].join("\n");
}

/**
 * `/site.webmanifest` for the default locale's snapshot: the name, the theme's colours and the
 * site icon at 192 and 512. No `display`: a home-screen shortcut opens the site in the browser.
 */
export function webManifest(input: { snapshot: LayoutSnapshot; data: SiteData; urls: RenderUrls }) {
  const { snapshot } = input;
  const name = snapshot.site?.title ?? "";
  const color = themeColor(snapshot.theme, DESIGN_COLORS.background);
  const icons = [192, 512].flatMap((size) => {
    const src = iconUrl(input, snapshot.site?.iconId, size);
    return src ? [{ src, sizes: `${size}x${size}`, type: "image/png" }] : [];
  });
  return {
    name,
    short_name: name,
    lang: snapshot.locale,
    start_url: "/",
    background_color: color,
    theme_color: color,
    icons,
  };
}
