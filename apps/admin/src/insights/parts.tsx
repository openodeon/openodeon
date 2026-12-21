/**
 * The pieces the insights screens are made of: number tiles, a table that sorts with its CSV
 * export, and a bar chart drawn with the theme's tokens (one series, a readout of the bar under
 * the pointer).
 */
import { Button, cn, Table, TBody, Td, Th, THead, Tooltip, Tr } from "@openodeon/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Download } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Panel } from "../app/settings/shared.tsx";
import { useOrg } from "../auth/session.tsx";
import { useEventCtx } from "../content/context.tsx";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import type { DayRange, InsightsSection } from "./api.ts";
import { insightsQuery } from "./queries.ts";
import { csvName, downloadCsv, toCsv } from "./model.ts";
import { IN } from "./strings.ts";

/** One section of the counters over a range. */
export function useInsights(section: InsightsSection, range: DayRange, partner?: string) {
  // Days and hours in the zone the screen shows times in: the open edition's, else the current one's.
  const { org } = useOrg();
  const { event, edition } = useEventCtx();
  const at = { eventId: event.id, editionId: edition?.id };
  // Another range keeps the numbers of the one before on screen until its own arrive.
  return useQuery({
    ...insightsQuery(org.id, at, section, range, partner),
    placeholderData: keepPreviousData,
  });
}

/** Numbers and ratios in the admin's language; a ratio without a denominator is a dash. */
export function useNumbers() {
  const t = useT();
  const f = useFormat();
  return {
    n: (v: number) => f.number(v),
    pct: (v: number | null) => (v === null ? t(IN.noValue) : f.percent(v)),
    /** A rate, to a tenth of a percent ("1.9%"): click and open rates are small. */
    rate: (v: number | null) =>
      v === null
        ? t(IN.noValue)
        : new Intl.NumberFormat(f.locale, {
            style: "percent",
            maximumFractionDigits: 1,
          }).format(v),
    /** A ratio with one decimal ("2.4"). */
    dec: (v: number | null) =>
      v === null
        ? t(IN.noValue)
        : new Intl.NumberFormat(f.locale, { maximumFractionDigits: 1 }).format(v),
    duration: (seconds: number | null) => {
      if (seconds === null) return t(IN.noValue);
      const s = Math.round(seconds);
      if (s < 60) return t(IN.seconds, { seconds: f.number(s) });
      return t(IN.minutesSeconds, {
        minutes: f.number(Math.floor(s / 60)),
        seconds: f.number(s % 60),
      });
    },
    /** A local day, short ("Jul 3"). */
    day: (day: string) =>
      new Intl.DateTimeFormat(f.locale, { month: "short", day: "numeric", timeZone: "UTC" }).format(
        new Date(`${day}T00:00:00Z`),
      ),
    date: (day: string) => f.date(day),
  };
}

export interface Tile {
  id: string;
  label: string;
  value: string;
  /** A sentence under the number. */
  help?: ReactNode;
}

export function Tiles({ tiles, className }: { tiles: readonly Tile[]; className?: string }) {
  return (
    <dl className={cn("grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4", className)}>
      {tiles.map((tile) => (
        <div
          key={tile.id}
          className="flex flex-col gap-1.5 rounded-lg border bg-surface p-4 break-inside-avoid"
        >
          <dt className="ui-label">{tile.label}</dt>
          <dd className="ui-display text-3xl tabular-nums" data-testid={`insight-${tile.id}`}>
            {tile.value}
          </dd>
          {tile.help ? <dd className="text-xs text-muted-foreground">{tile.help}</dd> : null}
        </div>
      ))}
    </dl>
  );
}

export type CsvCell = string | number | null;

export interface Column<R> {
  id: string;
  label: string;
  /** The value in the CSV file: raw numbers, ratios as decimals. */
  csv: (row: R) => CsvCell;
  /** What the table shows; the CSV value when absent. */
  render?: (row: R) => ReactNode;
  numeric?: boolean;
  /** False for a column the rows are not ordered by (a link). */
  sort?: false;
}

/** Saves rows as a CSV file named after the event, what it holds and the days. */
export function useCsv(range: DayRange) {
  const { event } = useEventCtx();
  return <R,>(
    name: string,
    columns: readonly Pick<Column<R>, "label" | "csv">[],
    rows: readonly R[],
  ) =>
    downloadCsv(
      csvName(event.slug, name, range),
      toCsv(
        columns.map((c) => c.label),
        rows.map((r) => columns.map((c) => c.csv(r))),
      ),
    );
}

/**
 * The export of a table: the columns' CSV values of every row, in one file. A button with its
 * words, or (`icon`) only the mark, named for assistive technology and under the pointer.
 */
export function CsvButton<R>({
  table,
  name,
  columns,
  rows,
  range,
  label,
  icon = false,
}: {
  table: string;
  name: string;
  columns: readonly Pick<Column<R>, "label" | "csv">[];
  rows: readonly R[];
  range: DayRange;
  label?: string;
  icon?: boolean;
}) {
  const t = useT();
  const save = useCsv(range);
  const named = label ?? t(IN.exportNamed, { table });
  const button = (
    <Button
      variant={icon ? "ghost" : "outline"}
      size={icon ? "icon-sm" : "sm"}
      className={cn("print:hidden", icon && "text-muted-foreground hover:text-foreground")}
      disabled={rows.length === 0}
      aria-label={named}
      onClick={() => save(name, columns, rows)}
    >
      <Download aria-hidden="true" />
      {icon ? null : (label ?? t(IN.exportCsv))}
    </Button>
  );
  return icon ? <Tooltip content={named}>{button}</Tooltip> : button;
}

/**
 * The rows of a table under its column names. A name is a button that orders the rows by that
 * column, numbers from the highest first; until one is pressed the rows keep the order given.
 */
export function DataTable<R>({
  columns,
  rows,
  rowKey,
}: {
  columns: readonly Column<R>[];
  rows: readonly R[];
  rowKey: (row: R) => string;
}) {
  const f = useFormat();
  const [order, setOrder] = useState<{ id: string; down: boolean } | null>(null);
  const by = order ? columns.find((c) => c.id === order.id) : undefined;
  const sorted = by
    ? rows.toSorted((a, b) => {
        const [va, vb] = [by.csv(a), by.csv(b)];
        // A row without a value stays last, whichever way the others go.
        if (va === null || va === "") return vb === null || vb === "" ? 0 : 1;
        if (vb === null || vb === "") return -1;
        const cmp =
          typeof va === "number" && typeof vb === "number"
            ? va - vb
            : String(va).localeCompare(String(vb), f.locale, {
                numeric: true,
                sensitivity: "base",
              });
        return order!.down ? -cmp : cmp;
      })
    : rows;
  return (
    <Table>
      <THead>
        <Tr>
          {columns.map((c) => {
            const on = order?.id === c.id;
            const Mark = on ? (order.down ? ArrowDown : ArrowUp) : null;
            return (
              <Th
                key={c.id}
                scope="col"
                aria-sort={on ? (order.down ? "descending" : "ascending") : undefined}
                className={c.numeric ? "text-end" : undefined}
              >
                {c.sort === false ? (
                  c.label
                ) : (
                  <button
                    type="button"
                    className={cn(
                      "inline-flex items-center gap-1 uppercase transition-colors hover:text-foreground print:pointer-events-none",
                      c.numeric && "flex-row-reverse",
                      on && "text-foreground",
                    )}
                    onClick={() =>
                      setOrder({ id: c.id, down: on ? !order.down : Boolean(c.numeric) })
                    }
                  >
                    {c.label}
                    {Mark ? <Mark className="size-3" aria-hidden="true" /> : null}
                  </button>
                )}
              </Th>
            );
          })}
        </Tr>
      </THead>
      <TBody>
        {sorted.map((r) => (
          <Tr key={rowKey(r)}>
            {columns.map((c) => (
              <Td key={c.id} className={c.numeric ? "text-end tabular-nums" : undefined}>
                {c.render ? c.render(r) : c.csv(r)}
              </Td>
            ))}
          </Tr>
        ))}
      </TBody>
    </Table>
  );
}

/** A titled table of counts with its CSV export, or a sentence when it has no row. */
export function StatTable<R>({
  title,
  description,
  name,
  columns,
  rows,
  rowKey,
  empty,
  range,
  actions,
  exports,
  testId,
  className,
}: {
  title: string;
  description?: ReactNode;
  /** The file's name part (`partners`). */
  name: string;
  columns: readonly Column<R>[];
  rows: readonly R[];
  rowKey: (row: R) => string;
  empty: string;
  range: DayRange;
  /** Shown before the export button: a filter. */
  actions?: ReactNode;
  /** In place of the export button, when the table has more than one file to save. */
  exports?: ReactNode;
  testId?: string;
  className?: string;
}) {
  return (
    <Panel
      title={title}
      description={description}
      testId={testId}
      className={cn("break-inside-avoid", className)}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {actions}
          {exports ?? (
            <CsvButton icon table={title} name={name} columns={columns} rows={rows} range={range} />
          )}
        </div>
      }
    >
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <DataTable columns={columns} rows={rows} rowKey={rowKey} />
      )}
    </Panel>
  );
}

export interface Bar {
  key: string;
  /** Under the axis, for the first, middle and last bars. */
  axis: string;
  /** The readout while the pointer is on the bar. */
  tip: string;
  value: number;
}

/**
 * Bars of one series, from a baseline, the highest at full height. The readout above says the
 * bar under the pointer or, without one, the highest value; the chart's own label sums it up for
 * assistive technology, whose readers get every number from the table beside it.
 */
export function BarChart({
  label,
  bars,
  format,
  summary,
}: {
  label: string;
  bars: readonly Bar[];
  format: (n: number) => string;
  /** What the chart says to assistive technology. */
  summary: string;
}) {
  const t = useT();
  const [at, setAt] = useState<number | null>(null);
  const max = Math.max(0, ...bars.map((b) => b.value));
  const marks = new Set([0, Math.floor((bars.length - 1) / 2), bars.length - 1]);
  const hovered = at === null ? null : bars[at];
  return (
    <figure className="flex flex-col gap-2 break-inside-avoid" data-testid="insights-chart">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
        <span className="font-medium">{label}</span>
        <span className="text-xs text-muted-foreground tabular-nums" aria-hidden="true">
          {hovered ? hovered.tip : t(IN.chartMax, { value: format(max) })}
        </span>
      </figcaption>
      <div
        role="img"
        aria-label={summary}
        className={cn(
          "flex h-40 items-end border-b border-border-strong",
          bars.length > 60 ? "gap-px" : "gap-0.5",
        )}
        onMouseLeave={() => setAt(null)}
      >
        {bars.map((b, i) => (
          <div
            key={b.key}
            className="group flex h-full min-w-0 flex-1 items-end"
            onMouseEnter={() => setAt(i)}
          >
            <div
              className={cn(
                "w-full rounded-t-[3px] transition-colors print:bg-primary",
                at === null ? "bg-primary" : at === i ? "bg-primary" : "bg-primary/30",
              )}
              style={{
                height: max > 0 && b.value > 0 ? `max(2px, ${(b.value / max) * 100}%)` : 0,
              }}
            />
          </div>
        ))}
      </div>
      <div className="relative h-4 text-xs text-muted-foreground" aria-hidden="true">
        {bars.map((b, i) =>
          marks.has(i) ? (
            <span
              key={b.key}
              className={cn(
                "absolute whitespace-nowrap tabular-nums",
                i === 0
                  ? "start-0"
                  : i === bars.length - 1
                    ? "end-0"
                    : "start-1/2 -translate-x-1/2",
              )}
            >
              {b.axis}
            </span>
          ) : null,
        )}
      </div>
    </figure>
  );
}
