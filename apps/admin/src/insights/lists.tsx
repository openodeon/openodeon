/**
 * A ranked list of the insights screens: each row's count drawn as a bar behind its name, the
 * highest first and at full width. A list longer than it shows opens whole in a dialog, as a table
 * that sorts and searches. Either way the rows export as CSV.
 */
import {
  Button,
  Dialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
} from "@openodeon/ui";
import { Download } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { fold } from "../lists/fold.ts";
import type { DayRange } from "./api.ts";
import { About } from "./charts.tsx";
import { CsvButton, DataTable, useNumbers, type Column } from "./parts.tsx";
import { IN } from "./strings.ts";

export function BarList<R>({
  title,
  help,
  unit,
  name,
  columns,
  rows,
  rowKey,
  label,
  sub,
  value,
  share = false,
  empty,
  range,
  limit = 8,
  actions,
  testId,
}: {
  title: string;
  /** What the list counts. */
  help?: ReactNode;
  /** What the numbers are, over them. */
  unit: string;
  /** The file's name part (`website-paths`). */
  name: string;
  /** The columns of the whole table and of its CSV file. */
  columns: readonly Column<R>[];
  rows: readonly R[];
  rowKey: (row: R) => string;
  label: (row: R) => ReactNode;
  /** Said smaller after the name: an address, a kind. */
  sub?: (row: R) => ReactNode;
  value: (row: R) => number;
  /** Shows each row's part of the total as well. */
  share?: boolean;
  empty: string;
  range: DayRange;
  /** The rows shown before "View all". */
  limit?: number;
  /** Before the export button: a filter. */
  actions?: ReactNode;
  testId?: string;
}) {
  const t = useT();
  const f = useFormat();
  const x = useNumbers();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const ranked = rows.toSorted((a, b) => value(b) - value(a));
  const max = ranked[0] ? value(ranked[0]) : 0;
  const total = ranked.reduce((n, r) => n + value(r), 0);
  const q = fold(query.trim());
  const found =
    open && q
      ? ranked.filter((r) => columns.some((c) => fold(String(c.csv(r) ?? "")).includes(q)))
      : ranked;
  return (
    <section
      aria-labelledby={id}
      data-testid={testId}
      className="flex min-w-0 flex-col gap-3 rounded-lg border bg-surface p-4 break-inside-avoid"
    >
      <div className="flex flex-wrap items-center gap-x-1 gap-y-2">
        <h2 id={id} className="text-base leading-tight font-semibold">
          {title}
        </h2>
        {help ? <About label={title}>{help}</About> : null}
        <div className="ms-auto flex flex-wrap items-center gap-2">
          {actions}
          <span className="text-xs text-muted-foreground">{unit}</span>
          <CsvButton icon table={title} name={name} columns={columns} rows={ranked} range={range} />
        </div>
      </div>
      {ranked.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ol className="flex flex-col gap-1">
          {ranked.slice(0, limit).map((r) => {
            const v = value(r);
            return (
              <li key={rowKey(r)} className="group relative flex min-h-9 items-center gap-3 px-2.5">
                <span
                  aria-hidden="true"
                  className="absolute inset-y-0.5 start-0 rounded-md bg-muted transition-colors group-hover:bg-border print:border"
                  style={{ width: `${max > 0 ? (v / max) * 100 : 0}%` }}
                />
                <span className="relative min-w-0 flex-1 truncate text-sm">
                  {label(r)}
                  {sub ? (
                    <span className="ms-2 text-xs text-muted-foreground">{sub(r)}</span>
                  ) : null}
                </span>
                <span className="relative text-sm font-medium tabular-nums">{x.n(v)}</span>
                {share ? (
                  <span className="relative w-10 text-end text-xs text-muted-foreground tabular-nums">
                    {x.pct(total > 0 ? v / total : null)}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}
      {ranked.length > limit ? (
        <Button
          variant="ghost"
          size="sm"
          className="-ms-1 self-start print:hidden"
          onClick={() => {
            setQuery("");
            setOpen(true);
          }}
        >
          {t(IN.viewAll, { count: x.n(ranked.length) })}
        </Button>
      ) : null}
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={title}
        description={f.dateRange(range.from, range.to)}
        size="xl"
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <span className="text-sm text-muted-foreground tabular-nums">
              {t(IN.shownOf, { shown: x.n(found.length), total: x.n(ranked.length) })}
            </span>
            <CsvButton table={title} name={name} columns={columns} rows={ranked} range={range} />
          </div>
        }
      >
        <Input
          type="search"
          aria-label={t(IN.search)}
          placeholder={t(IN.search)}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {/* The table scrolls in its own box: its column names stay at the box's top. */}
        <div className="max-h-[60vh] overflow-y-auto [--sticky-top:0px]">
          {found.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t(IN.noMatch)}</p>
          ) : (
            <DataTable columns={columns} rows={found} rowKey={rowKey} />
          )}
        </div>
      </Dialog>
    </section>
  );
}

/** The exports of a table that has several files to save, behind one button. */
export function ExportMenu({
  items,
}: {
  items: readonly { id: string; label: string; save: () => void; disabled?: boolean }[];
}) {
  const t = useT();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t(IN.exportCsv)}
          className="text-muted-foreground hover:text-foreground print:hidden"
        >
          <Download aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {items.map((i) => (
          <DropdownMenuItem key={i.id} disabled={i.disabled} onSelect={i.save}>
            {i.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
