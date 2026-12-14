/**
 * The timetable of one festival day (`TimetableGrid`, `TimetableLayout` and `TimetableCard`,
 * `apps/ios/Sources/BlockRegistry/Blocks/ScheduleTimetable.swift`): time runs sideways under an
 * hour ruler, one band of rows per place that has a session in it, each session drawn from its
 * start for its length. The grid scrolls sideways; the places' names stay at the leading edge.
 *
 * On the current day the element that scrolls carries `data-odeon-axis`, so the frame's runtime
 * keeps the line of the current minute (`.schedule-now`) in place and brings it into view.
 */
import {
  timetableAxis,
  timetableDrawnMinutes,
  timetableLanes,
  timetableRows,
  type PlaceItem,
  type SessionItem,
} from "@openodeon/schema";
import { sessionIsLabelOnly } from "../../sessions.tsx";
import type { AppContext } from "../contract.ts";
import { Icon } from "../ui.tsx";
import { instant, isOn, isOver, statusLabel, type ScheduleTimes } from "./schedule-time.tsx";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export interface TimetableMetrics {
  /** From the leading edge to the first hour line, which leaves room for half its label. */
  leading: number;
  trailing: number;
  ruler: number;
  /** A lane's name. */
  header: number;
  row: number;
  hourWidth: number;
  laneSpacing: number;
}

/**
 * The app's metrics at the default text size. `leading` and `trailing` are what the app adds to
 * the block's inset, which the stylesheet adds (`--inset`).
 */
export const TIMETABLE_METRICS: TimetableMetrics = {
  leading: 14,
  trailing: 14,
  ruler: 28,
  header: 30,
  row: 62,
  hourWidth: 240,
  laneSpacing: 10,
};

export interface TimetableLane {
  /** The place, or empty for sessions at no known place. */
  id: string;
  name: string;
  y: number;
  favorites: number;
}

export interface TimetableCard {
  session: SessionItem;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TimetableLayout {
  /** The hour the ruler starts on. */
  axisStart: number;
  hours: number;
  width: number;
  height: number;
  lanes: TimetableLane[];
  cards: TimetableCard[];
  /** Where an hour of the ruler is, from the leading edge. */
  x(hours: number): number;
  /** Where an instant is, or undefined outside the day's hours. */
  xOf(at: number): number | undefined;
}

const start = (s: SessionItem) => instant(s.startsAt);
const drawn = (s: SessionItem) =>
  timetableDrawnMinutes({ startsAt: s.startsAt!, endsAt: s.endsAt });

/**
 * Where everything of one day's timetable goes. The lanes, their order and the ruler are the
 * schema's (`timetableLanes`, `timetableAxis`, CONTRACT.md "Timetables"): a lane per place that
 * one of the sessions given is at and one for sessions at no known place, the lane with the
 * earliest session still to end first. Within a lane, sessions take the first row free at their
 * start.
 *
 * `sessions`: one day's, as the filters leave them, each with a start, by start. `now`: the
 * current instant when the day is the current festival day, else undefined.
 */
export function timetableLayout(input: {
  sessions: SessionItem[];
  places: readonly PlaceItem[];
  noPlace: string;
  favorites: ReadonlySet<string>;
  now: number | undefined;
  timeZone: string;
  metrics: TimetableMetrics;
}): TimetableLayout {
  const { sessions, places, favorites, now, metrics } = input;
  const timed = sessions.map((s) => ({ ...s, startsAt: s.startsAt! }));
  const axis = timetableAxis(timed, input.timeZone) ?? { start: 0, end: HOUR };
  const axisStart = axis.start;
  const hours = Math.round((axis.end - axis.start) / HOUR);

  const known = new Map(places.map((p) => [p.id, p]));
  const byPlace = new Map<string, SessionItem[]>();
  for (const s of sessions) {
    const key = s.placeId && known.has(s.placeId) ? s.placeId : "";
    byPlace.set(key, [...(byPlace.get(key) ?? []), s]);
  }
  const order = timetableLanes(
    timed,
    places.map((p) => p.id),
    now,
  ).map((lane) => lane ?? "");

  const lanes: TimetableLane[] = [];
  const cards: TimetableCard[] = [];
  let y = metrics.ruler + 6;
  for (const id of order) {
    const held = byPlace.get(id) ?? [];
    lanes.push({
      id,
      name: known.get(id)?.name ?? input.noPlace,
      y,
      favorites: held.filter((s) => favorites.has(`session:${s.id}`)).length,
    });
    y += metrics.header;
    const rows = timetableRows(held.map((s) => ({ startsAt: s.startsAt!, endsAt: s.endsAt })));
    held.forEach((s, i) => {
      const a = start(s);
      cards.push({
        session: s,
        x: metrics.leading + ((a - axisStart) / HOUR) * metrics.hourWidth,
        y: y + rows[i]! * metrics.row + 4,
        width: Math.max(40, (drawn(s) / 60) * metrics.hourWidth - 4),
        height: metrics.row - 10,
      });
    });
    y += Math.max(1, ...rows.map((row) => row + 1)) * metrics.row + metrics.laneSpacing;
  }

  const x = (h: number) => metrics.leading + h * metrics.hourWidth;
  return {
    axisStart,
    hours,
    width: metrics.leading + hours * metrics.hourWidth + metrics.trailing,
    height: y - metrics.laneSpacing,
    lanes,
    cards,
    x,
    xOf(at) {
      const h = (at - axisStart) / HOUR;
      return h >= 0 && h <= hours ? x(h) : undefined;
    },
  };
}

/** A heart with a number in it (`FavoriteCountBadge`): the favorites on a day or in a place. */
export function FavoriteCount({ count, small }: { count: number; small?: boolean }) {
  return (
    <span class={`oa-schedule-count${small ? " oa-schedule-count-small" : ""}`} aria-hidden="true">
      <Icon name="heart" filled />
      <b class={count > 9 ? "oa-schedule-count-many" : undefined}>{count > 9 ? "9+" : count}</b>
    </span>
  );
}

const px = (n: number) => `${Math.round(n * 100) / 100}px`;
/** A distance from the leading edge of the grid, past the block's inset. */
const fromEdge = (n: number) => `calc(var(--inset) + ${px(n)})`;
const iso = (at: number) => new Date(at).toISOString().replace(".000Z", "Z");

/**
 * The grid. `sessions`: the day's that have a start, by start. `label` names the region that
 * scrolls. The card of a session that is on has an outline: for `ctx.now`, and from the runtime's
 * `data-odeon-now` after that.
 */
export function TimetableGrid({
  ctx,
  times,
  sessions,
  isToday,
  label,
  noPlace,
}: {
  ctx: AppContext;
  times: ScheduleTimes;
  sessions: SessionItem[];
  isToday: boolean;
  label: string;
  noPlace: string;
}) {
  const now = ctx.now.getTime();
  const m = TIMETABLE_METRICS;
  const plan = timetableLayout({
    sessions,
    places: ctx.data.query({ source: "places", sort: "position" }) as PlaceItem[],
    noPlace,
    favorites: ctx.favorites,
    now: isToday ? now : undefined,
    timeZone: ctx.timeZone,
    metrics: m,
  });
  const nowX = isToday ? plan.xOf(now) : undefined;
  const hours = Array.from({ length: plan.hours + 1 }, (_, h) => h);
  return (
    <div class="oa-schedule-grid" style={`block-size:${px(plan.height)}`}>
      <div
        class="oa-schedule-scroll"
        role="region"
        aria-label={label}
        tabindex={0}
        data-odeon-axis={isToday ? iso(plan.axisStart) : undefined}
        data-odeon-axis-minutes={isToday ? plan.hours * 60 : undefined}
      >
        <div
          class="oa-schedule-canvas"
          style={`inline-size:calc(var(--inset)*2 + ${px(plan.width)});block-size:${px(plan.height)}`}
        >
          <div aria-hidden="true">
            {hours.map((h) => (
              <>
                <i class="oa-schedule-line" style={`inset-inline-start:${fromEdge(plan.x(h))}`} />
                {h < plan.hours ? (
                  <i
                    class="oa-schedule-line oa-schedule-line-half"
                    style={`inset-inline-start:${fromEdge(plan.x(h + 0.5))}`}
                  />
                ) : null}
              </>
            ))}
            {hours.map((h) => (
              <span
                class="oa-schedule-hour"
                style={`inset-inline-start:${fromEdge(plan.x(h) - 40)}`}
              >
                {times.hour(plan.axisStart + h * HOUR)}
              </span>
            ))}
          </div>
          {plan.cards.map(({ session: s, ...frame }) => {
            const favorite = ctx.favorites.has(`session:${s.id}`);
            const color = s.categoryId
              ? ctx.data.get("categories", s.categoryId)?.color
              : undefined;
            const over = isOver(s, now) && times.dayOf(s) === times.today;
            return (
              <div
                class={`oa-schedule-slot${over ? " oa-schedule-over" : ""}${s.cancelledAt ? " oa-schedule-cancelled" : ""}${sessionIsLabelOnly(s) ? " oa-schedule-label-only" : ""}${favorite ? " oa-schedule-slot-favorite" : ""}`}
                data-session-id={s.id}
                data-cancelled={s.cancelledAt ? true : undefined}
                data-odeon-now={isOn(s, now) ? "" : undefined}
                style={`inset-inline-start:${fromEdge(frame.x)};inset-block-start:${px(frame.y)};inline-size:${px(frame.width)};block-size:${px(frame.height)}${color ? `;--category:${color}` : ""}`}
              >
                <div class="oa-schedule-slot-text">
                  <span class="oa-schedule-slot-title">{s.title}</span>
                  <time
                    class="oa-schedule-slot-time"
                    datetime={s.startsAt}
                    data-odeon-time-end={s.endsAt}
                  >
                    {statusLabel(ctx, s) ? `${statusLabel(ctx, s)!.text} · ` : ""}
                    {times.range(instant(s.startsAt), instant(s.endsAt))}
                  </time>
                </div>
                {favorite ? (
                  <span class="oa-schedule-slot-heart" aria-hidden="true">
                    <Icon name="heart" filled />
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
        {nowX !== undefined ? (
          <div
            class="schedule-now"
            aria-hidden="true"
            style={`--m:${Math.floor((now - plan.axisStart) / MINUTE)}`}
          >
            <span class="oa-schedule-now-time">
              <b>{times.time(now)}</b>
            </span>
          </div>
        ) : null}
      </div>
      <div class="oa-schedule-lanes">
        {plan.lanes.map((lane) => (
          <div class="oa-schedule-lane" style={`inset-block-start:${px(lane.y)}`}>
            <div class="oa-schedule-lane-name">
              <h4>{lane.name}</h4>
              {lane.favorites > 0 ? <FavoriteCount count={lane.favorites} /> : null}
            </div>
            <i />
          </div>
        ))}
      </div>
    </div>
  );
}
