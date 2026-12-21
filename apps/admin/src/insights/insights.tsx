/**
 * An event's insights: six tabs over one range of local days, in the time
 * zone of the open edition, the tab and the days kept in the address (`?tab=&from=&to=`) so a
 * link opens the same view. The days are chosen beside the tabs: the last 7, 30 or 90 at a press,
 * an edition's days or two days picked on a calendar. Every chart, list and table exports as CSV.
 * Needs `insights:read`; the server enforces it as well.
 */
import { firstWeekday } from "@openodeon/schema";
import {
  Button,
  cn,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  ToggleGroup,
  ToggleGroupItem,
} from "@openodeon/ui";
import { useNavigate, useSearch } from "@tanstack/react-router";
import {
  Bell,
  CalendarDays,
  ChartColumn,
  Check,
  ChevronLeft,
  ChevronRight,
  Globe,
  Handshake,
  Image,
  Layers,
  ShieldX,
  type LucideIcon,
} from "lucide-react";
import { useState, type JSX, type KeyboardEvent } from "react";
import { useOrg } from "../auth/session.tsx";
import { editionDays, isVenue, pickText, useEventCtx, useLookup } from "../content/context.tsx";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { PageHeader, StatePanel, useDocumentTitle } from "../shell/page.tsx";
import type { DayRange } from "./api.ts";
import {
  addDays,
  addMonths,
  INSIGHTS_TABS,
  lastDays,
  lastDaysOf,
  monthCells,
  monthOfDay,
  rangeOf,
  readInsightsSearch,
  todayIn,
  validRange,
  type InsightsTab,
} from "./model.ts";
import {
  ContentTab,
  OverviewTab,
  PartnersTab,
  PromosTab,
  PushTab,
  WebsiteTab,
} from "./sections.tsx";
import { IN } from "./strings.ts";

const TAB_BODY: Record<InsightsTab, (p: { range: DayRange }) => JSX.Element> = {
  overview: OverviewTab,
  content: ContentTab,
  partners: PartnersTab,
  promos: PromosTab,
  push: PushTab,
  website: WebsiteTab,
};

const TAB_ICON: Record<InsightsTab, LucideIcon> = {
  overview: ChartColumn,
  content: Layers,
  partners: Handshake,
  promos: Image,
  push: Bell,
  website: Globe,
};

/**
 * Changes the address's search, keeping the rest: without a new history entry, or with one
 * (`push`) where the browser's Back should undo the change (a tab, an open item). A call can say
 * otherwise for itself.
 */
export function useSetSearch(history: "replace" | "push" = "replace") {
  const navigate = useNavigate();
  return (patch: Record<string, string | undefined>, how: "replace" | "push" = history) =>
    void navigate({
      to: ".",
      search: (prev: Record<string, unknown>) => ({ ...prev, ...patch }),
      replace: how === "replace",
      resetScroll: false,
    } as never);
}

export function InsightsScreen() {
  const t = useT();
  const { can } = useOrg();
  const ctx = useEventCtx();
  useDocumentTitle(t(IN.title));
  const search = readInsightsSearch(useSearch({ strict: false }) as Record<string, unknown>);
  const setSearch = useSetSearch();
  const range = rangeOf(search, ctx.timeZone);
  if (!can("insights:read")) {
    return <StatePanel icon={<ShieldX />} title={t(IN.title)} description={t(IN.forbidden)} />;
  }
  return (
    <>
      <PageHeader title={t(IN.title)} />
      <Tabs
        value={search.tab}
        onValueChange={(tab) => setSearch({ tab: tab === "overview" ? undefined : tab })}
      >
        {/*
         * The tabs and the days share one row and its rule: the days apply to every tab. On a
         * row too narrow for both, the days go above the tabs, which stay on the rule. A row that
         * wraps in reverse starts at its bottom: `items-start` sets both on the rule.
         */}
        <div className="flex flex-wrap-reverse items-start justify-between gap-x-6 gap-y-2 border-b">
          <TabsList aria-label={t(IN.tabs)} className="gap-0.5 border-b-0">
            {INSIGHTS_TABS.map((tab) => {
              const Icon = TAB_ICON[tab];
              return (
                <TabsTrigger key={tab} value={tab} className="gap-1.5 px-2.5">
                  <Icon className="size-4" aria-hidden="true" />
                  {t(IN.tab[tab])}
                </TabsTrigger>
              );
            })}
          </TabsList>
          <RangeControl range={range} onChange={(r) => setSearch({ from: r.from, to: r.to })} />
        </div>
        {INSIGHTS_TABS.map((tab) => {
          const Body = TAB_BODY[tab];
          return (
            <TabsContent key={tab} value={tab} className="pt-5">
              {tab === search.tab ? <Body range={range} /> : null}
            </TabsContent>
          );
        })}
      </Tabs>
    </>
  );
}

interface Preset {
  id: string;
  label: string;
  range: DayRange;
}

/**
 * The days read. The last days are one press away; the button beside them says the days and opens
 * the other choices: an edition's days, and two days picked on a calendar. A venue's edition has
 * no days: it reads rolling periods, up to the last 12 months, and its seasons' days.
 */
function RangeControl({ range, onChange }: { range: DayRange; onChange: (r: DayRange) => void }) {
  const t = useT();
  const f = useFormat();
  const ctx = useEventCtx();
  const venue = isVenue(ctx.event);
  const seasons = useLookup(venue ? "season" : undefined);
  const quick = [
    { days: 7, short: t(IN.short7), label: t(IN.last7) },
    { days: 30, short: t(IN.short30), label: t(IN.last30) },
    { days: 90, short: t(IN.short90), label: t(IN.last90) },
    ...(venue ? [{ days: 365, short: t(IN.short12Months), label: t(IN.last12Months) }] : []),
  ];
  const named = (id: string, name: unknown, days: readonly [string, string]): Preset => ({
    id,
    label: t(IN.editionPeriod, {
      name: pickText(name, ctx.locales) ?? days[0].slice(0, 4),
      dates: f.dateRange(...days),
    }),
    range: { from: days[0], to: days[1] },
  });
  const presets: Preset[] = [
    ...quick.map((q) => ({
      id: String(q.days),
      label: q.label,
      range: lastDays(ctx.timeZone, q.days),
    })),
    ...ctx.editions.flatMap((e) => {
      const days = editionDays(e);
      return days ? [named(`edition:${e.id}`, e.name, days)] : [];
    }),
    ...seasons.items
      .filter((s) => typeof s.startsOn === "string" && typeof s.endsOn === "string")
      .map((s) => named(`season:${s.id}`, s.name, [String(s.startsOn), String(s.endsOn)]))
      // The server reads a year at most.
      .filter((p) => validRange(p.range)),
  ];
  const last = lastDaysOf(range, ctx.timeZone);
  const [open, setOpen] = useState(false);
  // The two days being picked, and the one the next press on the calendar sets. They become the
  // range only with Apply, so a first day after the last one never reaches the address.
  const [draft, setDraft] = useState(range);
  const [edge, setEdge] = useState<"from" | "to" | null>(null);
  const [month, setMonth] = useState(monthOfDay(range.to));
  const choose = (r: DayRange) => {
    onChange(r);
    setOpen(false);
  };
  const pick = (day: string) => {
    if (edge === "to" && day >= draft.from) return setDraft({ ...draft, to: day });
    setDraft({ from: day, to: day > draft.to ? day : draft.to });
    setEdge("to");
  };
  const field = (which: "from" | "to") => (
    <button
      type="button"
      aria-label={t(which === "from" ? IN.from : IN.to)}
      aria-pressed={edge === which}
      onClick={() => {
        setEdge(which);
        setMonth(monthOfDay(draft[which]));
      }}
      className={cn(
        "h-9 min-w-0 flex-1 rounded-md border border-input bg-surface px-2.5 text-start text-sm transition-colors hover:border-foreground",
        edge === which && "border-foreground shadow-[0_0_0_1px_var(--foreground)]",
      )}
    >
      {f.date(draft[which])}
    </button>
  );
  return (
    <div role="group" aria-label={t(IN.range)} className="ms-auto flex items-center gap-2 pb-1.5">
      <ToggleGroup
        type="single"
        aria-label={t(IN.period)}
        value={last === null ? "" : String(last)}
        onValueChange={(v) => (v ? onChange(lastDays(ctx.timeZone, Number(v))) : undefined)}
      >
        {quick.map((q) => (
          <ToggleGroupItem key={q.days} value={String(q.days)} aria-label={q.label}>
            {q.short}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <Popover
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) return;
          setDraft(range);
          setEdge(null);
          setMonth(monthOfDay(range.to));
        }}
      >
        <PopoverTrigger asChild>
          <Button variant="outline" size="sm" data-testid="insights-range">
            <CalendarDays aria-hidden="true" />
            {f.dateRange(range.from, range.to)}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="flex w-80 max-w-[calc(100vw-2rem)] flex-col p-1.5">
          {presets.map((p) => {
            const on = p.range.from === range.from && p.range.to === range.to;
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={on}
                onClick={() => choose(p.range)}
                className="flex items-center justify-between gap-3 rounded-md px-2.5 py-2 text-start text-sm transition-colors hover:bg-muted"
              >
                <span className="min-w-0">{p.label}</span>
                {on ? <Check className="size-4 shrink-0" aria-hidden="true" /> : null}
              </button>
            );
          })}
          <div className="mt-1.5 flex flex-col gap-2.5 border-t px-1.5 pt-3 pb-1.5">
            <span className="text-xs text-muted-foreground">
              {t(IN.custom)} · {t(IN.zone, { zone: ctx.timeZone })}
            </span>
            <div className="flex items-center gap-1.5">
              {field("from")}
              <span aria-hidden="true" className="text-muted-foreground">
                –
              </span>
              {field("to")}
            </div>
            {edge ? (
              <MonthCalendar
                month={month}
                onMonth={setMonth}
                range={draft}
                last={todayIn(ctx.timeZone)}
                onPick={pick}
              />
            ) : null}
            {validRange(draft) ? null : (
              <p role="alert" className="text-sm text-destructive">
                {t(IN.badRange)}
              </p>
            )}
            <Button
              size="sm"
              className="self-end"
              disabled={!validRange(draft)}
              onClick={() => choose(draft)}
            >
              {t(IN.apply)}
            </Button>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}

/**
 * One month of days to pick from, the two of `range` marked and the days between them tinted.
 * Days after `last` (today) have nothing counted and cannot be picked. The arrow keys move among
 * the days of the month shown.
 */
function MonthCalendar({
  month,
  onMonth,
  range,
  last,
  onPick,
}: {
  month: string;
  onMonth: (month: string) => void;
  range: DayRange;
  last: string;
  onPick: (day: string) => void;
}) {
  const t = useT();
  const f = useFormat();
  const first = firstWeekday(f.locale);
  const utc = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(f.locale, { ...options, timeZone: "UTC" });
  // January 1, 2024 was a Monday.
  const weekdays = Array.from({ length: 7 }, (_, i) =>
    utc({ weekday: "short" }).format(new Date(Date.UTC(2024, 0, first + i))),
  );
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    const day = (e.target as HTMLElement).dataset.day;
    if (!step || !day) return;
    e.preventDefault();
    e.currentTarget
      .querySelector<HTMLButtonElement>(`[data-day="${addDays(day, step)}"]:not(:disabled)`)
      ?.focus();
  };
  const arrow = "size-8 text-muted-foreground hover:text-foreground";
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between">
        <Button
          variant="ghost"
          size="icon-sm"
          className={arrow}
          aria-label={t(IN.previousMonth)}
          onClick={() => onMonth(addMonths(month, -1))}
        >
          <ChevronLeft aria-hidden="true" />
        </Button>
        <span className="text-sm font-semibold" aria-live="polite">
          {utc({ month: "long", year: "numeric" }).format(new Date(`${month}-01T00:00:00Z`))}
        </span>
        <Button
          variant="ghost"
          size="icon-sm"
          className={arrow}
          aria-label={t(IN.nextMonth)}
          disabled={month >= monthOfDay(last)}
          onClick={() => onMonth(addMonths(month, 1))}
        >
          <ChevronRight aria-hidden="true" />
        </Button>
      </div>
      <div
        aria-hidden="true"
        className="grid grid-cols-7 text-center text-xs text-muted-foreground"
      >
        {weekdays.map((d) => (
          <span key={d}>{d}</span>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-y-0.5" onKeyDown={onKeyDown}>
        {monthCells(month, first).map((day, i) => {
          if (!day) return <span key={i} />;
          const end = day === range.from || day === range.to;
          const between = day > range.from && day < range.to;
          return (
            <button
              key={day}
              type="button"
              data-day={day}
              aria-label={f.date(day)}
              aria-pressed={end}
              disabled={day > last}
              onClick={() => onPick(day)}
              className={cn(
                "h-8 text-sm tabular-nums transition-colors disabled:pointer-events-none disabled:opacity-40",
                end
                  ? "rounded-md bg-primary font-medium text-primary-foreground"
                  : between
                    ? "bg-muted"
                    : "rounded-md hover:bg-muted",
              )}
            >
              {Number(day.slice(8))}
            </button>
          );
        })}
      </div>
    </div>
  );
}
