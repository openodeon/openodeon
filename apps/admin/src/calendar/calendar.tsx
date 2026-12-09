/**
 * The sessions of an edition as a calendar, next to their table: a month, or a week of day columns
 * on a time axis, filtered by place, category and publication state as the table is. The address
 * says what is shown (`?view=calendar&month=2026-12` or `&week=2026-12-07`, the filters as the
 * table names them), so a link opens the same view. A dated edition's calendar stays within the
 * months or weeks of its dates; a venue's runs on.
 *
 * Who may edit content adds a session by clicking an empty day or time and moves one by dragging
 * it; a move shows at once, can be undone, and goes back with the reason when the server refuses
 * it. Others read. Sessions at one place whose times overlap are marked, and listed above.
 */
import {
  addDays,
  addMonths,
  DAY_STARTS_AT_DEFAULT,
  festivalDay,
  firstWeekday,
  monthOf,
  weekStart,
} from "@openodeon/schema";
import { Alert, Button, cn, Skeleton, useToast } from "@openodeon/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { ChevronDown, ChevronLeft, ChevronRight, Plus, TriangleAlert, X } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { errorCode } from "../api/client.ts";
import { useOrg } from "../auth/session.tsx";
import { isVenue, itemLabel, useEventCtx, useLookup } from "../content/context.tsx";
import { contentKeys } from "../content/queries.ts";
import { resourceApi, type Resource } from "../content/resources.ts";
import { publicationState, ST, StateDot } from "../content/status.tsx";
import { errorMessage } from "../i18n/errors.ts";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { DL } from "../lists/data-list.tsx";
import { FilterPill } from "../lists/filter-pill.tsx";
import { Segmented } from "../lists/segmented.tsx";
import { useNow } from "../shell/now.ts";
import { FilterBar, PrimaryActionButton, TopBarActions } from "../shell/page.tsx";
import type { ChipInfo } from "./chip.tsx";
import { putInMonths, useCalendarMonths } from "./data.ts";
import { useDrawTime, useSessionDrag, type DropTarget } from "./drag.ts";
import {
  applyPatch,
  byDay,
  findClashes,
  instantAt,
  monthRange,
  place,
  monthsOf,
  moveToDay,
  moveToTime,
  undoPatch,
  weekDays,
  type DayRules,
  type MovePatch,
  type Placed,
} from "./model.ts";
import { MonthView, type SeasonBand } from "./month.tsx";
import { CAL } from "./strings.ts";
import { WeekView } from "./week.tsx";

export interface SessionCalendarProps {
  /** A session's name, as the table shows it. */
  title: (item: Resource) => string;
  itemLink: (item: Resource) => string;
  /** The new session's page; the calendar adds what it prefills. */
  newLink: string;
  canWrite: boolean;
}

/** What the calendar shows, as the address says it. */
interface CalendarView {
  scale: "month" | "week";
  /** The month (`YYYY-MM`), or the week's first day. */
  at: string;
  place: string;
  category: string;
  status: string;
}

const STATUSES = ["published", "draft", "scheduled"];
const text = (v: unknown) => (typeof v === "string" ? v : "");
const isMonth = (v: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const uuidLike = (v: string) => (/^[0-9a-f-]{36}$/i.test(v) ? v : "");

/** A date within the edition's days, for a dated edition; any date for a venue. */
function clamp(day: string, bounds: [string, string] | null): string {
  if (!bounds) return day;
  return day < bounds[0] ? bounds[0] : day > bounds[1] ? bounds[1] : day;
}

export function SessionCalendar(props: SessionCalendarProps) {
  const t = useT();
  const f = useFormat();
  const toast = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const edition = ctx.edition!;
  const timeZone = edition.timeZone ?? ctx.timeZone;
  const dayStartsAt = edition.dayStartsAt ?? DAY_STARTS_AT_DEFAULT;
  const rules = useMemo((): DayRules => ({ timeZone, dayStartsAt }), [timeZone, dayStartsAt]);
  const bounds: [string, string] | null =
    edition.startsOn && edition.endsOn ? [edition.startsOn, edition.endsOn] : null;
  const venue = isVenue(ctx.event);
  const first = firstWeekday(f.locale);
  const today = festivalDay(useNow(), rules.timeZone, rules.dayStartsAt);
  const opening = clamp(today, bounds);

  // The view, from the address.
  const search = useLocation().search as Record<string, unknown>;
  const week = text(search.week);
  const month = text(search.month);
  const status = text(search.status);
  const view: CalendarView = {
    scale: isDay(week) ? "week" : "month",
    at: isDay(week)
      ? weekStart(clamp(week, bounds), first)
      : isMonth(month)
        ? monthOf(clamp(`${month}-01`, bounds && [`${monthOf(bounds[0])}-01`, bounds[1]]))
        : monthOf(opening),
    place: uuidLike(text(search.place)),
    category: uuidLike(text(search.category)),
    status: STATUSES.includes(status) ? status : "",
  };
  const set = (next: Partial<CalendarView>) => {
    const v = { ...view, ...next };
    void navigate({
      to: ".",
      search: (prev: Record<string, unknown>) => ({
        ...prev,
        view: "calendar",
        month: v.scale === "month" ? v.at : undefined,
        week: v.scale === "week" ? v.at : undefined,
        place: v.place || undefined,
        category: v.category || undefined,
        status: v.status || undefined,
      }),
      replace: true,
      resetScroll: false,
    } as never);
  };

  const days =
    view.scale === "week"
      ? weekDays(view.at)
      : (() => {
          const { from, to } = monthRange(view.at);
          const out: string[] = [];
          for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
          return out;
        })();
  const months = monthsOf(days);
  const loaded = useCalendarMonths(org.id, edition.id, months);

  const places = useLookup("place");
  const categories = useLookup("category");
  const seasonsLookup = useLookup(venue ? "season" : undefined);
  const placeName = (id: unknown) =>
    typeof id === "string" ? itemLabel("place", places.byId.get(id), ctx.locales) : undefined;

  // What is on screen: the loaded sessions of these days, through the filters.
  const span = `${days[0]}/${days.at(-1)}`;
  const inView = useMemo(() => {
    const [from, to] = span.split("/") as [string, string];
    return loaded.items.filter((i) => {
      const day = place(i, rules)?.day;
      return day !== undefined && from <= day && day <= to;
    });
  }, [loaded.items, span, rules]);
  const shown = inView.filter(
    (i) =>
      (!view.place || i.placeId === view.place) &&
      (!view.category || i.categoryId === view.category) &&
      (!view.status || publicationState(i) === view.status),
  );
  const placed = useMemo(() => byDay(shown, rules), [shown, rules]);
  // Overlaps are a place's whatever else the filters leave out: a draft still takes the room.
  const clashes = useMemo(() => findClashes(inView, rules), [inView, rules]);
  const placeClashes = clashes.clashes.filter((c) => !view.place || c.placeId === view.place);
  const byId = new Map(inView.map((i) => [i.id, i]));

  const info = (p: Placed): ChipInfo => ({
    item: p.item,
    title: props.title(p.item) || t(DL.untitled),
    href: props.itemLink(p.item),
    color:
      typeof p.item.categoryId === "string"
        ? (categories.byId.get(p.item.categoryId)?.color as string | undefined)
        : undefined,
    time:
      p.start !== undefined ? f.time(new Date(p.start).toISOString(), rules.timeZone) : undefined,
    placeName: view.place ? undefined : placeName(p.item.placeId),
    clashes: (clashes.with.get(p.item.id) ?? []).map(
      (id) => props.title(byId.get(id)!) || t(DL.untitled),
    ),
  });

  const sessionsApi = resourceApi("sessions");
  const whenLabel = (item: Resource) =>
    typeof item.startsAt === "string"
      ? f.dateTime(item.startsAt, rules.timeZone)
      : typeof item.day === "string"
        ? f.date(item.day, "long")
        : "";
  /** Writes a move, shown at once, and puts it back when the server refuses it. */
  const write = async (item: Resource, patch: MovePatch, undoable: boolean) => {
    const name = props.title(item) || t(DL.untitled);
    putInMonths(qc, org.id, edition.id, applyPatch(item, patch), rules);
    try {
      const saved = await sessionsApi.update(item.id, patch, { ifMatch: item.updatedAt });
      putInMonths(qc, org.id, edition.id, saved, rules);
      // The table and the pickers read the sessions too; the calendar's months are right already.
      await qc.invalidateQueries({
        queryKey: contentKeys.list(org.id, "sessions"),
        predicate: (q) => q.queryKey[4] !== "calendar",
      });
      await qc.invalidateQueries({ queryKey: contentKeys.lookup(org.id, "session", edition.id) });
      if (!undoable) return toast({ title: t(CAL.undone), tone: "success" });
      const dismiss = toast({
        title: t(CAL.moved, { name, when: whenLabel(saved) }),
        tone: "success",
        duration: 8000,
        description: (
          <Button
            size="sm"
            variant="outline"
            className="mt-2"
            onClick={() => {
              // eslint-disable-next-line react/immutability -- pressed once `toast` has answered
              dismiss();
              void write(saved, undoPatch(item, patch), false);
            }}
          >
            {t(CAL.undo)}
          </Button>
        ),
      });
    } catch (err) {
      putInMonths(qc, org.id, edition.id, item, rules);
      toast({
        title: t(CAL.moveFailed, { name, reason: errorMessage(t, err) }),
        tone: "danger",
      });
      // Changed elsewhere: the calendar shows it as it is now.
      if (errorCode(err) === "version_mismatch") {
        await qc.invalidateQueries({ queryKey: contentKeys.sessionCalendar(org.id, edition.id) });
      }
    }
  };
  const onDrop = (item: Resource, target: DropTarget) => {
    if (!props.canWrite) return;
    const patch =
      target.minutes === undefined
        ? moveToDay(item, target.day, rules)
        : moveToTime(item, target.day, target.minutes, rules);
    if (patch) void write(item, patch, true);
  };
  const { drag, start: startDrag } = useSessionDrag(onDrop);

  /** Opens the new session's page with what was clicked: its day or time, and the place shown. */
  const create = (fields: Record<string, string>) =>
    void navigate({
      to: props.newLink,
      search: { ...fields, ...(view.place ? { placeId: view.place } : {}) },
    } as never);
  const draw = useDrawTime((day, from, to) =>
    create({
      startsAt: instantAt(day, from, rules),
      ...(to !== null ? { endsAt: instantAt(day, to, rules) } : {}),
    }),
  );

  const inside = (day: string) => !bounds || (bounds[0] <= day && day <= bounds[1]);
  const step = (n: number) =>
    set({
      at: view.scale === "month" ? addMonths(view.at, n) : addDays(view.at, 7 * n),
    });
  const canStep = (n: number) => {
    if (!bounds) return true;
    if (view.scale === "month") {
      const m = addMonths(view.at, n);
      return m >= monthOf(bounds[0]) && m <= monthOf(bounds[1]);
    }
    const w = addDays(view.at, 7 * n);
    return w <= bounds[1] && addDays(w, 6) >= bounds[0];
  };
  const seasons: SeasonBand[] = seasonsLookup.items.map((s) => ({
    id: s.id,
    name: itemLabel("season", s, ctx.locales),
    startsOn: String(s.startsOn),
    endsOn: String(s.endsOn),
  }));

  const dayFormat = (options: Intl.DateTimeFormatOptions) => (day: string) => {
    try {
      return new Intl.DateTimeFormat(f.locale, { ...options, timeZone: "UTC" }).format(
        new Date(`${day}T00:00:00Z`),
      );
    } catch {
      return day;
    }
  };
  const fullDay = dayFormat({ weekday: "long", day: "numeric", month: "long" });
  const title =
    view.scale === "month"
      ? dayFormat({ month: "long", year: "numeric" })(`${view.at}-01`)
      : f.dateRange(days[0]!, days[6]!);
  const hourLabel = (minutes: number) => f.time(instantOfWall(minutes, rules.dayStartsAt), "UTC");
  const sortedPlaces = [...places.items].sort((a, b) =>
    itemLabel("place", a, ctx.locales).localeCompare(itemLabel("place", b, ctx.locales)),
  );
  const hasFilters = Boolean(view.place || view.category || view.status);

  let body: ReactNode;
  if (loaded.error) {
    body = (
      <Alert
        tone="danger"
        action={
          <Button size="sm" variant="outline" onClick={loaded.retry}>
            {t(CAL.retry)}
          </Button>
        }
      >
        {errorMessage(t, loaded.error)}
      </Alert>
    );
  } else if (loaded.loading) {
    body = (
      <div role="status">
        <span className="sr-only">{t(CAL.loading)}</span>
        <Skeleton aria-hidden="true" className="h-[36rem] w-full rounded-lg" />
      </div>
    );
  } else if (view.scale === "month") {
    body = (
      <MonthView
        month={view.at}
        first={first}
        today={today}
        days={placed}
        info={info}
        inside={inside}
        seasons={seasons}
        canWrite={props.canWrite}
        drag={drag}
        startDrag={startDrag}
        onCreate={(day) => create({ day })}
        weekday={(w) => dayFormat({ weekday: "short" })(addDays("2024-01-01", w - 1))}
        dayLabel={fullDay}
      />
    );
  } else {
    body = (
      <WeekView
        days={days}
        today={today}
        rules={rules}
        byDay={placed}
        info={info}
        inside={inside}
        canWrite={props.canWrite}
        drag={drag}
        drawing={draw.drawing}
        startDrag={startDrag}
        startDraw={draw.start}
        clickSlot={draw.click}
        time={(at) => f.time(new Date(at).toISOString(), rules.timeZone)}
        hourLabel={hourLabel}
        heading={(d) => ({
          weekday: dayFormat({ weekday: "short" })(d),
          date: dayFormat({ day: "numeric" })(d),
          full: fullDay(d),
        })}
      />
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {props.canWrite ? (
        <TopBarActions
          primary={
            <PrimaryActionButton asChild>
              <Link to={props.newLink} search={view.place ? { placeId: view.place } : {}}>
                <Plus aria-hidden="true" />
                <span>{t(DL.new)}</span>
              </Link>
            </PrimaryActionButton>
          }
        />
      ) : null}
      <FilterBar>
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="icon"
                disabled={!canStep(-1)}
                onClick={() => step(-1)}
                aria-label={t(view.scale === "month" ? CAL.previousMonth : CAL.previousWeek)}
              >
                <ChevronLeft aria-hidden="true" className="rtl:-scale-x-100" />
              </Button>
              <Button
                variant="outline"
                onClick={() =>
                  set({ at: view.scale === "month" ? monthOf(opening) : weekStart(opening, first) })
                }
              >
                {t(CAL.today)}
              </Button>
              <Button
                variant="outline"
                size="icon"
                disabled={!canStep(1)}
                onClick={() => step(1)}
                aria-label={t(view.scale === "month" ? CAL.nextMonth : CAL.nextWeek)}
              >
                <ChevronRight aria-hidden="true" className="rtl:-scale-x-100" />
              </Button>
            </div>
            <h2
              className="text-lg font-semibold tracking-tight first-letter:uppercase"
              aria-live="polite"
            >
              {title}
            </h2>
            <div className="ms-auto flex flex-wrap items-center gap-2">
              <Segmented
                label={t(CAL.scale)}
                value={view.scale}
                onChange={(scale) =>
                  set({
                    scale,
                    at:
                      scale === "month"
                        ? monthOf(view.scale === "week" ? clamp(view.at, bounds) : view.at)
                        : weekStart(
                            clamp(view.at === monthOf(opening) ? opening : `${view.at}-01`, bounds),
                            first,
                          ),
                  })
                }
                options={[
                  { value: "month", label: t(CAL.month) },
                  { value: "week", label: t(CAL.week) },
                ]}
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Segmented
              label={t(DL.status)}
              value={view.status}
              onChange={(s) => set({ status: s })}
              options={[
                { value: "", label: t(DL.allStatusesShort) },
                {
                  value: "published",
                  label: t(ST.published),
                  mark: <StateDot state="published" />,
                },
                { value: "draft", label: t(ST.draft), mark: <StateDot state="draft" /> },
                {
                  value: "scheduled",
                  label: t(ST.scheduledShort),
                  mark: <StateDot state="scheduled" />,
                },
              ]}
            />
            <FilterPill
              label={t(CAL.place)}
              value={view.place}
              onChange={(place) => set({ place })}
              options={[
                { value: "", label: t(CAL.allPlaces) },
                ...sortedPlaces.map((p) => ({
                  value: p.id,
                  label: itemLabel("place", p, ctx.locales),
                })),
              ]}
            />
            <FilterPill
              label={t(CAL.category)}
              value={view.category}
              onChange={(category) => set({ category })}
              options={[
                { value: "", label: t(CAL.allCategories) },
                ...categories.items.map((c) => ({
                  value: c.id,
                  label: itemLabel("category", c, ctx.locales),
                })),
              ]}
            />
            {hasFilters ? (
              <Button variant="ghost" onClick={() => set({ place: "", category: "", status: "" })}>
                <X aria-hidden="true" />
                {t(DL.clearFilters)}
              </Button>
            ) : null}
          </div>
        </div>
      </FilterBar>
      <p className="text-xs text-muted-foreground">
        {props.canWrite ? t(CAL.dragHelp) : t(CAL.readOnly)}
      </p>
      {placeClashes.length ? (
        <Clashes
          clashes={placeClashes.map((c) => ({
            key: `${c.a.item.id}:${c.b.item.id}`,
            text: t(CAL.clashRow, {
              first: props.title(c.a.item) || t(DL.untitled),
              second: props.title(c.b.item) || t(DL.untitled),
              place: placeName(c.placeId) ?? "",
              when: f.dateTime(new Date(c.b.start!).toISOString(), rules.timeZone),
            }),
            href: props.itemLink(c.b.item),
          }))}
        />
      ) : null}
      {body}
      {drag ? (
        <DragGhost x={drag.x - drag.grabX} y={drag.y - drag.grabY} width={drag.width}>
          {info({ item: drag.item, day: "", hasEnd: false }).title}
        </DragGhost>
      ) : null}
    </div>
  );
}

/** The wall time `minutes` after `dayStartsAt`, as an instant to format in UTC. */
function instantOfWall(minutes: number, dayStartsAt: string): string {
  const at = Date.parse(`2000-01-01T${dayStartsAt}:00Z`) + minutes * 60_000;
  return new Date(at).toISOString();
}

/** The overlaps of the period: a warning, each pair a link to the later of the two. */
function Clashes({ clashes }: { clashes: { key: string; text: string; href: string }[] }) {
  const t = useT();
  return (
    <details className="group rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-sm">
      <summary className="flex cursor-pointer list-none items-center gap-2 font-medium text-warning [&::-webkit-details-marker]:hidden">
        <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
        {t(CAL.clashes, { count: clashes.length })}
        <ChevronDown
          aria-hidden="true"
          className="ms-auto size-4 motion-safe:transition-transform group-open:rotate-180"
        />
      </summary>
      <p className="mt-1 text-muted-foreground">{t(CAL.clashesHelp)}</p>
      <ul className="mt-2 flex flex-col gap-1">
        {clashes.map((c) => (
          <li key={c.key}>
            <Link to={c.href} className="text-foreground underline-offset-4 hover:underline">
              {c.text}
            </Link>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** What follows the pointer while a session is dragged. */
function DragGhost({
  x,
  y,
  width,
  children,
}: {
  x: number;
  y: number;
  width: number;
  children: ReactNode;
}) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "pointer-events-none fixed top-0 left-0 z-50 truncate rounded-md border border-s-[3px] border-ring bg-surface px-1.5 py-1 text-xs font-medium shadow-lg",
      )}
      style={{ width, transform: `translate(${x}px, ${y}px)` }}
    >
      {children}
    </div>
  );
}
