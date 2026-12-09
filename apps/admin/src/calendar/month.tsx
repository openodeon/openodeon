/**
 * A month as a grid of weeks from the locale's first weekday. A day holds its sessions as chips in
 * start order, those without a time first; one with more than fit shows "+N more", which opens the
 * whole day. A venue's seasons run along the top of their days. An empty part of a day adds a
 * session on it; a session dragged onto a day moves there at the time of day it has.
 */
import { monthGrid } from "@openodeon/schema";
import { cn, Popover, PopoverContent, PopoverTrigger } from "@openodeon/ui";
import { Plus, TriangleAlert } from "lucide-react";
import type { MouseEvent, PointerEvent } from "react";
import type { Resource } from "../content/resources.ts";
import { useT } from "../i18n/i18n.tsx";
import { SessionChip, type ChipInfo } from "./chip.tsx";
import type { DragState } from "./drag.ts";
import type { Placed } from "./model.ts";
import { CAL } from "./strings.ts";

/** The most chips a day shows; past it, one less and "+N more". */
const FIT = 3;

export interface SeasonBand {
  id: string;
  name: string;
  startsOn: string;
  endsOn: string;
}

export interface MonthProps {
  month: string;
  /** ISO weekday the weeks start on. */
  first: number;
  today: string;
  days: ReadonlyMap<string, Placed[]>;
  info: (p: Placed) => ChipInfo;
  /** Whether a day is one of the edition's (always, for a venue). */
  inside: (day: string) => boolean;
  seasons: readonly SeasonBand[];
  canWrite: boolean;
  drag: DragState | null;
  startDrag: (e: PointerEvent<HTMLElement>, item: Resource) => void;
  onCreate: (day: string) => void;
  /** Day names: the weekday headings, short, and a day in full. */
  weekday: (isoWeekday: number) => string;
  dayLabel: (day: string) => string;
}

/** Whether a click landed on the day itself, not on what it holds. */
const onEmpty = (e: MouseEvent) => !(e.target as Element).closest("a, button");

export function MonthView(props: MonthProps) {
  const t = useT();
  const { month, first, today, days, info, drag, canWrite } = props;
  const weeks = monthGrid(month, first);
  const heads = Array.from({ length: 7 }, (_, i) => ((first - 1 + i) % 7) + 1);
  return (
    <div className="overflow-x-auto rounded-lg border bg-surface">
      <div className="min-w-[44rem]">
        <div aria-hidden="true" className="grid grid-cols-7 border-b">
          {heads.map((w) => (
            <div key={w} className="ui-label px-2 py-2">
              {props.weekday(w)}
            </div>
          ))}
        </div>
        <ol className="grid grid-cols-7">
          {weeks.flat().map((day, k) => {
            const edge = k % 7 === 6 ? "" : "border-e";
            const last = k >= weeks.length * 7 - 7 ? "" : "border-b";
            if (!day) {
              return (
                <li
                  key={`x${k}`}
                  aria-hidden="true"
                  className={cn("min-h-32 bg-muted/40", edge, last)}
                />
              );
            }
            const placed = days.get(day) ?? [];
            const shown = placed.length > FIT ? placed.slice(0, FIT - 1) : placed;
            const inside = props.inside(day);
            const creates = canWrite && inside;
            const target = drag?.target?.day === day;
            const seasons = props.seasons.filter((s) => s.startsOn <= day && day <= s.endsOn);
            const label = props.dayLabel(day);
            return (
              <li
                key={day}
                data-cal-day={day}
                aria-label={label}
                onClick={creates ? (e) => onEmpty(e) && props.onCreate(day) : undefined}
                className={cn(
                  "group/day relative flex min-h-32 min-w-0 flex-col gap-1 p-1.5",
                  edge,
                  last,
                  !inside && "bg-muted/40",
                  creates && "cursor-cell",
                  target && "bg-accent/60 outline-2 -outline-offset-2 outline-ring",
                )}
              >
                {seasons.length ? (
                  <span aria-hidden="true" className="absolute inset-x-0 top-0 h-1 bg-primary/15" />
                ) : null}
                <span className="flex items-center justify-between gap-1">
                  <span
                    aria-hidden="true"
                    className={cn(
                      "flex size-6 items-center justify-center rounded-full text-xs font-medium tabular-nums",
                      day === today
                        ? "bg-primary text-primary-foreground"
                        : inside
                          ? "text-foreground"
                          : "text-muted-foreground",
                    )}
                  >
                    {Number(day.slice(8))}
                  </span>
                  {/* A season is named where it starts and at the start of each week it runs. */}
                  {seasons.length && (seasons.some((s) => s.startsOn === day) || k % 7 === 0) ? (
                    <span
                      className="min-w-0 truncate text-[0.6875rem] text-muted-foreground"
                      title={seasons.map((s) => t(CAL.season, { name: s.name })).join(", ")}
                    >
                      <span className="sr-only">
                        {seasons.map((s) => t(CAL.season, { name: s.name })).join(", ")}
                      </span>
                      <span aria-hidden="true">{seasons.map((s) => s.name).join(", ")}</span>
                    </span>
                  ) : null}
                  {creates ? (
                    <Plus
                      aria-hidden="true"
                      className="size-3.5 shrink-0 text-muted-foreground opacity-0 group-hover/day:opacity-100"
                    />
                  ) : null}
                </span>
                {shown.length ? (
                  <ul className="flex min-w-0 flex-col gap-1">
                    {shown.map((p) => (
                      <li key={p.item.id} className="flex min-w-0 flex-col">
                        <SessionChip
                          info={info(p)}
                          dragging={drag?.item.id === p.item.id}
                          onPointerDown={canWrite ? (e) => props.startDrag(e, p.item) : undefined}
                        />
                      </li>
                    ))}
                  </ul>
                ) : null}
                {placed.length > shown.length ? (
                  <MoreOnDay
                    count={placed.length - shown.length}
                    label={label}
                    placed={placed}
                    {...props}
                  />
                ) : null}
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}

/** "+N more": the whole day in a popover. */
function MoreOnDay({
  count,
  label,
  placed,
  info,
  drag,
  canWrite,
  startDrag,
}: MonthProps & { count: number; label: string; placed: Placed[] }) {
  const t = useT();
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t(CAL.moreOn, { count, day: label })}
          className="inline-flex items-center gap-1 self-start rounded px-1.5 py-0.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          {t(CAL.more, { count })}
          {/* An overlap among the sessions it hides shows on the button. */}
          {placed.slice(-count).some((p) => info(p).clashes.length) ? (
            <TriangleAlert aria-hidden="true" className="size-3 text-warning" />
          ) : null}
        </button>
      </PopoverTrigger>
      <PopoverContent className="flex w-72 flex-col gap-2">
        <p className="text-sm font-medium">{label}</p>
        <ul className="flex max-h-80 flex-col gap-1 overflow-y-auto">
          {placed.map((p) => (
            <li key={p.item.id} className="flex min-w-0 flex-col">
              <SessionChip
                info={info(p)}
                dragging={drag?.item.id === p.item.id}
                onPointerDown={canWrite ? (e) => startDrag(e, p.item) : undefined}
              />
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
