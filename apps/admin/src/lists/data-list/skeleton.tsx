/** The list while its first page loads. */
import { cn, Skeleton } from "@openodeon/ui";

const SKELETON_NAMES = ["w-40", "w-56", "w-32", "w-48", "w-36", "w-44"];

/**
 * The list's shape while its first page loads: rows with the table's cells (the box, the
 * picture, the name and two facts), so nothing jumps when the rows arrive. Screen readers hear
 * that it is loading, not the placeholders.
 */
export function TableSkeleton({
  checkbox,
  thumbnail,
  label,
}: {
  checkbox: boolean;
  thumbnail: boolean;
  label: string;
}) {
  return (
    <div role="status">
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className="w-full overflow-clip rounded-lg border bg-surface">
        <div className="h-10 border-b bg-[color-mix(in_oklab,var(--muted)_60%,var(--surface))]" />
        {SKELETON_NAMES.map((w, k) => (
          <div key={k} className="flex items-center gap-3 border-b px-3 py-2 last:border-0">
            {checkbox ? <Skeleton className="size-4 shrink-0 rounded-sm" /> : null}
            {thumbnail ? <Skeleton className="size-9 shrink-0" /> : null}
            <div className="flex min-w-0 flex-1 flex-col gap-1.5 py-1">
              <Skeleton className={cn("h-4 max-w-full", w)} />
              <Skeleton className="h-3 w-24 sm:hidden" />
            </div>
            <Skeleton className="hidden h-4 w-24 shrink-0 sm:block" />
            <Skeleton className="hidden h-4 w-20 shrink-0 sm:block" />
          </div>
        ))}
      </div>
    </div>
  );
}
