/**
 * `activities@1` in the app (`ActivitiesBlockView`, `ActivitiesBlock.swift`): the activities of
 * the block's query, in its order, each with its type, when it is on and how many times.
 *
 * A block whose query keeps its first few (`limit`, `isPreviewQuery`) is a preview, as a home
 * shows one, without filters: `grid` is one row of cards that scrolls sideways, `list` a few rows.
 * The whole list (no `limit`) has the search box and the filters the block offers (type, each tag
 * kind of `filterByTagKinds`, day, place), each when it has two options or more, drawn as the app
 * opens them, nothing picked (`VisitorFilters`); its activities go under a heading per type when
 * they hold two types or more. `grid` draws them two to a row, `list` as rows in one card.
 *
 * The line of when (`whenLine`): the next session not over, as "Fri 9 · 18:00 · Main stage", or
 * "Now · Main stage" while it is on; once none is left (an edition that is over), the one day it
 * was on with its time and place, or its first and last days ("Sat 16 – Sat 23"). `link` is
 * "See all" beside the heading. An activity opens its screen in the app: here it is drawn and
 * leads nowhere. The block holds no promo slot.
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
import { sessionDay } from "../../time.ts";
import type { AppContext } from "../contract.ts";
import { defineAppBlock } from "../contract.ts";
import { alpha, SUBTLE_FILL } from "../css.ts";
import { appMessages } from "../messages.ts";
import {
  Card,
  cx,
  FavoriteHeart,
  GroupHeading,
  Icon,
  initials,
  MediaFill,
  queryItems,
  resolveAppLink,
  shortDays,
  sp,
  tagOptions,
  text,
  VisitorFilters,
  type FilterOption,
  type VisitorFilter,
} from "../ui.tsx";

export const messages = {
  seeAll: msg("app.activities.seeAll", "See all"),
  search: msg("app.activities.search", "Search by title"),
  other: msg("app.activities.other", "Other"),
  now: msg("app.activities.now", "Now"),
  days: msg("app.activities.days", "{first} – {last}"),
  plural: msg("app.activity.plural", "Activities"),
};

/** The sessions of the edition that name each activity, by start. */
function sessionsByActivity(ctx: AppContext): Map<string, SessionItem[]> {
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

const ms = (instant: string | undefined) => (instant ? Date.parse(instant) : Number.NaN);

/**
 * When an activity is on, from its sessions by start: the next one neither over, cancelled nor
 * postponed ("Fri 9 · 18:00 · Main stage", "Now · Main stage" while it runs), else the one day it
 * was on, else its first and last days. Empty when none of its sessions has a day.
 */
export function whenLine(
  ctx: AppContext,
  sessions: readonly SessionItem[],
  shortDay: (day: string) => string,
): string {
  const now = ctx.now.getTime();
  const today = ctx.format.festivalDay(now);
  const place = (s: SessionItem) =>
    s.placeId ? ctx.data.get("places", s.placeId)?.name : undefined;
  const at = (s: SessionItem) => {
    const day = sessionDay(ctx.format, s);
    return [
      day ? shortDay(day) : undefined,
      s.startsAt ? ctx.format.time(s.startsAt) : undefined,
      place(s),
    ]
      .filter(Boolean)
      .join(" · ");
  };
  const next = sessions.find((s) => {
    if (s.cancelledAt || s.postponedAt) return false;
    const end = ms(s.endsAt ?? s.startsAt);
    if (!Number.isNaN(end)) return end >= now;
    return s.day !== undefined && s.day >= today;
  });
  if (next) {
    const start = ms(next.startsAt);
    if (!Number.isNaN(start) && start <= now) {
      return [ctx.t(messages.now), place(next)].filter(Boolean).join(" · ");
    }
    return at(next);
  }
  const dated = sessions.filter((s) => sessionDay(ctx.format, s) !== undefined);
  const days = [...new Set(dated.map((s) => sessionDay(ctx.format, s)!))].sort();
  if (days.length === 0) return "";
  if (days.length === 1) return at(dated.at(-1)!);
  return ctx.t(messages.days, { first: shortDay(days[0]!), last: shortDay(days.at(-1)!) });
}

interface Entry {
  item: ActivityItem;
  type: string | undefined;
  when: string;
  times: number;
  days: string[];
  places: string[];
}

function ActivityCard({
  ctx,
  entry,
  showType = true,
}: {
  ctx: AppContext;
  entry: Entry;
  showType?: boolean;
}) {
  const a = entry.item;
  return (
    <li class="oa-acts-card">
      <span class="oa-acts-picture">
        <MediaFill ctx={ctx} id={a.imageId} seed={a.id} class="oa-acts-image" sizes="264px">
          <span class="oa-acts-initials">{initials(a.title)}</span>
        </MediaFill>
        <span class="oa-acts-heart">
          <FavoriteHeart ctx={ctx} item={`activity:${a.id}`} onImage />
        </span>
      </span>
      <span class="oa-acts-texts">
        {showType && entry.type ? <span class="oa-acts-type">{entry.type}</span> : null}
        <span class="oa-acts-title">{a.title}</span>
        {entry.when ? <span class="oa-acts-when">{entry.when}</span> : null}
        {entry.times > 1 ? (
          <span class="oa-acts-times">
            {ctx.t(appMessages.sessionTimes, { count: entry.times })}
          </span>
        ) : null}
      </span>
    </li>
  );
}

function ActivityRow({
  ctx,
  entry,
  showType,
}: {
  ctx: AppContext;
  entry: Entry;
  showType: boolean;
}) {
  const a = entry.item;
  const line = [
    entry.when,
    entry.times > 1 ? ctx.t(appMessages.sessionTimes, { count: entry.times }) : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <li class="oa-acts-row">
      <MediaFill ctx={ctx} id={a.imageId} seed={a.id} class="oa-acts-thumb" sizes="56px">
        <span class="oa-acts-thumb-initials">{initials(a.title)}</span>
      </MediaFill>
      <span class="oa-acts-texts">
        {showType && entry.type ? <span class="oa-acts-type">{entry.type}</span> : null}
        <span class="oa-acts-row-title">{a.title}</span>
        {line ? <span class="oa-acts-when">{line}</span> : null}
      </span>
      <FavoriteHeart ctx={ctx} item={`activity:${a.id}`} />
    </li>
  );
}

const css = `
.oa-acts{display:flex;flex-direction:column;gap:${sp(12)}}
.oa-acts-head{display:flex;align-items:center;gap:12px;padding-inline:var(--inset)}
.oa-acts-head>.oa-heading{flex:1;min-inline-size:0;padding-inline:0}
.oa-acts-all{display:flex;align-items:center;gap:2px;min-block-size:44px;margin-inline-end:-6px;padding-inline:6px;white-space:nowrap;${text("subheadline", "semibold")};color:var(--primary-text)}
.oa-acts-all>.oa-icon{font-size:17px;stroke-width:2.2}
.oa-acts-head:not(:has(.oa-heading)){justify-content:flex-end}
.oa-acts-search{display:flex;align-items:center;gap:10px;min-block-size:44px;margin-inline:var(--inset);padding-inline:12px;border-radius:var(--radius-small);background:${SUBTLE_FILL}}
.oa-acts-search>svg{font-size:19px;color:var(--muted)}
.oa-acts-search>input{flex:1;min-inline-size:0;margin:0;padding:0;border:0;outline:0;border-radius:0;background:none;-webkit-appearance:none;appearance:none;font-family:inherit;${text("body")};color:var(--text)}
.oa-acts-search>input::placeholder{color:${alpha("var(--text)", 26)};opacity:1}
.oa-acts-search>input::-webkit-search-decoration,.oa-acts-search>input::-webkit-search-cancel-button{-webkit-appearance:none;display:none}
.oa-acts-carousel{display:flex;gap:12px;overflow-x:auto;padding-inline:var(--inset);scroll-padding-inline:var(--inset);scroll-snap-type:x mandatory;scrollbar-width:none}
.oa-acts-carousel::-webkit-scrollbar{display:none}
.oa-acts-carousel>.oa-acts-card{flex:none;inline-size:min(264px,80%);scroll-snap-align:start}
.oa-acts-groups{display:flex;flex-direction:column;gap:${sp(18)}}
.oa-acts-group{display:flex;flex-direction:column;gap:8px}
.oa-acts-group>.oa-group-heading{padding-inline:calc(var(--inset) + 4px)}
.oa-acts-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px 12px;align-items:start;padding-inline:var(--inset)}
.oa-acts-card{display:flex;flex-direction:column;gap:8px;min-inline-size:0}
.oa-acts-picture{position:relative;display:block}
.oa-acts-image{aspect-ratio:4/3;border-radius:var(--radius)}
.oa-acts-initials,.oa-acts-thumb-initials{position:absolute;inset:0;display:grid;place-items:center;color:rgb(255 255 255/.95)}
.oa-acts-initials{font-family:var(--font-initials);font-size:32px;font-weight:700}
.oa-acts-thumb-initials{${text("headline", "bold")}}
.oa-acts-heart{position:absolute;inset-block-start:2px;inset-inline-end:2px}
.oa-acts-texts{display:flex;flex-direction:column;gap:2px;min-inline-size:0}
.oa-acts-card>.oa-acts-texts{padding-inline:2px}
/* A card's lines are as tall as SwiftUI sets them: the font's own height, 1.1934 of its size. */
.oa-acts-card .oa-acts-title{margin-block:-.86px}
.oa-acts-card .oa-acts-when{margin-block:-1.05px}
.oa-acts-card :is(.oa-acts-type,.oa-acts-times){margin-block:-1.24px}
.oa-acts-type{${text("footnote", "semibold")};color:var(--accent-text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.oa-acts-title{${text("headline")};color:var(--text);display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.oa-acts-when{${text("subheadline")};color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.oa-acts-times{${text("footnote")};color:var(--muted)}
.oa-acts-rows{margin-inline:var(--inset)}
.oa-acts-row{position:relative;display:flex;align-items:center;gap:14px;padding-block:10px;padding-inline:14px 4px}
.oa-acts-row:not([hidden])~.oa-acts-row:not([hidden])::before{content:"";position:absolute;inset-block-start:-.5px;inset-inline:84px 0;block-size:1px;background:${alpha("var(--border)", 80)}}
.oa-acts-thumb{inline-size:56px;block-size:56px;flex:none;border-radius:var(--radius-small)}
.oa-acts-row>.oa-acts-texts{flex:1;margin-inline-end:-6px}
.oa-acts-row-title{${text("body", "semibold")};color:var(--text);display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.oa-acts-title,.oa-acts-row-title,.oa-acts-when,.oa-acts-type{unicode-bidi:plaintext;text-align:match-parent}
`;

export default defineAppBlock({
  definition: activitiesBlock,
  css,
  reads: ["sessions", "places", "tags", "activity-types"],
  render: ({ ctx, props, variant }) => {
    const items = queryItems(ctx, "activities", props.query, { sort: "position" });
    if (items.length === 0) return null;
    const preview = isPreviewQuery(props.query);
    const shortDay = shortDays(ctx);
    const byActivity = sessionsByActivity(ctx);
    const typeOf = (a: ActivityItem) =>
      a.activityTypeId ? ctx.data.get("activity-types", a.activityTypeId) : undefined;
    const entries: Entry[] = items.map((a) => {
      const sessions = byActivity.get(a.id) ?? [];
      return {
        item: a,
        type: typeOf(a)?.name || undefined,
        when: whenLine(ctx, sessions, shortDay),
        times: sessions.length,
        days: [...new Set(sessions.flatMap((s) => sessionDay(ctx.format, s) ?? []))].sort(),
        places: [...new Set(sessions.flatMap((s) => (s.placeId ? [s.placeId] : [])))],
      };
    });
    const link = resolveAppLink(ctx, props.link);
    const name = ctx.event.activityNamePlural || ctx.t(messages.plural);
    const head =
      props.heading || link ? (
        <div class="oa-acts-head">
          {props.heading ? <h2 class="oa-heading">{props.heading}</h2> : null}
          {link ? (
            <a class="oa-acts-all" href={link.href}>
              <span>{props.link?.label || ctx.t(messages.seeAll)}</span>
              <Icon name="chevronForward" />
            </a>
          ) : null}
        </div>
      ) : null;

    if (preview) {
      return (
        <section class="oa-acts" aria-label={props.heading ? undefined : name}>
          {head}
          {variant === "list" ? (
            <Card class="oa-acts-rows">
              <ul>
                {entries.map((e) => (
                  <ActivityRow ctx={ctx} entry={e} showType />
                ))}
              </ul>
            </Card>
          ) : (
            <ul class="oa-acts-carousel">
              {entries.map((e) => (
                <ActivityCard ctx={ctx} entry={e} />
              ))}
            </ul>
          )}
        </section>
      );
    }

    // The filters the block offers, in their order, as the app opens them: nothing picked.
    const types: FilterOption[] = props.filterByType
      ? (ctx.data.list?.("activity-types") ?? [])
          .filter((t) => items.some((a) => a.activityTypeId === t.id))
          .sort((x, y) => x.position - y.position)
          .map((t) => ({ value: t.id, label: t.name }))
      : [];
    const kinds = new Set<string>();
    const tagFilters: VisitorFilter[] = (props.filterByTagKinds ?? []).flatMap((f) => {
      if (kinds.has(f.tagKind)) return [];
      kinds.add(f.tagKind);
      return [
        { name: f.label || tagKindLabel(f.tagKind), options: tagOptions(ctx, items, f.tagKind) },
      ];
    });
    const allDays = props.filterByDay ? [...new Set(entries.flatMap((e) => e.days))].sort() : [];
    // Past `DAY_CHIPS_MAX` days, an option per month.
    const days: FilterOption[] =
      allDays.length > DAY_CHIPS_MAX
        ? [...new Set(allDays.map(monthOf))].map((m) => ({
            value: m,
            label: ctx.format.monthLabel(m),
          }))
        : allDays.map((d) => ({ value: d, label: shortDay(d) }));
    const places: FilterOption[] = props.filterByPlace
      ? (ctx.data.query({ source: "places", sort: "position" }) as PlaceItem[])
          .filter((p) => entries.some((e) => e.places.includes(p.id)))
          .map((p) => ({ value: p.id, label: p.name }))
      : [];
    const filters: VisitorFilter[] = [
      { name: ctx.t(appMessages.filterType), options: types },
      ...tagFilters,
      { name: ctx.t(appMessages.filterDay), options: days },
      { name: ctx.t(appMessages.filterPlace), options: places },
    ];

    // A heading per type when two types or more are on the list.
    const typeIds = [...new Set(items.flatMap((a) => (typeOf(a) ? [a.activityTypeId!] : [])))];
    const grouped = typeIds.length > 1;
    const groups: { key: string; label: string; entries: Entry[] }[] = grouped
      ? [
          ...(ctx.data.list?.("activity-types") ?? [])
            .filter((t) => typeIds.includes(t.id))
            .sort((x, y) => x.position - y.position)
            .map((t) => ({
              key: t.id,
              label: t.namePlural || t.name,
              entries: entries.filter((e) => e.item.activityTypeId === t.id),
            })),
          {
            key: "",
            label: ctx.t(messages.other),
            entries: entries.filter((e) => !typeIds.includes(e.item.activityTypeId ?? "")),
          },
        ].filter((g) => g.entries.length > 0)
      : [{ key: "", label: "", entries }];

    return (
      <section class="oa-acts" aria-label={props.heading ? undefined : name}>
        {head}
        {props.search ? (
          <label class="oa-acts-search" role="search">
            <Icon name="magnifyingglass" />
            <input
              type="search"
              placeholder={ctx.t(messages.search)}
              aria-label={ctx.t(messages.search)}
              autocomplete="off"
              autocapitalize="off"
              spellcheck={false}
            />
          </label>
        ) : null}
        <VisitorFilters filters={filters} />
        <div class="oa-acts-groups">
          {groups.map((g) => (
            <div class="oa-acts-group">
              {g.label ? <GroupHeading text={g.label} /> : null}
              {variant === "list" ? (
                <Card class="oa-acts-rows">
                  <ul>
                    {g.entries.map((e) => (
                      <ActivityRow ctx={ctx} entry={e} showType={!grouped} />
                    ))}
                  </ul>
                </Card>
              ) : (
                <ul class={cx("oa-acts-grid")}>
                  {g.entries.map((e) => (
                    <ActivityCard ctx={ctx} entry={e} showType={!grouped} />
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      </section>
    );
  },
});
