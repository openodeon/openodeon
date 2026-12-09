/**
 * The site document: one per event. Title, theme, design, navigation, footer and
 * redirects of the website, with translations inline at any depth. It is drafted, then frozen with
 * the pages into a `SiteVersionBody` at publish. Never served as a feed: a snapshot carries its
 * flattened parts.
 */
import { z } from "zod";
import { itemId } from "./blocks/shared.ts";
import { seoFields, slug, text, uuid } from "./common.ts";
import { defineEntity } from "./entity.ts";
import { Page } from "./festival.ts";
import { field, named } from "./fields.ts";
import { msg } from "./i18n.ts";
import { linksFitSurface, linkTargetSchema } from "./link.ts";
import { localeTag, translatable } from "./locale.ts";
import { themeSchema } from "./theme.ts";
import { TRACKERS_MAX, trackerSchema } from "./trackers.ts";

export const NAVIGATION_MAX = 20;
export const NAV_CHILDREN_MAX = 20;
export const FOOTER_LINKS_MAX = 20;
export const REDIRECTS_MAX = 2000;
export const CONSENT_TEXT_MAX = 500;

const uniqueIds = (items: { id: string }[]) =>
  new Set(items.map((i) => i.id)).size === items.length;

/** A link in a list, with a stable id. */
const linkItem = (name: string) =>
  named(
    name,
    z.object({
      id: itemId,
      link: field(linkTargetSchema, {
        kind: "link",
        label: msg("field.site.link.label", "Link"),
      }),
    }),
  );

/**
 * An entry of the header menu. Without a `link` it is a sub-menu group named by its `label`, left
 * out when none of its children resolves.
 */
export const navItemSchema = named(
  "NavItem",
  z.object({
    id: itemId,
    label: field(translatable(text).optional(), {
      kind: "text",
      label: msg("field.navItem.label.label", "Label"),
    }),
    link: field(linkTargetSchema.optional(), {
      kind: "link",
      label: msg("field.navItem.link.label", "Link"),
      help: msg("field.navItem.link.help", "Leave empty for a sub-menu."),
    }),
    children: field(z.array(linkItem("NavChild")).max(NAV_CHILDREN_MAX).refine(uniqueIds), {
      kind: "list",
      itemKind: "object",
      label: msg("field.navItem.children.label", "Sub-menu"),
    }),
  }),
);
export type NavItem = z.infer<typeof navItemSchema>;

export const siteFooterSchema = named(
  "SiteFooter",
  z.object({
    text: field(translatable(z.string()).optional(), {
      kind: "markdown",
      label: msg("field.siteFooter.text.label", "Text"),
    }),
    links: field(z.array(linkItem("FooterLink")).max(FOOTER_LINKS_MAX).refine(uniqueIds), {
      kind: "list",
      itemKind: "object",
      label: msg("field.siteFooter.links.label", "Links"),
    }),
  }),
);

const settingValues = (m: Record<string, unknown>) =>
  Object.values(m).every((v) => ["string", "number", "boolean"].includes(typeof v));

/**
 * The design that renders the site and its settings. The server accepts the designs it has and
 * checks `settings` against the design's manifest; a version naming a design the server no longer
 * has renders with the built-in one.
 */
export const siteDesignSchema = named(
  "SiteDesign",
  z.object({
    id: field(z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/), {
      kind: "id",
      label: msg("field.siteDesign.id.label", "Design"),
    }),
    // Generic JSON in generated code; the schema admits string, number and boolean values.
    settings: field(z.record(z.string(), z.unknown()).refine(settingValues), {
      kind: "json",
      label: msg("field.siteDesign.settings.label", "Settings"),
    }),
  }),
);

/** A site path: starts with `/`, no whitespace, no query or fragment. */
const sitePath = z
  .string()
  .regex(/^\/[^\s?#]*$/)
  .max(2048);

const httpsUrl = z.url({ protocol: /^https$/ });
const redirectTarget = z
  .string()
  .max(2048)
  .refine((v) => sitePath.safeParse(v).success || httpsUrl.safeParse(v).success);

/**
 * An old address that answers with a redirect. `from` is an exact path (`/infos`) or a prefix
 * (`/blog/*`). `to` is a site path or an `https://` URL, and may hold one `*` for the rest of a
 * prefix rule's path. The renderer's `redirects.ts` says when a rule applies.
 */
export const redirectSchema = named(
  "Redirect",
  z.object({
    from: field(sitePath, { kind: "text", label: msg("field.redirect.from.label", "Old path") }),
    to: field(redirectTarget, {
      kind: "text",
      label: msg("field.redirect.to.label", "New address"),
    }),
  }),
);

/** The detail page types in the order `detailPageClashes` reads them. */
const DETAIL_PAGE_TYPES = ["participants", "activities", "places", "articles"] as const;

/**
 * Where detail pages share a parent page with an earlier type: each type or collection whose page
 * already holds the detail pages of one before it (`holder`), in the order `participants`,
 * `activities`, `places`, `articles`, then collections by key. Paths are within `detailPages`.
 */
export function detailPageClashes(pages: {
  participants?: string | undefined;
  activities?: string | undefined;
  places?: string | undefined;
  articles?: string | undefined;
  collections?: Record<string, string> | undefined;
}): { path: string[]; holder: string[] }[] {
  const holders = new Map<string, string[]>();
  const out: { path: string[]; holder: string[] }[] = [];
  const take = (path: string[], pageId: string | undefined) => {
    if (pageId === undefined) return;
    const holder = holders.get(pageId);
    if (holder) out.push({ path, holder });
    else holders.set(pageId, path);
  };
  for (const type of DETAIL_PAGE_TYPES) take([type], pages[type]);
  for (const key of Object.keys(pages.collections ?? {}).sort()) {
    take(["collections", key], pages.collections?.[key]);
  }
  return out;
}

/**
 * The page each entity type's detail pages live under, and each custom collection's. A type or
 * collection without one has none. A detail page's address is `/<parent page slug>/<item slug>`.
 * The prefix is that page's slug: it is translated like any page, cannot collide with one, and says
 * "artists" or "speakers" as the organizer chose. A prefix from the interface catalog would move
 * addresses whenever a translation changed.
 *
 * A page holds the detail pages of one type at most, each custom collection counting as a type of
 * its own (`detailPageClashes`, reported on the later type). Each type is its own slug namespace,
 * so under one page an artist and the show named after them would have one address. A session has
 * no page: a schedule row leads to its first activity's page, else its first headliner's.
 */
export const detailPagesSchema = named(
  "DetailPages",
  z
    .object({
      participants: field(uuid.optional(), {
        kind: "id",
        label: msg("field.detailPages.participants.label", "Participants"),
      }),
      activities: field(uuid.optional(), {
        kind: "id",
        label: msg("field.detailPages.activities.label", "Activities"),
      }),
      places: field(uuid.optional(), {
        kind: "id",
        label: msg("field.detailPages.places.label", "Places"),
      }),
      articles: field(uuid.optional(), {
        kind: "id",
        label: msg("field.detailPages.articles.label", "Articles"),
      }),
      // Detail pages of custom collections, by collection key. A key that names no collection of the
      // event gives no pages.
      collections: field(z.record(slug, uuid).optional(), {
        kind: "object",
        label: msg("field.detailPages.collections.label", "Collections"),
      }),
    })
    .superRefine((pages, ctx) => {
      for (const { path } of detailPageClashes(pages)) ctx.addIssue({ code: "custom", path });
    }),
);

export const Site = defineEntity({
  name: "Site",
  schemaVersion: 1,
  shape: {
    title: field(translatable(text), {
      kind: "text",
      label: msg("field.site.title.label", "Site name"),
    }),
    homePageId: field(uuid.optional(), {
      kind: "id",
      label: msg("field.site.homePageId.label", "Home page"),
    }),
    logoId: field(uuid.optional(), {
      kind: "media",
      label: msg("field.site.logoId.label", "Logo"),
      image: { width: 480 },
    }),
    iconId: field(uuid.optional(), {
      kind: "media",
      label: msg("field.site.iconId.label", "Icon"),
      image: { width: 512, height: 512 },
    }),
    ...seoFields(),
    theme: field(themeSchema, { kind: "object", label: msg("field.site.theme.label", "Theme") }),
    design: field(siteDesignSchema, {
      kind: "object",
      label: msg("field.site.design.label", "Design"),
    }),
    navigation: field(z.array(navItemSchema).max(NAVIGATION_MAX).refine(uniqueIds), {
      kind: "list",
      itemKind: "object",
      label: msg("field.site.navigation.label", "Menu"),
    }),
    footer: field(siteFooterSchema, {
      kind: "object",
      label: msg("field.site.footer.label", "Footer"),
    }),
    headerButton: field(linkTargetSchema.optional(), {
      kind: "link",
      label: msg("field.site.headerButton.label", "Header button"),
    }),
    redirects: field(z.array(redirectSchema).max(REDIRECTS_MAX), {
      kind: "list",
      itemKind: "object",
      label: msg("field.site.redirects.label", "Redirects"),
    }),
    detailPages: field(detailPagesSchema, {
      kind: "object",
      label: msg("field.site.detailPages.label", "Detail pages"),
    }),
    // Third-party trackers behind the consent banner. Absent on a site that never had any, which is
    // most of them.
    trackers: field(z.array(trackerSchema).max(TRACKERS_MAX).refine(uniqueIds).optional(), {
      kind: "list",
      itemKind: "object",
      label: msg("field.site.trackers.label", "Trackers"),
    }),
    consentText: field(translatable(z.string().min(1).max(CONSENT_TEXT_MAX)).optional(), {
      kind: "text",
      label: msg("field.site.consentText.label", "Consent banner text"),
      help: msg("field.site.consentText.help", "Leave empty for the standard text."),
    }),
    privacyLink: field(linkTargetSchema.optional(), {
      kind: "link",
      label: msg("field.site.privacyLink.label", "Privacy policy"),
      help: msg(
        "field.site.privacyLink.help",
        "Shown in the consent banner. Visitors must be able to read what they agree to.",
      ),
    }),
    // The site's own page counters, which store nothing in the browser. Absent means
    // `SITE_MEASUREMENT_DEFAULT` (on).
    measurement: field(z.boolean().optional(), {
      kind: "boolean",
      label: msg("field.site.measurement.label", "Usage statistics"),
    }),
  },
  // The website links to its pages, not to the app's screens (`LINK_KINDS_REFUSED`).
  refine: [
    {
      path: "navigation",
      check: (d) => linksFitSurface(z.array(navItemSchema), d.navigation, "web"),
    },
    { path: "footer", check: (d) => linksFitSurface(siteFooterSchema, d.footer, "web") },
    {
      path: "headerButton",
      check: (d) => linksFitSurface(linkTargetSchema, d.headerButton, "web"),
    },
    { path: "privacyLink", check: (d) => linksFitSurface(linkTargetSchema, d.privacyLink, "web") },
  ],
});
export type Site = z.infer<typeof Site.schema>;

export const SITE_VERSION_BODY_SCHEMA_VERSION = 1;

/** Organizer overrides of interface strings: `{ locale: { messageId: text } }`. */
export const overridesByLocale = z.record(localeTag, z.record(z.string(), z.string()));
export type OverridesByLocale = z.infer<typeof overridesByLocale>;

/**
 * What a published version freezes: the site document, the pages of the version with their blocks
 * in position order, and the event's string overrides of the `site` catalog. One body serves every
 * locale: translations are inline. The `app` catalog's overrides go live with the app.
 */
export const siteVersionBodySchema = z.object({
  schemaVersion: z.literal(SITE_VERSION_BODY_SCHEMA_VERSION),
  site: Site.schema,
  pages: z.array(Page.schema),
  strings: z.object({ site: overridesByLocale }),
});
export type SiteVersionBody = z.infer<typeof siteVersionBodySchema>;
