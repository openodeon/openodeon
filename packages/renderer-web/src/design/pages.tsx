/**
 * The fixed templates: the detail page of a participant, an activity, a place, an article and a
 * custom collection's item, and the 404 page. A session has no page. Each returns what the head says and the page's body, with
 * exactly one `<h1>`.
 *
 * A detail page opens with a link back to the page it lives under:
 * `<a data-odeon-back><span data-odeon-back-label>`. The client runtime may point it at the page
 * the visitor came from.
 */
import {
  presentActivityFields,
  presentCollectionItem,
  type ActivityItem,
  type ActivityTypeItem,
  type ArticleItem,
  type CollectionField,
  type CustomItem,
  type Link,
  type ParticipantItem,
  type PlaceItem,
  type SessionItem,
  type TagItem,
} from "@openodeon/schema";
import type { Child } from "hono/jsx";
import { Markdown, MediaImage, Time } from "../blocks/helpers.tsx";
import { datesMessages } from "../blocks/schedule-dates.tsx";
import {
  collectionSchemas,
  fieldValue,
  formatters,
  hostOf,
  Paragraphs,
  refResolver,
  type Format,
  type RefResolver,
} from "../collections.tsx";
import type { HeadOptions } from "../head.tsx";
import { LinkLogo } from "../link-logo.tsx";
import { detailHref, pagePath } from "../links.ts";
import { markdownExcerpt, textExcerpt } from "../markdown.ts";
import { mediaImage, mediaItem, mediaUrl } from "../media.ts";
import { messages } from "../messages.ts";
import { promoBand } from "../promo-view.tsx";
import { DETAIL_SLOT_KEY } from "../promos.ts";
import { sessionDay } from "../time.ts";
import { activityData, articleData, breadcrumbs, participantData, placeData } from "../seo.ts";
import {
  listText,
  priceText,
  sessionActivities,
  sessionHref,
  sessionMinimumAge,
  sessionParticipantIds,
  sessionParticipants,
  sessionWith,
  StatusBadge,
  TicketButton,
} from "../sessions.tsx";
import type { FeedName, RenderContext, SnapshotPage } from "../types.ts";
import { href } from "../url.ts";
import { otherEditionName, otherEditions } from "../editions.ts";

export interface TemplateResult {
  head: HeadOptions;
  body: Child;
  /**
   * What follows the detail, outside what the quick view takes of the page: the promo of a
   * participant's, an activity's or a place's page.
   */
  after?: Child;
}

/** Feeds each template reads besides its own and `media`. */
export const TEMPLATE_FEEDS: Record<
  "participants" | "activities" | "places" | "articles",
  readonly FeedName[]
> = {
  participants: ["sessions", "activities", "activity-types", "places", "tags"],
  activities: ["sessions", "participants", "places", "tags", "activity-types"],
  places: ["sessions", "participants", "activities"],
  articles: [],
};

function Back({ ctx, parent }: { ctx: RenderContext; parent: SnapshotPage }) {
  return (
    <a class="back" href={href(ctx, pagePath(ctx, parent))} data-odeon-back>
      <span aria-hidden="true">‹</span> <span data-odeon-back-label>{parent.title}</span>
    </a>
  );
}

const LINK_LABELS = {
  website: messages.linkWebsite,
  tickets: messages.linkTickets,
  social: messages.linkSocial,
  video: messages.linkVideo,
  music: messages.linkMusic,
  other: messages.linkOther,
} as const;

function host(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** An item's own links. A link without a label is named by its kind, and `other` by its host. */
function Links({ ctx, links }: { ctx: RenderContext; links: Link[] | undefined }) {
  if (!links?.length) return null;
  return (
    <ul class="links" aria-label={ctx.t(messages.detailLinks)}>
      {links.map((l) => (
        <li>
          <a href={l.url} rel="noopener">
            <LinkLogo ctx={ctx} url={l.url} />
            {l.label ||
              (l.kind === "other" ? host(l.url) : ctx.t(LINK_LABELS[l.kind] ?? messages.linkOther))}
          </a>
        </li>
      ))}
    </ul>
  );
}

const sessions = (ctx: RenderContext) =>
  ctx.data.query({ source: "sessions", sort: "start" }) as SessionItem[];

/** A list of names, each a link when it has an address, joined as the page's locale lists. */
function NameList({
  ctx,
  items,
}: {
  ctx: RenderContext;
  items: { name: string; href: string | null }[];
}) {
  let n = 0;
  let parts: ReturnType<Intl.ListFormat["formatToParts"]>;
  try {
    parts = new Intl.ListFormat(ctx.locale, { type: "conjunction" }).formatToParts(
      items.map((i) => i.name),
    );
  } catch {
    parts = new Intl.ListFormat("en", { type: "conjunction" }).formatToParts(
      items.map((i) => i.name),
    );
  }
  return (
    <>
      {parts.map((part) => {
        if (part.type !== "element") return part.value;
        const item = items[n++]!;
        return item.href ? <a href={item.href}>{item.name}</a> : item.name;
      })}
    </>
  );
}

/**
 * Sessions as "day, time, what, where". The day is the festival day (`sessionDay`), so a set after
 * midnight is listed under the evening it belongs to, as in the schedule block. A session without
 * a time says so, and one that is cancelled, postponed or selling out says that. `what` and
 * `where` leave out what the page already says: a place's own name, a title that is only the
 * participant's name. In another edition than the one the site shows, the heading is that
 * edition's name: the visitor is told which year the times are of.
 */
function Appearances({
  ctx,
  items,
  heading,
  what,
  where,
}: {
  ctx: RenderContext;
  items: SessionItem[];
  /** The heading in the edition the site shows. Default: "On the schedule". */
  heading?: string;
  what: (s: SessionItem) => Child;
  where?: (s: SessionItem) => Child;
}) {
  if (items.length === 0) return null;
  return (
    <section data-odeon-edition={ctx.shown ? ctx.event.editionId : undefined}>
      <h2 class="small-heading">
        {otherEditionName(ctx) ?? heading ?? ctx.t(messages.detailSchedule)}
      </h2>
      <ul class="appearances">
        {items.map((s) => {
          const day = sessionDay(ctx.format, s);
          const title = what(s);
          const place = where?.(s);
          return (
            <li data-cancelled={s.cancelledAt ? true : undefined}>
              {day ? <time datetime={day}>{ctx.format.dateLabel(day)}</time> : null}
              {s.startsAt ? (
                <Time ctx={ctx} instant={s.startsAt} end={s.endsAt} format="range" />
              ) : (
                <span class="appearance-tba">{ctx.t(messages.scheduleTimeTba)}</span>
              )}
              {title ? <span class="appearance-what">{title}</span> : null}
              <StatusBadge ctx={ctx} item={s} class="appearance-cancelled" />
              {place ? <span class="appearance-where">{place}</span> : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** A session's title, linked where the session leads unless that is the page being rendered. */
function sessionTitle(ctx: RenderContext, s: SessionItem): Child {
  const to = sessionHref(ctx, s);
  return to && to !== href(ctx, ctx.path) ? <a href={to}>{s.title}</a> : s.title;
}

/**
 * What a session is, in a list of sessions on a page of something it names or of its place: its
 * title, then its label when that is not the title and the names the title leaves out ("with …").
 * `known` is a name the page already says (the participant's own): a title that is only that name
 * is left out, and so is that name after "with".
 */
function sessionWhat(ctx: RenderContext, s: SessionItem, known?: string): Child {
  const others = sessionWith(ctx, s).filter((n) => n !== known);
  const also = [
    ...(s.label && s.label !== s.title ? [s.label] : []),
    ...(others.length ? [ctx.t(messages.sessionWithNames, { names: listText(ctx, others) })] : []),
  ].join(" · ");
  const title = s.title === known ? null : sessionTitle(ctx, s);
  if (!title) return also || null;
  return also ? (
    <>
      {title} <span class="appearance-also">{also}</span>
    </>
  ) : (
    title
  );
}

/** The label of each role of an activity's type, by key. */
function roleLabels(type: ActivityTypeItem | undefined): Map<string, string> {
  return new Map((type?.roles ?? []).map((r) => [r.key, r.label]));
}

/** The activities of an edition a participant takes part in, in the feed's order, with their roles. */
function activitiesOf(ctx: RenderContext, participantId: string) {
  return (ctx.data.query({ source: "activities", sort: "position" }) as ActivityItem[]).flatMap(
    (a) => {
      const own = (a.participants ?? []).filter((p) => p.participantId === participantId);
      if (!own.length) return [];
      const labels = roleLabels(
        a.activityTypeId ? ctx.data.get("activity-types", a.activityTypeId) : undefined,
      );
      const roles = own.flatMap((p) => (p.role ? (labels.get(p.role) ?? []) : []));
      return [{ activity: a, roles }];
    },
  );
}

/**
 * What a participant's page says of them in an edition: the sessions that name them, and those
 * that name an activity they take part in, in start order.
 */
const sessionsOf = (ctx: RenderContext, participantId: string) =>
  sessions(ctx).filter((s) => sessionParticipantIds(ctx, s).includes(participantId));

/**
 * A participant's page: picture, name, tags, the group they belong to, details, their sessions in
 * every edition the site holds (those naming them and those of their activities), their bio, the
 * activities they take part in with their roles, the group's members and links.
 */
export function participantPage(
  ctx: RenderContext,
  parent: SnapshotPage,
  p: ParticipantItem,
): TemplateResult {
  const tags = (p.tagIds ?? [])
    .map((id) => ctx.data.get("tags", id))
    .filter((t): t is TagItem => !!t);
  const group = p.memberOfId ? ctx.data.get("participants", p.memberOfId) : undefined;
  const groupHref = detailHref(ctx, "participants", group);
  const members = (
    ctx.data.query({ source: "participants", sort: "title" }) as ParticipantItem[]
  ).filter((m) => m.memberOfId === p.id);
  const activities = activitiesOf(ctx, p.id);
  return {
    head: {
      title: p.name,
      description: markdownExcerpt(p.bio, 160),
      images: [p.imageId],
      jsonLd: [participantData(ctx, p), breadcrumbs(ctx, parent, p.name)],
    },
    body: (
      <article class="band detail detail-participant" data-odeon-detail="">
        <div class="wrap">
          <Back ctx={ctx} parent={parent} />
        </div>
        <div class="wrap detail-grid">
          <Figure ctx={ctx} id={p.imageId} name={p.name} />
          <div>
            <h1 class="display">{p.name}</h1>
            {tags.length ? <p class="meta">{tags.map((t) => t.name).join(" / ")}</p> : null}
            {group ? (
              <p class="meta">
                {groupHref ? (
                  <a href={groupHref}>{ctx.t(messages.detailMemberOf, { name: group.name })}</a>
                ) : (
                  ctx.t(messages.detailMemberOf, { name: group.name })
                )}
              </p>
            ) : null}
            {p.details?.length ? (
              <dl class="detail-facts">
                {p.details.map((d) => (
                  <>
                    <dt>{d.label}</dt>
                    <dd>{d.value}</dd>
                  </>
                ))}
              </dl>
            ) : null}
            {[ctx, ...otherEditions(ctx)].map((e) => (
              <Appearances
                ctx={e}
                items={sessionsOf(e, p.id)}
                // A title that is only the participant's name says nothing on their page; its label
                // and who else is on do.
                what={(s) => sessionWhat(e, s, p.name)}
                where={(s) => (s.placeId ? e.data.get("places", s.placeId)?.name : undefined)}
              />
            ))}
            <Markdown ctx={ctx} text={p.bio} />
            {activities.length ? (
              <section>
                <h2 class="small-heading">
                  {ctx.event.activityNamePlural ?? ctx.t(messages.detailActivities)}
                </h2>
                <ul class="links detail-activities">
                  {activities.map(({ activity, roles }) => {
                    const to = detailHref(ctx, "activities", activity);
                    return (
                      <li>
                        {to ? <a href={to}>{activity.title}</a> : activity.title}
                        {roles.length ? (
                          <span class="detail-role">{listText(ctx, roles)}</span>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ) : null}
            {members.length ? (
              <section>
                <h2 class="small-heading">{ctx.t(messages.detailMembers)}</h2>
                <ul class="links">
                  {members.map((m) => {
                    const to = detailHref(ctx, "participants", m);
                    return <li>{to ? <a href={to}>{m.name}</a> : m.name}</li>;
                  })}
                </ul>
              </section>
            ) : null}
            <Links ctx={ctx} links={p.links} />
          </div>
        </div>
      </article>
    ),
    after: promoBand(ctx, DETAIL_SLOT_KEY, "participant"),
  };
}

function Figure({ ctx, id, name }: { ctx: RenderContext; id?: string | undefined; name: string }) {
  return mediaImage(ctx, id) ? (
    <MediaImage
      ctx={ctx}
      id={id}
      class="detail-image"
      width={640}
      sizes="(min-width: 800px) 22rem, 100vw"
      priority
    />
  ) : (
    <div class="detail-ph" aria-hidden="true">
      {name.slice(0, 1)}
    </div>
  );
}

export function placePage(ctx: RenderContext, parent: SnapshotPage, p: PlaceItem): TemplateResult {
  const all = ctx.data.query({ source: "places", sort: "position" }) as PlaceItem[];
  const inside = all.filter((c) => c.parentId === p.id);
  const container = p.parentId ? ctx.data.get("places", p.parentId) : undefined;
  const containerHref = detailHref(ctx, "places", container);
  const plan = mediaUrl(ctx, mediaItem(ctx, p.floorPlanId));
  const map =
    p.latitude !== undefined && p.longitude !== undefined
      ? `https://www.openstreetmap.org/?mlat=${p.latitude}&mlon=${p.longitude}#map=17/${p.latitude}/${p.longitude}`
      : null;
  return {
    head: {
      title: p.name,
      description: markdownExcerpt(p.description, 160),
      images: [p.imageId],
      jsonLd: [placeData(ctx, p), breadcrumbs(ctx, parent, p.name)],
    },
    body: (
      <article class="band detail detail-place" data-odeon-detail="">
        <div class="wrap">
          <Back ctx={ctx} parent={parent} />
        </div>
        <div class="wrap detail-grid">
          <Figure ctx={ctx} id={p.imageId} name={p.name} />
          <div>
            <h1 class="display">{p.name}</h1>
            {container ? (
              <p class="meta">
                {containerHref ? <a href={containerHref}>{container.name}</a> : container.name}
              </p>
            ) : null}
            <Markdown ctx={ctx} text={p.description} />
            {map || plan ? (
              <ul class="links">
                {map ? (
                  <li>
                    <a href={map} rel="noopener">
                      {ctx.t(messages.detailMap)}
                    </a>
                  </li>
                ) : null}
                {plan ? (
                  <li>
                    <a href={plan}>{ctx.t(messages.detailFloorPlan)}</a>
                  </li>
                ) : null}
              </ul>
            ) : null}
            {[ctx, ...otherEditions(ctx)].map((e) => (
              <Appearances
                ctx={e}
                items={sessions(e).filter((s) => s.placeId === p.id)}
                what={(s) => sessionWhat(e, s)}
              />
            ))}
            {inside.length ? (
              <section>
                <h2 class="small-heading">{ctx.t(messages.detailInside, { name: p.name })}</h2>
                <ul class="links">
                  {inside.map((c) => {
                    const to = detailHref(ctx, "places", c);
                    return <li>{to ? <a href={to}>{c.name}</a> : c.name}</li>;
                  })}
                </ul>
              </section>
            ) : null}
            <Links ctx={ctx} links={p.links} />
          </div>
        </div>
      </article>
    ),
    after: promoBand(ctx, DETAIL_SLOT_KEY, "place"),
  };
}

/**
 * The sessions of an activity, each with when, where, its label, its status, what it is
 * presented with (the session's other activities, linked to their pages) and who else is on, its
 * own tags (a language version), its price, a minimum age of its own and its ticket button. In
 * another edition than the one the site shows, the heading is that edition's name.
 */
function ActivitySessions({
  ctx,
  activity,
  items,
  heading,
}: {
  ctx: RenderContext;
  activity: ActivityItem;
  items: SessionItem[];
  heading: string;
}) {
  if (items.length === 0) return null;
  // What a session's `tagIds` hold beside its own: its activities' and its participants'.
  const borrowed = (s: SessionItem) =>
    new Set([
      ...sessionActivities(ctx, s).flatMap((a) => a.tagIds ?? []),
      ...sessionParticipants(ctx, s).flatMap((p) => p.participant.tagIds ?? []),
    ]);
  return (
    <section
      class="activity-sessions"
      id={ctx.shown ? undefined : "sessions"}
      data-odeon-edition={ctx.shown ? ctx.event.editionId : undefined}
    >
      <h2 class="small-heading">{otherEditionName(ctx) ?? heading}</h2>
      <ul class="appearances activity-times">
        {items.map((s) => {
          const day = sessionDay(ctx.format, s);
          const place = s.placeId ? ctx.data.get("places", s.placeId) : undefined;
          const placeHref = detailHref(ctx, "places", place);
          const others = sessionActivities(ctx, s)
            .filter((a) => a.id !== activity.id)
            .map((a) => ({ name: a.title, href: detailHref(ctx, "activities", a) }));
          const people = sessionParticipants(ctx, s).map(({ participant }) => ({
            name: participant.name,
            href: detailHref(ctx, "participants", participant),
          }));
          const ownTags = (() => {
            const skip = borrowed(s);
            return (s.tagIds ?? []).flatMap((id) =>
              skip.has(id) ? [] : (ctx.data.get("tags", id)?.name ?? []),
            );
          })();
          const age = sessionMinimumAge(ctx, s);
          const price = priceText(ctx, s);
          const facts = [
            ...(s.doorsAt
              ? [ctx.t(datesMessages.doors, { time: ctx.format.time(s.doorsAt) })]
              : []),
            ...(price ? [price] : []),
            ...(age !== undefined && age !== activity.minimumAge
              ? [ctx.t(messages.sessionMinimumAge, { age })]
              : []),
          ];
          return (
            <li data-session-id={s.id} data-cancelled={s.cancelledAt ? true : undefined}>
              {day ? <time datetime={day}>{ctx.format.dateLabel(day)}</time> : null}
              {s.startsAt ? (
                <Time ctx={ctx} instant={s.startsAt} end={s.endsAt} format="range" />
              ) : (
                <span class="appearance-tba">{ctx.t(messages.scheduleTimeTba)}</span>
              )}
              <StatusBadge ctx={ctx} item={s} class="appearance-cancelled" ticketShown />
              {place ? (
                <span class="appearance-where">
                  {placeHref ? <a href={placeHref}>{place.name}</a> : place.name}
                </span>
              ) : null}
              {s.label ? <span class="appearance-what">{s.label}</span> : null}
              {others.length ? (
                <span class="appearance-with">
                  {ctx.t(messages.sessionPresentedWith)} <NameList ctx={ctx} items={others} />
                </span>
              ) : null}
              {people.length ? (
                <span class="appearance-with">
                  {ctx.t(messages.sessionWith)} <NameList ctx={ctx} items={people} />
                </span>
              ) : null}
              {ownTags.length ? <span class="appearance-tags">{ownTags.join(" / ")}</span> : null}
              {facts.length ? <span class="appearance-where">{facts.join(" · ")}</span> : null}
              <TicketButton ctx={ctx} item={s} class="appearance-buy" />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * An activity's page: its picture, its type's name, its title, its tags, its facts (length,
 * minimum age), its type's fields (`presentActivityFields`, credits one role a line), its
 * participants by role (the type's role labels; linked when they have a page), its description and
 * links, then its sessions under the type's `sessionsName` (else "On the schedule"), and its
 * sessions in every other edition the site holds, under that edition's name. Its promo follows.
 */
export function activityPage(
  ctx: RenderContext,
  parent: SnapshotPage,
  a: ActivityItem,
): TemplateResult {
  const type = a.activityTypeId ? ctx.data.get("activity-types", a.activityTypeId) : undefined;
  const tags = (a.tagIds ?? []).flatMap((id) => ctx.data.get("tags", id)?.name ?? []);
  const format = formatters(ctx);
  const ref = refResolver(ctx, collectionSchemas(ctx.data));
  const fields = presentActivityFields(type?.jsonSchema, a.data).flatMap((field) => {
    if (field.value.kind === "credits") {
      return field.value.credits.map((c) => ({
        label: c.role,
        value: listText(ctx, c.names) as Child,
      }));
    }
    const value = fieldValue(ctx, format, ref, field);
    return value === null ? [] : [{ label: field.label, value }];
  });
  // Participants by role: the type's roles in its order, then those with no role it knows.
  const labels = roleLabels(type);
  const byRole = new Map<string, { name: string; href: string | null }[]>();
  for (const entry of a.participants ?? []) {
    const p = ctx.data.get("participants", entry.participantId);
    if (!p) continue;
    const key = entry.role && labels.has(entry.role) ? entry.role : "";
    const list = byRole.get(key) ?? [];
    list.push({ name: p.name, href: detailHref(ctx, "participants", p) });
    byRole.set(key, list);
  }
  const roles = [...labels.keys(), ""].flatMap((key) => {
    const people = byRole.get(key);
    return people ? [{ label: key ? labels.get(key)! : ctx.t(messages.sessionWith), people }] : [];
  });
  const facts: { label: string; value: Child }[] = [
    ...(a.durationMinutes !== undefined
      ? [
          {
            label: ctx.t(messages.activityLength),
            value: ctx.t(messages.activityMinutes, { minutes: a.durationMinutes }),
          },
        ]
      : []),
    ...(a.minimumAge !== undefined
      ? [
          {
            label: ctx.t(messages.sessionAge),
            value: ctx.t(messages.sessionMinimumAge, { age: a.minimumAge }),
          },
        ]
      : []),
    ...fields,
    ...roles.map((r) => ({ label: r.label, value: <NameList ctx={ctx} items={r.people} /> })),
  ];
  const own = (e: RenderContext) =>
    e.data.query({
      source: "sessions",
      filter: { activityId: a.id },
      sort: "start",
    }) as SessionItem[];
  const here = own(ctx);
  const heading = type?.sessionsName || ctx.t(messages.detailSchedule);
  return {
    head: {
      title: a.title,
      description: markdownExcerpt(a.description, 160),
      images: [a.imageId],
      jsonLd: [...activityData(ctx, a, here), breadcrumbs(ctx, parent, a.title)],
    },
    body: (
      <article class="band detail detail-activity" data-odeon-detail="">
        <div class="wrap">
          <Back ctx={ctx} parent={parent} />
        </div>
        <div class="wrap detail-grid">
          <Figure ctx={ctx} id={a.imageId} name={a.title} />
          <div>
            {type || tags.length ? (
              <p class="meta detail-kind">{[type?.name, ...tags].filter(Boolean).join(" · ")}</p>
            ) : null}
            <h1 class="display">{a.title}</h1>
            {facts.length ? (
              <dl class="detail-facts">
                {facts.map((f) => (
                  <>
                    <dt>{f.label}</dt>
                    <dd>{f.value}</dd>
                  </>
                ))}
              </dl>
            ) : null}
            <Markdown ctx={ctx} text={a.description} />
            <Links ctx={ctx} links={a.links} />
            {[ctx, ...otherEditions(ctx)].map((e) => (
              <ActivitySessions
                ctx={e}
                activity={a}
                items={e === ctx ? here : own(e)}
                heading={heading}
              />
            ))}
          </div>
        </div>
      </article>
    ),
    after: promoBand(ctx, DETAIL_SLOT_KEY, "activity"),
  };
}

export function articlePage(
  ctx: RenderContext,
  parent: SnapshotPage,
  a: ArticleItem,
): TemplateResult {
  return {
    head: {
      title: a.title,
      fullTitle: a.seoTitle ? `${a.seoTitle} · ${ctx.site.title}` : undefined,
      description: a.seoDescription || markdownExcerpt(a.body, 160),
      images: [a.seoImageId, a.coverId],
      type: "article",
      jsonLd: [articleData(ctx, a), breadcrumbs(ctx, parent, a.title)],
    },
    body: (
      <article class="band detail detail-article" data-odeon-detail="">
        <div class="wrap">
          <Back ctx={ctx} parent={parent} />
          {a.publishedAt ? (
            <p class="meta">
              <Time ctx={ctx} instant={a.publishedAt} format="date" />
            </p>
          ) : null}
          <h1 class="display">{a.title}</h1>
          <MediaImage
            ctx={ctx}
            id={a.coverId}
            class="article-cover"
            width={1280}
            sizes="(min-width: 52rem) 52rem, 100vw"
            priority
          />
          <Markdown ctx={ctx} text={a.body} headingShift={1} image={{ width: 960 }} />
          <Links ctx={ctx} links={a.links} />
        </div>
      </article>
    ),
  };
}

/**
 * A custom item's field as its page shows it, or null when nothing of it can be shown: a media
 * item, or a list of them, as pictures; any other value as the block's cards show it.
 */
function itemFieldValue(
  ctx: RenderContext,
  format: Format,
  ref: RefResolver,
  field: CollectionField,
): Child | null {
  const v = field.value;
  const media = (v.kind === "list" ? v.items : [v]).flatMap((i) =>
    i.kind === "ref" && i.target === "media" && mediaImage(ctx, i.id) ? [i.id] : [],
  );
  if (!media.length) return fieldValue(ctx, format, ref, field);
  return (
    <span class="detail-pictures">
      {media.map((id) => (
        <MediaImage ctx={ctx} id={id} ratio={1} widths={[128, 256, 384]} width={256} sizes="8rem" />
      ))}
    </span>
  );
}

/**
 * The page of a custom collection's item: what `presentCollectionItem` gives with the
 * collection's schema. The picture, the title (the collection's name when the item has none), the
 * subtitle, the text as paragraphs, every field the page can show as a labelled list in the
 * schema's order, and the link out named by its host. No schema.org type fits an item whose shape
 * the organizer chose, so its structured data is the breadcrumbs alone.
 */
export function collectionItemPage(
  ctx: RenderContext,
  parent: SnapshotPage,
  collection: { name: string; jsonSchema: unknown },
  schemas: Map<string, unknown>,
  raw: CustomItem,
): TemplateResult {
  const item = presentCollectionItem(collection.jsonSchema, raw);
  const title = item.title || collection.name;
  const format = formatters(ctx);
  const ref = refResolver(ctx, schemas);
  const fields = item.fields.flatMap((field) => {
    const value = itemFieldValue(ctx, format, ref, field);
    return value === null ? [] : [{ label: field.label, value }];
  });
  return {
    head: {
      title,
      description: textExcerpt(item.text ?? item.subtitle, 160),
      images: [item.imageId],
      jsonLd: [breadcrumbs(ctx, parent, title)],
    },
    body: (
      <article class="band detail detail-collection" data-odeon-detail="">
        <div class="wrap">
          <Back ctx={ctx} parent={parent} />
        </div>
        <div class="wrap detail-grid">
          <Figure ctx={ctx} id={item.imageId} name={title} />
          <div>
            <h1 class="display">{title}</h1>
            {item.subtitle ? <p class="meta">{item.subtitle}</p> : null}
            {item.text ? <Paragraphs text={item.text} class="detail-text" /> : null}
            {fields.length ? (
              <dl class="detail-facts">
                {fields.map((f) => (
                  <>
                    <dt>{f.label}</dt>
                    <dd>{f.value}</dd>
                  </>
                ))}
              </dl>
            ) : null}
            {item.link ? (
              <ul class="links">
                <li>
                  <a href={item.link} rel="noopener">
                    {hostOf(item.link)}
                  </a>
                </li>
              </ul>
            ) : null}
          </div>
        </div>
      </article>
    ),
  };
}

/** The 404 page: the site's chrome around a way back to the home page. */
export function notFoundPage(ctx: RenderContext): TemplateResult {
  return {
    head: { title: ctx.t(messages.notFoundTitle), canonical: false, noindex: true },
    body: (
      <section class="band not-found">
        <div class="wrap">
          <p class="not-found-code" aria-hidden="true">
            404
          </p>
          <h1 class="display">{ctx.t(messages.notFoundTitle)}</h1>
          <p class="lede">{ctx.t(messages.notFoundBody)}</p>
          <ul class="links">
            <li>
              <a href={href(ctx, "/")}>{ctx.t(messages.notFoundHome)}</a>
            </li>
          </ul>
        </div>
      </section>
    ),
  };
}
