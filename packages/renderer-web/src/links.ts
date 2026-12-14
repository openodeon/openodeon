/**
 * Link targets resolved against the snapshot and the feeds. A link whose target is not
 * public resolves to null and renders nothing: no button, no menu item, no list entry. So a link
 * never shows the title of an unpublished page or leads to a dead address.
 *
 * - `page`: the page is in the snapshot and is not a draft. The home page is the root.
 * - `entity`: the item is in its feed, in the edition shown or in one the snapshot lists, has a
 *   slug, and the site names a page for detail pages of its type (`site.detailPages`). A session
 *   has no page: its link leads where its schedule row does (`sessionPath`). A custom item is not
 *   a link target: its page is linked from what lists it (`collectionItemPath`).
 * - `form`: the form is in the `forms` feed (it is public). It leads to the form's own page,
 *   `/form/{key}` (`formPath`), which the site serves whether or not the site is published.
 * - `url`, `email`, `phone`: always.
 *
 * Without a label a link shows the page title, the item's name, the form's title (else the
 * event's name, else the site's title), the address's host, the email address or the number.
 */
import {
  sessionHeadliners,
  type LinkTargetEntity,
  type LinkTargetItem,
  type SessionItem,
} from "@openodeon/schema";
import type { DetailFeed, FeedItems, RenderContext, ResolvedLink, SnapshotPage } from "./types.ts";
import { findInEditions } from "./editions.ts";
import { href } from "./url.ts";

type LinkContext = Pick<
  RenderContext,
  "site" | "pages" | "data" | "locale" | "event" | "preview" | "shown"
>;

const ENTITY_FEED: Record<LinkTargetEntity, DetailFeed | null> = {
  participant: "participants",
  activity: "activities",
  place: "places",
  article: "articles",
  session: null,
};

/** The feed an `entity` link reads, or null for an entity without detail pages (a session). */
function entityFeed(entity: LinkTargetEntity): DetailFeed | null {
  return ENTITY_FEED[entity];
}

/** A page of the snapshot that links may lead to: not a draft. */
export function livePage(ctx: Pick<RenderContext, "pages">, id: string | undefined) {
  const page = id === undefined ? undefined : ctx.pages.find((p) => p.id === id);
  return page && !page.draft ? page : undefined;
}

/** The site path of a page: `/` for the home page, else `/{slug}`. */
export function pagePath(
  ctx: Pick<RenderContext, "site">,
  page: Pick<SnapshotPage, "id" | "slug">,
) {
  return page.id === ctx.site.homePageId ? "/" : `/${page.slug}`;
}

/** The page the detail pages of a feed live under, when the site names one that is live. */
export function detailParent(ctx: Pick<RenderContext, "site" | "pages">, feed: DetailFeed) {
  return livePage(ctx, ctx.site.detailPages?.[feed]);
}

/**
 * Where a session leads, since it has no page of its own: its first activity's page, else its
 * first headliner's (`sessionHeadliners`), else nowhere (a session named by its label alone).
 * The site path, or null.
 */
export function sessionPath(
  ctx: Pick<RenderContext, "site" | "pages" | "data">,
  item: Pick<SessionItem, "activityIds" | "participants">,
): string | null {
  const first = item.activityIds?.[0];
  const activity =
    first === undefined ? null : detailPath(ctx, "activities", ctx.data.get("activities", first));
  if (activity) return activity;
  const headliner = sessionHeadliners(item.participants ?? [])[0];
  return headliner
    ? detailPath(ctx, "participants", ctx.data.get("participants", headliner.participantId))
    : null;
}

/** The name an item goes by: a participant's or place's name, a session's or article's title. */
export function itemTitle(item: { name?: string; title?: string }): string {
  return item.name ?? item.title ?? "";
}

/**
 * The site path of an item's detail page, `/{page slug}/{item slug}`, or null when its type has no
 * detail pages or the item has no slug. Blocks render such an item without a link.
 */
export function detailPath(
  ctx: Pick<RenderContext, "site" | "pages">,
  feed: DetailFeed,
  item: { slug?: string } | undefined,
): string | null {
  const parent = detailParent(ctx, feed);
  // The parent's own slug, also when it is the home page: `/` has no room for a second segment.
  return parent && item?.slug ? `/${parent.slug}/${item.slug}` : null;
}

/** The address of an item's detail page for this request, or null (see `detailPath`). */
export function detailHref<F extends DetailFeed>(
  ctx: LinkContext,
  feed: F,
  item: FeedItems[F] | undefined,
): string | null {
  const path = detailPath(ctx, feed, item);
  return path === null ? null : href(ctx, path);
}

/** The host of a web address, or the address when it does not parse: an unlabelled link's label. */
export function host(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** The site path of a form's own page: `/form/{key}`. */
export function formPath(form: { key: string }): string {
  return `/form/${encodeURIComponent(form.key)}`;
}

/** Whether a value holds a `form` link at any depth: such a link resolves against `forms`. */
export function holdsFormLink(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(holdsFormLink);
  if (!value || typeof value !== "object") return false;
  const o = value as Record<string, unknown>;
  if (o.kind === "form" && typeof o.formId === "string") return true;
  return Object.values(o).some(holdsFormLink);
}

/** The address and label of a link, or null when it leads to nothing public. */
export function resolveLink(
  ctx: LinkContext,
  link: LinkTargetItem | null | undefined,
): ResolvedLink | null {
  if (!link) return null;
  switch (link.kind) {
    case "url":
      return link.url
        ? { href: link.url, label: link.label || host(link.url), external: true }
        : null;
    case "email":
      return link.email
        ? { href: `mailto:${link.email}`, label: link.label || link.email, external: false }
        : null;
    case "phone":
      return link.phone
        ? {
            href: `tel:${link.phone.replace(/[^+0-9]/g, "")}`,
            label: link.label || link.phone,
            external: false,
          }
        : null;
    case "page": {
      const page = livePage(ctx, link.pageId);
      return page
        ? { href: href(ctx, pagePath(ctx, page)), label: link.label || page.title, external: false }
        : null;
    }
    case "entity": {
      if (link.entity === "session" && link.id) {
        const session = ctx.data.get("sessions", link.id);
        const path = session ? sessionPath(ctx, session) : null;
        return session && path !== null
          ? { href: href(ctx, path), label: link.label || session.title, external: false }
          : null;
      }
      const feed = link.entity ? entityFeed(link.entity) : null;
      if (!feed || !link.id) return null;
      // In the edition being rendered, else wherever the site holds the item.
      const id = link.id;
      const item =
        ctx.data.get(feed, id) ?? findInEditions(ctx, feed, (data) => data.get(feed, id))?.item;
      const path = detailPath(ctx, feed, item);
      return item && path !== null
        ? { href: href(ctx, path), label: link.label || itemTitle(item), external: false }
        : null;
    }
    case "form": {
      const form = link.formId ? ctx.data.get("forms", link.formId) : undefined;
      return form
        ? {
            href: href(ctx, formPath(form)),
            label: link.label || form.title || ctx.event.name || ctx.site.title,
            external: false,
          }
        : null;
    }
    default:
      return null;
  }
}

/**
 * How many hex characters of an item's id its path segment ends with. Custom items have no slug
 * of their own, so the id prefix is what finds the item and the title's slug is only for reading.
 */
export const ITEM_ID_PREFIX = 8;
/** The longest title part of an item's path segment. */
const SEGMENT_TITLE_MAX = 60;

/** Lowercase ASCII letters, digits and single dashes, as page and item slugs are. Empty when none is left. */
function slugOf(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, SEGMENT_TITLE_MAX)
    .replace(/-+$/, "");
}

/**
 * The path segment of a custom collection item's page: the slug of its presented title,
 * a dash and the first `ITEM_ID_PREFIX` hex characters of its id (`lantern-systems-3f2a9c01`).
 * Just those characters when the title slugs to nothing, as a title in a script without Latin
 * letters does. The title is the locale's, so the segment differs between locales; the id prefix
 * does not.
 */
export function collectionItemSegment(title: string, id: string): string {
  const prefix = id.replace(/-/g, "").slice(0, ITEM_ID_PREFIX).toLowerCase();
  const slug = slugOf(title);
  return slug ? `${slug}-${prefix}` : prefix;
}

/** The id prefix a segment ends with, lowercased, or null when it ends with none. */
export function segmentIdPrefix(segment: string): string | null {
  const tail = segment.slice(segment.lastIndexOf("-") + 1).toLowerCase();
  return tail.length === ITEM_ID_PREFIX && /^[0-9a-f]+$/.test(tail) ? tail : null;
}

/**
 * The item a segment names among `items`: those whose id starts with the segment's prefix. Should
 * two share it, the one whose canonical segment is the segment wins, else the lowest id. `exact`
 * says whether the segment is the item's canonical one; when it is not, the page redirects.
 */
export function findCollectionItem<T extends { id: string }>(
  items: readonly T[],
  segment: string,
  titleOf: (item: T) => string,
): { item: T; exact: boolean } | undefined {
  const prefix = segmentIdPrefix(segment);
  if (prefix === null) return undefined;
  const candidates = items
    .filter((i) => i.id.replace(/-/g, "").toLowerCase().startsWith(prefix))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const exact = candidates.find((i) => collectionItemSegment(titleOf(i), i.id) === segment);
  if (exact) return { item: exact, exact: true };
  return candidates[0] ? { item: candidates[0], exact: false } : undefined;
}

/** The page a custom collection's item pages live under, when the site names one that is live. */
export function collectionParent(ctx: Pick<RenderContext, "site" | "pages">, key: string) {
  return livePage(ctx, ctx.site.detailPages?.collections?.[key]);
}

/**
 * The site path of a custom item's page, `/{page slug}/{segment}`, or null when its collection
 * has no detail pages. `title` is the item's presented title in this locale.
 */
export function collectionItemPath(
  ctx: Pick<RenderContext, "site" | "pages">,
  key: string,
  item: { id: string },
  title: string,
): string | null {
  const parent = collectionParent(ctx, key);
  return parent ? `/${parent.slug}/${collectionItemSegment(title, item.id)}` : null;
}
