/**
 * `schedule@1` in the app (`ScheduleBlockView` and `ScheduleScreen`,
 * `apps/ios/Sources/BlockRegistry/Blocks/ScheduleBlock.swift`, with `ScheduleControls.swift` and
 * `ScheduleTimetable.swift`): sessions from the block's query.
 *
 * - `list`: grouped by festival day, by place, or not at all, in the order the query gives. Each
 *   group is a card of rows under its name and its number of sessions.
 * - `timetable`: one festival day at a time, picked in the row of days, as a grid of hours and
 *   places or as that day's list. Sessions without a time are listed under it. Without any
 *   session that has a day, the list shows instead.
 *
 * A screen whose only block is a schedule is the `screen`: the day picker and the tag filter stay
 * under the bar, and a list grouped by day over several days shows one day at a time.
 *
 * The tag filter (`filterByTagKind`, named `filterLabel`) is drawn as the app opens it, nothing
 * picked (`VisitorFilters`). What the person picked is in the screen's query: `day`, `view`
 * (`list`; the grid otherwise), `favorites` (`1`: only the favorites) and `season`. Each control
 * is a link to this screen with it set, and the screen is rendered again: the groups' counts and the timetable's rows follow the
 * pick. What is on now is marked for `ctx.now`, and by the frame's runtime after that
 * (`data-odeon-now` on the session's element).
 *
 * Promos of the `schedule` slot go through the list of groups, as on the website: before a
 * session's row of an ungrouped list, before a group's card of a grouped one. One day's list (the
 * timetable's, or a screen showing one day at a time) takes them as the apps do: before a timed
 * session, or before the sessions without a time under their heading, which a promo never parts.
 * One day's grid holds none, and asks for no row so the slot keeps its place in the screen's draw.
 */
import {
  DAY_CHIPS_MAX,
  msg,
  scheduleBlock,
  tagKindLabel,
  type SessionItem,
} from "@openodeon/schema";
import type { Child } from "hono/jsx";
import type { BlockPropsOf } from "../../blocks/contract.ts";
import type { AppBarItem, AppContext } from "../contract.ts";
import { defineAppBlock } from "../contract.ts";
import { appGroupPromo, appListParts } from "../promo.tsx";
import { sessionIsLabelOnly } from "../../sessions.tsx";
import { sessionMeta } from "../session-meta.ts";
import {
  Badge,
  Card,
  Chips,
  cx,
  FavoriteHeart,
  FilterEmpty,
  GroupHeading,
  Heading,
  Icon,
  pickedFilter,
  queryItems,
  selfHref,
  Svg,
  tagOptions,
  Time,
  VisitorFilters,
  type FilterOption,
  type VisitorFilter,
} from "../ui.tsx";
import { scheduleCss } from "./schedule.css.ts";
import {
  instant,
  isOn,
  isOver,
  scheduleTimes,
  sessionMinutes,
  statusLabel,
  type ScheduleTimes,
} from "./schedule-time.tsx";
import { FavoriteCount, TimetableGrid } from "./schedule-timetable.tsx";
import { Agenda, Calendar, CompactDayPicker, sessionsByDay } from "./schedule-dates.tsx";

const m = {
  days: msg("app.schedule.days", "Days"),
  today: msg("app.schedule.today", "Today"),
  live: msg("app.schedule.live", "On now"),
  noPlace: msg("app.schedule.noPlace", "Other places"),
  sessions: msg("app.schedule.sessions", "{count, plural, one {# session} other {# sessions}}"),
  timeTba: msg("app.schedule.timeTba", "Time to be announced"),
  timezone: msg("app.schedule.timezone", "Times in {timeZone}"),
  favoritesOnly: msg("app.schedule.favorites.only", "My favorites"),
  favoritesEmpty: msg("app.schedule.favorites.empty", "None of your favorites here"),
  favoritesHint: msg(
    "app.schedule.favorites.hint",
    "Tap the heart on a session to add it to your schedule.",
  ),
  favoritesShowAll: msg("app.schedule.favorites.showAll", "Show all sessions"),
  viewGrid: msg("app.schedule.view.grid", "Timetable view"),
  viewList: msg("app.schedule.view.list", "List view"),
  seasons: msg("app.schedule.seasons", "Seasons"),
  allSeasons: msg("app.schedule.allSeasons", "All seasons"),
} as const;

type Props = BlockPropsOf<typeof scheduleBlock>;

const favoriteKey = (s: SessionItem) => `session:${s.id}`;

/** A schedule's sessions as the screen's picks show them (`ScheduleData`). */
interface ScheduleData {
  /** Every session of the query. */
  all: SessionItem[];
  times: ScheduleTimes;
  /** The tag filter the block offers. */
  tagFilter: VisitorFilter;
  /** The event's seasons that hold a session, when picking one leaves something out. */
  seasonOptions: FilterOption[];
  season: string | undefined;
  /** The festival days the sessions are on, in order. */
  days: string[];
  /** The variant is `timetable` and at least one session has a day. */
  timetable: boolean;
  /** One day shows at a time: a timetable, or a screen's list grouped by day over several days. */
  scoped: boolean;
  isGrid: boolean;
  /** The day shown when `scoped`. */
  day: string;
  /** The sessions the favorites filter and the day leave, in the query's order. */
  shown: SessionItem[];
  /** Favorite sessions per day. */
  favoriteCounts: Map<string, number>;
  favoritesOnly: boolean;
}

function scheduleData(
  ctx: AppContext,
  props: Props,
  variant: string,
  fillsScreen: boolean,
): ScheduleData {
  const all = queryItems(ctx, "sessions", props.query, { sort: "start" });
  const times = scheduleTimes(ctx);
  const seasons = seasonFilter(ctx, times, all, props.filterBySeason);
  const pool = seasons.sessions;
  const days = [
    ...new Set(pool.map(times.dayOf).filter((d): d is string => d !== undefined)),
  ].sort();
  const timetable = variant === "timetable" && days.length > 0;
  const dated = variant === "agenda" || variant === "calendar";
  const scoped = timetable || (!dated && fillsScreen && props.groupBy === "day" && days.length > 1);
  const asked = ctx.query.get("day");
  const day =
    asked !== null && days.includes(asked)
      ? asked
      : (days.find((d) => d >= times.today) ?? days[0] ?? "");

  const favorites = ctx.favorites;
  const favoriteCounts = new Map<string, number>();
  for (const s of all) {
    const d = times.dayOf(s);
    if (d !== undefined && favorites.has(favoriteKey(s)))
      favoriteCounts.set(d, (favoriteCounts.get(d) ?? 0) + 1);
  }
  const favoritesOnly = ctx.query.get("favorites") === "1";

  let shown = pool;
  if (favoritesOnly) shown = shown.filter((s) => favorites.has(favoriteKey(s)));
  // A session without a day is on none of them: it shows under every day, after the others.
  if (scoped) shown = shown.filter((s) => (times.dayOf(s) ?? day) === day);

  return {
    all,
    times,
    seasonOptions: seasons.options,
    season: seasons.picked,
    tagFilter: {
      name: props.filterLabel || tagKindLabel(props.filterByTagKind ?? ""),
      options: tagOptions(ctx, pool, props.filterByTagKind),
    },
    days,
    timetable,
    scoped,
    isGrid: timetable && ctx.query.get("view") !== "list",
    day,
    shown,
    favoriteCounts,
    favoritesOnly,
  };
}

/**
 * `filterBySeason` (`ScheduleData.seasons`): the event's seasons that hold a session, in their
 * order, when picking one would leave something out; `season` in the screen's query picks one.
 */
function seasonFilter(
  ctx: AppContext,
  times: ScheduleTimes,
  sessions: SessionItem[],
  enabled: boolean | undefined,
): { options: FilterOption[]; picked: string | undefined; sessions: SessionItem[] } {
  const seasons = Object.entries(ctx.snapshot.event.seasons ?? {}).sort(
    ([a, x], [b, y]) => x.startsOn.localeCompare(y.startsOn) || a.localeCompare(b),
  );
  if (!enabled || seasons.length === 0) return { options: [], picked: undefined, sessions };
  const days = sessions.map(times.dayOf);
  const within =
    ([, s]: (typeof seasons)[number]) =>
    (day: string | undefined) =>
      day !== undefined && day >= s.startsOn && day <= s.endsOn;
  const held = seasons.filter((season) => days.some(within(season)));
  if (!(held.length > 1 || (held.length === 1 && !days.every(within(held[0]!))))) {
    return { options: [], picked: undefined, sessions };
  }
  const options = held.map(([id, s]) => ({
    value: id,
    label: s.name ?? `${s.startsOn} – ${s.endsOn}`,
  }));
  const picked = pickedFilter(ctx, "season", options);
  const season = held.find(([id]) => id === picked);
  return {
    options,
    picked,
    sessions: season ? sessions.filter((_, i) => within(season)(days[i])) : sessions,
  };
}

interface Group {
  key: string;
  label: string;
  sessions: SessionItem[];
}

/** Groups in the order of their first session (`ScheduleData.groups`). */
function groups(ctx: AppContext, data: ScheduleData, by: Props["groupBy"]): Group[] {
  if (by !== "day" && by !== "place") return [{ key: "", label: "", sessions: data.shown }];
  const out = new Map<string, Group>();
  for (const s of data.shown) {
    const key = by === "place" ? (s.placeId ?? "") : (data.times.dayOf(s) ?? "");
    let group = out.get(key);
    if (!group) {
      const label =
        by === "place"
          ? ((s.placeId ? ctx.data.get("places", s.placeId)?.name : undefined) ?? ctx.t(m.noPlace))
          : key && data.times.dayLabel(key);
      group = { key, label, sessions: [] };
      out.set(key, group);
    }
    group.sessions.push(s);
  }
  return [...out.values()];
}

/**
 * The place a row names (`SessionMeta.place`): not where `showPlace` is off, and not when the
 * session is named after it, ignoring case and accents.
 */
function placeOf(ctx: AppContext, s: SessionItem, showPlace: boolean): string | undefined {
  const name = showPlace && s.placeId ? ctx.data.get("places", s.placeId)?.name : undefined;
  if (!name) return undefined;
  const same = s.title.trim().localeCompare(name.trim(), ctx.locale, { sensitivity: "base" }) === 0;
  return same ? undefined : name;
}

/**
 * A session in a list (`SessionRow`): start over end, the category's colour, title, place and
 * length, "On now" while it is on, the favorite heart. Dimmed once it is over on the current
 * festival day; struck through, dimmed and labelled when it is cancelled, and labelled when it is
 * postponed, sold out or nearly (`statusLabel`).
 */
function SessionRow({
  ctx,
  data,
  session: s,
  showPlace,
}: {
  ctx: AppContext;
  data: ScheduleData;
  session: SessionItem;
  showPlace: boolean;
}) {
  const { times } = data;
  const now = ctx.now.getTime();
  const [start, end] = [instant(s.startsAt), instant(s.endsAt)];
  const over = isOver(s, now) && times.dayOf(s) === times.today;
  const color = s.categoryId ? ctx.data.get("categories", s.categoryId)?.color : undefined;
  const place = placeOf(ctx, s, showPlace);
  const length = times.length(sessionMinutes(s));
  const meta = sessionMeta(ctx, s, place, length);
  const status = statusLabel(ctx, s);
  return (
    <div
      class={cx(
        "oa-schedule-row",
        over && "oa-schedule-over",
        s.cancelledAt && "oa-schedule-cancelled",
        sessionIsLabelOnly(s) && "oa-schedule-label-only",
      )}
      data-session-id={s.id}
      data-cancelled={s.cancelledAt ? true : undefined}
      data-odeon-now={isOn(s, now) ? "" : undefined}
    >
      <div class="oa-schedule-row-time">
        {Number.isNaN(start) ? (
          <span class="oa-schedule-row-none">–</span>
        ) : (
          <>
            <Time ctx={ctx} instant={s.startsAt!} end={s.endsAt} class="oa-schedule-row-start">
              {times.time(start)}
            </Time>
            {Number.isNaN(end) ? null : <span class="oa-schedule-row-end">{times.time(end)}</span>}
          </>
        )}
      </div>
      <i class="oa-schedule-row-category" style={color ? `background:${color}` : undefined} />
      <div class="oa-schedule-row-texts">
        <p class="oa-schedule-row-title">{s.title}</p>
        {meta.length ? <p class="oa-schedule-row-meta">{meta.join(" · ")}</p> : null}
        <span class="oa-schedule-row-live">
          <Badge text={ctx.t(m.live)} filled />
        </span>
        {status ? (
          <span class="oa-schedule-row-cancelled">
            <Badge text={status.text} neutral={!status.selling} />
          </span>
        ) : null}
      </div>
      <span class="oa-schedule-row-space" />
      <FavoriteHeart ctx={ctx} item={favoriteKey(s)} />
    </div>
  );
}

function SessionCard({
  ctx,
  data,
  sessions,
  showPlace,
}: {
  ctx: AppContext;
  data: ScheduleData;
  sessions: SessionItem[];
  showPlace: boolean;
}) {
  return (
    <Card class="oa-schedule-card">
      {sessions.map((s, i) => (
        <>
          {i > 0 ? <i class="oa-schedule-divider" /> : null}
          <SessionRow ctx={ctx} data={data} session={s} showPlace={showPlace} />
        </>
      ))}
    </Card>
  );
}

/** Shows only the favorites (`FavoritesOnlyButton`). */
function FavoritesOnlyButton({ ctx, data }: { ctx: AppContext; data: ScheduleData }) {
  const on = data.favoritesOnly;
  return (
    <a
      class={cx("oa-schedule-control", on && "oa-schedule-control-on")}
      href={selfHref(ctx, { favorites: on ? undefined : "1" })}
      role="button"
      aria-label={ctx.t(m.favoritesOnly)}
      aria-pressed={on ? "true" : "false"}
    >
      <span>
        <Icon name="heart" filled={on} />
      </span>
    </a>
  );
}

/**
 * Switches a timetable between its grid and a list of the day (`ScheduleModeButton`). Shows the
 * one a tap leads to.
 */
function ScheduleModeButton({ ctx, data }: { ctx: AppContext; data: ScheduleData }) {
  const next = data.isGrid ? "list" : "grid";
  return (
    <a
      class="oa-schedule-control"
      href={selfHref(ctx, { view: next === "list" ? "list" : undefined })}
      role="button"
      aria-label={ctx.t(next === "grid" ? m.viewGrid : m.viewList)}
    >
      <span>
        {next === "grid" ? (
          // rectangle.split.3x1
          <Svg d="M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM9 5v14M15 5v14" />
        ) : (
          <Icon name="listBullet" />
        )}
      </span>
    </a>
  );
}

/**
 * The days of a schedule, side by side (`ScheduleDayPicker`): the weekday over the date ("Today"
 * on the current day), a line under the picked one, and the number of favorites on each day.
 */
function DayPicker({ ctx, data }: { ctx: AppContext; data: ScheduleData }) {
  const { times } = data;
  return (
    <nav class="oa-schedule-days" aria-label={ctx.t(m.days)}>
      {data.days.map((day) => {
        const count = data.favoriteCounts.get(day) ?? 0;
        return (
          <a
            href={selfHref(ctx, { day })}
            data-day={day}
            aria-label={times.dayLabel(day)}
            aria-current={day === data.day ? "true" : undefined}
          >
            <span class="oa-schedule-day">
              <span class="oa-schedule-day-weekday">{times.weekday(day)}</span>
              <span class="oa-schedule-day-date">
                {day === times.today ? ctx.t(m.today) : times.monthDay(day)}
              </span>
              <i />
            </span>
            {count > 0 ? <FavoriteCount count={count} small /> : null}
          </a>
        );
      })}
    </nav>
  );
}

/**
 * The day picker (or the day's name when there is one day), the season chips and the tag filter
 * (`ScheduleHeader`).
 * `controls`: the favorites filter and the timetable/list switch, where no bar holds them.
 */
function ScheduleHeader({
  ctx,
  data,
  controls,
}: {
  ctx: AppContext;
  data: ScheduleData;
  controls?: Child;
}) {
  return (
    <div class="oa-schedule-header">
      {data.scoped || controls ? (
        <div class="oa-schedule-header-row">
          {!data.scoped ? (
            <span class="oa-schedule-header-fill" />
          ) : data.days.length > DAY_CHIPS_MAX ? (
            <CompactDayPicker
              ctx={ctx}
              times={data.times}
              days={data.days}
              day={data.day}
              byDay={sessionsByDay(data.times, data.all)}
            />
          ) : data.days.length > 1 ? (
            <DayPicker ctx={ctx} data={data} />
          ) : (
            <GroupHeading class="oa-schedule-header-day" text={data.times.dayLabel(data.day)} />
          )}
          {controls ? <div class="oa-schedule-controls">{controls}</div> : null}
        </div>
      ) : null}
      <Chips
        ctx={ctx}
        param="season"
        label={ctx.t(m.seasons)}
        options={data.seasonOptions}
        picked={data.season}
        allLabel={ctx.t(m.allSeasons)}
        server
        one
      />
      <VisitorFilters filters={[data.tagFilter]} />
    </div>
  );
}

/**
 * One day's sessions: those with a time, and those without one or without a day at all, which
 * are listed under the day after the others.
 */
function dayParts(data: ScheduleData): { timed: SessionItem[]; untimed: SessionItem[] } {
  return {
    timed: data.shown.filter(
      (s) => data.times.dayOf(s) !== undefined && !Number.isNaN(instant(s.startsAt)),
    ),
    untimed: data.shown.filter((s) => Number.isNaN(instant(s.startsAt))),
  };
}

/** The sessions: the timetable, one day's list, or every group's list (`ScheduleBody`). */
function ScheduleBody({
  ctx,
  data,
  props,
  variant,
  blockId,
}: {
  ctx: AppContext;
  data: ScheduleData;
  props: Props;
  variant: string;
  /** The block's id, by which its promos were drawn. */
  blockId: string;
}) {
  const { times } = data;
  const card = (sessions: SessionItem[], showPlace: boolean) => (
    <SessionCard ctx={ctx} data={data} sessions={sessions} showPlace={showPlace} />
  );
  let content: Child;
  if (data.shown.length === 0) {
    content = data.favoritesOnly ? (
      <div class="oa-schedule-empty">
        <Icon name="heart" class="oa-schedule-empty-icon" />
        <p class="oa-schedule-empty-title">{ctx.t(m.favoritesEmpty)}</p>
        <p class="oa-schedule-empty-hint">{ctx.t(m.favoritesHint)}</p>
        <a class="oa-schedule-empty-all" href={selfHref(ctx, { favorites: undefined })}>
          {ctx.t(m.favoritesShowAll)}
        </a>
      </div>
    ) : (
      <FilterEmpty ctx={ctx} />
    );
  } else if (variant === "agenda") {
    content = <Agenda ctx={ctx} times={times} sessions={data.shown} tba={ctx.t(m.timeTba)} />;
  } else if (variant === "calendar") {
    content = <Calendar ctx={ctx} times={times} sessions={data.shown} />;
  } else if (data.scoped) {
    const { timed, untimed } = dayParts(data);
    const untimedList =
      untimed.length > 0 ? (
        <>
          <p class="oa-schedule-tba">{ctx.t(m.timeTba)}</p>
          {card(untimed, true)}
        </>
      ) : null;
    content = data.isGrid ? (
      <>
        {timed.length === 0 ? null : (
          <TimetableGrid
            ctx={ctx}
            times={times}
            sessions={[...timed].sort((a, b) => instant(a.startsAt) - instant(b.startsAt))}
            isToday={data.day === times.today}
            label={times.dayLabel(data.day)}
            noPlace={ctx.t(m.noPlace)}
          />
        )}
        {untimedList}
      </>
    ) : (
      // Each timed session is a unit, and those without a time are one (`null`).
      appListParts(ctx, blockId, "schedule", [...timed, ...(untimed.length > 0 ? [null] : [])]).map(
        (part) => {
          const rows = part.rows.filter((s) => s !== null);
          return (
            <>
              {part.promo}
              {rows.length > 0 ? card(rows, true) : null}
              {part.rows.includes(null) ? untimedList : null}
            </>
          );
        },
      )
    );
  } else {
    const list = groups(ctx, data, props.groupBy);
    const grouped = list.some((g) => g.label);
    content = (
      <div class="oa-schedule-groups">
        {list.map((g, index) => (
          <>
            {grouped ? appGroupPromo(ctx, blockId, "schedule", index) : null}
            <div class="oa-schedule-group" data-group={g.key}>
              {g.label ? (
                <div class="oa-schedule-group-head">
                  <GroupHeading text={g.label} />
                  <span>{ctx.t(m.sessions, { count: g.sessions.length })}</span>
                </div>
              ) : null}
              {(grouped
                ? [{ promo: null, rows: g.sessions }]
                : appListParts(ctx, blockId, "schedule", g.sessions)
              ).map((part) => (
                <>
                  {part.promo}
                  {card(part.rows, props.groupBy !== "place")}
                </>
              ))}
            </div>
          </>
        ))}
      </div>
    );
  }
  return (
    <div class="oa-schedule-body">
      {content}
      <p class="oa-schedule-zone">{ctx.t(m.timezone, { timeZone: times.zoneName })}</p>
    </div>
  );
}

export default defineAppBlock({
  definition: scheduleBlock,
  css: scheduleCss,
  reads: ["places", "categories", "tags"],
  promo: ({ ctx, props, variant, whole }) => {
    // The agenda and the calendar hold no promo: promos in them are not built.
    if (variant === "agenda" || variant === "calendar") return { slot: "schedule", rows: 0 };
    const data = scheduleData(ctx, props, variant, whole);
    if (data.scoped) {
      const { timed, untimed } = dayParts(data);
      if (data.isGrid || data.shown.length === 0) return { slot: "schedule", rows: 0 };
      return untimed.length > 1
        ? { slot: "schedule", groups: [...timed.map(() => 1), untimed.length] }
        : { slot: "schedule", rows: timed.length + untimed.length };
    }
    const list = groups(ctx, data, props.groupBy);
    return list.some((g) => g.label)
      ? { slot: "schedule", groups: list.map((g) => g.sessions.length) }
      : { slot: "schedule", rows: data.shown.length };
  },
  render: ({ ctx, block, props, variant }) => {
    const data = scheduleData(ctx, props, variant, false);
    if (data.all.length === 0) return null;
    return (
      <section class="oa-schedule">
        <Heading text={props.heading} />
        <ScheduleHeader
          ctx={ctx}
          data={data}
          controls={
            data.timetable ? (
              <>
                <FavoritesOnlyButton ctx={ctx} data={data} />
                <ScheduleModeButton ctx={ctx} data={data} />
              </>
            ) : null
          }
        />
        <ScheduleBody ctx={ctx} data={data} props={props} variant={variant} blockId={block.id} />
      </section>
    );
  },
  // The app has the favorites filter and the timetable/list switch in its navigation bar, which
  // is the frame's: `bar` names them and the frame draws them.
  screen: ({ ctx, block, props, variant }) => {
    const data = scheduleData(ctx, props, variant, true);
    if (data.all.length === 0) return null;
    return (
      <section class="oa-schedule-screen">
        <div class="oa-schedule-pinned">
          <ScheduleHeader ctx={ctx} data={data} />
        </div>
        <div class="oa-schedule oa-schedule-whole">
          <Heading text={props.heading} />
          <ScheduleBody ctx={ctx} data={data} props={props} variant={variant} blockId={block.id} />
        </div>
      </section>
    );
  },
  bar: ({ ctx, props, variant }) => {
    const data = scheduleData(ctx, props, variant, true);
    if (data.all.length === 0) return [];
    const query = (params: Record<string, string | undefined>) =>
      selfHref(ctx, params).split("?")[1] ?? "";
    const items: AppBarItem[] = [
      {
        id: "favorites",
        icon: "heart",
        label: ctx.t(m.favoritesOnly),
        query: query({ favorites: data.favoritesOnly ? undefined : "1" }),
        on: data.favoritesOnly,
      },
    ];
    if (data.timetable) {
      // The one a tap leads to, as the app's button shows.
      const next = data.isGrid ? "list" : "grid";
      items.push({
        id: "view",
        icon: next,
        label: ctx.t(next === "grid" ? m.viewGrid : m.viewList),
        query: query({ view: next === "list" ? "list" : undefined }),
      });
    }
    return items;
  },
});
