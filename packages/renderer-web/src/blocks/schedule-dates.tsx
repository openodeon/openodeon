/**
 * `schedule@1` over many dates: the `agenda` and `calendar` layouts, the season chips, and the
 * compact day picker of a timetable longer than `DAY_CHIPS_MAX` days. `schedule.tsx` picks them.
 *
 * Every pick is a link to this page with a query parameter the server renders by, so all of it
 * works without a script and the client runtime leaves it alone: `?page=` (the agenda), `?month=`
 * and `?day=` (the calendar), `?season=`, and `?tag=` here (a visitor filter of `filters.tsx`,
 * whose picks the server applies). The canonical address of a page is its
 * path, whatever it picks; the previous and next page or month are `rel="prev"` and `rel="next"`,
 * and a day of the calendar is `rel="nofollow"`: it shows what its month already lists.
 */
import {
  firstWeekday,
  monthGrid,
  monthOf,
  msg,
  type PlaceItem,
  type SessionItem,
} from "@openodeon/schema";
import type { Child } from "hono/jsx";
import { messages } from "../messages.ts";
import {
  sessionHref,
  sessionIsLabelOnly,
  sessionLine,
  StatusBadge,
  TicketButton,
} from "../sessions.tsx";
import { openingMonth, selectedDay, sessionDay } from "../time.ts";
import type { RenderContext } from "../types.ts";
import {
  BlockHeading,
  cx,
  FilterEmpty,
  Filters,
  listFilters,
  mediaImage,
  MediaImage,
  Pager,
  paginate,
  selfHref,
  Time,
  type FilterOption,
  type FilterSpec,
  type ListFilters,
} from "./helpers.tsx";

export const datesMessages = {
  pages: msg("site.block.schedule.pages", "Programme pages"),
  doors: msg("site.block.schedule.doors", "Doors {time}"),
  seasons: msg("site.block.schedule.seasons", "Seasons"),
  allSeasons: msg("site.block.schedule.allSeasons", "All seasons"),
  months: msg("site.block.schedule.months", "Months"),
  previousMonth: msg("site.block.schedule.previousMonth", "Previous month: {month}"),
  nextMonth: msg("site.block.schedule.nextMonth", "Next month: {month}"),
  today: msg("site.block.schedule.today", "Today"),
  dayCount: msg(
    "site.block.schedule.dayCount",
    "{date}: {count, plural, =0 {nothing on} one {# session} other {# sessions}}",
  ),
  more: msg("site.block.schedule.more", "+{count} more"),
  nothingOn: msg("site.block.schedule.nothingOn", "Nothing on this day."),
  previousDay: msg("site.block.schedule.previousDay", "Previous day: {date}"),
  nextDay: msg("site.block.schedule.nextDay", "Next day: {date}"),
  pickDay: msg("site.block.schedule.pickDay", "Pick a day"),
  days: msg("site.block.schedule.days", "Days"),
} as const;

/** The levels under the block's heading: a month or a day, then what it holds. */
export function headingLevels(heading: string | undefined) {
  return heading ? ({ Group: "h3", Sub: "h4" } as const) : ({ Group: "h2", Sub: "h3" } as const);
}

const placeName = (ctx: RenderContext, id: string | undefined) =>
  id ? (ctx.data.get("places", id) as PlaceItem | undefined)?.name : undefined;

/** A calendar date as its weekday, short ("Fri") or long, in the page's locale. */
function weekdayFormat(ctx: RenderContext, weekday: "short" | "long"): (day: string) => string {
  let format: Intl.DateTimeFormat | undefined;
  try {
    format = new Intl.DateTimeFormat(ctx.locale, { weekday, timeZone: "UTC" });
  } catch {
    // A locale `Intl` does not know: the date as it is.
  }
  return (day) => format?.format(new Date(`${day}T00:00:00Z`)) ?? day;
}

/** The day of the month of a calendar date, in the page's locale's digits. */
function dayNumber(ctx: RenderContext): (day: string) => string {
  let format: Intl.NumberFormat | undefined;
  try {
    format = new Intl.NumberFormat(ctx.locale);
  } catch {
    // Western digits.
  }
  return (day) => format?.format(Number(day.slice(8))) ?? String(Number(day.slice(8)));
}

// Seasons

/** The season chips a block offers, the request's pick, and the sessions it leaves. */
export interface SeasonFilter {
  options: FilterOption[];
  picked: string | undefined;
  items: SessionItem[];
}

/**
 * `filterBySeason`: chips for the event's seasons that hold one of the sessions, in their order,
 * when picking one would leave something out. `?season=` picks one, and the server leaves out the
 * sessions whose festival day is not within it. Nothing without seasons.
 */
export function seasonFilter(
  ctx: RenderContext,
  items: SessionItem[],
  enabled: boolean | undefined,
): SeasonFilter {
  const seasons = Object.entries(ctx.event.seasons ?? {}).sort(
    ([a, x], [b, y]) => x.startsOn.localeCompare(y.startsOn) || a.localeCompare(b),
  );
  if (!enabled || seasons.length === 0) return { options: [], picked: undefined, items };
  const days = items.map((item) => sessionDay(ctx.format, item));
  const within = (id: string) => {
    const season = ctx.event.seasons![id]!;
    return (day: string | undefined) =>
      day !== undefined && day >= season.startsOn && day <= season.endsOn;
  };
  const held = seasons.filter(([id]) => days.some(within(id)));
  const useful = held.length > 1 || (held.length === 1 && !days.every(within(held[0]![0])));
  if (!useful) return { options: [], picked: undefined, items };
  const options = held.map(([id, s]) => ({
    value: id,
    label: s.name ?? `${s.startsOn} – ${s.endsOn}`,
  }));
  const asked = ctx.query.get("season");
  const picked = options.some((o) => o.value === asked) ? asked! : undefined;
  if (picked === undefined) return { options, picked, items };
  const inside = within(picked);
  return { options, picked, items: items.filter((_, i) => inside(days[i])) };
}

/** The season chips: links that pick a season or every one, back to the first page. */
export function SeasonChips({ ctx, filter }: { ctx: RenderContext; filter: SeasonFilter }) {
  if (filter.options.length === 0) return null;
  const to = (value: string | undefined) =>
    selfHref(ctx, { season: value, page: undefined, month: undefined, day: undefined });
  return (
    <nav class="chips" aria-label={ctx.t(datesMessages.seasons)}>
      <a href={to(undefined)} aria-current={filter.picked ? undefined : "true"}>
        {ctx.t(datesMessages.allSeasons)}
      </a>
      {filter.options.map((o) => (
        <a href={to(o.value)} aria-current={o.value === filter.picked ? "true" : undefined}>
          {o.label}
        </a>
      ))}
    </nav>
  );
}

/**
 * The tag filter of the agenda and the calendar, which the server filters by: a page or a month
 * filtered in place would miss what the others hold. The block is not `data-odeon-filtered`, so
 * the runtime follows the options' links.
 */
export function serverTagFilter(
  ctx: RenderContext,
  items: SessionItem[],
  spec: FilterSpec<SessionItem>,
): { list: ListFilters<SessionItem>; items: SessionItem[] } {
  const list = listFilters(ctx, items, [spec]);
  return { list, items: items.filter(list.keeps) };
}

/**
 * A schedule's season chips, then its tag filter as `Filters` draws it. Nothing when it offers
 * neither.
 */
export function ScheduleFilters({
  ctx,
  seasons,
  list,
}: {
  ctx: RenderContext;
  seasons: SeasonFilter;
  list: ListFilters<SessionItem>;
}) {
  const chips = <SeasonChips ctx={ctx} filter={seasons} />;
  if (list.filters.length > 0) return <Filters ctx={ctx} list={list} before={chips} />;
  return seasons.options.length ? <div class="filters">{chips}</div> : null;
}

// The rows of the agenda and of the calendar's day

/**
 * A session as a row of the agenda: its picture (its first activity's, else its first
 * headliner's, as the server derives it), its time (and the doors), title, place, what the title
 * leaves out and how many times it is on, its status, the category's colour along its edge, and a
 * small ticket button. The title leads where the session does, and the link covers the row.
 */
export function AgendaRow({ ctx, item }: { ctx: RenderContext; item: SessionItem }) {
  const to = sessionHref(ctx, item);
  const line = sessionLine(ctx, item, placeName(ctx, item.placeId));
  const color = item.categoryId ? ctx.data.get("categories", item.categoryId)?.color : undefined;
  const thumb = mediaImage(ctx, item.imageId) ? item.imageId : undefined;
  return (
    <li
      class="agenda-row"
      data-session-id={item.id}
      data-cancelled={item.cancelledAt ? true : undefined}
      data-label-only={sessionIsLabelOnly(item) ? true : undefined}
      data-card={to ? "" : undefined}
      style={color ? `--category:${color}` : undefined}
    >
      {thumb ? (
        <span class="agenda-thumb">
          <MediaImage
            ctx={ctx}
            id={thumb}
            ratio={1}
            width={96}
            sizes="4rem"
            // The title is beside it.
            decorative
          />
        </span>
      ) : null}
      <div class="agenda-text">
        <p class="agenda-when">
          {item.startsAt ? (
            <Time ctx={ctx} instant={item.startsAt} end={item.endsAt} format="range" />
          ) : (
            <span>{ctx.t(messages.scheduleTimeTba)}</span>
          )}
          {item.doorsAt ? (
            <span class="agenda-doors">
              {ctx.t(datesMessages.doors, { time: ctx.format.time(item.doorsAt) })}
            </span>
          ) : null}
        </p>
        <p class="agenda-title">
          {to ? (
            <a href={to} data-card-link="">
              {item.title}
            </a>
          ) : (
            item.title
          )}
        </p>
        {line.length ? <p class="agenda-place">{line.join(" · ")}</p> : null}
        <StatusBadge ctx={ctx} item={item} class="agenda-status" ticketShown />
      </div>
      <TicketButton ctx={ctx} item={item} class="session-buy agenda-buy" />
    </li>
  );
}

/**
 * A day of the agenda: its number and weekday beside its sessions. The date is read out whole;
 * the number and the weekday are for the eye.
 */
function AgendaDay({ ctx, day, items }: { ctx: RenderContext; day: string; items: SessionItem[] }) {
  const weekday = weekdayFormat(ctx, "short");
  const number = dayNumber(ctx);
  return (
    <li class="agenda-day" data-day={day}>
      <time class="agenda-date" datetime={day}>
        <span class="agenda-daynum" aria-hidden="true">
          {number(day)}
        </span>
        <span class="agenda-weekday" aria-hidden="true">
          {weekday(day)}
        </span>
        <span class="visually-hidden">{ctx.format.dateLabel(day)}</span>
      </time>
      <ol class="agenda-sessions">
        {items.map((item) => (
          <AgendaRow ctx={ctx} item={item} />
        ))}
      </ol>
    </li>
  );
}

interface Month {
  /** `YYYY-MM`, or empty for the sessions without a day. */
  key: string;
  days: { day: string; items: SessionItem[] }[];
}

/**
 * Sessions by month, then by festival day, in the order they come: a month or a day comes back
 * when the order does. The sessions without a day make a last "month" of their own. Linear.
 */
function byMonth(ctx: RenderContext, items: SessionItem[]): Month[] {
  const out: Month[] = [];
  const undated: SessionItem[] = [];
  for (const item of items) {
    const day = sessionDay(ctx.format, item);
    if (day === undefined) {
      undated.push(item);
      continue;
    }
    let month = out.at(-1);
    if (month?.key !== monthOf(day)) {
      month = { key: monthOf(day), days: [] };
      out.push(month);
    }
    const last = month.days.at(-1);
    if (last?.day === day) last.items.push(item);
    else month.days.push({ day, items: [item] });
  }
  if (undated.length) out.push({ key: "", days: [{ day: "", items: undated }] });
  return out;
}

/**
 * `agenda`: the sessions under a heading per month and a date per day, a page of `pageSize` at a
 * time (`paginate`). With `startDesc` it reads as an archive, newest first.
 */
export function Agenda({
  ctx,
  heading,
  items,
  pageSize,
  filters,
  list,
}: {
  ctx: RenderContext;
  heading: string | undefined;
  items: SessionItem[];
  pageSize: number;
  filters: Child;
  list: ListFilters<SessionItem>;
}) {
  const paged = paginate(ctx, items, pageSize);
  const { Group } = headingLevels(heading);
  return (
    <section class="band schedule schedule-agenda">
      <div class="wrap">
        <BlockHeading text={heading} />
        {filters}
        {paged.items.length === 0 ? <FilterEmpty ctx={ctx} list={list} shown /> : null}
        {byMonth(ctx, paged.items).map((month) => (
          <div class="agenda-month" data-month={month.key || undefined}>
            <Group class="schedule-group">
              {month.key ? ctx.format.monthLabel(month.key) : ctx.t(messages.scheduleTimeTba)}
            </Group>
            {month.key ? (
              <ol class="agenda">
                {month.days.map((d) => (
                  <AgendaDay ctx={ctx} day={d.day} items={d.items} />
                ))}
              </ol>
            ) : (
              <ol class="agenda-sessions">
                {month.days[0]!.items.map((item) => (
                  <AgendaRow ctx={ctx} item={item} />
                ))}
              </ol>
            )}
          </div>
        ))}
        <Pager ctx={ctx} page={paged.page} pages={paged.pages} label={ctx.t(datesMessages.pages)} />
      </div>
    </section>
  );
}

// The calendar

/** The festival days the sessions are on, with their sessions in the order they come. Linear. */
export function sessionsByDay(
  ctx: RenderContext,
  items: SessionItem[],
): Map<string, SessionItem[]> {
  const out = new Map<string, SessionItem[]>();
  for (const item of items) {
    const day = sessionDay(ctx.format, item);
    if (day === undefined) continue;
    const list = out.get(day);
    if (list) list.push(item);
    else out.set(day, [item]);
  }
  return out;
}

/**
 * `calendar`: a month as a table of weeks that start on the locale's first weekday. A day with
 * sessions is marked with its sessions' category colours, and their titles where there is room.
 * Every day is a link that picks it (`?day=`); the picked day's sessions are listed under the
 * table as the agenda's rows. The previous and next month are the nearest with sessions, so the
 * calendar never leaves them; "Today" goes back to the month it opens on. Sessions without a day
 * are left out.
 */
export function Calendar({
  ctx,
  blockId,
  heading,
  items,
  filters,
  list,
}: {
  ctx: RenderContext;
  blockId: string;
  heading: string | undefined;
  items: SessionItem[];
  filters: Child;
  list: ListFilters<SessionItem>;
}) {
  const byDay = sessionsByDay(ctx, items);
  const days = [...byDay.keys()].sort();
  const months = [...new Set(days.map(monthOf))];
  const { Group, Sub } = headingLevels(heading);
  const today = ctx.format.festivalDay(ctx.now.getTime());
  const asked = ctx.query.get("month") ?? ctx.query.get("day")?.slice(0, 7) ?? null;
  const month =
    days.length === 0
      ? undefined
      : asked !== null && months.includes(asked)
        ? asked
        : openingMonth(days, today);
  if (month === undefined) {
    return (
      <section class="band schedule schedule-calendar">
        <div class="wrap">
          <BlockHeading text={heading} />
          {filters}
          <FilterEmpty ctx={ctx} list={list} shown />
        </div>
      </section>
    );
  }
  const index = months.indexOf(month);
  const previous = months[index - 1];
  const next = months[index + 1];
  const monthDays = days.filter((d) => monthOf(d) === month);
  const selected = selectedDay(month, monthDays, today, ctx.query.get("day"));
  const first = firstWeekday(ctx.locale);
  const weeks = monthGrid(month, first);
  const short = weekdayFormat(ctx, "short");
  const long = weekdayFormat(ctx, "long");
  const number = dayNumber(ctx);
  // A week's first seven days: 2027-03-01 is a Monday.
  const header = Array.from({ length: 7 }, (_, i) => `2027-03-0${((first - 1 + i) % 7) + 1}`);
  const color = (item: SessionItem) =>
    (item.categoryId ? ctx.data.get("categories", item.categoryId)?.color : undefined) ??
    "var(--accent-icon)";
  const monthId = `calendar-${blockId}`;
  const listed = selected ? (byDay.get(selected) ?? []) : [];
  const pick = (day: string) => selfHref(ctx, { month, day, page: undefined });
  return (
    <section class="band schedule schedule-calendar">
      <div class="wrap">
        <BlockHeading text={heading} />
        {filters}
        <div class="calendar">
          <div class="calendar-bar">
            <Group class="calendar-month" id={monthId} data-month={month}>
              {ctx.format.monthLabel(month)}
            </Group>
            <nav class="calendar-nav" aria-label={ctx.t(datesMessages.months)}>
              {previous ? (
                <a
                  class="calendar-step"
                  href={selfHref(ctx, { month: previous, day: undefined, page: undefined })}
                  rel="prev"
                  aria-label={ctx.t(datesMessages.previousMonth, {
                    month: ctx.format.monthLabel(previous),
                  })}
                >
                  <span aria-hidden="true">‹</span>
                </a>
              ) : (
                <span class="calendar-step" aria-hidden="true" />
              )}
              <a
                class="calendar-today"
                href={selfHref(ctx, { month: undefined, day: undefined, page: undefined })}
              >
                {ctx.t(datesMessages.today)}
              </a>
              {next ? (
                <a
                  class="calendar-step"
                  href={selfHref(ctx, { month: next, day: undefined, page: undefined })}
                  rel="next"
                  aria-label={ctx.t(datesMessages.nextMonth, {
                    month: ctx.format.monthLabel(next),
                  })}
                >
                  <span aria-hidden="true">›</span>
                </a>
              ) : (
                <span class="calendar-step" aria-hidden="true" />
              )}
            </nav>
          </div>
          <table class="calendar-grid" aria-labelledby={monthId}>
            <thead>
              <tr>
                {header.map((day) => (
                  <th scope="col" abbr={long(day)}>
                    {short(day)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {weeks.map((week) => (
                <tr>
                  {week.map((day) => {
                    if (day === null) return <td class="calendar-out" />;
                    const on = byDay.get(day) ?? [];
                    return (
                      <td
                        class={
                          cx(
                            on.length > 0 && "calendar-on",
                            day === today && "calendar-is-today",
                          ) || undefined
                        }
                        data-day={day}
                      >
                        <a
                          href={pick(day)}
                          rel="nofollow"
                          aria-label={ctx.t(datesMessages.dayCount, {
                            date: ctx.format.dateLabel(day),
                            count: on.length,
                          })}
                          aria-current={day === selected ? "true" : undefined}
                        >
                          <span class="calendar-num" aria-hidden="true">
                            {number(day)}
                          </span>
                          {on.length ? (
                            <span class="calendar-marks" aria-hidden="true">
                              {[...new Set(on.map(color))].slice(0, 3).map((c) => (
                                <span class="calendar-dot" style={`--category:${c}`} />
                              ))}
                            </span>
                          ) : null}
                          {on.length ? (
                            <span class="calendar-titles" aria-hidden="true">
                              {on.slice(0, 2).map((item) => (
                                <span
                                  class="calendar-title"
                                  style={`--category:${color(item)}`}
                                  data-cancelled={item.cancelledAt ? true : undefined}
                                >
                                  {item.title}
                                </span>
                              ))}
                              {on.length > 2 ? (
                                <span class="calendar-more">
                                  {ctx.t(datesMessages.more, { count: on.length - 2 })}
                                </span>
                              ) : null}
                            </span>
                          ) : null}
                        </a>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {selected ? (
          <div class="calendar-day" data-day={selected}>
            <Sub class="calendar-day-name">{ctx.format.dateLabel(selected)}</Sub>
            {listed.length ? (
              <ol class="agenda-sessions">
                {listed.map((item) => (
                  <AgendaRow ctx={ctx} item={item} />
                ))}
              </ol>
            ) : (
              <p class="calendar-none">{ctx.t(datesMessages.nothingOn)}</p>
            )}
          </div>
        ) : null}
      </div>
    </section>
  );
}

// The timetable's compact day picker

/**
 * A timetable's days when there are more than `DAY_CHIPS_MAX`: links to the previous and the next
 * day, and between them the picked day, which opens a menu of every day by month (`<details>`, so
 * it opens without a script).
 */
export function DayNav({
  ctx,
  days,
  selected,
}: {
  ctx: RenderContext;
  days: readonly string[];
  selected: string;
}) {
  const index = days.indexOf(selected);
  const previous = days[index - 1];
  const next = days[index + 1];
  const short = weekdayFormat(ctx, "short");
  const number = dayNumber(ctx);
  const months: { key: string; days: string[] }[] = [];
  for (const day of days) {
    const last = months.at(-1);
    if (last?.key === monthOf(day)) last.days.push(day);
    else months.push({ key: monthOf(day), days: [day] });
  }
  const step = (day: string | undefined, rel: "prev" | "next") =>
    day ? (
      <a
        class="schedule-daynav-step"
        href={selfHref(ctx, { day })}
        rel={rel}
        aria-label={ctx.t(rel === "prev" ? datesMessages.previousDay : datesMessages.nextDay, {
          date: ctx.format.dateLabel(day),
        })}
      >
        <span aria-hidden="true">{rel === "prev" ? "‹" : "›"}</span>
      </a>
    ) : (
      <span class="schedule-daynav-step" aria-hidden="true" />
    );
  return (
    // `data-odeon-param`: the day is rendered by the server, so a filter of days elsewhere on the
    // page follows its links too.
    <nav class="schedule-daynav" aria-label={ctx.t(datesMessages.days)} data-odeon-param="day">
      {step(previous, "prev")}
      <details class="schedule-daymenu">
        <summary aria-label={`${ctx.t(datesMessages.pickDay)}: ${ctx.format.dateLabel(selected)}`}>
          {ctx.format.dateLabel(selected)}
        </summary>
        <div class="schedule-daymenu-list">
          {months.map((m) => (
            <div class="schedule-daymenu-month">
              <p class="small-heading">{ctx.format.monthLabel(m.key)}</p>
              <ul>
                {m.days.map((day) => (
                  <li>
                    <a
                      href={selfHref(ctx, { day })}
                      data-day={day}
                      aria-label={ctx.format.dateLabel(day)}
                      aria-current={day === selected ? "true" : undefined}
                    >
                      <span aria-hidden="true">{short(day)}</span>{" "}
                      <span aria-hidden="true">{number(day)}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </details>
      {step(next, "next")}
    </nav>
  );
}
