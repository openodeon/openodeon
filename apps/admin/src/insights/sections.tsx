/**
 * The six tabs of the insights screen, one section of `insights.get` each: the numbers that
 * matter over the chart of the chosen one per day, then ranked lists that open whole as a table,
 * and tables where a row has several numbers. Each exports as CSV.
 * A range with no counts reads as zeros and a sentence, never as an empty chart.
 */
import type {
  Insights,
  InsightsContent,
  InsightsOverview,
  InsightsPartners,
  InsightsPromos,
  InsightsPush,
  InsightsWebsite,
} from "@openodeon/sdk";
import { Badge } from "@openodeon/ui";
import { Link } from "@tanstack/react-router";
import { FileText } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useOrg } from "../auth/session.tsx";
import { useSlotLabel } from "../audience/promos/model.ts";
import { itemLabel, useEventCtx, useLookup } from "../content/context.tsx";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { Segmented } from "../lists/segmented.tsx";
import { Panel } from "../app/settings/shared.tsx";
import { ColumnChart, MetricChart, StatRow } from "./charts.tsx";
import { BarList, ExportMenu } from "./lists.tsx";
import { Loading, LoadError } from "../shell/page.tsx";
import type { DayRange } from "./api.ts";
import {
  BROWSER_NAMES,
  countryName,
  csvRatio,
  localeName,
  readablePath,
  sessionsByHourOfDay,
  SYSTEM_NAMES,
} from "./model.ts";
import {
  BarChart,
  CsvButton,
  StatTable,
  Tiles,
  useCsv,
  useInsights,
  useNumbers,
  type Column,
} from "./parts.tsx";
import { IN } from "./strings.ts";

/** The section's data, or its loading and error states. */
function Section<K extends "overview" | "content" | "partners" | "promos" | "push" | "website">({
  section,
  range,
  children,
}: {
  section: K;
  range: DayRange;
  children: (data: NonNullable<Insights[K]>) => ReactNode;
}) {
  const q = useInsights(section, range);
  // What is kept on screen while another range loads is the tab's own section, or nothing.
  const data = q.data?.[section];
  if (q.isLoading || (!data && q.isPlaceholderData)) return <Loading shape="cards" />;
  if (q.error || !data) return <LoadError error={q.error} retry={() => void q.refetch()} />;
  return (
    <div
      aria-busy={q.isPlaceholderData}
      className={q.isPlaceholderData ? "opacity-60 transition-opacity" : "transition-opacity"}
    >
      {children(data as NonNullable<Insights[K]>)}
    </div>
  );
}

export function OverviewTab({ range }: { range: DayRange }) {
  return (
    <Section section="overview" range={range}>
      {(o) => <Overview o={o} range={range} />}
    </Section>
  );
}

type Day = InsightsOverview["days"][number];
type Split = { value: string; label: string; installs: number };

function Overview({ o, range }: { o: InsightsOverview; range: DayRange }) {
  const t = useT();
  const x = useNumbers();
  const f = useFormat();
  const total = o.installs.total;
  const counted = o.sessions > 0;
  const users = o.days.reduce((n, d) => n + d.activeInstalls, 0);
  const byHour = sessionsByHourOfDay(o.hours);
  const dayColumns: Column<Day>[] = [
    {
      id: "day",
      label: t(IN.day),
      csv: (d) => d.day,
      render: (d) => <span className="whitespace-nowrap">{x.date(d.day)}</span>,
    },
    {
      id: "new",
      label: t(IN.newInstalls),
      csv: (d) => d.newInstalls,
      render: (d) => x.n(d.newInstalls),
      numeric: true,
    },
    {
      id: "active",
      label: t(IN.activeInstalls),
      csv: (d) => d.activeInstalls,
      render: (d) => x.n(d.activeInstalls),
      numeric: true,
    },
    {
      id: "sessions",
      label: t(IN.sessions),
      csv: (d) => d.sessions,
      render: (d) => x.n(d.sessions),
      numeric: true,
    },
    {
      id: "average",
      label: t(IN.averageSession),
      csv: (d) => (d.sessions ? Math.round(d.sessionSeconds / d.sessions) : null),
      render: (d) => x.duration(d.sessions ? d.sessionSeconds / d.sessions : null),
      numeric: true,
    },
  ];
  const share = (n: number) => (total ? n / total : null);
  const splitColumns = (label: string): Column<Split>[] => [
    { id: "value", label, csv: (s) => s.value, render: (s) => s.label },
    {
      id: "installs",
      label: t(IN.installs),
      csv: (s) => s.installs,
      render: (s) => x.n(s.installs),
      numeric: true,
    },
    {
      id: "share",
      label: t(IN.share),
      csv: (s) => csvRatio(share(s.installs)),
      render: (s) => x.pct(share(s.installs)),
      numeric: true,
    },
  ];
  const platforms: Split[] = [
    { value: "ios", label: t(IN.ios), installs: o.installs.platforms.ios },
    { value: "android", label: t(IN.android), installs: o.installs.platforms.android },
  ].filter((p) => p.installs > 0);
  const plain = (v: { value: string; installs: number }): Split => ({ ...v, label: v.value });
  const hour = (h: number) => t(IN.hourLabel, { hour: String(h).padStart(2, "0") });
  const hourColumns: Column<InsightsOverview["hours"][number]>[] = [
    { id: "hour", label: t(IN.hour), csv: (h) => h.hour },
    { id: "sessions", label: t(IN.sessions), csv: (h) => h.sessions },
    { id: "seconds", label: t(IN.sessionSeconds), csv: (h) => h.sessionSeconds },
  ];
  return (
    <div className="flex flex-col gap-5">
      <MetricChart
        days={o.days.map((d) => d.day)}
        empty={counted ? undefined : t(IN.noApp)}
        actions={
          <CsvButton
            icon
            table={t(IN.days)}
            name="app-days"
            columns={dayColumns}
            rows={o.days}
            range={range}
          />
        }
        metrics={[
          {
            id: "sessions",
            label: t(IN.sessions),
            value: x.n(o.sessions),
            help: t(IN.sessionsHelp),
            series: o.days.map((d) => d.sessions),
            format: x.n,
          },
          {
            id: "new-installs",
            label: t(IN.newInstalls),
            value: x.n(o.installs.new),
            help: t(IN.newInstallsHelp),
            series: o.days.map((d) => d.newInstalls),
            format: x.n,
          },
          {
            id: "users-per-day",
            label: t(IN.usersPerDay),
            value: x.n(o.days.length ? Math.round(users / o.days.length) : 0),
            help: t(IN.usersPerDayHelp),
            series: o.days.map((d) => d.activeInstalls),
            format: x.n,
          },
          {
            id: "average",
            label: t(IN.averageSession),
            value: x.duration(o.averageSessionSeconds),
            series: o.days.map((d) => (d.sessions ? d.sessionSeconds / d.sessions : 0)),
            format: x.duration,
            seconds: true,
          },
        ]}
      />
      <StatRow
        stats={[
          {
            id: "installs",
            label: t(IN.installs),
            value: x.n(total),
            help: t(IN.installsHelp, { count: x.n(o.installs.new) }),
          },
          { id: "reach", label: t(IN.firstTime), value: x.n(o.reach), help: t(IN.firstTimeHelp) },
          {
            id: "per-active",
            label: t(IN.perActive),
            value: x.dec(o.sessionsPerActiveInstall),
            help: t(IN.perActiveHelp),
          },
          {
            id: "notifications",
            label: t(IN.notificationsOn),
            value: t(IN.notificationsOnValue, {
              count: x.n(o.installs.notificationsEnabled),
              share: x.pct(share(o.installs.notificationsEnabled)),
            }),
          },
          {
            id: "notification-asks",
            label: t(IN.notificationAsks),
            value: t(IN.notificationAsksValue, { shown: o.notificationAsks.shown }),
            help: t(IN.notificationAsksHelp, {
              allowed: x.n(o.notificationAsks.allowed),
              share: x.pct(o.notificationAsks.allowedShare),
              later: x.n(o.notificationAsks.later),
            }),
          },
          { id: "ticket-clicks", label: t(IN.appTicketClicks), value: x.n(o.ticketClicks) },
          { id: "map-opens", label: t(IN.appMapOpens), value: x.n(o.mapOpens) },
        ]}
      />
      {counted ? (
        <Panel
          title={t(IN.sessionsByHour)}
          description={t(IN.sessionsByHourHelp)}
          className="break-inside-avoid"
          actions={
            <CsvButton
              icon
              table={t(IN.hourlyCsv)}
              name="sessions-per-hour"
              columns={hourColumns}
              rows={o.hours}
              range={range}
            />
          }
        >
          <ColumnChart
            format={x.n}
            summary={t(IN.sessionsByHour)}
            columns={byHour.map((value, h) => ({
              key: String(h),
              tick: h % 4 === 0 ? hour(h) : undefined,
              name: hour(h),
              value,
            }))}
          />
        </Panel>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-3">
        {[
          { id: "platforms", title: t(IN.platforms), label: t(IN.platform), rows: platforms },
          {
            id: "versions",
            title: t(IN.versions),
            label: t(IN.version),
            rows: o.installs.versions.map(plain),
          },
          {
            id: "locales",
            title: t(IN.locales),
            label: t(IN.locale),
            rows: o.installs.locales.map((v) => ({ ...v, label: localeName(v.value, f.locale) })),
          },
        ].map((s) => (
          <BarList
            key={s.id}
            title={s.title}
            help={t(IN.splitsHelp)}
            unit={t(IN.installs)}
            name={`installs-${s.id}`}
            columns={splitColumns(s.label)}
            rows={s.rows}
            rowKey={(r) => r.value}
            label={(r) => r.label}
            value={(r) => r.installs}
            share
            empty={t(IN.noInstalls)}
            range={range}
          />
        ))}
      </div>
    </div>
  );
}

/** Bars of one value per day of the range. */
export function DayChart({
  label,
  days,
}: {
  label: string;
  days: { day: string; value: number }[];
}) {
  const t = useT();
  const x = useNumbers();
  const total = days.reduce((n, d) => n + d.value, 0);
  const max = Math.max(0, ...days.map((d) => d.value));
  return (
    <BarChart
      label={label}
      format={x.n}
      summary={t(IN.chartSum, {
        label,
        from: x.date(days[0]?.day ?? ""),
        to: x.date(days.at(-1)?.day ?? ""),
        total: x.n(total),
        max: x.n(max),
      })}
      bars={days.map((d) => ({
        key: d.day,
        axis: x.day(d.day),
        tip: `${x.date(d.day)}: ${x.n(d.value)}`,
        value: d.value,
      }))}
    />
  );
}

export function ContentTab({ range }: { range: DayRange }) {
  return (
    <Section section="content" range={range}>
      {(c) => <Content c={c} range={range} />}
    </Section>
  );
}

type Item = InsightsContent["items"][number];
type Kind = Item["kind"] | "all";

function Content({ c, range }: { c: InsightsContent; range: DayRange }) {
  const t = useT();
  const x = useNumbers();
  const [kind, setKind] = useState<Kind>("all");
  const items = kind === "all" ? c.items : c.items.filter((i) => i.kind === kind);
  const favoriteDayColumns: Column<InsightsContent["favoriteDays"][number]>[] = [
    {
      id: "day",
      label: t(IN.day),
      csv: (d) => d.day,
      render: (d) => <span className="whitespace-nowrap">{x.date(d.day)}</span>,
    },
    {
      id: "favorites",
      label: t(IN.favorites),
      csv: (d) => d.favorites,
      render: (d) => x.n(d.favorites),
      numeric: true,
    },
  ];
  const title = (v: string | null) => v ?? t(IN.untitled);
  const itemColumns: Column<Item>[] = [
    {
      id: "kind",
      label: t(IN.colKind),
      csv: (i) => i.kind,
      render: (i) => <Badge tone="neutral">{t(IN.kind[i.kind])}</Badge>,
    },
    { id: "title", label: t(IN.colTitle), csv: (i) => title(i.title) },
    {
      id: "views",
      label: t(IN.views),
      csv: (i) => i.views,
      render: (i) => x.n(i.views),
      numeric: true,
    },
    {
      id: "app",
      label: t(IN.appViews),
      csv: (i) => i.appViews,
      render: (i) => x.n(i.appViews),
      numeric: true,
    },
    {
      id: "web",
      label: t(IN.webViews),
      csv: (i) => i.webViews,
      render: (i) => x.n(i.webViews),
      numeric: true,
    },
    {
      id: "favorites",
      label: t(IN.favorites),
      csv: (i) => i.favorites,
      render: (i) => x.n(i.favorites),
      numeric: true,
    },
  ];
  const named = (label: string): Column<{ id: string; title: string | null; views: number }>[] => [
    { id: "title", label, csv: (r) => title(r.title) },
    {
      id: "views",
      label: t(IN.views),
      csv: (r) => r.views,
      render: (r) => x.n(r.views),
      numeric: true,
    },
  ];
  const favorites = c.favoriteDays.reduce((n, d) => n + d.favorites, 0);
  return (
    <div className="flex flex-col gap-5">
      <BarList
        title={t(IN.items)}
        help={t(IN.itemsHelp)}
        unit={t(IN.views)}
        name={kind === "all" ? "content" : `content-${kind}`}
        columns={itemColumns}
        rows={items}
        rowKey={(i) => `${i.kind}:${i.id}`}
        label={(i) => title(i.title)}
        sub={(i) => t(IN.kind[i.kind])}
        value={(i) => i.views}
        limit={10}
        empty={t(IN.noItems)}
        range={range}
        testId="insights-items"
        actions={
          <Segmented<Kind>
            label={t(IN.kindFilter)}
            value={kind}
            onChange={setKind}
            options={[
              { value: "all", label: t(IN.kindAll) },
              ...(["session", "activity", "participant", "place", "article"] as const).map((k) => ({
                value: k,
                label: t(IN.kinds[k]),
              })),
            ]}
          />
        }
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <BarList
          title={t(IN.screens)}
          unit={t(IN.views)}
          name="app-screens"
          columns={named(t(IN.screen))}
          rows={c.screens}
          rowKey={(r) => r.id}
          label={(r) => title(r.title)}
          value={(r) => r.views}
          empty={t(IN.noScreens)}
          range={range}
        />
        <BarList
          title={t(IN.pages)}
          unit={t(IN.views)}
          name="website-pages"
          columns={named(t(IN.page))}
          rows={c.pages}
          rowKey={(r) => r.id}
          label={(r) => title(r.title)}
          value={(r) => r.views}
          empty={t(IN.noPages)}
          range={range}
        />
      </div>
      <MetricChart
        testId="insights-favorite-days"
        days={c.favoriteDays.map((d) => d.day)}
        empty={favorites > 0 ? undefined : t(IN.noItems)}
        actions={
          <CsvButton
            icon
            table={t(IN.favoriteDays)}
            name="favorites-per-day"
            columns={favoriteDayColumns}
            rows={c.favoriteDays}
            range={range}
          />
        }
        metrics={[
          {
            id: "favorites",
            label: t(IN.favoriteDays),
            value: x.n(favorites),
            help: t(IN.favoriteDaysHelp),
            series: c.favoriteDays.map((d) => d.favorites),
            format: x.n,
          },
        ]}
      />
    </div>
  );
}

export function PartnersTab({ range }: { range: DayRange }) {
  return (
    <Section section="partners" range={range}>
      {(p) => <Partners p={p} range={range} />}
    </Section>
  );
}

type PartnerRow = InsightsPartners["partners"][number];
type Counts = PartnerRow["total"];

/** The path of a partner's report, under /admin. */
export function partnerReportPath(org: string, event: string, partner: string) {
  return `/o/${org}/e/${event}/insights/partners/${partner}`;
}

function Partners({ p, range }: { p: InsightsPartners; range: DayRange }) {
  const t = useT();
  const x = useNumbers();
  const { org } = useOrg();
  const { event } = useEventCtx();
  const name = (r: PartnerRow) => r.name ?? t(IN.untitled);
  const columns: Column<PartnerRow>[] = [
    { id: "partner", label: t(IN.partner), csv: name },
    {
      id: "impressions",
      label: t(IN.impressions),
      csv: (r) => r.total.impressions,
      render: (r) => x.n(r.total.impressions),
      numeric: true,
    },
    {
      id: "reach",
      label: t(IN.reach),
      csv: (r) => r.app.reach,
      render: (r) => x.n(r.app.reach ?? 0),
      numeric: true,
    },
    {
      id: "views",
      label: t(IN.partnerViews),
      csv: (r) => r.total.views,
      render: (r) => x.n(r.total.views),
      numeric: true,
    },
    {
      id: "clicks",
      label: t(IN.clicks),
      csv: (r) => r.total.clicks,
      render: (r) => x.n(r.total.clicks),
      numeric: true,
    },
    {
      id: "rate",
      label: t(IN.clickRate),
      csv: (r) => csvRatio(r.total.clickRate),
      render: (r) => x.rate(r.total.clickRate),
      numeric: true,
    },
  ];
  const shown: Column<PartnerRow>[] = [
    ...columns,
    {
      id: "report",
      label: t(IN.report),
      csv: () => null,
      sort: false,
      render: (r) => (
        <Link
          to={partnerReportPath(org.slug, event.slug, r.id)}
          search={range}
          className="inline-flex items-center gap-1 text-sm ui-link"
          aria-label={t(IN.reportOf, { name: name(r) })}
        >
          <FileText className="size-4" aria-hidden="true" />
          {t(IN.report)}
        </Link>
      ),
    },
  ];
  const bySurface = partnerSurfaceRows(p.partners);
  const byDay = partnerDayRows(p.partners);
  const save = useCsv(range);
  return (
    <div className="flex flex-col gap-5">
      <p className="max-w-prose text-sm text-muted-foreground">{t(IN.partnersHelp)}</p>
      <StatTable
        title={t(IN.tab.partners)}
        description={t(IN.reachNote)}
        name="partners"
        columns={shown}
        rows={p.partners}
        rowKey={(r) => r.id}
        empty={t(IN.noPartners)}
        range={range}
        testId="insights-partners"
        exports={
          <ExportMenu
            items={[
              {
                id: "partners",
                label: t(IN.exportCsv),
                save: () => save("partners", columns, p.partners),
              },
              {
                id: "surface",
                label: t(IN.exportBySurface),
                save: () => save("partners-by-surface", surfaceCsvColumns(t, name), bySurface),
              },
              {
                id: "day",
                label: t(IN.exportByDay),
                save: () => save("partners-per-day", dayCsvColumns(t, name), byDay),
              },
            ].map((i) => ({ ...i, disabled: p.partners.length === 0 }))}
          />
        }
      />
    </div>
  );
}

export function PromosTab({ range }: { range: DayRange }) {
  return (
    <Section section="promos" range={range}>
      {(p) => <Promos p={p} range={range} />}
    </Section>
  );
}

type PromoRow = InsightsPromos["promos"][number];
type PromoSlotRow = { promo: PromoRow; slot: PromoRow["slots"][number] };

/** The event's banners: each one's numbers, then the same split by the place it showed in. */
function Promos({ p, range }: { p: InsightsPromos; range: DayRange }) {
  const t = useT();
  const x = useNumbers();
  const slotLabel = useSlotLabel();
  const partners = useLookup("partner");
  const ctx = useEventCtx();
  const partnerName = (r: PromoRow) =>
    r.partnerId ? itemLabel("partner", partners.byId.get(r.partnerId), ctx.locales, "") : "";
  const counts = <R,>(of: (r: R) => PromoRow["total"]): Column<R>[] => [
    {
      id: "impressions",
      label: t(IN.impressions),
      csv: (r) => of(r).impressions,
      render: (r) => x.n(of(r).impressions),
      numeric: true,
    },
    {
      id: "clicks",
      label: t(IN.clicks),
      csv: (r) => of(r).clicks,
      render: (r) => x.n(of(r).clicks),
      numeric: true,
    },
    {
      id: "rate",
      label: t(IN.clickRate),
      csv: (r) => csvRatio(of(r).clickRate),
      render: (r) => x.rate(of(r).clickRate),
      numeric: true,
    },
  ];
  const columns: Column<PromoRow>[] = [
    { id: "promo", label: t(IN.promo), csv: (r) => r.name },
    { id: "partner", label: t(IN.partner), csv: partnerName },
    {
      id: "app",
      label: t(IN.appImpressions),
      csv: (r) => r.app.impressions,
      render: (r) => x.n(r.app.impressions),
      numeric: true,
    },
    {
      id: "web",
      label: t(IN.webImpressions),
      csv: (r) => r.web.impressions,
      render: (r) => x.n(r.web.impressions),
      numeric: true,
    },
    ...counts<PromoRow>((r) => r.total),
  ];
  const slotRows: PromoSlotRow[] = p.promos.flatMap((promo) =>
    promo.slots.map((slot) => ({ promo, slot })),
  );
  const slotColumns: Column<PromoSlotRow>[] = [
    { id: "promo", label: t(IN.promo), csv: (r) => r.promo.name },
    { id: "slot", label: t(IN.slot), csv: (r) => slotLabel(r.slot.slot) },
    ...counts<PromoSlotRow>((r) => r.slot.total),
  ];
  return (
    <div className="flex flex-col gap-5">
      <p className="max-w-prose text-sm text-muted-foreground">{t(IN.promosHelp)}</p>
      <StatTable
        title={t(IN.tab.promos)}
        name="promos"
        columns={columns}
        rows={p.promos}
        rowKey={(r) => r.id}
        empty={t(IN.noPromos)}
        range={range}
        testId="insights-promos"
      />
      <StatTable
        title={t(IN.bySlot)}
        description={t(IN.bySlotHelp)}
        name="promos-by-place"
        columns={slotColumns}
        rows={slotRows}
        rowKey={(r) => `${r.promo.id}:${r.slot.slot}`}
        empty={t(IN.noSlots)}
        range={range}
        testId="insights-promo-slots"
      />
    </div>
  );
}

type T = ReturnType<typeof useT>;
type SurfaceRow = { partner: PartnerRow; surface: "total" | "app" | "web"; c: Counts };
type DayRow = { partner: PartnerRow; day: string; surface: "app" | "web"; c: Counts };

export function partnerSurfaceRows(partners: readonly PartnerRow[]): SurfaceRow[] {
  return partners.flatMap((partner) =>
    (["total", "app", "web"] as const).map((surface) => ({
      partner,
      surface,
      c: partner[surface],
    })),
  );
}

export function partnerDayRows(partners: readonly PartnerRow[]): DayRow[] {
  return partners.flatMap((partner) =>
    partner.days.flatMap((d) =>
      (["app", "web"] as const).map((surface) => ({ partner, day: d.day, surface, c: d[surface] })),
    ),
  );
}

const SURFACE = { total: IN.surfaceTotal, app: IN.surfaceApp, web: IN.surfaceWeb } as const;

function countsCsv<R extends { c: Counts }>(t: T): Column<R>[] {
  return [
    { id: "impressions", label: t(IN.impressions), csv: (r) => r.c.impressions },
    { id: "reach", label: t(IN.reach), csv: (r) => r.c.reach },
    { id: "views", label: t(IN.partnerViews), csv: (r) => r.c.views },
    { id: "clicks", label: t(IN.clicks), csv: (r) => r.c.clicks },
    { id: "rate", label: t(IN.clickRate), csv: (r) => csvRatio(r.c.clickRate) },
  ];
}

/** Each partner's counts in both surfaces, in the app and on the website. */
export function surfaceCsvColumns(t: T, name: (r: PartnerRow) => string): Column<SurfaceRow>[] {
  return [
    { id: "partner", label: t(IN.partner), csv: (r) => name(r.partner) },
    { id: "surface", label: t(IN.surface), csv: (r) => t(SURFACE[r.surface]) },
    ...countsCsv<SurfaceRow>(t),
  ];
}

/** Each partner's counts per day, in the app and on the website. */
export function dayCsvColumns(t: T, name: (r: PartnerRow) => string): Column<DayRow>[] {
  return [
    { id: "partner", label: t(IN.partner), csv: (r) => name(r.partner) },
    { id: "day", label: t(IN.day), csv: (r) => r.day },
    { id: "surface", label: t(IN.surface), csv: (r) => t(SURFACE[r.surface]) },
    ...countsCsv<DayRow>(t),
  ];
}

export function PushTab({ range }: { range: DayRange }) {
  return (
    <Section section="push" range={range}>
      {(p) => <Push p={p} range={range} />}
    </Section>
  );
}

type Sent = InsightsPush["notifications"][number];

function Push({ p, range }: { p: InsightsPush; range: DayRange }) {
  const t = useT();
  const f = useFormat();
  const x = useNumbers();
  const { timeZone } = useEventCtx();
  const columns: Column<Sent>[] = [
    {
      id: "title",
      label: t(IN.notification),
      csv: (n) => n.title ?? t(IN.untitled),
      render: (n) => (
        <span className="flex flex-wrap items-center gap-2">
          {n.title ?? t(IN.untitled)}
          {n.state !== "sent" ? (
            <Badge tone={n.state === "failed" ? "danger" : "info"}>{t(IN.state[n.state])}</Badge>
          ) : null}
        </span>
      ),
    },
    {
      id: "sent",
      label: t(IN.sentAt),
      csv: (n) => n.startedAt,
      render: (n) => f.dateTime(n.startedAt, timeZone),
    },
    {
      id: "recipients",
      label: t(IN.recipients),
      csv: (n) => n.recipients,
      render: (n) => x.n(n.recipients),
      numeric: true,
    },
    {
      id: "opens",
      label: t(IN.opens),
      csv: (n) => n.opens,
      render: (n) => x.n(n.opens),
      numeric: true,
    },
    {
      id: "opened",
      label: t(IN.openedBy),
      csv: (n) => n.openedInstalls,
      render: (n) => x.n(n.openedInstalls),
      numeric: true,
    },
    {
      id: "rate",
      label: t(IN.openRate),
      csv: (n) => csvRatio(n.openRate),
      render: (n) => x.rate(n.openRate),
      numeric: true,
    },
    {
      id: "before",
      label: t(IN.hourBefore),
      csv: (n) => n.sessionsHourBefore,
      render: (n) => x.n(n.sessionsHourBefore),
      numeric: true,
    },
    {
      id: "of",
      label: t(IN.hourOf),
      csv: (n) => n.sessionsHourOf,
      render: (n) => x.n(n.sessionsHourOf),
      numeric: true,
    },
    {
      id: "after",
      label: t(IN.hourAfter),
      csv: (n) => n.sessionsHourAfter,
      render: (n) => x.n(n.sessionsHourAfter),
      numeric: true,
    },
  ];
  return (
    <div className="flex flex-col gap-5">
      <Tiles
        className="sm:grid-cols-3 lg:grid-cols-3"
        tiles={[
          { id: "push-installs", label: t(IN.pushInstalls), value: x.n(p.installs) },
          { id: "push-enabled", label: t(IN.notificationsOn), value: x.n(p.notificationsEnabled) },
          {
            id: "push-share",
            label: t(IN.pushShare),
            value: x.pct(p.notificationsShare),
            help: t(IN.pushShareHelp),
          },
        ]}
      />
      <StatTable
        title={t(IN.notifications)}
        description={t(IN.notificationsHelp)}
        name="notifications"
        columns={columns}
        rows={p.notifications}
        rowKey={(n) => n.id}
        empty={t(IN.noNotifications)}
        range={range}
        testId="insights-notifications"
      />
    </div>
  );
}

export function WebsiteTab({ range }: { range: DayRange }) {
  return (
    <Section section="website" range={range}>
      {(w) => <Website w={w} range={range} />}
    </Section>
  );
}

type WebDay = InsightsWebsite["days"][number];
type Referrer = InsightsWebsite["referrers"][number];
type PathRow = InsightsWebsite["paths"][number];
type LocaleRow = InsightsWebsite["locales"][number];
type TraitRow = { value: string; visitors: number };

/** The site's cap of distinct paths a day (the server's `HIT_PATHS_MAX`). */
const PATHS_MAX = 1000;

/** The columns of a table of daily visitors by one trait: its name, the visitors, their share. */
function traitColumns(
  label: string,
  name: (r: TraitRow) => string,
  rows: readonly TraitRow[],
  t: ReturnType<typeof useT>,
  x: ReturnType<typeof useNumbers>,
): Column<TraitRow>[] {
  const total = rows.reduce((n, r) => n + r.visitors, 0);
  const share = (r: TraitRow) => (total > 0 ? r.visitors / total : null);
  return [
    { id: "name", label, csv: name },
    {
      id: "visitors",
      label: t(IN.visitors),
      csv: (r) => r.visitors,
      render: (r) => x.n(r.visitors),
      numeric: true,
    },
    {
      id: "share",
      label: t(IN.share),
      csv: (r) => csvRatio(share(r)),
      render: (r) => x.pct(share(r)),
      numeric: true,
    },
  ];
}

function Website({ w, range }: { w: InsightsWebsite; range: DayRange }) {
  const t = useT();
  const x = useNumbers();
  const f = useFormat();
  const pathColumns: Column<PathRow>[] = [
    {
      id: "path",
      label: t(IN.path),
      csv: (r) => r.path,
      render: (r) =>
        r.path === "other" ? (
          t(IN.otherPaths)
        ) : (
          <span className="break-all font-mono text-xs">{readablePath(r.path)}</span>
        ),
    },
    {
      id: "title",
      label: t(IN.colTitle),
      csv: (r) => r.title,
      render: (r) => r.title ?? t(IN.noValue),
    },
    {
      id: "views",
      label: t(IN.pageViews),
      csv: (r) => r.views,
      render: (r) => x.n(r.views),
      numeric: true,
    },
  ];
  const localeColumns: Column<LocaleRow>[] = [
    { id: "language", label: t(IN.language), csv: (r) => localeName(r.locale, f.locale) },
    { id: "code", label: t(IN.code), csv: (r) => r.locale },
    {
      id: "views",
      label: t(IN.pageViews),
      csv: (r) => r.views,
      render: (r) => x.n(r.views),
      numeric: true,
    },
  ];
  const country = (code: string) =>
    code === "ZZ" ? t(IN.unknownCountry) : (countryName(code, f.locale) ?? code);
  const countries: TraitRow[] = w.countries.map((r) => ({ value: r.code, visitors: r.visitors }));
  const [nameColumn, ...countryCounts] = traitColumns(
    t(IN.country),
    (r) => country(r.value),
    countries,
    t,
    x,
  );
  const countryColumns: Column<TraitRow>[] = [
    nameColumn!,
    { id: "code", label: t(IN.code), csv: (r) => r.value },
    ...countryCounts,
  ];
  const otherFamily = t(IN.otherFamily);
  const traits = [
    {
      id: "devices",
      title: t(IN.devices),
      rows: w.devices,
      columns: traitColumns(
        t(IN.device),
        (r) => t(IN.deviceKind[r.value as "mobile"]),
        w.devices,
        t,
        x,
      ),
    },
    {
      id: "browsers",
      title: t(IN.browsers),
      rows: w.browsers,
      columns: traitColumns(
        t(IN.browser),
        (r) => BROWSER_NAMES[r.value] ?? otherFamily,
        w.browsers,
        t,
        x,
      ),
    },
    {
      id: "systems",
      title: t(IN.systems),
      rows: w.operatingSystems,
      columns: traitColumns(
        t(IN.system),
        (r) => SYSTEM_NAMES[r.value] ?? otherFamily,
        w.operatingSystems,
        t,
        x,
      ),
    },
  ];
  const dayColumns: Column<WebDay>[] = [
    {
      id: "day",
      label: t(IN.day),
      csv: (d) => d.day,
      render: (d) => <span className="whitespace-nowrap">{x.date(d.day)}</span>,
    },
    {
      id: "views",
      label: t(IN.pageViews),
      csv: (d) => d.pageViews,
      render: (d) => x.n(d.pageViews),
      numeric: true,
    },
    {
      id: "visitors",
      label: t(IN.visitors),
      csv: (d) => d.visitors,
      render: (d) => x.n(d.visitors),
      numeric: true,
    },
    {
      id: "tickets",
      label: t(IN.webTicketClicks),
      csv: (d) => d.ticketClicks,
      render: (d) => x.n(d.ticketClicks),
      numeric: true,
    },
    {
      id: "maps",
      label: t(IN.webMapOpens),
      csv: (d) => d.mapOpens,
      render: (d) => x.n(d.mapOpens),
      numeric: true,
    },
  ];
  const source = (r: Referrer) => (r.value === "other" ? t(IN.other) : r.value);
  const referrerColumns: Column<Referrer>[] = [
    { id: "source", label: t(IN.source), csv: (r) => r.value, render: source },
    {
      id: "kind",
      label: t(IN.sourceKind),
      csv: (r) => r.kind,
      render: (r) => t(r.kind === "host" ? IN.host : IN.utm),
    },
    {
      id: "visits",
      label: t(IN.visits),
      csv: (r) => r.visits,
      render: (r) => x.n(r.visits),
      numeric: true,
    },
  ];
  const perDay = (of: (d: WebDay) => number) => w.days.map(of);
  return (
    <div className="flex flex-col gap-5">
      <MetricChart
        days={w.days.map((d) => d.day)}
        empty={w.pageViews > 0 ? undefined : t(IN.noWebsite)}
        actions={
          <CsvButton
            icon
            table={t(IN.days)}
            name="website-days"
            columns={dayColumns}
            rows={w.days}
            range={range}
          />
        }
        metrics={[
          {
            id: "page-views",
            label: t(IN.pageViews),
            value: x.n(w.pageViews),
            series: perDay((d) => d.pageViews),
            format: x.n,
          },
          {
            id: "visitors",
            label: t(IN.visitors),
            value: x.n(w.visitors),
            help: t(IN.visitorsHelp),
            series: perDay((d) => d.visitors),
            format: x.n,
          },
          {
            id: "web-ticket-clicks",
            label: t(IN.webTicketClicks),
            value: x.n(w.ticketClicks),
            series: perDay((d) => d.ticketClicks),
            format: x.n,
          },
          {
            id: "web-map-opens",
            label: t(IN.webMapOpens),
            value: x.n(w.mapOpens),
            series: perDay((d) => d.mapOpens),
            format: x.n,
          },
        ]}
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <BarList
          title={t(IN.paths)}
          help={t(IN.pathsHelp, { count: x.n(PATHS_MAX) })}
          unit={t(IN.pageViews)}
          name="website-paths"
          columns={pathColumns}
          rows={w.paths}
          rowKey={(r) => r.path}
          label={(r) => (r.path === "other" ? t(IN.otherPaths) : (r.title ?? readablePath(r.path)))}
          sub={(r) =>
            r.path !== "other" && r.title ? (
              <span className="font-mono">{readablePath(r.path)}</span>
            ) : null
          }
          value={(r) => r.views}
          limit={10}
          empty={t(IN.noPaths)}
          range={range}
          testId="insights-paths"
        />
        <BarList
          title={t(IN.referrers)}
          help={t(IN.referrersHelp)}
          unit={t(IN.visits)}
          name="referrers"
          columns={referrerColumns}
          rows={w.referrers}
          rowKey={(r) => `${r.kind}:${r.value}`}
          label={source}
          sub={(r) => (r.kind === "utm" ? t(IN.utm) : null)}
          value={(r) => r.visits}
          limit={10}
          empty={t(IN.noReferrers)}
          range={range}
          testId="insights-referrers"
        />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <BarList
          title={t(IN.countries)}
          help={t(IN.countriesHelp)}
          unit={t(IN.visitors)}
          name="website-countries"
          columns={countryColumns}
          rows={countries}
          rowKey={(r) => r.value}
          label={(r) => country(r.value)}
          value={(r) => r.visitors}
          share
          empty={t(IN.noCountries)}
          range={range}
          testId="insights-countries"
        />
        <BarList
          title={t(IN.webLocales)}
          unit={t(IN.pageViews)}
          name="website-languages"
          columns={localeColumns}
          rows={w.locales}
          rowKey={(r) => r.locale}
          label={(r) => localeName(r.locale, f.locale)}
          value={(r) => r.views}
          share
          empty={t(IN.noLocales)}
          range={range}
          testId="insights-locales"
        />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        {traits.map((trait) => (
          <BarList
            key={trait.id}
            title={trait.title}
            help={t(IN.traitsHelp)}
            unit={t(IN.visitors)}
            name={`website-${trait.id}`}
            columns={trait.columns}
            rows={trait.rows}
            rowKey={(r) => r.value}
            label={(r) => String(trait.columns[0]!.csv(r))}
            value={(r) => r.visitors}
            share
            empty={t(IN.noTraits)}
            range={range}
            testId={`insights-${trait.id}`}
          />
        ))}
      </div>
    </div>
  );
}
