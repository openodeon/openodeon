/**
 * The charts of the insights screens, drawn with the theme's tokens: a line of one value per day
 * under the numbers that choose it, columns of one series, and a row of smaller numbers. A chart's
 * axis starts at zero and its marks are round numbers; the value under the pointer shows beside it.
 */
import { cn, Popover, PopoverContent, PopoverTrigger } from "@openodeon/ui";
import { Info } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useEventCtx } from "../content/context.tsx";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { axisSteps } from "./model.ts";
import { useNumbers, type Tile } from "./parts.tsx";
import { IN } from "./strings.ts";

/** What a number or a list counts, behind a small button beside its name. */
export function About({ label, children }: { label: string; children: ReactNode }) {
  const t = useT();
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t(IN.about, { label })}
          className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground data-[state=open]:bg-muted data-[state=open]:text-foreground print:hidden"
        >
          <Info className="size-3.5" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="max-w-xs text-sm text-muted-foreground">{children}</PopoverContent>
    </Popover>
  );
}

/** The lines of an axis from zero, each with its value before the plot. */
function Axis({
  step,
  count,
  label,
}: {
  step: number;
  count: number;
  label: (value: number) => string;
}) {
  return (
    <>
      {Array.from({ length: count + 1 }, (_, i) => (
        <div
          key={i}
          aria-hidden="true"
          className={cn("absolute inset-x-0 border-t", i === 0 ? "border-border-strong" : "")}
          style={{ bottom: `${(i / count) * 100}%` }}
        >
          <span className="absolute right-full mr-2.5 -translate-y-1/2 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
            {label(i * step)}
          </span>
        </div>
      ))}
    </>
  );
}

export interface Metric {
  id: string;
  label: string;
  /** The number over the whole range. */
  value: string;
  /** What it counts. */
  help?: ReactNode;
  /** One value per day of the chart. */
  series: readonly number[];
  format: (n: number) => string;
  /** The values are seconds: the axis reads in minutes. */
  seconds?: boolean;
}

/**
 * The numbers a tab leads with, over the chart of the chosen one per day. Each number is a button
 * that puts its own days in the chart. Assistive technology reads the days from a table.
 */
export function MetricChart({
  metrics,
  days,
  actions,
  empty,
  testId = "insights-chart",
}: {
  metrics: readonly Metric[];
  days: readonly string[];
  /** Beside the chart's caption: the export of its days. */
  actions?: ReactNode;
  /** Said in place of the chart when the range has nothing to draw. */
  empty?: string;
  testId?: string;
}) {
  const t = useT();
  const f = useFormat();
  const x = useNumbers();
  const { timeZone } = useEventCtx();
  const [chosen, setChosen] = useState(metrics[0]?.id);
  const [at, setAt] = useState<number | null>(null);
  const metric = metrics.find((m) => m.id === chosen) ?? metrics[0];
  if (!metric) return null;
  const n = days.length;
  const { step, count } = axisSteps(Math.max(0, ...metric.series), metric.seconds ? 60 : 1);
  const top = step * count;
  const left = (i: number) => `${((i + 0.5) / n) * 100}%`;
  const height = (i: number) => ((metric.series[i] ?? 0) / top) * 100;
  const points = metric.series.map((_, i) => `${i + 0.5},${100 - height(i)}`).join(" ");
  const every = Math.max(1, Math.ceil(n / 7));
  const hovered = at !== null && at < n ? at : null;
  const weekday = (day: string) =>
    new Intl.DateTimeFormat(f.locale, {
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${day}T00:00:00Z`));
  const body = (m: Metric) => (
    <>
      <span className="text-sm text-muted-foreground">{m.label}</span>
      <span className="ui-display text-3xl" data-testid={`insight-${m.id}`}>
        {m.value}
      </span>
    </>
  );
  return (
    <section className="rounded-lg border bg-surface break-inside-avoid" data-testid={testId}>
      <div
        className={cn(
          "grid gap-px overflow-hidden rounded-t-lg border-b bg-border",
          metrics.length >= 4
            ? "grid-cols-2 lg:grid-cols-4"
            : metrics.length === 3
              ? "grid-cols-3"
              : metrics.length === 2
                ? "grid-cols-2"
                : "grid-cols-1",
        )}
      >
        {metrics.map((m) => {
          const on = m === metric;
          return (
            <div
              key={m.id}
              className={cn(
                "relative",
                on ? "bg-surface" : "bg-[color-mix(in_oklab,var(--muted)_45%,var(--surface))]",
              )}
            >
              {metrics.length > 1 ? (
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    setChosen(m.id);
                    setAt(null);
                  }}
                  className={cn(
                    "flex size-full flex-col gap-1.5 p-4 pe-10 text-start transition-colors hover:bg-surface",
                    on && "shadow-[inset_0_2px_0_var(--primary)]",
                  )}
                >
                  {body(m)}
                </button>
              ) : (
                <div className="flex flex-col gap-1.5 p-4 pe-10">{body(m)}</div>
              )}
              {m.help ? (
                <div className="absolute end-2.5 top-3">
                  <About label={m.label}>{m.help}</About>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      {empty ? (
        <p className="m-4 rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          {empty}
        </p>
      ) : (
        <>
          <div className="flex min-h-8 items-center justify-between gap-2 px-4 pt-3">
            <span className="text-xs text-muted-foreground">{t(IN.zone, { zone: timeZone })}</span>
            {actions}
          </div>
          <div dir="ltr" className="relative mt-4 mr-5 mb-10 ml-14 h-60">
            <Axis
              step={step}
              count={count}
              label={(v) =>
                metric.seconds && v > 0 ? t(IN.minutes, { minutes: x.n(v / 60) }) : x.n(v)
              }
            />
            <svg
              aria-hidden="true"
              viewBox={`0 0 ${n} 100`}
              preserveAspectRatio="none"
              className="absolute inset-0 size-full overflow-visible"
            >
              <polygon
                points={`0.5,100 ${points} ${n - 0.5},100`}
                fill="var(--primary)"
                opacity={0.07}
              />
              <polyline
                points={points}
                fill="none"
                stroke="var(--primary)"
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
            {/* A few days have a mark each: a line of one point would draw nothing. */}
            {n <= 14
              ? days.map((day, i) => (
                  <span
                    key={day}
                    aria-hidden="true"
                    className="absolute size-2 -translate-x-1/2 translate-y-1/2 rounded-full bg-primary ring-2 ring-surface"
                    style={{ left: left(i), bottom: `${height(i)}%` }}
                  />
                ))
              : null}
            {days.map((day, i) =>
              (n - 1 - i) % every === 0 ? (
                <span
                  key={day}
                  aria-hidden="true"
                  className="absolute top-full mt-2.5 -translate-x-1/2 text-xs whitespace-nowrap text-muted-foreground tabular-nums"
                  style={{ left: left(i) }}
                >
                  {x.day(day)}
                </span>
              ) : null,
            )}
            {hovered !== null ? (
              <>
                <span
                  aria-hidden="true"
                  className="absolute inset-y-0 w-px bg-border-strong"
                  style={{ left: left(hovered) }}
                />
                <span
                  aria-hidden="true"
                  className="absolute size-2.5 -translate-x-1/2 translate-y-1/2 rounded-full bg-primary ring-2 ring-surface"
                  style={{ left: left(hovered), bottom: `${height(hovered)}%` }}
                />
                <div
                  aria-hidden="true"
                  className={cn(
                    "pointer-events-none absolute top-1 z-10 rounded-lg border bg-surface px-3 py-2 whitespace-nowrap shadow-lg",
                    hovered > n * 0.65 ? "-translate-x-[calc(100%+0.75rem)]" : "translate-x-3",
                  )}
                  style={{ left: left(hovered) }}
                >
                  <div className="text-xs text-muted-foreground">{weekday(days[hovered]!)}</div>
                  <div className="mt-0.5 flex items-baseline gap-2">
                    <span className="text-base font-semibold tabular-nums">
                      {metric.format(metric.series[hovered] ?? 0)}
                    </span>
                    <span className="text-xs text-muted-foreground">{metric.label}</span>
                  </div>
                </div>
              </>
            ) : null}
            <div className="absolute inset-0 flex print:hidden" onPointerLeave={() => setAt(null)}>
              {days.map((day, i) => (
                <div
                  key={day}
                  className="flex-1"
                  onPointerEnter={() => setAt(i)}
                  onPointerDown={() => setAt(i)}
                />
              ))}
            </div>
            {/* In a box of its own: a table does not take the size the hiding gives it. */}
            <div className="sr-only">
              <table>
                <caption>{metric.label}</caption>
                <tbody>
                  {days.map((day, i) => (
                    <tr key={day}>
                      <th scope="row">{x.date(day)}</th>
                      <td>{metric.format(metric.series[i] ?? 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </section>
  );
}

export interface ChartColumn {
  key: string;
  /** Under the axis, for the columns that carry a mark. */
  tick?: string;
  /** What the column is, beside its value while the pointer is on it. */
  name: string;
  value: number;
}

/** Columns of one series from a baseline, each with its value while the pointer is on it. */
export function ColumnChart({
  columns,
  format,
  summary,
}: {
  columns: readonly ChartColumn[];
  format: (n: number) => string;
  /** What the chart says to assistive technology. */
  summary: string;
}) {
  const { step, count } = axisSteps(Math.max(0, ...columns.map((c) => c.value)));
  const top = step * count;
  return (
    <div dir="ltr" className="relative mt-2 mb-7 ml-10 h-40" role="img" aria-label={summary}>
      <Axis step={step} count={count} label={format} />
      <div className="absolute inset-0 flex">
        {columns.map((c) => (
          <div
            key={c.key}
            className="group relative flex flex-1 items-end justify-center px-0.5 hover:bg-muted/60"
          >
            <div
              className="w-full max-w-5 rounded-t-[4px] bg-primary"
              style={{ height: c.value > 0 ? `max(2px, ${(c.value / top) * 100}%)` : 0 }}
            />
            {c.tick ? (
              <span className="absolute top-full mt-2 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                {c.tick}
              </span>
            ) : null}
            <span className="pointer-events-none absolute bottom-full z-10 mb-1 hidden rounded-md bg-foreground px-2 py-1 text-xs whitespace-nowrap text-background group-hover:block">
              <b className="font-semibold tabular-nums">{format(c.value)}</b> · {c.name}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** The smaller numbers of a tab, in one quiet row: a name, the number, what it counts on request. */
export function StatRow({ stats }: { stats: readonly Tile[] }) {
  return (
    <dl className="grid grid-cols-2 rounded-lg border bg-surface py-1.5 break-inside-avoid sm:grid-cols-3 lg:grid-cols-[repeat(auto-fit,minmax(8rem,1fr))]">
      {stats.map((s) => (
        <div key={s.id} className="flex flex-col justify-between gap-0.5 px-4 py-2.5">
          <dt className="flex min-h-6 items-center gap-0.5 text-xs text-muted-foreground">
            <span>{s.label}</span>
            {s.help ? <About label={s.label}>{s.help}</About> : null}
          </dt>
          <dd className="text-lg font-medium tabular-nums" data-testid={`insight-${s.id}`}>
            {s.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
