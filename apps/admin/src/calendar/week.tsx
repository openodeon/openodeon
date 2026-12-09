/**
 * A week as seven day columns and a row for each hour of the festival day, from the edition's
 * `dayStartsAt`. A session sits in the hour it starts in, one under the other in start order, with
 * its time, its place and its name on two lines, so a festival's busy nights stay readable however
 * many stages play at once. An hour of a day with more than fit shows "+N more", which opens the
 * rest in place. An hour nothing starts in on any day of the week is a thin row. Sessions with a
 * day and no time sit in a row above the hours. A day outside the edition's dates with nothing in
 * it is a narrow column. Filtered by one place, it is that room's diary.
 *
 * An empty part of an hour adds a session at that time, the quarter hour given by the height, or
 * for the time dragged over; a session dragged to another hour moves there, at the quarter hour the
 * pointer is on.
 */
import { cn } from "@openodeon/ui";
import { TriangleAlert } from "lucide-react";
import { useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import type { Resource } from "../content/resources.ts";
import { useT } from "../i18n/i18n.tsx";
import { SessionChip, SessionRow, type ChipInfo } from "./chip.tsx";
import type { DragState, Drawing } from "./drag.ts";
import { byHour, type DayRules, type Placed } from "./model.ts";
import { CAL } from "./strings.ts";

/** The most sessions an hour of a day shows; past it, one less and "+N more". */
const FIT = 6;
const HOURS = Array.from({ length: 24 }, (_, h) => h);

export interface WeekProps {
  days: readonly string[];
  today: string;
  rules: DayRules;
  byDay: ReadonlyMap<string, Placed[]>;
  info: (p: Placed) => ChipInfo;
  inside: (day: string) => boolean;
  canWrite: boolean;
  drag: DragState | null;
  drawing: Drawing | null;
  startDrag: (e: PointerEvent<HTMLElement>, item: Resource) => void;
  startDraw: (e: PointerEvent<HTMLElement>, day: string) => void;
  clickSlot: (
    e: { clientY: number; target: EventTarget; currentTarget: HTMLElement },
    day: string,
  ) => void;
  /** A time of day ("20:00") of an instant, and the label of a whole hour of the axis. */
  time: (at: number) => string;
  hourLabel: (minutesFromDayStart: number) => string;
  /** The column heading: a weekday, short, and the day's number. */
  heading: (day: string) => { weekday: string; date: string; full: string };
}

export function WeekView(props: WeekProps) {
  const t = useT();
  const { days, rules, byDay: placedByDay, info, drag, canWrite } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const header = useRef<HTMLDivElement>(null);
  // The hours of a day opened past "+N more", as `day:hour`.
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const toggle = (key: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  const hours = new Map(days.map((d) => [d, byHour(placedByDay.get(d) ?? [], d, rules)] as const));
  const busy = new Set(days.flatMap((d) => [...hours.get(d)!.keys()]));
  const untimed = days.map((d) => (placedByDay.get(d) ?? []).filter((p) => p.start === undefined));
  // A day outside the edition with nothing in it gives its width to the others.
  const narrow = (d: string) => !props.inside(d) && !(placedByDay.get(d)?.length ?? 0);
  const columns = {
    gridTemplateColumns: `4.5rem ${days.map((d) => (narrow(d) ? "2.75rem" : "minmax(8.5rem,1fr)")).join(" ")}`,
  };

  // Opens on the week's first hour with a session in it, or on the morning.
  const first = Math.min(...busy);
  const morning = Math.floor(
    ((((9 * 60 - toMinutes(rules.dayStartsAt)) % 1440) + 1440) % 1440) / 60,
  );
  const opening = Number.isFinite(first) ? first : morning;
  const openedOn = useRef<string | null>(null);
  useLayoutEffect(() => {
    // Once per week shown: moving a session must not scroll the grid under the pointer.
    if (openedOn.current === days[0] || !scroller.current) return;
    openedOn.current = days[0]!;
    const row = scroller.current.querySelector<HTMLElement>(`[data-cal-hour="${opening}"]`);
    if (row) scroller.current.scrollTop = row.offsetTop - (header.current?.offsetHeight ?? 0);
  });

  return (
    <div className="overflow-hidden rounded-lg border bg-surface">
      <div
        ref={scroller}
        data-cal-scroll=""
        className="relative max-h-[75vh] overflow-auto overscroll-contain"
      >
        <div ref={header} className="sticky top-0 z-30 border-b bg-surface">
          <div className="grid" style={columns}>
            <div aria-hidden="true" />
            {days.map((d) => {
              const h = props.heading(d);
              return (
                <div
                  key={d}
                  className={cn(
                    "flex min-w-0 flex-col items-center gap-0.5 border-s px-1 py-2",
                    !props.inside(d) && "bg-muted/40",
                  )}
                >
                  <span className="ui-label" aria-hidden="true">
                    {h.weekday}
                  </span>
                  <span
                    aria-hidden="true"
                    className={cn(
                      "flex size-7 items-center justify-center rounded-full text-sm font-semibold tabular-nums",
                      d === props.today && "bg-primary text-primary-foreground",
                    )}
                  >
                    {h.date}
                  </span>
                  <span className="sr-only">{h.full}</span>
                </div>
              );
            })}
          </div>
          <div className="grid border-t" style={columns}>
            <div className="flex items-start justify-end px-1.5 py-2 text-end text-[0.6875rem] leading-tight text-muted-foreground">
              {t(CAL.allDay)}
            </div>
            {days.map((d, k) => (
              <ul
                key={d}
                data-cal-day={d}
                aria-label={`${props.heading(d).full}, ${t(CAL.allDay)}`}
                className={cn(
                  "flex max-h-24 min-h-9 min-w-0 flex-col gap-1 overflow-y-auto border-s p-1",
                  !props.inside(d) && "bg-muted/40",
                  drag?.target?.day === d &&
                    drag.target.minutes === undefined &&
                    "bg-accent/60 outline-2 -outline-offset-2 outline-ring",
                )}
              >
                {untimed[k]!.map((p) => (
                  <li key={p.item.id} className="flex min-w-0 flex-col">
                    <SessionChip
                      info={info(p)}
                      dragging={drag?.item.id === p.item.id}
                      onPointerDown={canWrite ? (e) => props.startDrag(e, p.item) : undefined}
                    />
                  </li>
                ))}
              </ul>
            ))}
          </div>
        </div>
        <div className="grid" style={columns}>
          {HOURS.map((h) => [
            <div
              key={`h${h}`}
              data-cal-hour={h}
              aria-hidden="true"
              className={cn(
                "px-1.5 text-end text-[0.6875rem] whitespace-nowrap text-muted-foreground tabular-nums",
                h > 0 && "border-t",
                busy.has(h) ? "py-1.5" : "py-0.5",
              )}
            >
              {props.hourLabel(h * 60)}
            </div>,
            ...days.map((d) => (
              <HourCell
                key={`${d}:${h}`}
                {...props}
                day={d}
                hour={h}
                placed={hours.get(d)!.get(h) ?? []}
                quiet={!busy.has(h)}
                open={open.has(`${d}:${h}`)}
                toggle={() => toggle(`${d}:${h}`)}
              />
            )),
          ])}
        </div>
      </div>
    </div>
  );
}

const toMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Where a minute of an hour is, from its top, as a share of its height. */
const at = (minutes: number, hour: number) =>
  `${(Math.min(Math.max(minutes - hour * 60, 0), 60) / 60) * 100}%`;

function HourCell({
  day,
  hour,
  placed,
  quiet,
  open,
  toggle,
  ...props
}: WeekProps & {
  day: string;
  hour: number;
  placed: Placed[];
  /** Nothing starts in this hour on any day of the week. */
  quiet: boolean;
  open: boolean;
  toggle: () => void;
}) {
  const t = useT();
  const { info, drag, drawing, canWrite } = props;
  const creates = canWrite && props.inside(day);
  const from = hour * 60;
  const label = `${props.heading(day).full}, ${props.hourLabel(from)}`;
  // At the same time, by place, so a stage's sessions are easy to follow down the week.
  const rows = placed
    .map((p) => ({ p, c: info(p) }))
    .sort(
      (a, b) => a.p.start! - b.p.start! || (a.c.placeName ?? "").localeCompare(b.c.placeName ?? ""),
    );
  const shown = open || rows.length <= FIT ? rows : rows.slice(0, FIT - 1);
  const hidden = rows.length - shown.length;
  const target =
    drag?.target?.day === day &&
    drag.target.minutes !== undefined &&
    drag.target.minutes >= from &&
    drag.target.minutes < from + 60
      ? drag.target.minutes
      : undefined;
  const drawn =
    drawing?.day === day && drawing.from < from + 60 && drawing.to > from ? drawing : null;
  return (
    <div
      data-cal-day={day}
      data-cal-timed=""
      data-cal-from={from}
      data-cal-span={60}
      role="group"
      aria-label={label}
      onPointerDown={creates ? (e) => props.startDraw(e, day) : undefined}
      onClick={creates ? (e) => props.clickSlot(e, day) : undefined}
      className={cn(
        "relative flex min-w-0 flex-col gap-1 border-s",
        hour > 0 && "border-t",
        quiet ? "min-h-6 p-0.5" : "min-h-10 p-1",
        !props.inside(day) && "bg-muted/40",
        creates && "cursor-cell",
        target !== undefined && "bg-accent/50",
      )}
    >
      {shown.length ? (
        <ul className="flex min-w-0 flex-col gap-1">
          {shown.map(({ p, c }) => (
            <li key={p.item.id} className="flex min-w-0 flex-col">
              <SessionRow
                info={c}
                detail={[
                  `${props.time(p.start!)}${p.hasEnd ? `–${props.time(p.end!)}` : ""}`,
                  p.doors !== undefined && p.doors < p.start!
                    ? t(CAL.doors, { time: props.time(p.doors) })
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                dragging={drag?.item.id === p.item.id}
                onPointerDown={canWrite ? (e) => props.startDrag(e, p.item) : undefined}
              />
            </li>
          ))}
        </ul>
      ) : null}
      {rows.length > FIT ? (
        <button
          type="button"
          aria-expanded={open}
          aria-label={open ? undefined : t(CAL.moreOn, { count: hidden, day: label })}
          onClick={toggle}
          className="inline-flex items-center gap-1 self-start rounded px-1.5 py-0.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          {open ? t(CAL.fewer) : t(CAL.more, { count: hidden })}
          {/* An overlap among the sessions it hides shows on the button. */}
          {!open && rows.slice(shown.length).some((r) => r.c.clashes.length) ? (
            <TriangleAlert aria-hidden="true" className="size-3 text-warning" />
          ) : null}
        </button>
      ) : null}
      {drawn ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0.5 z-10 rounded-sm bg-accent/70 outline-2 -outline-offset-2 outline-ring"
          style={{
            top: at(drawn.from, hour),
            bottom: `calc(100% - ${at(drawn.to, hour)})`,
          }}
        >
          {drawn.from >= from ? (
            <span className="m-0.5 inline-block rounded bg-surface px-1 text-[0.6875rem] font-medium tabular-nums shadow-sm">
              {props.hourLabel(drawn.from)}–{props.hourLabel(drawn.to)}
            </span>
          ) : null}
        </div>
      ) : null}
      {target !== undefined && drag ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 z-20 border-t-2 border-ring"
          style={{ top: at(target, hour) }}
        >
          <span className="absolute start-0.5 -top-2.5 rounded bg-primary px-1 text-[0.6875rem] font-medium text-primary-foreground tabular-nums shadow-sm">
            {props.hourLabel(target)}
          </span>
        </div>
      ) : null}
    </div>
  );
}
