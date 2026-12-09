/**
 * Structured data: `WebSite` and the edition as an `Event` on the home page; `Person` or
 * `PerformingGroup`, `Place` and `Article` on detail pages, and on an activity's page an `Event`
 * per session (a session has no page of its own), each page with a `BreadcrumbList`. A session's
 * event carries its price and availability as an `Offer`, or an `AggregateOffer` for a range, at
 * its ticket link.
 */
import type {
  ActivityItem,
  ArticleItem,
  ParticipantItem,
  PlaceItem,
  SessionAvailability,
  SessionItem,
} from "@openodeon/schema";
import { detailPath } from "./links.ts";
import { ticketLink } from "./sessions.tsx";
import { sellsAtCheckout, sessionCheckoutHref } from "./ticketing.ts";
import { markdownExcerpt } from "./markdown.ts";
import { socialImageUrl } from "./media.ts";
import type { RenderContext, SnapshotPage } from "./types.ts";
import { absoluteUrl } from "./url.ts";

const CONTEXT = "https://schema.org";
/** Performers named in the edition's structured data: the top of the bill. */
const PERFORMERS_MAX = 50;

const url = (ctx: RenderContext, path: string) => absoluteUrl(ctx, ctx.locale, path);

const personType = (p: Pick<ParticipantItem, "kind">) =>
  p.kind === "group" ? "PerformingGroup" : "Person";

/** Undefined values dropped, so the JSON holds only what is known. */
function clean<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).filter(([, v]) => v !== undefined && v !== ""),
  ) as T;
}

export function webSite(ctx: RenderContext) {
  return clean({
    "@context": CONTEXT,
    "@type": "WebSite",
    name: ctx.site.title,
    url: url(ctx, "/"),
    inLanguage: ctx.locale,
    description: ctx.site.seo.description,
  });
}

/**
 * The schema.org type of the current edition. A dated event's edition is a generic `Event`
 * occurrence; a perpetual event (a venue) has none: its edition is its whole year-round programme,
 * not one occurrence.
 */
function editionType(ctx: RenderContext): string | null {
  return ctx.event.perpetual ? null : "Event";
}

/**
 * The current edition as a schema.org `Event`: its dates, its first venue, its image and the
 * lineup. Null for a venue, and without dates, which an `Event` needs.
 */
export function editionEvent(ctx: RenderContext, image: string | null) {
  const { startsOn, endsOn } = ctx.event;
  const type = editionType(ctx);
  if (!startsOn || !type) return null;
  const venue = (ctx.data.query({ source: "places", sort: "position" }) as PlaceItem[]).find(
    (p) => p.kind === "venue",
  );
  const performers = (
    ctx.data.query({
      source: "participants",
      sort: "rank",
      limit: PERFORMERS_MAX,
    }) as ParticipantItem[]
  ).map((p) => {
    const path = detailPath(ctx, "participants", p);
    return clean({ "@type": personType(p), name: p.name, url: path ? url(ctx, path) : undefined });
  });
  return clean({
    "@context": CONTEXT,
    "@type": type,
    // The edition is the occurrence: its name carries the year ("Fest 2027").
    name: ctx.event.editionName ?? ctx.site.title,
    description: ctx.site.seo.description,
    inLanguage: ctx.locale,
    startDate: startsOn,
    endDate: endsOn ?? startsOn,
    eventStatus: "https://schema.org/EventScheduled",
    eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
    location: venue ? placeNode(venue) : undefined,
    image: image ?? undefined,
    url: url(ctx, "/"),
    performer: performers.length ? performers : undefined,
  });
}

function placeNode(p: PlaceItem) {
  return clean({
    "@type": "Place",
    name: p.name,
    geo:
      p.latitude !== undefined && p.longitude !== undefined
        ? { "@type": "GeoCoordinates", latitude: p.latitude, longitude: p.longitude }
        : undefined,
  });
}

export function participantData(ctx: RenderContext, p: ParticipantItem) {
  const sameAs = (p.links ?? []).map((l) => l.url);
  return clean({
    "@context": CONTEXT,
    "@type": personType(p),
    name: p.name,
    description: markdownExcerpt(p.bio),
    image: socialImageUrl(ctx, p.imageId) ?? undefined,
    url: url(ctx, ctx.path),
    sameAs: sameAs.length ? sameAs : undefined,
  });
}

export function placeData(ctx: RenderContext, p: PlaceItem) {
  return clean({
    "@context": CONTEXT,
    ...placeNode(p),
    description: markdownExcerpt(p.description),
    image: socialImageUrl(ctx, p.imageId) ?? undefined,
    url: url(ctx, ctx.path),
  });
}

const OFFER_AVAILABILITY: Record<SessionAvailability, string> = {
  onSale: "https://schema.org/InStock",
  comingSoon: "https://schema.org/PreOrder",
  fewLeft: "https://schema.org/LimitedAvailability",
  // What is left is held by buyers who have not paid yet: some may come back.
  inCheckout: "https://schema.org/LimitedAvailability",
  soldOut: "https://schema.org/SoldOut",
  ended: "https://schema.org/Discontinued",
};

/**
 * A session's price, availability and ticket link (the checkout when it sells natively) as an offer; undefined when it has none or is
 * cancelled, which sells nothing.
 */
function offers(ctx: RenderContext, s: SessionItem) {
  const tickets = s.sellsNatively
    ? sellsAtCheckout(ctx, s)
      ? { url: `${ctx.origin}${sessionCheckoutHref(ctx, s.id)}` }
      : undefined
    : ticketLink(s);
  if (s.cancelledAt) return undefined;
  if (s.priceMin === undefined && !s.availability && !tickets) return undefined;
  const range = s.priceMax !== undefined && s.priceMax !== s.priceMin;
  return clean({
    "@type": range ? "AggregateOffer" : "Offer",
    price: range ? undefined : s.priceMin,
    lowPrice: range ? s.priceMin : undefined,
    highPrice: range ? s.priceMax : undefined,
    priceCurrency: s.currency,
    availability: s.availability ? OFFER_AVAILABILITY[s.availability] : undefined,
    validFrom: s.onSaleAt,
    url: tickets?.url,
  });
}

/** The most sessions an activity's page names in its structured data. */
const ACTIVITY_EVENTS_MAX = 50;

/**
 * A session of an activity as an `Event` on the activity's page: named and pictured after the
 * activity, when (its start, else its day) and where (its place, within the place that holds it,
 * with coordinates when known), who (the session's participants, then the activity's), what it
 * costs, and who organizes it (the event).
 */
function sessionEvent(ctx: RenderContext, activity: ActivityItem, s: SessionItem) {
  const place = s.placeId ? ctx.data.get("places", s.placeId) : undefined;
  const within = place?.parentId ? ctx.data.get("places", place.parentId) : undefined;
  const geo = place?.latitude !== undefined ? place : within;
  const location = place
    ? clean({
        ...placeNode(place),
        geo: geo ? placeNode(geo).geo : undefined,
        containedInPlace: within ? { "@type": "Place", name: within.name } : undefined,
      })
    : undefined;
  const ids = [
    ...new Set([
      ...(s.participants ?? []).map((p) => p.participantId),
      ...(activity.participants ?? []).map((p) => p.participantId),
    ]),
  ];
  const people = ids.flatMap((id) => {
    const p = ctx.data.get("participants", id);
    if (!p) return [];
    const path = detailPath(ctx, "participants", p);
    return [
      clean({ "@type": personType(p), name: p.name, url: path ? url(ctx, path) : undefined }),
    ];
  });
  return clean({
    "@context": CONTEXT,
    "@type": "Event",
    name: activity.title,
    description: markdownExcerpt(activity.description),
    inLanguage: ctx.locale,
    startDate: s.startsAt ?? s.day,
    endDate: s.endsAt,
    doorTime: s.doorsAt,
    eventStatus: s.cancelledAt
      ? "https://schema.org/EventCancelled"
      : s.postponedAt
        ? "https://schema.org/EventPostponed"
        : "https://schema.org/EventScheduled",
    eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
    location,
    image: socialImageUrl(ctx, activity.imageId ?? s.imageId) ?? undefined,
    url: url(ctx, ctx.path),
    performer: people.length ? people : undefined,
    organizer: {
      "@type": "Organization",
      name: ctx.event.name || ctx.site.title,
      url: url(ctx, "/"),
    },
    offers: offers(ctx, s),
  });
}

/**
 * An activity's structured data: an `Event` for each of its sessions that has a day, in the
 * edition its page is rendered in, at most `ACTIVITY_EVENTS_MAX`. An activity without one has
 * none: no schema.org type fits what an organizer may call an activity.
 */
export function activityData(
  ctx: RenderContext,
  a: ActivityItem,
  sessions: readonly SessionItem[],
) {
  return sessions
    .filter((s) => s.startsAt ?? s.day)
    .slice(0, ACTIVITY_EVENTS_MAX)
    .map((s) => sessionEvent(ctx, a, s));
}

export function articleData(ctx: RenderContext, a: ArticleItem & { updatedAt?: string }) {
  return clean({
    "@context": CONTEXT,
    "@type": "Article",
    headline: a.title,
    description: a.seoDescription || markdownExcerpt(a.body),
    inLanguage: ctx.locale,
    datePublished: a.publishedAt,
    dateModified: a.updatedAt ?? a.publishedAt,
    image: socialImageUrl(ctx, a.seoImageId ?? a.coverId) ?? undefined,
    url: url(ctx, ctx.path),
    publisher: { "@type": "Organization", name: ctx.site.title },
  });
}

/** Home, the page the detail pages live under, then the item. */
export function breadcrumbs(ctx: RenderContext, parent: SnapshotPage, name: string) {
  const parentPath = parent.id === ctx.site.homePageId ? "/" : `/${parent.slug}`;
  const steps = [
    { name: ctx.site.title, item: url(ctx, "/") },
    ...(parentPath === "/" ? [] : [{ name: parent.title, item: url(ctx, parentPath) }]),
    { name, item: url(ctx, ctx.path) },
  ];
  return {
    "@context": CONTEXT,
    "@type": "BreadcrumbList",
    itemListElement: steps.map((s, i) => ({ "@type": "ListItem", position: i + 1, ...s })),
  };
}
