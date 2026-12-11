/** The placeholder of a screen, or of a part of one, while its data loads. */
import { cn, Skeleton, useUiStrings } from "@openodeon/ui";
import { Loader2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

/**
 * What a placeholder looks like: the shape of what is coming.
 *
 * - `list`: a whole list screen, its bar of search and filters and its table.
 * - `table`: a table alone, under a bar or a heading that is already there.
 * - `rows`: rows that are each a box of their own (a list put in order by hand, the versions).
 * - `form`: panels of labels and fields, at the editor's width.
 * - `cards`: a grid of cards, for the overviews.
 * - `tiles`: a grid of pictures, for the media.
 * - `text`: a few lines, for a short part of a screen (a panel, a dialog).
 * - `spinner`: for what has no shape to announce (an editor around a canvas or a live preview).
 */
export type LoadingShape =
  | "list"
  | "table"
  | "rows"
  | "form"
  | "cards"
  | "tiles"
  | "text"
  | "spinner";

/** How long a load runs before its placeholder shows, so a fast one does not flash. */
const LOADING_DELAY_MS = 200;

/**
 * When a placeholder that was showing went away. A load is often a chain (the route's code, then
 * the layout's data, then the screen's code), each step with a placeholder of its own: one that
 * follows a shown one at once shows at once too, so the chain reads as one load, not as a
 * placeholder that blinks out between steps.
 */
let shownNow = 0;
let lastShownUntil = 0;
const CHAIN_MS = 300;
const continuesShownLoad = () => shownNow > 0 || Date.now() - lastShownUntil < CHAIN_MS;

/**
 * The placeholder of a screen or a part of one while its data loads: a skeleton shaped like what
 * is coming (`LoadingShape`), or a spinner for what has no shape. Every wait for data on a screen
 * goes through it; `Spinner` is for a wait inside a line (a search that runs, a count, a button).
 *
 * `count` is how many rows, cards, tiles or lines it draws, for a part known to be short.
 * `checkbox` and `thumbnail` give a table's rows the box and the picture the real rows start with.
 * `children` is a skeleton of the screen's own, for a part no shape describes (the calendar).
 *
 * Screen readers hear "Loading" once; the skeleton itself is hidden from them. It stays invisible
 * for the first moment of a load, holding its place, so a fast load shows nothing at all, unless
 * it continues a load whose placeholder was showing.
 */
export function Loading({
  shape = "spinner",
  count,
  checkbox = false,
  thumbnail = false,
  className,
  children,
}: {
  shape?: LoadingShape;
  count?: number;
  checkbox?: boolean;
  thumbnail?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  const s = useUiStrings();
  const [shown, setShown] = useState(continuesShownLoad);
  useEffect(() => {
    if (shown) return;
    const timer = setTimeout(() => setShown(true), LOADING_DELAY_MS);
    return () => clearTimeout(timer);
  }, [shown]);
  useEffect(() => {
    if (!shown) return;
    shownNow += 1;
    return () => {
      shownNow -= 1;
      lastShownUntil = Date.now();
    };
  }, [shown]);
  return (
    <div
      role="status"
      aria-busy="true"
      data-loading={children ? "custom" : shape}
      className={cn("w-full", shape === "spinner" && !children && "p-10", className)}
    >
      <span className="sr-only">{s.loading}</span>
      <div className={cn(!shown && "invisible")} aria-hidden="true">
        {children ? (
          children
        ) : shape === "list" ? (
          <div className="flex flex-col gap-3">
            {/* The bar of a list (`FilterBar`): as tall, and its line across the page. */}
            <div className="-mx-3 flex items-center gap-2 border-b px-3 py-2 sm:-mx-6 sm:px-6">
              <Skeleton className="h-9 max-w-md min-w-48 flex-1" />
              <Skeleton className="ms-auto h-9 w-28" />
            </div>
            <TableSkeleton count={count} checkbox={checkbox} thumbnail={thumbnail} />
          </div>
        ) : shape === "table" ? (
          <TableSkeleton count={count} checkbox={checkbox} thumbnail={thumbnail} />
        ) : shape === "rows" ? (
          <RowsSkeleton count={count} />
        ) : shape === "form" ? (
          <FormSkeleton />
        ) : shape === "cards" ? (
          <CardsSkeleton count={count} />
        ) : shape === "tiles" ? (
          <TilesSkeleton count={count} />
        ) : shape === "text" ? (
          <TextSkeleton count={count} />
        ) : (
          <div className="flex justify-center text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
          </div>
        )}
      </div>
    </div>
  );
}

/** Widths that differ from one row to the next, so the rows read as names and not as a grid. */
const WIDTHS = ["w-40", "w-56", "w-32", "w-48", "w-36", "w-44"];
const widthOf = (i: number) => WIDTHS[i % WIDTHS.length];
const range = (count: number) => Array.from({ length: count }, (_, i) => i);

/** A table as `Table` draws it: the box, the tinted line of headers, and rows as tall as its own. */
function TableSkeleton({
  count = 6,
  checkbox,
  thumbnail,
}: {
  count?: number | undefined;
  checkbox: boolean;
  thumbnail: boolean;
}) {
  return (
    <div className="w-full overflow-clip rounded-lg border bg-surface">
      <div className="flex h-10 items-center gap-3 border-b bg-[color-mix(in_oklab,var(--muted)_45%,var(--surface))] px-3">
        {checkbox ? <span className="size-4 shrink-0" /> : null}
        {thumbnail ? <span className="size-9 shrink-0" /> : null}
        <Skeleton className="h-2.5 w-16" />
        <Skeleton className="ms-auto hidden h-2.5 w-14 shrink-0 sm:block" />
        <span className="hidden w-10 shrink-0 sm:block" />
        <Skeleton className="hidden h-2.5 w-12 shrink-0 sm:block" />
        <span className="hidden w-8 shrink-0 sm:block" />
      </div>
      {range(count).map((i) => (
        <div key={i} className="flex items-center gap-3 border-b px-3 py-2 last:border-0">
          {checkbox ? <Skeleton className="size-4 shrink-0 rounded-sm" /> : null}
          {thumbnail ? <Skeleton className="size-9 shrink-0" /> : null}
          <div className="flex min-w-0 flex-1 flex-col gap-1.5 py-1">
            <Skeleton className={cn("h-4 max-w-full", widthOf(i))} />
            <Skeleton className="h-3 w-24 sm:hidden" />
          </div>
          <Skeleton className="hidden h-4 w-24 shrink-0 sm:block" />
          <Skeleton className="hidden h-4 w-20 shrink-0 sm:block" />
        </div>
      ))}
    </div>
  );
}

function RowsSkeleton({ count = 5 }: { count?: number | undefined }) {
  return (
    <div className="flex flex-col gap-2">
      {range(count).map((i) => (
        <div key={i} className="flex h-12 items-center gap-3 rounded-lg border bg-surface px-4">
          <Skeleton className={cn("h-4 max-w-full", widthOf(i))} />
          <Skeleton className="ms-auto hidden h-5 w-20 shrink-0 rounded-full sm:block" />
          <Skeleton className="h-4 w-10 shrink-0" />
        </div>
      ))}
    </div>
  );
}

/** An editor as the forms draw it: panels at the editor's width, each a heading and its fields. */
function FormSkeleton() {
  const field = (label: string) => (
    <div className="space-y-2">
      <Skeleton className={cn("h-3.5", label)} />
      <Skeleton className="h-9 w-full" />
    </div>
  );
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <div className="space-y-5 rounded-lg border bg-surface p-5">
        <div className="space-y-2">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-3 w-2/3" />
        </div>
        {field("w-28")}
        {field("w-36")}
      </div>
      <div className="space-y-5 rounded-lg border bg-surface p-5">
        <Skeleton className="h-5 w-32" />
        <div className="grid gap-5 sm:grid-cols-2">
          {field("w-24")}
          {field("w-20")}
        </div>
        <div className="space-y-2">
          <Skeleton className="h-3.5 w-32" />
          <Skeleton className="h-20 w-full" />
        </div>
      </div>
    </div>
  );
}

function CardsSkeleton({ count = 4 }: { count?: number | undefined }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {range(count).map((i) => (
        <div key={i} className="space-y-3 rounded-lg border bg-surface p-4">
          <div className="flex items-center gap-3">
            <Skeleton className="size-8 shrink-0" />
            <Skeleton className="h-4 w-1/2" />
          </div>
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-3 w-2/3" />
        </div>
      ))}
    </div>
  );
}

function TilesSkeleton({ count = 10 }: { count?: number | undefined }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
      {range(count).map((i) => (
        <div key={i} className="space-y-2 rounded-lg border bg-surface p-2">
          <Skeleton className="aspect-square w-full max-w-40" />
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-3 w-1/2" />
        </div>
      ))}
    </div>
  );
}

const LINES = ["w-full", "w-5/6", "w-2/3", "w-3/4"];

function TextSkeleton({ count = 3 }: { count?: number | undefined }) {
  return (
    <div className="max-w-prose space-y-2.5 py-1">
      {range(count).map((i) => (
        <Skeleton key={i} className={cn("h-4", LINES[i % LINES.length])} />
      ))}
    </div>
  );
}
