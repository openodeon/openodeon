/**
 * An event's insights: six tabs over one range of local days, in the time
 * zone of the open edition, the tab and the days kept in the address (`?tab=&from=&to=`) so a
 * link opens the same view. Every table exports as CSV. Needs `insights:read`; the server enforces it as well.
 */
import { Input, Select, Tabs, TabsContent, TabsList, TabsTrigger } from "@openodeon/ui";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { ShieldX } from "lucide-react";
import { useState, type JSX } from "react";
import { useOrg } from "../auth/session.tsx";
import { editionDays, isVenue, pickText, useEventCtx, useLookup } from "../content/context.tsx";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { FilterBar, PageHeader, StatePanel, useDocumentTitle } from "../shell/page.tsx";
import type { DayRange } from "./api.ts";
import {
  INSIGHTS_TABS,
  lastDays,
  rangeOf,
  readInsightsSearch,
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
        <TabsList aria-label={t(IN.tabs)} className="w-full">
          {INSIGHTS_TABS.map((tab) => (
            <TabsTrigger key={tab} value={tab}>
              {t(IN.tab[tab])}
            </TabsTrigger>
          ))}
        </TabsList>
        {/* Under the tabs: the days apply to every one of them. */}
        <RangeBar
          key={`${range.from}:${range.to}`}
          range={range}
          onChange={(r) => setSearch({ from: r.from, to: r.to })}
        />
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
 * The days read: a preset (the last days, an edition's days) or two days typed. A venue's edition
 * has no days: it reads rolling periods, up to the last 12 months, and its seasons' days.
 */
function RangeBar({ range, onChange }: { range: DayRange; onChange: (r: DayRange) => void }) {
  const t = useT();
  const f = useFormat();
  const ctx = useEventCtx();
  const seasons = useLookup(isVenue(ctx.event) ? "season" : undefined);
  const presets: Preset[] = [
    { id: "7", label: t(IN.last7), range: lastDays(ctx.timeZone, 7) },
    { id: "30", label: t(IN.last30), range: lastDays(ctx.timeZone, 30) },
    { id: "90", label: t(IN.last90), range: lastDays(ctx.timeZone, 90) },
    ...(isVenue(ctx.event)
      ? [{ id: "365", label: t(IN.last12Months), range: lastDays(ctx.timeZone, 365) }]
      : []),
    ...ctx.editions.flatMap((e) => {
      const days = editionDays(e);
      if (!days) return [];
      return [
        {
          id: `edition:${e.id}`,
          label: t(IN.editionPeriod, {
            name: pickText(e.name, ctx.locales) ?? days[0].slice(0, 4),
            dates: f.dateRange(...days),
          }),
          range: { from: days[0], to: days[1] },
        },
      ];
    }),
    ...seasons.items
      .filter((s) => typeof s.startsOn === "string" && typeof s.endsOn === "string")
      .map((s) => {
        const days = [String(s.startsOn), String(s.endsOn)] as const;
        return {
          id: `season:${s.id}`,
          label: t(IN.editionPeriod, {
            name: pickText(s.name, ctx.locales) ?? days[0].slice(0, 4),
            dates: f.dateRange(...days),
          }),
          range: { from: days[0], to: days[1] },
        };
      })
      // The server reads a year at most.
      .filter((p) => validRange(p.range)),
  ];
  const current = presets.find((p) => p.range.from === range.from && p.range.to === range.to);
  // What is typed: a day that makes no range stays here, with the error, until it does. A new
  // range from the address remounts the bar (its key).
  const [typed, setTyped] = useState(range);
  const type = (next: DayRange) => {
    setTyped(next);
    if (validRange(next)) onChange(next);
  };
  return (
    <FilterBar role="group" aria-label={t(IN.range)}>
      <div className="flex flex-wrap items-center gap-2">
        <Select
          aria-label={t(IN.period)}
          value={current?.id ?? ""}
          className="w-auto max-w-full"
          onChange={(e) => {
            const p = presets.find((x) => x.id === e.target.value);
            if (p) onChange(p.range);
          }}
        >
          {current ? null : <option value="">{t(IN.custom)}</option>}
          {presets.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </Select>
        <div className="flex items-center gap-1.5">
          <Input
            type="date"
            aria-label={t(IN.from)}
            value={typed.from}
            max={typed.to}
            className="w-auto"
            onChange={(e) => type({ ...typed, from: e.target.value })}
          />
          <span aria-hidden="true" className="text-muted-foreground">
            –
          </span>
          <Input
            type="date"
            aria-label={t(IN.to)}
            value={typed.to}
            min={typed.from}
            className="w-auto"
            onChange={(e) => type({ ...typed, to: e.target.value })}
          />
        </div>
        <span className="text-xs text-muted-foreground max-md:hidden">
          {t(IN.zone, { zone: ctx.timeZone })}
        </span>
        {validRange(typed) ? null : (
          <p role="alert" className="basis-full text-sm text-destructive">
            {t(IN.badRange)}
          </p>
        )}
      </div>
    </FilterBar>
  );
}
