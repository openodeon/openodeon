/**
 * `schedule@1`: sessions from the block's data query. A query that resolves to nothing renders
 * nothing, the heading included. Times are venue time.
 *
 * A day is always a festival day (`sessionDay`): it starts at the event's `dayStartsAt`,
 * so a set at 01:00 belongs to the evening before, in the list as on the timetable.
 *
 * `list`: `groupBy: "day"` puts the sessions under a heading per festival day, and those without
 * any day last under "Time to be announced". `groupBy: "place"` puts them under a heading per
 * place. Groups keep the order of the resolved items. A session without a time says so where its
 * time would be. A row has a small ticket button, or "Sold out" in its place (`TicketButton`).
 *
 * Everywhere, a session is labelled cancelled, postponed, sold out or few tickets left
 * (`sessionStatus`), and its title leads where the session does (`sessionHref`): its first
 * activity's page, else its headliner's, else nowhere. A row of the list, the agenda and the
 * timetable's untimed sessions says under the title what the title leaves out ("with …") and how
 * many times its first activity is on (`sessionLine`); a slot of the timetable has no room for it.
 *
 * `timetable`: one festival day at a time, an hour ruler over one lane per place, each session
 * drawn from its start for its length. `?day=` picks the day through links that work
 * without a script; without it the day is today's, else the next one, else the first. Up to
 * `DAY_CHIPS_MAX` days, a link per day; past that, the previous and next day and a menu of the
 * days by month (`DayNav`). Sessions of the day without a time are listed under the lanes, and
 * sessions without a day are left out (when no session has a day, the block shows the list).
 * `groupBy` does not apply. The whole day scrolls sideways as one, lane names staying in view.
 * Lanes and the ruler follow the schema's `timetableLanes` and `timetableAxis`: the lane with the
 * earliest session still to end is at the top. The timetable opens at its start, the day's first
 * session; on today the runtime brings the now line into view when it is on the ruler.
 *
 * `agenda` and `calendar` (`schedule-dates.tsx`): by month and day a page at a time, or a month
 * grid with the picked day's sessions under it. They filter by tag on the server.
 *
 * `filterBySeason` adds chips for the event's seasons (`?season=`), on every layout: the server
 * leaves out what the pick does.
 *
 * `filterByTagKind` adds a visitor filter (`filters.tsx`) of the tags of that kind the sessions
 * hold, named by `filterLabel` (else the kind read as words): options that are links to this page
 * with `?tag=`. Every session is rendered, the ones the picks leave out `hidden`, so the client
 * runtime filters in place; a timetable counts the day it shows. The runtime also marks what is on now and draws the
 * timetable's now line, from the times in the markup, so a cached page is never wrong about it.
 *
 * Promos of the `schedule` slot go through the list, where the core places them: before a session
 * of an ungrouped list, before a day or a place of a grouped one. The timetable, the agenda and the
 * calendar hold none: promos inside them are not built. A schedule drawn as the list because
 * no session has a day holds the list's. While a pick leaves a session out, only the promo above
 * the list stays.
 */
import {
  AGENDA_PAGE_SIZE,
  DAY_CHIPS_MAX,
  monthOf,
  scheduleBlock,
  tagKindLabel,
  timetableAxis,
  timetableDrawnMinutes,
  timetableLanes,
  timetableRows,
  type PlaceItem,
  type SessionItem,
} from "@openodeon/schema";
import { messages } from "../messages.ts";
import { isDate, pagesOf, sessionDays, tagIds } from "../page-query.ts";
import { groupPromo, listParts } from "../promo-view.tsx";
import {
  sessionHref,
  sessionIsLabelOnly,
  sessionLine,
  sessionStatus,
  StatusBadge,
  TicketButton,
} from "../sessions.tsx";
import { sessionDay } from "../time.ts";
import type { RenderContext } from "../types.ts";
import { defineBlockRenderer } from "./contract.ts";
import {
  BlockHeading,
  cx,
  detailHref,
  FilterEmpty,
  listFilters,
  queryItems,
  selfHref,
  tagOptions,
  Time,
  type FilterSpec,
  type ListFilters,
} from "./helpers.tsx";
import { scheduleCss } from "./schedule.css.ts";
import {
  Agenda,
  Calendar,
  datesMessages,
  DayNav,
  headingLevels,
  ScheduleFilters,
  seasonFilter,
  serverTagFilter,
  type SeasonFilter,
} from "./schedule-dates.tsx";

/** The block's tag filter over `items`: the tags of `kind` they hold. */
function tagSpec(
  ctx: RenderContext,
  items: SessionItem[],
  kind: string | undefined,
  label: string | undefined,
): FilterSpec<SessionItem> {
  const options = tagOptions(ctx, items, kind);
  const ids = new Set(options.map((o) => o.value));
  return {
    param: "tag",
    name: label || tagKindLabel(kind ?? ""),
    options,
    values: (item) => item.tagIds?.filter((id) => ids.has(id)),
  };
}

/** What a session's element carries for the filter: nothing when the block offers none. */
const itemAttrs = (list: ListFilters<SessionItem>, item: SessionItem) =>
  list.filters.length ? list.attrs(item, item.title) : {};

interface Group {
  key: string;
  label: string;
  items: SessionItem[];
}

const placeName = (ctx: RenderContext, id: string | undefined) =>
  id ? ctx.data.get("places", id)?.name : undefined;

function groups(
  ctx: RenderContext,
  items: SessionItem[],
  by: "day" | "place" | undefined,
): Group[] {
  if (!by) return [{ key: "", label: "", items }];
  const out = new Map<string, Group>();
  for (const item of items) {
    const key = by === "day" ? (sessionDay(ctx.format, item) ?? "") : (item.placeId ?? "");
    let group = out.get(key);
    if (!group) {
      const label =
        by === "day"
          ? key
            ? ctx.format.dateLabel(key)
            : ctx.t(messages.scheduleTimeTba)
          : (placeName(ctx, item.placeId) ?? ctx.t(messages.scheduleNoPlace));
      group = { key, label, items: [] };
      out.set(key, group);
    }
    group.items.push(item);
  }
  return [...out.values()];
}

function SessionRow({
  ctx,
  item,
  showPlace,
  showTba,
  filter,
}: {
  ctx: RenderContext;
  item: SessionItem;
  showPlace: boolean;
  /** False under the "Time to be announced" heading, which already says it. */
  showTba: boolean;
  filter: ListFilters<SessionItem>;
}) {
  const line = sessionLine(ctx, item, showPlace ? placeName(ctx, item.placeId) : undefined);
  const to = sessionHref(ctx, item);
  return (
    <li
      class="session"
      data-session-id={item.id}
      data-cancelled={item.cancelledAt ? true : undefined}
      data-label-only={sessionIsLabelOnly(item) ? true : undefined}
      {...itemAttrs(filter, item)}
    >
      {item.startsAt ? (
        <Time ctx={ctx} instant={item.startsAt} end={item.endsAt} format="range" />
      ) : showTba ? (
        <span class="session-tba">{ctx.t(messages.scheduleTimeTba)}</span>
      ) : null}
      <span class="session-title">{to ? <a href={to}>{item.title}</a> : item.title}</span>
      <StatusBadge ctx={ctx} item={item} class="session-cancelled" ticketShown />
      {line.length ? <p class="session-place">{line.join(" · ")}</p> : null}
      <TicketButton ctx={ctx} item={item} class="session-buy" />
    </li>
  );
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** How long a session with a start is drawn, in minutes (`timetableDrawnMinutes`). */
const drawnMinutes = (item: SessionItem) =>
  timetableDrawnMinutes({ startsAt: item.startsAt!, endsAt: item.endsAt });

/**
 * A lane's sessions stacked into rows so none overlap as drawn: each takes the first row that is
 * free at its start (the schema's `timetableRows`).
 */
function laneRows(items: SessionItem[]): {
  rows: number;
  placed: { item: SessionItem; row: number }[];
} {
  const rows = timetableRows(
    items.map((item) => ({ startsAt: item.startsAt!, endsAt: item.endsAt })),
  );
  const placed = items.map((item, i) => ({ item, row: rows[i]! }));
  return { rows: Math.max(1, ...rows.map((row) => row + 1)), placed };
}

interface Lane {
  place: PlaceItem | undefined;
  items: SessionItem[];
}

function Timetable({
  ctx,
  heading,
  items,
  spec,
  seasons,
}: {
  ctx: RenderContext;
  heading: string | undefined;
  items: SessionItem[];
  spec: FilterSpec<SessionItem>;
  seasons: SeasonFilter;
}) {
  const dayOf = (item: SessionItem) => sessionDay(ctx.format, item);

  const days = [...new Set(items.map(dayOf).filter((d): d is string => d !== undefined))].sort();
  if (days.length === 0) return null;
  const asked = ctx.query.get("day");
  const today = ctx.format.festivalDay(ctx.now.getTime());
  const selected =
    asked !== null && days.includes(asked) ? asked : (days.find((d) => d >= today) ?? days[0]!);
  const label = ctx.format.dateLabel(selected);

  const ofDay = items.filter((item) => dayOf(item) === selected);
  const timed = ofDay
    .filter((item) => item.startsAt)
    .sort((a, b) => Date.parse(a.startsAt!) - Date.parse(b.startsAt!));
  const untimed = ofDay.filter((item) => !item.startsAt);
  // The filter counts the sessions of the day shown, the ones the runtime filters, and dims no
  // option: a pick holds across the days.
  const filter = listFilters(ctx, ofDay, [spec], { dims: false });

  // The lanes and the ruler are the schema's (CONTRACT.md, "Timetables"): the lane with the
  // earliest session still to end first, the ruler from the hour of the day's first session.
  const places = ctx.data.query({ source: "places", sort: "position" }) as PlaceItem[];
  const byId = new Map(places.map((p) => [p.id, p]));
  const spans = timed.map((item) => ({ ...item, startsAt: item.startsAt! }));
  const lanes: Lane[] = timetableLanes(
    spans,
    places.map((p) => p.id),
    selected === today ? ctx.now.getTime() : undefined,
  ).map((id) => ({
    place: id === null ? undefined : byId.get(id),
    items: timed.filter((i) => (i.placeId && byId.has(i.placeId) ? i.placeId : null) === id),
  }));
  const axis = timetableAxis(spans, ctx.timeZone) ?? { start: 0, end: HOUR };
  const axisStart = axis.start;
  const totalHours = Math.round((axis.end - axis.start) / HOUR);
  const minute = (instant: number) => Math.round((instant - axisStart) / MINUTE);

  const { Group, Sub } = headingLevels(heading);
  const name = (item: SessionItem) => {
    const to = sessionHref(ctx, item);
    return to ? <a href={to}>{item.title}</a> : item.title;
  };

  return (
    <section
      class="band schedule schedule-timetable"
      data-odeon-filtered={filter.filters.length ? "" : undefined}
    >
      <div class="wrap">
        <BlockHeading text={heading} />
        {days.length > DAY_CHIPS_MAX ? (
          <DayNav ctx={ctx} days={days} selected={selected} />
        ) : days.length > 1 ? (
          // `data-odeon-param`: the day is rendered by the server, so a filter of days elsewhere
          // on the page follows its links too.
          <nav class="schedule-days" aria-label={ctx.t(datesMessages.days)} data-odeon-param="day">
            {days.map((day) => (
              <a
                href={selfHref(ctx, { day })}
                data-day={day}
                aria-current={day === selected ? "true" : undefined}
              >
                {ctx.format.dateLabel(day)}
              </a>
            ))}
          </nav>
        ) : null}
        <ScheduleFilters ctx={ctx} seasons={seasons} list={filter} />
        <Group
          class={cx("schedule-group", days.length > 1 && "visually-hidden")}
          data-group={selected}
        >
          {label}
        </Group>
        {timed.length ? (
          <div
            class="schedule-scroll"
            role="region"
            aria-label={label}
            tabindex={0}
            style={`--minutes:${totalHours * 60}`}
            data-odeon-axis={new Date(axisStart).toISOString().replace(".000Z", "Z")}
            data-odeon-axis-minutes={totalHours * 60}
          >
            <div class="schedule-axis" aria-hidden="true">
              <span class="schedule-corner" />
              <div class="schedule-hours">
                {Array.from({ length: totalHours }, (_, i) => axisStart + i * HOUR).map((hour) => (
                  <span class="schedule-hour" style={`--m:${minute(hour)}`}>
                    <Time ctx={ctx} instant={new Date(hour).toISOString().replace(".000Z", "Z")} />
                  </span>
                ))}
              </div>
            </div>
            {lanes.map((lane) => {
              const { rows, placed } = laneRows(lane.items);
              const to = detailHref(ctx, "places", lane.place);
              const laneName = lane.place?.name ?? ctx.t(messages.scheduleNoPlace);
              return (
                <div class="schedule-lane" style={`--rows:${rows}`} data-place-id={lane.place?.id}>
                  <Sub class="schedule-lane-name">
                    {to ? <a href={to}>{laneName}</a> : laneName}
                  </Sub>
                  <ol class="schedule-lane-track">
                    {placed.map(({ item, row }) => {
                      const to = sessionHref(ctx, item);
                      const inner = (
                        <>
                          <span class="schedule-slot-name">{item.title}</span>
                          <StatusBadge ctx={ctx} item={item} class="schedule-slot-cancelled" />
                          <Time
                            ctx={ctx}
                            instant={item.startsAt!}
                            end={item.endsAt}
                            format="range"
                            class="schedule-slot-time"
                          />
                        </>
                      );
                      return (
                        <li
                          class="schedule-slot"
                          data-session-id={item.id}
                          data-cancelled={item.cancelledAt ? true : undefined}
                          data-label-only={sessionIsLabelOnly(item) ? true : undefined}
                          {...itemAttrs(filter, item)}
                          style={`--m:${minute(Date.parse(item.startsAt!))};--d:${drawnMinutes(item)};--row:${row}`}
                        >
                          {to ? <a href={to}>{inner}</a> : <span>{inner}</span>}
                        </li>
                      );
                    })}
                  </ol>
                </div>
              );
            })}
          </div>
        ) : null}
        {untimed.length ? (
          <div class="schedule-untimed">
            <Sub class="small-heading">{ctx.t(messages.scheduleTimeTba)}</Sub>
            <ul>
              {untimed.map((item) => (
                <li
                  data-session-id={item.id}
                  data-cancelled={item.cancelledAt ? true : undefined}
                  data-label-only={sessionIsLabelOnly(item) ? true : undefined}
                  {...itemAttrs(filter, item)}
                >
                  <span class="schedule-untimed-name">{name(item)}</span>{" "}
                  {sessionStatus(item) ? (
                    <>
                      <StatusBadge ctx={ctx} item={item} class="schedule-untimed-cancelled" />{" "}
                    </>
                  ) : null}
                  <span class="schedule-untimed-place">
                    {sessionLine(ctx, item, placeName(ctx, item.placeId)).join(" · ")}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {filter.filters.length ? <FilterEmpty ctx={ctx} list={filter} /> : null}
      </div>
    </section>
  );
}

export default defineBlockRenderer({
  definition: scheduleBlock,
  css: scheduleCss,
  reads: ["places", "participants", "activities", "categories", "tags"],
  query: ({ scope, props, variant }) => {
    const inMonths = (value: string) => sessionDays(scope).some((day) => monthOf(day) === value);
    return {
      picks: props.filterByTagKind ? { tag: tagIds(scope, props.filterByTagKind) } : {},
      values: {
        ...(props.filterBySeason ? { season: (id) => scope.seasons.includes(id) } : {}),
        ...(variant === "timetable" ? { day: (day) => sessionDays(scope).includes(day) } : {}),
        // Any day of a month with sessions: the calendar says of one that nothing is on.
        ...(variant === "calendar"
          ? { month: inMonths, day: (day) => isDate(day) && inMonths(monthOf(day)) }
          : {}),
      },
      ...(variant === "agenda"
        ? { pages: pagesOf(scope, "sessions", props.pageSize ?? AGENDA_PAGE_SIZE) }
        : {}),
    };
  },
  promo: ({ ctx, props, variant }) => {
    if (variant === "agenda" || variant === "calendar") return null;
    const items = seasonFilter(
      ctx,
      queryItems(ctx, "sessions", props.query, { sort: "start" }),
      props.filterBySeason,
    ).items;
    // A timetable is a list only when no session has a day.
    if (variant === "timetable" && items.some((item) => sessionDay(ctx.format, item))) return null;
    return props.groupBy
      ? { slot: "schedule", groups: groups(ctx, items, props.groupBy).map((g) => g.items.length) }
      : { slot: "schedule", rows: items.length };
  },
  render: ({ ctx, block, props, variant }) => {
    const all = queryItems(ctx, "sessions", props.query, { sort: "start" });
    if (all.length === 0) return null;
    const seasons = seasonFilter(ctx, all, props.filterBySeason);
    const items = seasons.items;
    const spec = tagSpec(ctx, items, props.filterByTagKind, props.filterLabel);
    if (variant === "agenda" || variant === "calendar") {
      const tags = serverTagFilter(ctx, items, spec);
      const filters = <ScheduleFilters ctx={ctx} seasons={seasons} list={tags.list} />;
      return variant === "agenda" ? (
        <Agenda
          ctx={ctx}
          heading={props.heading}
          items={tags.items}
          pageSize={props.pageSize ?? AGENDA_PAGE_SIZE}
          filters={filters}
          list={tags.list}
        />
      ) : (
        <Calendar
          ctx={ctx}
          blockId={block.id}
          heading={props.heading}
          items={tags.items}
          filters={filters}
          list={tags.list}
        />
      );
    }
    // Sessions without any day have no place on a timetable: such a schedule is shown as the list.
    const timetable =
      variant === "timetable"
        ? Timetable({ ctx, heading: props.heading, items, spec, seasons })
        : null;
    if (timetable !== null) return timetable;
    const filter = listFilters(ctx, items, [spec]);
    const filtered = filter.filters.length > 0;
    const { Group } = headingLevels(props.heading);
    const shown = filtered ? filter.kept : items.length;
    return (
      <section class="band schedule schedule-list" data-odeon-filtered={filtered ? "" : undefined}>
        <div class="wrap">
          <BlockHeading text={props.heading} />
          <ScheduleFilters ctx={ctx} seasons={seasons} list={filter} />
          {groups(ctx, items, props.groupBy).map((group, index) => (
            <>
              {props.groupBy
                ? groupPromo(ctx, block.id, "schedule", index, shown, items.length)
                : null}
              <div
                class="schedule-set"
                data-odeon-filter-group={filtered ? "" : undefined}
                hidden={filtered && !group.items.some(filter.keeps) ? true : undefined}
              >
                {group.label ? (
                  <Group class="schedule-group" data-group={group.key}>
                    {group.label}
                  </Group>
                ) : null}
                {(props.groupBy
                  ? [{ promo: null, rows: group.items }]
                  : listParts(ctx, block.id, "schedule", group.items, shown)
                ).map((part) => (
                  <>
                    {part.promo}
                    <ol class="sessions">
                      {part.rows.map((item) => (
                        <SessionRow
                          ctx={ctx}
                          item={item}
                          showPlace={props.groupBy !== "place"}
                          showTba={props.groupBy !== "day" || group.key !== ""}
                          filter={filter}
                        />
                      ))}
                    </ol>
                  </>
                ))}
              </div>
            </>
          ))}
          {filtered || items.length === 0 ? <FilterEmpty ctx={ctx} list={filter} /> : null}
        </div>
      </section>
    );
  },
});
