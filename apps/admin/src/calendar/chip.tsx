/**
 * A session on the calendar: a link to it, in its category's colour, with its time and name. A
 * draft is outlined with a dashed line and no fill, a published one is filled; a scheduled one
 * carries a clock. Cancelled is struck through, postponed in italics, sold out has its mark, and an
 * overlap at the same place a warning. What a mark means is also said in words, to screen readers
 * and in the tooltip.
 */
import { cn } from "@openodeon/ui";
import { Link } from "@tanstack/react-router";
import { Ban, CalendarX2, Clock, TicketX, TriangleAlert } from "lucide-react";
import type { CSSProperties, PointerEvent, ReactNode } from "react";
import type { Resource } from "../content/resources.ts";
import { isCancelled, publicationState, ST } from "../content/status.tsx";
import { useT } from "../i18n/i18n.tsx";
import { CAL } from "./strings.ts";

/** What the calendar knows of a session beyond the item: its names and its overlaps. */
export interface ChipInfo {
  item: Resource;
  title: string;
  href: string;
  /** Its category's colour (`#rrggbb`), when it has one. */
  color?: string;
  /** The time shown before the title ("20:00"), for a session with one. */
  time?: string;
  placeName?: string;
  /** Names of the sessions at the same place it overlaps. */
  clashes: string[];
}

/** The parts of a chip's name that only a mark shows: its state, its flags, its overlaps. */
export function useChipWords() {
  const t = useT();
  return (info: ChipInfo): string[] => {
    const i = info.item;
    const state = publicationState(i);
    return [
      state === "draft" ? t(ST.draft) : state === "scheduled" ? t(ST.scheduledShort) : null,
      typeof i.cancelledAt === "string" ? t(ST.cancelled) : null,
      typeof i.postponedAt === "string" ? t(ST.postponed) : null,
      i.availability === "soldOut" ? t(CAL.soldOut) : null,
      info.clashes.length ? t(CAL.clash, { names: info.clashes.join(", ") }) : null,
    ].filter((x): x is string => x !== null);
  };
}

/** The colours of a session in its category's colour: a tint to fill with, the colour to edge with. */
export function chipColors(color: string | undefined, draft: boolean): CSSProperties {
  const c = color ?? "var(--border-strong)";
  return {
    borderInlineStartColor: c,
    ...(draft
      ? { borderColor: `color-mix(in oklab, ${c} 55%, var(--border))` }
      : { backgroundColor: `color-mix(in oklab, ${c} 16%, var(--surface))` }),
  };
}

function Marks({ info }: { info: ChipInfo }) {
  const i = info.item;
  const marks: ReactNode[] = [];
  const icon = "size-3 shrink-0";
  if (publicationState(i) === "scheduled") marks.push(<Clock key="s" className={icon} />);
  if (typeof i.cancelledAt === "string") marks.push(<Ban key="c" className={icon} />);
  if (typeof i.postponedAt === "string") marks.push(<CalendarX2 key="p" className={icon} />);
  if (i.availability === "soldOut") marks.push(<TicketX key="o" className={icon} />);
  if (info.clashes.length) {
    marks.push(<TriangleAlert key="x" className={cn(icon, "text-warning")} />);
  }
  return marks.length ? (
    <span aria-hidden="true" className="flex shrink-0 items-center gap-0.5 text-muted-foreground">
      {marks}
    </span>
  ) : null;
}

/** The look a session has wherever the calendar shows it. */
function chipClass(info: ChipInfo, dragging: boolean) {
  const i = info.item;
  return cn(
    "group/chip relative flex min-w-0 rounded-md border border-s-[3px] text-start text-xs leading-tight text-foreground outline-none",
    "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background",
    "motion-safe:transition-[box-shadow,opacity] hover:shadow-sm",
    publicationState(i) === "draft" ? "border-dashed bg-surface" : "border-transparent",
    isCancelled(i) && "opacity-70",
    info.clashes.length > 0 && "ring-1 ring-warning",
    dragging && "opacity-40",
  );
}

interface ChipProps {
  info: ChipInfo;
  /** The session is being dragged: it stays in place, faded. */
  dragging?: boolean;
  onPointerDown?: (e: PointerEvent<HTMLElement>) => void;
}

/** A session in a month's day: one line, its time and its name. */
export function SessionChip({ info, dragging = false, onPointerDown }: ChipProps) {
  const words = useChipWords()(info);
  const i = info.item;
  return (
    <Link
      to={info.href}
      draggable={false}
      onPointerDown={onPointerDown}
      title={[info.title, info.placeName, ...words].filter(Boolean).join(" · ")}
      className={cn(chipClass(info, dragging), "items-center gap-1 px-1.5 py-1")}
      style={chipColors(info.color, publicationState(i) === "draft")}
      data-session={i.id}
    >
      {info.time ? (
        <span className="shrink-0 font-medium tabular-nums text-muted-foreground">{info.time}</span>
      ) : null}
      <span
        className={cn(
          "min-w-0 flex-1 truncate font-medium",
          typeof i.cancelledAt === "string" && "line-through",
          typeof i.postponedAt === "string" && "italic",
        )}
      >
        {info.title}
      </span>
      <Marks info={info} />
      {words.length ? <span className="sr-only">, {words.join(", ")}</span> : null}
    </Link>
  );
}

/**
 * A session in an hour of a week's day: its time and its place on a first line with its marks, its
 * name below. Its end and its doors are in its tooltip.
 */
export function SessionRow({
  info,
  dragging = false,
  onPointerDown,
  detail,
}: ChipProps & {
  /** What the tooltip adds to its time: its end, its doors. */
  detail: string;
}) {
  const words = useChipWords()(info);
  const i = info.item;
  return (
    <Link
      to={info.href}
      draggable={false}
      onPointerDown={onPointerDown}
      title={[detail, info.title, info.placeName, ...words].filter(Boolean).join(" · ")}
      className={cn(chipClass(info, dragging), "flex-col gap-px px-1.5 py-1")}
      style={chipColors(info.color, publicationState(i) === "draft")}
      data-session={i.id}
    >
      <span className="flex min-w-0 items-center gap-1 text-[0.6875rem] text-muted-foreground">
        <span className="shrink-0 font-medium tabular-nums">{info.time}</span>
        {info.placeName ? (
          <span className="min-w-0 flex-1 truncate">· {info.placeName}</span>
        ) : null}
        <span className="ms-auto">
          <Marks info={info} />
        </span>
      </span>
      <span
        className={cn(
          "truncate font-medium",
          typeof i.cancelledAt === "string" && "line-through",
          typeof i.postponedAt === "string" && "italic",
        )}
      >
        {info.title}
      </span>
      {words.length ? <span className="sr-only">, {words.join(", ")}</span> : null}
    </Link>
  );
}
