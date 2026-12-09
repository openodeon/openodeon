/**
 * `activities@1`: the activities of the block's data query, in the order the query gives them.
 *
 * - `grid`: cards with the square picture on top.
 * - `list`: rows with a thumbnail.
 *
 * Each shows its type's name, its title (a link to its page, opened in the block's quick view when
 * the runtime is there), its first participants and its length, its next session that is not over
 * or cancelled (day, time and place), and how many times it is on when more than once. The
 * sessions are the edition's that name it.
 *
 * Visitor filters (`filters.tsx`), each offered when it has two choices or more, in this order:
 * the activity types (`?type=`), one per tag kind of `filterByTagKinds` (`?tag.<kind>=`, named by
 * the entry's `label`, else the kind read as words), the festival days of their sessions (`?day=`,
 * months past `DAY_CHIPS_MAX` days, as the lineup) and their places (`?place=`), and a search box
 * over the titles the client runtime shows. Every activity is rendered, the ones the picks leave
 * out `hidden`, so the runtime filters in place and a page without it still filters through the
 * links.
 *
 * A block whose query keeps its first few (`limit`, as a home's preview) offers no filters and no
 * search; on a narrow screen its cards are one row that scrolls sideways. `link` is "See all" beside the heading (the link's label, else "See all").
 *
 * Without a heading, the list is named by what the event calls its activities
 * (`activityNamePlural`), else "Activities". A query that resolves to nothing renders nothing, the
 * heading included.
 */
import {
  activitiesBlock,
  DAY_CHIPS_MAX,
  isPreviewQuery,
  monthOf,
  msg,
  tagKindLabel,
  type ActivityItem,
  type PlaceItem,
  type SessionItem,
} from "@openodeon/schema";
import { resolveLink } from "../links.ts";
import { messages as shared } from "../messages.ts";
import { listText } from "../sessions.tsx";
import { sessionDay } from "../time.ts";
import type { RenderContext } from "../types.ts";
import { activitiesCss } from "./activities.css.ts";
import { defineBlockRenderer } from "./contract.ts";
import {
  BlockHeading,
  cx,
  detailHref,
  FilterEmpty,
  Filters,
  listFilters,
  mediaImage,
  MediaImage,
  queryItems,
  QuickView,
  tagOptions,
  type FilterOption,
  type FilterSpec,
} from "./helpers.tsx";

const messages = {
  search: msg("site.block.activities.search", "Search"),
  nextAt: msg("site.block.activities.nextAt", "Next: {day}, {time}"),
  nextOn: msg("site.block.activities.nextOn", "Next: {day}"),
  seeAll: msg("site.block.activities.seeAll", "See all"),
};

/** The most participants a card names. */
const NAMES_MAX = 3;

const initial = (title: string) => Array.from(title.trim())[0] ?? "";

/** The sessions of the edition that name each activity, by start. */
function sessionsByActivity(ctx: RenderContext): Map<string, SessionItem[]> {
  const out = new Map<string, SessionItem[]>();
  for (const s of ctx.data.query({ source: "sessions", sort: "start" }) as SessionItem[]) {
    for (const id of new Set(s.activityIds ?? [])) {
      const list = out.get(id);
      if (list) list.push(s);
      else out.set(id, [s]);
    }
  }
  return out;
}

/** The first session that is neither over nor cancelled nor postponed, with a day. */
function nextSession(
  ctx: RenderContext,
  sessions: readonly SessionItem[],
): SessionItem | undefined {
  const now = ctx.now.getTime();
  const today = ctx.format.festivalDay(now);
  return sessions.find((s) => {
    if (s.cancelledAt || s.postponedAt) return false;
    const end = s.endsAt ?? s.startsAt;
    if (end) return Date.parse(end) >= now;
    return s.day !== undefined && s.day >= today;
  });
}

/** "Next: Saturday 10 July, 20:30 · Main stage". */
function nextText(ctx: RenderContext, s: SessionItem): string {
  const day = sessionDay(ctx.format, s);
  if (!day) return "";
  const when = s.startsAt
    ? ctx.t(messages.nextAt, { day: ctx.format.dateLabel(day), time: ctx.format.time(s.startsAt) })
    : ctx.t(messages.nextOn, { day: ctx.format.dateLabel(day) });
  const place = s.placeId ? ctx.data.get("places", s.placeId)?.name : undefined;
  return place ? `${when} · ${place}` : when;
}

/** Who and how long: "Lena Aubry, Marc Oyen · 14 min". */
function whoText(ctx: RenderContext, a: ActivityItem): string {
  const names = [
    ...new Set(
      (a.participants ?? []).flatMap(
        (p) => ctx.data.get("participants", p.participantId)?.name ?? [],
      ),
    ),
  ].slice(0, NAMES_MAX);
  return [
    ...(names.length ? [listText(ctx, names)] : []),
    ...(a.durationMinutes !== undefined
      ? [ctx.t(shared.activityMinutes, { minutes: a.durationMinutes })]
      : []),
  ].join(" · ");
}

export default defineBlockRenderer({
  definition: activitiesBlock,
  css: activitiesCss,
  reads: ["sessions", "participants", "places", "tags", "activity-types"],
  render: ({ ctx, block, props, variant }) => {
    const items = queryItems(ctx, "activities", props.query, { sort: "position" });
    if (items.length === 0) return null;
    const byActivity = sessionsByActivity(ctx);
    const sessionsOf = (a: ActivityItem) => byActivity.get(a.id) ?? [];
    // A preview (a home's few) has no way through the list: the list is where "See all" leads.
    const preview = isPreviewQuery(props.query);
    const offers = (on: boolean | undefined) => on === true && !preview;

    // The visitor filters: what the block offers, what the request picked, what each item holds.
    const types = offers(props.filterByType)
      ? (ctx.data.list?.("activity-types") ?? [])
          .filter((t) => items.some((a) => a.activityTypeId === t.id))
          .sort((x, y) => x.position - y.position)
          .map((t) => ({ value: t.id, label: t.name }))
      : [];
    const placesOf = (a: ActivityItem) => [
      ...new Set(sessionsOf(a).flatMap((s) => (s.placeId ? [s.placeId] : []))),
    ];
    const places: FilterOption[] = offers(props.filterByPlace)
      ? (ctx.data.query({ source: "places", sort: "position" }) as PlaceItem[])
          .filter((p) => items.some((a) => placesOf(a).includes(p.id)))
          .map((p) => ({ value: p.id, label: p.name }))
      : [];
    const daysOf = (a: ActivityItem) => [
      ...new Set(sessionsOf(a).flatMap((s) => sessionDay(ctx.format, s) ?? [])),
    ];
    const allDays = offers(props.filterByDay) ? [...new Set(items.flatMap(daysOf))].sort() : [];
    // Past `DAY_CHIPS_MAX` days, a chip per month: `?day=` then holds a month.
    const byMonth = allDays.length > DAY_CHIPS_MAX;
    const days: FilterOption[] = byMonth
      ? [...new Set(allDays.map(monthOf))].map((m) => ({
          value: m,
          label: ctx.format.monthLabel(m),
        }))
      : allDays.map((d) => ({ value: d, label: ctx.format.dateLabel(d) }));
    const tagKinds = preview ? [] : (props.filterByTagKinds ?? []);
    const specs: FilterSpec<ActivityItem>[] = [
      {
        param: "type",
        name: ctx.t(shared.filterType),
        options: types,
        values: (a) => (a.activityTypeId ? [a.activityTypeId] : []),
      },
      ...tagKinds
        .filter((f, i) => tagKinds.findIndex((g) => g.tagKind === f.tagKind) === i)
        .map((f): FilterSpec<ActivityItem> => {
          const options = tagOptions(ctx, items, f.tagKind);
          const ids = new Set(options.map((o) => o.value));
          return {
            param: `tag.${f.tagKind}`,
            name: f.label || tagKindLabel(f.tagKind),
            options,
            values: (a) => a.tagIds?.filter((id) => ids.has(id)),
          };
        }),
      {
        param: "day",
        name: ctx.t(shared.filterDay),
        options: days,
        values: (a) => (byMonth ? [...new Set(daysOf(a).map(monthOf))] : daysOf(a)),
      },
      { param: "place", name: ctx.t(shared.filterPlace), options: places, values: placesOf },
    ];
    const list = listFilters(ctx, items, specs);
    const filtered = list.filters.length > 0 || offers(props.search);
    const attrs = (a: ActivityItem) => (filtered ? list.attrs(a, a.title) : {});
    const quick = items.some((a) => detailHref(ctx, "activities", a));
    const searchId = `activities-search-${block.id}`;
    const name = ctx.event.activityNamePlural ?? ctx.t(shared.detailActivities);
    const rows = variant === "list";
    const all = resolveLink(ctx, props.link);

    return (
      <section
        class={cx("band activities", `activities-${variant}`, preview && "activities-preview")}
        data-odeon-filtered={filtered ? "" : undefined}
      >
        <div class="wrap">
          {all ? (
            <div class="activities-head">
              <BlockHeading text={props.heading} />
              <a class="activities-all" href={all.href}>
                {props.link?.label || ctx.t(messages.seeAll)}
                <span aria-hidden="true"> →</span>
              </a>
            </div>
          ) : (
            <BlockHeading text={props.heading} />
          )}
          {filtered ? (
            <Filters
              ctx={ctx}
              list={list}
              search={
                offers(props.search) ? { id: searchId, label: ctx.t(messages.search) } : undefined
              }
            />
          ) : null}
          <ul class="activities-items" aria-label={props.heading ? undefined : name}>
            {items.map((a) => {
              const to = detailHref(ctx, "activities", a);
              const type = a.activityTypeId
                ? ctx.data.get("activity-types", a.activityTypeId)
                : undefined;
              const who = whoText(ctx, a);
              const sessions = sessionsOf(a);
              const next = nextSession(ctx, sessions);
              const nextLine = next ? nextText(ctx, next) : "";
              return (
                <li class="activities-item" data-card="" {...attrs(a)}>
                  {mediaImage(ctx, a.imageId) ? (
                    <MediaImage
                      ctx={ctx}
                      id={a.imageId}
                      class="activities-image"
                      // The title is beside it.
                      decorative
                      ratio={1}
                      {...(rows
                        ? { widths: [96, 192, 288], width: 96, sizes: "6rem" }
                        : {
                            widths: [240, 360, 480, 720],
                            width: 360,
                            sizes: "(min-width: 720px) 20vw, 100vw",
                          })}
                    />
                  ) : (
                    <span class="activities-ph" aria-hidden="true">
                      {initial(a.title)}
                    </span>
                  )}
                  <div class="activities-body">
                    {type ? <p class="activities-type">{type.name}</p> : null}
                    <p class="activities-title">
                      {to ? (
                        <a href={to} data-card-link="" data-odeon-quick="">
                          {a.title}
                        </a>
                      ) : (
                        a.title
                      )}
                    </p>
                    {who ? <p class="activities-who">{who}</p> : null}
                    {nextLine ? <p class="activities-next">{nextLine}</p> : null}
                    {sessions.length > 1 ? (
                      <p class="activities-times">
                        {ctx.t(shared.sessionTimes, { count: sessions.length })}
                      </p>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
          {filtered ? <FilterEmpty ctx={ctx} list={list} /> : null}
          {quick ? <QuickView ctx={ctx} /> : null}
        </div>
      </section>
    );
  },
});
