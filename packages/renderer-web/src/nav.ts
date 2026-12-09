/**
 * The site's navigation, resolved from the snapshot: an item whose link does not resolve is left
 * out, a sub-menu group is left out when none of its children resolves, every address is scoped
 * to the request, and `current` follows the path being rendered.
 */
import { resolveLink } from "./links.ts";
import { markdownToHtml } from "./markdown.ts";
import { mediaImage, type ImageModel } from "./media.ts";
import type { RenderContext } from "./types.ts";
import { href, hrefInLocale } from "./url.ts";

export interface NavLink {
  id: string;
  label: string;
  href: string;
  current: boolean;
  external: boolean;
}

/** A header menu entry. `href` is null on a sub-menu group, which always has children. */
export interface NavItemModel extends Omit<NavLink, "href"> {
  href: string | null;
  children: NavLink[];
}

export interface LanguageModel {
  locale: string;
  /** The language named in itself: "Français", "Deutsch". */
  name: string;
  href: string;
  current: boolean;
}

export interface NavModel {
  brand: { name: string; href: string; logo: ImageModel | null };
  items: NavItemModel[];
  button: { label: string; href: string; external: boolean } | null;
  /** The same page in every enabled locale. Empty on a single-language site. */
  languages: LanguageModel[];
  footer: { html: string; links: NavLink[] };
}

/** A locale named in its own language, capitalized: `fr` is "Français". */
export function languageName(locale: string): string {
  try {
    const name = new Intl.DisplayNames([locale], { type: "language" }).of(locale);
    if (name && name !== locale) return name.charAt(0).toLocaleUpperCase(locale) + name.slice(1);
  } catch {
    // An unknown tag is shown as it is.
  }
  return locale;
}

const withoutQuery = (url: string) => url.split(/[?#]/)[0]!;

export function navModel(ctx: RenderContext): NavModel {
  const self = withoutQuery(href(ctx, ctx.path));
  const home = withoutQuery(href(ctx, "/"));
  // A link is current on its own page and on the detail pages under it.
  const isCurrent = (to: string, external: boolean) => {
    if (external) return false;
    const target = withoutQuery(to);
    return target === self || (target !== home && self.startsWith(`${target}/`));
  };
  const items: NavItemModel[] = [];
  for (const item of ctx.snapshot.navigation?.header ?? []) {
    const children: NavLink[] = [];
    for (const child of item.children) {
      const link = resolveLink(ctx, child.link);
      if (link) {
        children.push({ id: child.id, ...link, current: isCurrent(link.href, link.external) });
      }
    }
    if (item.link) {
      const link = resolveLink(ctx, item.link);
      if (!link) continue;
      items.push({
        id: item.id,
        label: item.label || link.label,
        href: link.href,
        external: link.external,
        current: isCurrent(link.href, link.external),
        children,
      });
    } else if (item.label && children.length) {
      items.push({
        id: item.id,
        label: item.label,
        href: null,
        external: false,
        current: children.some((c) => c.current),
        children,
      });
    }
  }
  const button = resolveLink(ctx, ctx.site.headerButton);
  const locales = ctx.event.enabledLocales.length > 1 ? ctx.event.enabledLocales : [];
  const footer = ctx.snapshot.navigation?.footer;
  return {
    brand: {
      name: ctx.site.title,
      href: href(ctx, "/"),
      logo: mediaImage(ctx, ctx.site.logoId, { width: 240, widths: [240, 480] }),
    },
    items,
    button,
    languages: locales.map((locale) => ({
      locale,
      name: languageName(locale),
      // A page this locale lacks leads to that locale's home.
      href: hrefInLocale(ctx, locale, ctx.alternates.find((a) => a.locale === locale)?.path ?? "/"),
      current: locale === ctx.locale,
    })),
    footer: {
      html: markdownToHtml(ctx, footer?.text, { headingShift: 3 }),
      links: (footer?.links ?? []).flatMap((l) => {
        const link = resolveLink(ctx, l.link);
        return link ? [{ id: l.id, ...link, current: false }] : [];
      }),
    },
  };
}
