/**
 * `schedule@1` over many dates in the app (`ScheduleDates.swift`, `ScheduleDates.kt`): the
 * `agenda` and `calendar` layouts, and the compact day picker of a programme longer than
 * `DAY_CHIPS_MAX` days.
 *
 * - `agenda`: the sessions under a heading per month, each day's rows in one card, the day's
 *   number and weekday beside its first row. Every session of the query, in its order; the app
 *   draws the rows as they scroll into view, and a screen opens on today's or the next one.
 * - `calendar`: a month grid whose weeks start on the locale's first weekday, the days with
 *   sessions marked with their categories' colours, and the picked day's sessions under it as
 *   the agenda's rows. `month` and `day` in the screen's query pick them (the apps swipe between
 *   months); it opens on today's month while a session of it is to come, else the next session's,
 *   and steps only through the months that have sessions.
 * - The compact day picker: the previous and next day around the picked one, which opens the
 *   month grid of the days that have sessions to pick from.
 */
import { firstWeekday, monthGrid, monthOf, msg, type SessionItem } from "@openodeon/schema";
import { openingMonth, selectedDay } from "../../time.ts";
import { mediaImage } from "../../media.ts";
import { sessionIsLabelOnly } from "../../sessions.tsx";
import type { AppContext } from "../contract.ts";
import {
  Badge,
  Card,
  cx,
  FavoriteHeart,
  GroupHeading,
  Icon,
  MediaFill,
  selfHref,
  Svg,
  Time,
} from "../ui.tsx";
import { instant, isOn, isOver, statusLabel, type ScheduleTimes } from "./schedule-time.tsx";
import { sessionMeta } from "../session-meta.ts";

export const datesMessages = {
  doors: msg("app.schedule.doors", "Doors {time}"),
  previousMonth: msg("app.schedule.previousMonth", "Previous month"),
  nextMonth: msg("app.schedule.nextMonth", "Next month"),
  previousDay: msg("app.schedule.previousDay", "Previous day"),
  nextDay: msg("app.schedule.nextDay", "Next day"),
  pickDay: msg("app.schedule.pickDay", "Pick a day"),
  nothingOn: msg("app.schedule.nothingOn", "Nothing on this day"),
  sessions: msg("app.schedule.sessions", "{count, plural, one {# session} other {# sessions}}"),
  today: msg("app.schedule.today", "Today"),
  live: msg("app.schedule.live", "On now"),
} as const;

/** `chevron.backward`: mirrored with the line in a right-to-left screen. */
const BACK = "m15 18-6-6 6-6";

/** A calendar date's weekday and day number in the screen's locale (`AgendaDate`). */
function dateParts(ctx: AppContext): (day: string) => { weekday: string; number: string } {
  const weekday = new Intl.DateTimeFormat(ctx.locale, { weekday: "short", timeZone: "UTC" });
  const number = new Intl.NumberFormat(ctx.locale);
  return (day) => ({
    weekday: weekday.format(new Date(`${day}T12:00:00Z`)),
    number: number.format(Number(day.slice(8))),
  });
}

/**
 * The session's picture: its first activity's, else its first headliner's, as the server derives
 * it.
 */
export function thumbnailId(ctx: AppContext, s: SessionItem): string | undefined {
  return mediaImage(ctx, s.imageId) ? s.imageId : undefined;
}

/**
 * A session in the agenda (`AgendaRow`): the day's number and weekday on the first row of a day
 * (`date`), the category's colour, the time and the doors, title, place and status, the picture,
 * and the favorite heart.
 */
export function AgendaRow({
  ctx,
  times,
  session: s,
  date,
}: {
  ctx: AppContext;
  times: ScheduleTimes;
  session: SessionItem;
  /** The day, on its first row; an empty column on the others. */
  date: string | undefined | null;
}) {
  const now = ctx.now.getTime();
  const [start, end, doors] = [instant(s.startsAt), instant(s.endsAt), instant(s.doorsAt)];
  const over = isOver(s, now) && times.dayOf(s) === times.today;
  const color = s.categoryId ? ctx.data.get("categories", s.categoryId)?.color : undefined;
  const place = s.placeId ? ctx.data.get("places", s.placeId)?.name : undefined;
  const meta = sessionMeta(ctx, s, place);
  const status = statusLabel(ctx, s);
  const thumb = thumbnailId(ctx, s);
  const parts = date ? dateParts(ctx)(date) : undefined;
  return (
    <div
      class={cx(
        "oa-agenda-row",
        over && "oa-schedule-over",
        s.cancelledAt && "oa-schedule-cancelled",
        sessionIsLabelOnly(s) && "oa-schedule-label-only",
      )}
      data-session-id={s.id}
      data-cancelled={s.cancelledAt ? true : undefined}
      data-odeon-now={isOn(s, now) ? "" : undefined}
    >
      {date !== null ? (
        <span class="oa-agenda-date" aria-hidden="true">
          {parts ? (
            <>
              <b>{parts.number}</b>
              <span>{parts.weekday}</span>
            </>
          ) : null}
        </span>
      ) : null}
      <i class="oa-schedule-row-category" style={color ? `background:${color}` : undefined} />
      <div class="oa-schedule-row-texts">
        <p class="oa-agenda-when">
          {Number.isNaN(start) ? (
            <span>–</span>
          ) : (
            <Time ctx={ctx} instant={s.startsAt!} end={s.endsAt} class="oa-agenda-time">
              {times.range(start, end)}
            </Time>
          )}
          {Number.isNaN(doors) ? null : (
            <span class="oa-agenda-doors">
              {ctx.t(datesMessages.doors, { time: times.time(doors) })}
            </span>
          )}
        </p>
        <p class="oa-schedule-row-title">{s.title}</p>
        {meta.length ? <p class="oa-schedule-row-meta">{meta.join(" · ")}</p> : null}
        {status ? (
          <span class="oa-schedule-row-cancelled">
            <Badge text={status.text} neutral={!status.selling} />
          </span>
        ) : null}
        <span class="oa-schedule-row-live">
          <Badge text={ctx.t(datesMessages.live)} filled />
        </span>
      </div>
      <span class="oa-schedule-row-space" />
      {thumb ? <MediaFill ctx={ctx} id={thumb} class="oa-agenda-thumb" width={96} /> : null}
      <FavoriteHeart ctx={ctx} item={`session:${s.id}`} />
    </div>
  );
}

interface AgendaMonth {
  /** `YYYY-MM`, or empty for the sessions without a day. */
  key: string;
  days: { day: string; sessions: SessionItem[] }[];
}

/**
 * Sessions by month, then by festival day, in the order they come (`AgendaModel.months`); those
 * without a day last, as a month of their own.
 */
export function agendaMonths(times: ScheduleTimes, sessions: SessionItem[]): AgendaMonth[] {
  const out: AgendaMonth[] = [];
  const undated: SessionItem[] = [];
  for (const s of sessions) {
    const day = times.dayOf(s);
    if (day === undefined) {
      undated.push(s);
      continue;
    }
    let month = out.at(-1);
    if (month?.key !== monthOf(day)) {
      month = { key: monthOf(day), days: [] };
      out.push(month);
    }
    const last = month.days.at(-1);
    if (last?.day === day) last.sessions.push(s);
    else month.days.push({ day, sessions: [s] });
  }
  if (undated.length) out.push({ key: "", days: [{ day: "", sessions: undated }] });
  return out;
}

/** The agenda: a heading per month over a card of its days. */
export function Agenda({
  ctx,
  times,
  sessions,
  tba,
}: {
  ctx: AppContext;
  times: ScheduleTimes;
  sessions: SessionItem[];
  /** "Time to be announced": the heading of the sessions without a day. */
  tba: string;
}) {
  return (
    <div class="oa-schedule-groups">
      {agendaMonths(times, sessions).map((month) => (
        <div class="oa-schedule-group oa-agenda-month" data-month={month.key || undefined}>
          <div class="oa-schedule-group-head">
            <GroupHeading text={month.key ? ctx.format.monthLabel(month.key) : tba} />
          </div>
          <Card class="oa-schedule-card">
            {month.days.map((d, i) =>
              d.sessions.map((s, j) => (
                <>
                  {i > 0 || j > 0 ? (
                    <i class={cx("oa-schedule-divider", j === 0 && "oa-agenda-divider-day")} />
                  ) : null}
                  <AgendaRow
                    ctx={ctx}
                    times={times}
                    session={s}
                    date={month.key ? (j === 0 ? d.day : undefined) : null}
                  />
                </>
              )),
            )}
          </Card>
        </div>
      ))}
    </div>
  );
}

/** The days that have sessions, each with its sessions in the order they come. */
export function sessionsByDay(
  times: ScheduleTimes,
  sessions: SessionItem[],
): Map<string, SessionItem[]> {
  const out = new Map<string, SessionItem[]>();
  for (const s of sessions) {
    const day = times.dayOf(s);
    if (day === undefined) continue;
    const list = out.get(day);
    if (list) list.push(s);
    else out.set(day, [s]);
  }
  return out;
}

/**
 * A month's grid (`MonthGrid`): the weekdays over the weeks, each day with sessions marked with
 * up to three of its categories' colours. A day leads to `href`; one without sessions only where
 * `allDays`, else it is drawn dimmed and leads nowhere.
 */
export function MonthGrid({
  ctx,
  times,
  month,
  byDay,
  selected,
  href,
  allDays,
}: {
  ctx: AppContext;
  times: ScheduleTimes;
  month: string;
  byDay: Map<string, SessionItem[]>;
  selected: string | undefined;
  href: (day: string) => string;
  allDays: boolean;
}) {
  const first = firstWeekday(ctx.locale);
  const narrow = new Intl.DateTimeFormat(ctx.locale, { weekday: "narrow", timeZone: "UTC" });
  const parts = dateParts(ctx);
  const colour = (s: SessionItem) =>
    (s.categoryId ? ctx.data.get("categories", s.categoryId)?.color : undefined) ??
    "var(--primary-icon)";
  return (
    <div class="oa-month">
      <div class="oa-month-weekdays" aria-hidden="true">
        {Array.from({ length: 7 }, (_, i) => (
          <span>{narrow.format(new Date(`2027-03-0${((first - 1 + i) % 7) + 1}T12:00:00Z`))}</span>
        ))}
      </div>
      <div class="oa-month-days">
        {monthGrid(month, first)
          .flat()
          .map((day) => {
            if (day === null) return <span />;
            const on = byDay.get(day) ?? [];
            // As the apps say it: the date, then how many sessions (`accessibilityValue`).
            const label = `${times.dayLabel(day)}, ${
              on.length
                ? ctx.t(datesMessages.sessions, { count: on.length })
                : ctx.t(datesMessages.nothingOn)
            }`;
            const inner = (
              <>
                <b>{parts(day).number}</b>
                <span class="oa-month-dots">
                  {[...new Set(on.map(colour))].slice(0, 3).map((c) => (
                    <i style={`background:${c}`} />
                  ))}
                </span>
              </>
            );
            const cls = cx(
              "oa-month-day",
              on.length > 0 && "oa-month-on",
              day === times.today && "oa-month-today",
            );
            return on.length > 0 || allDays ? (
              <a
                class={cls}
                href={href(day)}
                aria-label={label}
                aria-current={day === selected ? "true" : undefined}
              >
                {inner}
              </a>
            ) : (
              <span class={cls} aria-label={label} role="img">
                {inner}
              </span>
            );
          })}
      </div>
    </div>
  );
}

/** The calendar of the agenda's sessions: the month's grid, then the picked day's rows. */
export function Calendar({
  ctx,
  times,
  sessions,
}: {
  ctx: AppContext;
  times: ScheduleTimes;
  sessions: SessionItem[];
}) {
  const byDay = sessionsByDay(times, sessions);
  const days = [...byDay.keys()].sort();
  if (days.length === 0) return null;
  const months = [...new Set(days.map(monthOf))];
  const asked = ctx.query.get("month") ?? ctx.query.get("day")?.slice(0, 7) ?? null;
  const month = asked !== null && months.includes(asked) ? asked : openingMonth(days, times.today);
  const index = months.indexOf(month);
  const [previous, next] = [months[index - 1], months[index + 1]];
  const selected = selectedDay(
    month,
    days.filter((d) => monthOf(d) === month),
    times.today,
    ctx.query.get("day"),
  );
  const listed = selected ? (byDay.get(selected) ?? []) : [];
  const step = (to: string | undefined, label: string, back: boolean) =>
    to ? (
      <a
        class="oa-schedule-control"
        href={selfHref(ctx, { month: to, day: undefined })}
        role="button"
        aria-label={label}
      >
        <span>
          {back ? <Svg d={BACK} class="oa-flip" /> : <Icon name="chevronForward" class="oa-flip" />}
        </span>
      </a>
    ) : (
      <span class="oa-schedule-control oa-schedule-control-off" aria-hidden="true">
        <span>
          {back ? <Svg d={BACK} class="oa-flip" /> : <Icon name="chevronForward" class="oa-flip" />}
        </span>
      </span>
    );
  return (
    <div class="oa-calendar" data-month={month}>
      <div class="oa-calendar-head">
        <GroupHeading class="oa-calendar-month" text={ctx.format.monthLabel(month)} />
        <a
          class="oa-calendar-today"
          href={selfHref(ctx, { month: undefined, day: undefined })}
          role="button"
        >
          {ctx.t(datesMessages.today)}
        </a>
        {step(previous, ctx.t(datesMessages.previousMonth), true)}
        {step(next, ctx.t(datesMessages.nextMonth), false)}
      </div>
      <MonthGrid
        ctx={ctx}
        times={times}
        month={month}
        byDay={byDay}
        selected={selected}
        href={(day) => selfHref(ctx, { month, day })}
        allDays
      />
      {selected ? (
        <div class="oa-schedule-group">
          <div class="oa-schedule-group-head">
            <GroupHeading text={times.dayLabel(selected)} />
          </div>
          {listed.length ? (
            <Card class="oa-schedule-card">
              {listed.map((s, i) => (
                <>
                  {i > 0 ? <i class="oa-schedule-divider" /> : null}
                  <AgendaRow ctx={ctx} times={times} session={s} date={null} />
                </>
              ))}
            </Card>
          ) : (
            <p class="oa-filter-empty">{ctx.t(datesMessages.nothingOn)}</p>
          )}
        </div>
      ) : null}
    </div>
  );
}

/**
 * The day picker of a programme of more than `DAY_CHIPS_MAX` days (`CompactDayPicker`): the
 * previous day, the picked one, which opens the grid of the months with sessions, and the next.
 */
export function CompactDayPicker({
  ctx,
  times,
  days,
  day,
  byDay,
}: {
  ctx: AppContext;
  times: ScheduleTimes;
  days: string[];
  day: string;
  byDay: Map<string, SessionItem[]>;
}) {
  const index = days.indexOf(day);
  const [previous, next] = [days[index - 1], days[index + 1]];
  const step = (to: string | undefined, label: string, back: boolean) => {
    const icon = back ? (
      <Svg d={BACK} class="oa-flip" />
    ) : (
      <Icon name="chevronForward" class="oa-flip" />
    );
    return to ? (
      <a
        class="oa-schedule-control"
        href={selfHref(ctx, { day: to })}
        role="button"
        aria-label={label}
      >
        <span>{icon}</span>
      </a>
    ) : (
      <span class="oa-schedule-control oa-schedule-control-off" aria-hidden="true">
        <span>{icon}</span>
      </span>
    );
  };
  return (
    <div class="oa-daypick">
      {step(previous, ctx.t(datesMessages.previousDay), true)}
      <details class="oa-daypick-menu">
        <summary aria-label={`${ctx.t(datesMessages.pickDay)}: ${times.dayLabel(day)}`}>
          <span>{day === times.today ? ctx.t(datesMessages.today) : times.dayLabel(day)}</span>
          <Icon name="chevronDown" />
        </summary>
        <div class="oa-daypick-sheet">
          {[...new Set(days.map(monthOf))].map((month) => (
            <div class="oa-daypick-month">
              <GroupHeading text={ctx.format.monthLabel(month)} />
              <MonthGrid
                ctx={ctx}
                times={times}
                month={month}
                byDay={byDay}
                selected={day}
                href={(d) => selfHref(ctx, { day: d })}
                allDays={false}
              />
            </div>
          ))}
        </div>
      </details>
      {step(next, ctx.t(datesMessages.nextDay), false)}
    </div>
  );
}
