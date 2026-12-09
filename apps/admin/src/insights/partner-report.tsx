/**
 * A partner's report: one printable page of the `partners` section for one
 * partner over the insights' range, for the organizer to hand to the sponsor. Reach says next to
 * its number that it is exact in the app and not available across days on the website ("Consequences").
 * A link the sponsor could open without an account is not built.
 */
import { Button } from "@openodeon/ui";
import { useSearch } from "@tanstack/react-router";
import { Printer, ShieldX } from "lucide-react";
import { useOrg } from "../auth/session.tsx";
import { editionDays, pickText, useEventCtx } from "../content/context.tsx";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { Panel } from "../app/settings/shared.tsx";
import { Loading, LoadError, PageHeader, StatePanel, useDocumentTitle } from "../shell/page.tsx";
import { csvRatio, rangeOf, readInsightsSearch } from "./model.ts";
import { StatTable, Tiles, useInsights, useNumbers, type Column } from "./parts.tsx";
import { DayChart } from "./sections.tsx";
import { IN } from "./strings.ts";

export function PartnerReportScreen({ partnerId }: { partnerId: string }) {
  const t = useT();
  const { can, org } = useOrg();
  const ctx = useEventCtx();
  const search = readInsightsSearch(useSearch({ strict: false }) as Record<string, unknown>);
  const range = rangeOf(search, ctx.timeZone);
  const q = useInsights("partners", range, can("insights:read") ? partnerId : undefined);
  const partner = q.data?.partners?.partners.find((p) => p.id === partnerId);
  useDocumentTitle(partner?.name ? t(IN.reportOf, { name: partner.name }) : t(IN.reportTitle));
  if (!can("insights:read")) {
    return <StatePanel icon={<ShieldX />} title={t(IN.title)} description={t(IN.forbidden)} />;
  }
  const back = {
    to: `/o/${org.slug}/e/${ctx.event.slug}/insights?tab=partners&from=${range.from}&to=${range.to}`,
    label: t(IN.back),
  };
  if (q.isLoading) return <Loading shape="cards" />;
  if (q.error || !partner) {
    return (
      <>
        <PageHeader title={t(IN.reportTitle)} back={back} />
        <LoadError error={q.error} retry={() => void q.refetch()} />
      </>
    );
  }
  return <Report partner={partner} range={range} back={back} />;
}

type Partner = NonNullable<
  NonNullable<ReturnType<typeof useInsights>["data"]>["partners"]
>["partners"][number];

function Report({
  partner,
  range,
  back,
}: {
  partner: Partner;
  range: { from: string; to: string };
  back: { to: string; label: string };
}) {
  const t = useT();
  const f = useFormat();
  const x = useNumbers();
  const ctx = useEventCtx();
  const name = partner.name ?? t(IN.untitled);
  type Surface = { id: "app" | "web"; label: string; c: Partner["app"] };
  const surfaces: Surface[] = [
    { id: "app", label: t(IN.surfaceApp), c: partner.app },
    { id: "web", label: t(IN.surfaceWeb), c: partner.web },
  ];
  const surfaceColumns: Column<Surface>[] = [
    { id: "surface", label: t(IN.surface), csv: (s) => s.label },
    {
      id: "impressions",
      label: t(IN.impressions),
      csv: (s) => s.c.impressions,
      render: (s) => x.n(s.c.impressions),
      numeric: true,
    },
    {
      id: "reach",
      label: t(IN.reach),
      csv: (s) => s.c.reach,
      render: (s) =>
        s.c.reach === null ? (
          <span className="whitespace-nowrap text-muted-foreground" title={t(IN.reachWeb)}>
            {t(IN.reachNone)}
          </span>
        ) : (
          x.n(s.c.reach)
        ),
      numeric: true,
    },
    {
      id: "views",
      label: t(IN.partnerViews),
      csv: (s) => s.c.views,
      render: (s) => x.n(s.c.views),
      numeric: true,
    },
    {
      id: "clicks",
      label: t(IN.clicks),
      csv: (s) => s.c.clicks,
      render: (s) => x.n(s.c.clicks),
      numeric: true,
    },
    {
      id: "rate",
      label: t(IN.clickRate),
      csv: (s) => csvRatio(s.c.clickRate),
      render: (s) => x.rate(s.c.clickRate),
      numeric: true,
    },
  ];
  type Day = Partner["days"][number];
  const dayColumns: Column<Day>[] = [
    {
      id: "day",
      label: t(IN.day),
      csv: (d) => d.day,
      render: (d) => <span className="whitespace-nowrap">{x.date(d.day)}</span>,
    },
    {
      id: "app",
      label: t(IN.appImpressions),
      csv: (d) => d.app.impressions,
      render: (d) => x.n(d.app.impressions),
      numeric: true,
    },
    {
      id: "web",
      label: t(IN.webImpressions),
      csv: (d) => d.web.impressions,
      render: (d) => x.n(d.web.impressions),
      numeric: true,
    },
    {
      id: "reach",
      label: t(IN.reach),
      csv: (d) => d.app.reach,
      render: (d) => x.n(d.app.reach ?? 0),
      numeric: true,
    },
    {
      id: "clicks",
      label: t(IN.clicks),
      csv: (d) => d.app.clicks + d.web.clicks,
      render: (d) => x.n(d.app.clicks + d.web.clicks),
      numeric: true,
    },
  ];
  type Promo = Partner["promos"][number];
  // Its banners, each on its own line: their numbers are not the logo's.
  const promoColumns: Column<Promo>[] = [
    { id: "promo", label: t(IN.promo), csv: (p) => p.name },
    {
      id: "app",
      label: t(IN.appImpressions),
      csv: (p) => p.app.impressions,
      render: (p) => x.n(p.app.impressions),
      numeric: true,
    },
    {
      id: "web",
      label: t(IN.webImpressions),
      csv: (p) => p.web.impressions,
      render: (p) => x.n(p.web.impressions),
      numeric: true,
    },
    {
      id: "clicks",
      label: t(IN.clicks),
      csv: (p) => p.total.clicks,
      render: (p) => x.n(p.total.clicks),
      numeric: true,
    },
    {
      id: "rate",
      label: t(IN.clickRate),
      csv: (p) => csvRatio(p.total.clickRate),
      render: (p) => x.rate(p.total.clickRate),
      numeric: true,
    },
  ];
  // The report is of an edition: the one these days fall in, else the current one.
  const edition =
    ctx.editions.find((e) => {
      const days = editionDays(e);
      return days !== null && days[0] <= range.to && days[1] >= range.from;
    }) ?? ctx.currentEdition;
  const eventName = (edition && pickText(edition.name, ctx.locales)) ?? ctx.event.slug;
  return (
    <>
      <PageHeader
        title={name}
        back={back}
        actions={
          <Button variant="outline" size="sm" onClick={() => window.print()}>
            <Printer aria-hidden="true" />
            <span>{t(IN.print)}</span>
          </Button>
        }
      />
      <article className="flex flex-col gap-5" data-testid="partner-report">
        {/* The page as printed has no top bar: its title is here. */}
        <h1 className="hidden text-2xl font-semibold print:block">{t(IN.reportOf, { name })}</h1>
        <p className="max-w-prose text-sm text-muted-foreground print:text-foreground">
          {t(IN.reportIntro, {
            partner: name,
            event: eventName,
            dates: f.dateRange(range.from, range.to),
          })}
        </p>
        <Tiles
          className="print:grid-cols-4"
          tiles={[
            { id: "impressions", label: t(IN.impressions), value: x.n(partner.total.impressions) },
            {
              id: "reach",
              label: t(IN.reach),
              value: x.n(partner.app.reach ?? 0),
              help: (
                <>
                  {t(IN.reachApp)} {t(IN.reachWeb)}
                </>
              ),
            },
            { id: "clicks", label: t(IN.clicks), value: x.n(partner.total.clicks) },
            { id: "click-rate", label: t(IN.clickRate), value: x.rate(partner.total.clickRate) },
            { id: "views", label: t(IN.partnerViews), value: x.n(partner.total.views) },
          ]}
        />
        <Panel title={t(IN.impressionsPerDay)} className="break-inside-avoid">
          <DayChart
            label={t(IN.impressions)}
            days={partner.days.map((d) => ({
              day: d.day,
              value: d.app.impressions + d.web.impressions,
            }))}
          />
        </Panel>
        <StatTable
          title={t(IN.bySurface)}
          name={`partner-${partner.id}`}
          columns={surfaceColumns}
          rows={surfaces}
          rowKey={(s) => s.id}
          empty=""
          range={range}
          testId="partner-surfaces"
        />
        <StatTable
          title={t(IN.days)}
          name={`partner-${partner.id}-per-day`}
          columns={dayColumns}
          rows={partner.days}
          rowKey={(d) => d.day}
          empty=""
          range={range}
        />
        {partner.promos.length ? (
          <StatTable
            title={t(IN.partnerPromos)}
            description={t(IN.partnerPromosHelp)}
            name={`partner-${partner.id}-promos`}
            columns={promoColumns}
            rows={partner.promos}
            rowKey={(p) => p.id}
            empty=""
            range={range}
            testId="partner-promos"
          />
        ) : null}
        <p className="max-w-prose text-xs text-muted-foreground">{t(IN.reportDefinitions)}</p>
      </article>
    </>
  );
}
