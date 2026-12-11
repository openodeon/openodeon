/**
 * An edition's reports (K7), read with `orders:read`: the sales from the ledger (tickets and money
 * in total, by ticket type, session, day and tax rate), test orders left out; the orders as CSV;
 * and the door's lists, the valid tickets of a session or a festival day, as CSV or as a page to
 * print, which the API serves under the member's session and the admin opens in a tab of its own.
 */
import { msg } from "@openodeon/i18n";
import { addDays } from "@openodeon/schema";
import type { SalesReport } from "@openodeon/sdk";
import { Alert, Button, Field, Select, Table, TBody, Td, Th, THead, Tr } from "@openodeon/ui";
import { useQuery } from "@tanstack/react-query";
import { Download, ExternalLink, Printer, ShieldX } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { api } from "../api/client.ts";
import { useWrite } from "../api/write.ts";
import { useOrg } from "../auth/session.tsx";
import { editionDays, useEventCtx } from "../content/context.tsx";
import type { FieldDesc } from "../forms/describe.ts";
import { RelationWidget } from "../forms/widgets/relations.tsx";
import { errorMessage } from "../i18n/errors.ts";
import { useFormat } from "../i18n/format.ts";
import { useI18n, useT } from "../i18n/i18n.tsx";
import { BarChart, Tiles } from "../insights/parts.tsx";
import { Loading, LoadError, PageHeader, StatePanel, useDocumentTitle } from "../shell/page.tsx";
import { apiDocument, saveResponse } from "./files.ts";
import { salesReportQuery } from "./queries.ts";
import { NeedsSettings, Radios, useMoney, useTicketSettings } from "./shared.tsx";

export const RP = {
  title: msg("admin.nav.tickets_reports", "Reports"),
  intro: msg(
    "admin.tickets.reports.intro",
    "What the edition sold, from the ledger: every sale, cancellation and refund of a ticket. Test orders are left out. Amounts include tax.",
  ),
  forbidden: msg(
    "admin.tickets.reports.forbidden",
    "Your role does not let you see the edition's orders and sales.",
  ),
  sales: msg("admin.tickets.reports.sales", "Sales"),
  sold: msg("admin.tickets.reports.sold", "Tickets sold"),
  valid: msg("admin.tickets.reports.valid", "Valid tickets"),
  cancelledN: msg("admin.tickets.reports.cancelled", "Cancelled"),
  gross: msg("admin.tickets.reports.gross", "Paid"),
  refunded: msg("admin.tickets.reports.refunded", "Refunded"),
  revenue: msg("admin.tickets.reports.revenue", "Revenue"),
  tax: msg("admin.tickets.reports.tax", "Of which tax"),
  revenueHelp: msg("admin.tickets.reports.revenue_help", "Paid less refunded, tax included."),
  validHelp: msg("admin.tickets.reports.valid_help", "Sold less cancelled."),
  byType: msg("admin.tickets.reports.by_type", "By ticket type"),
  bySession: msg("admin.tickets.reports.by_session", "By session"),
  byDay: msg("admin.tickets.reports.by_day", "By day of sale"),
  byTaxRate: msg("admin.tickets.reports.by_tax_rate", "By tax rate"),
  type: msg("admin.tickets.reports.type", "Ticket type"),
  session: msg("admin.tickets.reports.session", "Session"),
  day: msg("admin.tickets.reports.day", "Day"),
  rate: msg("admin.tickets.reports.rate", "Tax rate"),
  noTicket: msg(
    "admin.tickets.reports.no_ticket",
    "Refunds made in Stripe's dashboard that name no ticket",
  ),
  noSession: msg("admin.tickets.reports.no_session", "No session (passes, day tickets)"),
  empty: msg("admin.tickets.reports.empty", "Nothing sold yet."),
  chart: msg("admin.tickets.reports.chart", "Tickets sold per day"),
  chartSummary: msg(
    "admin.tickets.reports.chart_summary",
    "{count, plural, one {# ticket sold} other {# tickets sold}} from {from} to {to}, at most {max} a day. Every number is in the table below.",
  ),
  // Exports.
  exports: msg("admin.tickets.reports.exports", "Orders"),
  ordersCsv: msg("admin.tickets.reports.orders_csv", "Download the orders as CSV"),
  ordersCsvHelp: msg(
    "admin.tickets.reports.orders_csv_help",
    "Every order but test orders, with its buyer, state and amounts in minor units (cents).",
  ),
  // Door lists.
  door: msg("admin.tickets.reports.door", "Door lists"),
  doorHelp: msg(
    "admin.tickets.reports.door_help",
    "The valid tickets of paid orders, by holder's name, for when scanning fails. A day's list holds the day tickets of that day and the passes; a session's tickets are on the session's list.",
  ),
  doorOf: msg("admin.tickets.reports.door_of", "List of"),
  doorSession: msg("admin.tickets.reports.door_session", "A session"),
  doorDay: msg("admin.tickets.reports.door_day", "A festival day"),
  chooseSession: msg("admin.tickets.reports.choose_session", "Session"),
  chooseDay: msg("admin.tickets.reports.choose_day", "Day"),
  doorCsv: msg("admin.tickets.reports.door_csv", "Download CSV"),
  doorPrint: msg("admin.tickets.reports.door_print", "Open the list to print"),
  newTab: msg("admin.tickets.reports.new_tab", "(opens in a new tab)"),
};

const SESSION_FIELD: FieldDesc = {
  name: "session",
  kind: "relation",
  ref: "session",
  label: { text: "" },
  translatable: false,
  required: true,
  multiple: false,
};

export function ReportsScreen() {
  const t = useT();
  const { can } = useOrg();
  useDocumentTitle(t(RP.title));
  if (!can("orders:read")) {
    return <StatePanel icon={<ShieldX />} title={t(RP.title)} description={t(RP.forbidden)} />;
  }
  return <Reports />;
}

function Reports() {
  const t = useT();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const { q: settingsQ, settings } = useTicketSettings();
  const sales = useQuery(salesReportQuery(org.id, ctx.edition!.id));
  const header = (
    <PageHeader title={t(RP.title)} description={settings ? t(RP.intro) : undefined} />
  );
  if (settingsQ.isLoading) return <Loading shape="table" />;
  if (settingsQ.error) return <LoadError error={settingsQ.error} />;
  if (!settings) {
    return (
      <>
        {header}
        <NeedsSettings />
      </>
    );
  }
  return (
    <>
      {header}
      <div className="flex min-w-0 flex-col gap-10">
        <Exports />
        <DoorLists />
        <section aria-labelledby="report-sales" className="flex min-w-0 flex-col gap-4">
          <h2 id="report-sales" className="text-lg font-semibold">
            {t(RP.sales)}
          </h2>
          {sales.isLoading ? (
            <Loading shape="table" />
          ) : sales.error ? (
            <LoadError error={sales.error} retry={() => void sales.refetch()} />
          ) : sales.data ? (
            <Sales report={sales.data} currency={sales.data.currency ?? settings.currency} />
          ) : null}
        </section>
      </div>
    </>
  );
}

function Exports() {
  const t = useT();
  const ctx = useEventCtx();
  const w = useWrite({
    run: async () =>
      saveResponse(
        await api.orders.export({ edition: ctx.edition!.id }),
        `${ctx.event.slug}-orders-${new Date().toISOString().slice(0, 10)}.csv`,
      ),
    failure: "inline",
  });
  return (
    <section aria-labelledby="report-exports" className="flex flex-col gap-2">
      <h2 id="report-exports" className="text-lg font-semibold">
        {t(RP.exports)}
      </h2>
      <p className="text-sm text-muted-foreground">{t(RP.ordersCsvHelp)}</p>
      <div>
        <Button
          variant="outline"
          onClick={() => w.mutate()}
          disabled={w.isPending}
          aria-busy={w.isPending}
        >
          <Download aria-hidden="true" />
          {t(RP.ordersCsv)}
        </Button>
      </div>
      {w.error ? <Alert tone="danger">{errorMessage(t, w.error)}</Alert> : null}
    </section>
  );
}

/** The festival days of the edition, first to last; none for an edition without dates. */
function useDays(): string[] {
  const ctx = useEventCtx();
  return useMemo(() => {
    const d = ctx.edition ? editionDays(ctx.edition) : null;
    if (!d) return [];
    const out: string[] = [];
    for (let x = d[0]; x <= d[1] && out.length < 400; x = addDays(x, 1)) out.push(x);
    return out;
  }, [ctx.edition]);
}

/** A session's or a day's list, as CSV or as a page to print. */
export function DoorLists({ session }: { session?: string }) {
  const t = useT();
  const f = useFormat();
  const { locale } = useI18n();
  const ctx = useEventCtx();
  const days = useDays();
  const [of, setOf] = useState<"session" | "day">(session || days.length === 0 ? "session" : "day");
  const [sessionId, setSessionId] = useState<string | undefined>(session);
  const [day, setDay] = useState(days[0] ?? "");
  const params =
    of === "session"
      ? sessionId
        ? { session: sessionId }
        : null
      : day
        ? { edition: ctx.edition!.id, day }
        : null;
  const csv = useWrite({
    run: async () =>
      saveResponse(
        await api.orders.doorList({ ...params!, format: "csv" }),
        `${ctx.event.slug}-door-list-${of === "day" ? day : "session"}.csv`,
      ),
    failure: "inline",
  });
  const printable = params
    ? apiDocument("/orders/door-list", { ...params, format: "html", locale })
    : null;
  const body: ReactNode = (
    <div className="flex flex-col gap-4">
      {!session && days.length ? (
        <Radios
          label={t(RP.doorOf)}
          name="door-of"
          value={of}
          onChange={setOf}
          options={[
            { value: "session", label: t(RP.doorSession) },
            { value: "day", label: t(RP.doorDay) },
          ]}
        />
      ) : null}
      {session ? null : of === "session" ? (
        <div className="max-w-md">
          <Field label={t(RP.chooseSession)}>
            <RelationWidget
              field={SESSION_FIELD}
              value={sessionId}
              onChange={(v) => setSessionId(typeof v === "string" ? v : undefined)}
              disabled={false}
              locale={null}
            />
          </Field>
        </div>
      ) : (
        <Field label={t(RP.chooseDay)}>
          <Select value={day} className="w-auto" onChange={(e) => setDay(e.target.value)}>
            {days.map((d) => (
              <option key={d} value={d}>
                {f.date(d, "full")}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          disabled={!params || csv.isPending}
          aria-busy={csv.isPending}
          onClick={() => csv.mutate()}
        >
          <Download aria-hidden="true" />
          {t(RP.doorCsv)}
        </Button>
        {printable ? (
          <Button asChild variant="outline">
            <a href={printable} target="_blank" rel="noopener">
              <Printer aria-hidden="true" />
              {t(RP.doorPrint)}
              <ExternalLink aria-hidden="true" />
              <span className="sr-only">{t(RP.newTab)}</span>
            </a>
          </Button>
        ) : (
          <Button variant="outline" disabled>
            <Printer aria-hidden="true" />
            {t(RP.doorPrint)}
          </Button>
        )}
      </div>
      {csv.error ? <Alert tone="danger">{errorMessage(t, csv.error)}</Alert> : null}
    </div>
  );
  if (session) return body;
  return (
    <section aria-labelledby="report-door" className="flex flex-col gap-2">
      <h2 id="report-door" className="text-lg font-semibold">
        {t(RP.door)}
      </h2>
      <p className="text-sm text-muted-foreground">{t(RP.doorHelp)}</p>
      {body}
    </section>
  );
}

type Row = SalesReport["total"];

/** The sales: tiles of the total, a chart of tickets sold per day, then a table per grouping. */
function Sales({ report, currency }: { report: SalesReport; currency: string }) {
  const t = useT();
  const f = useFormat();
  const money = useMoney();
  const ctx = useEventCtx();
  const m = (n: number) => money(n, currency);
  const total = report.total;
  if (total.sold === 0 && total.refunded === 0) {
    return <p className="text-sm text-muted-foreground">{t(RP.empty)}</p>;
  }
  const days = [...report.byDay].sort((a, b) => a.day.localeCompare(b.day));
  const max = Math.max(0, ...days.map((d) => d.sold));
  const ratePercent = (r: number | null) =>
    r === null
      ? t(RP.noTicket)
      : new Intl.NumberFormat(f.locale, { style: "percent", maximumFractionDigits: 3 }).format(
          r / 100,
        );
  const table = (
    id: string,
    title: string,
    first: string,
    rows: { key: string; label: ReactNode; row: Row }[],
  ) => (
    <section aria-labelledby={`sales-${id}`} className="flex min-w-0 flex-col gap-2">
      <h3 id={`sales-${id}`} className="text-base font-semibold">
        {title}
      </h3>
      <Table>
        <THead>
          <Tr>
            <Th>{first}</Th>
            <Th className="text-end">{t(RP.sold)}</Th>
            <Th className="text-end">{t(RP.cancelledN)}</Th>
            <Th className="text-end">{t(RP.valid)}</Th>
            <Th className="text-end">{t(RP.gross)}</Th>
            <Th className="text-end">{t(RP.refunded)}</Th>
            <Th className="text-end">{t(RP.revenue)}</Th>
            <Th className="text-end">{t(RP.tax)}</Th>
          </Tr>
        </THead>
        <TBody>
          {rows.map(({ key, label, row }) => (
            <Tr key={key}>
              <Td className="font-medium">{label}</Td>
              <Td className="text-end tabular-nums">{f.number(row.sold)}</Td>
              <Td className="text-end tabular-nums">{f.number(row.cancelled)}</Td>
              <Td className="text-end tabular-nums">{f.number(row.valid)}</Td>
              <Td className="text-end tabular-nums">{m(row.gross)}</Td>
              <Td className="text-end tabular-nums">{m(row.refunded)}</Td>
              <Td className="text-end tabular-nums">{m(row.revenue)}</Td>
              <Td className="text-end tabular-nums">{m(row.tax)}</Td>
            </Tr>
          ))}
        </TBody>
      </Table>
    </section>
  );
  return (
    <div className="flex min-w-0 flex-col gap-8">
      <Tiles
        tiles={[
          { id: "sold", label: t(RP.sold), value: f.number(total.sold) },
          { id: "valid", label: t(RP.valid), value: f.number(total.valid), help: t(RP.validHelp) },
          { id: "revenue", label: t(RP.revenue), value: m(total.revenue), help: t(RP.revenueHelp) },
          { id: "refunded", label: t(RP.refunded), value: m(total.refunded) },
        ]}
      />
      {days.length > 1 ? (
        <BarChart
          label={t(RP.chart)}
          format={(n) => f.number(n)}
          summary={t(RP.chartSummary, {
            count: total.sold,
            from: f.date(days[0]!.day),
            to: f.date(days.at(-1)!.day),
            max: f.number(max),
          })}
          bars={days.map((d) => ({
            key: d.day,
            axis: f.date(d.day),
            tip: `${f.date(d.day)}: ${f.number(d.sold)}`,
            value: d.sold,
          }))}
        />
      ) : null}
      {table(
        "type",
        t(RP.byType),
        t(RP.type),
        report.byType.map((r) => ({
          key: r.ticketTypeId ?? "none",
          label: r.ticketTypeId ? (r.name ?? r.ticketTypeId) : t(RP.noTicket),
          row: r,
        })),
      )}
      {report.bySession.length
        ? table(
            "session",
            t(RP.bySession),
            t(RP.session),
            report.bySession.map((r) => ({
              key: r.sessionId ?? "none",
              label: r.sessionId ? (
                <span className="flex flex-col">
                  <span>{r.label ?? r.sessionId}</span>
                  {r.startsAt ? (
                    <span className="text-xs font-normal text-muted-foreground">
                      {f.dateTime(r.startsAt, ctx.timeZone)}
                    </span>
                  ) : null}
                </span>
              ) : (
                t(RP.noSession)
              ),
              row: r,
            })),
          )
        : null}
      {table(
        "day",
        t(RP.byDay),
        t(RP.day),
        days.map((r) => ({ key: r.day, label: f.date(r.day), row: r })),
      )}
      {table(
        "rate",
        t(RP.byTaxRate),
        t(RP.rate),
        report.byTaxRate.map((r) => ({
          key: String(r.taxRate),
          label: ratePercent(r.taxRate),
          row: r,
        })),
      )}
    </div>
  );
}
