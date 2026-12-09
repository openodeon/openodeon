import { CircleAlert, CircleCheck, Info, Loader2, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "./cn.ts";
import { useUiStrings } from "./strings.tsx";

export function Spinner({ className, label }: { className?: string; label?: string }) {
  const s = useUiStrings();
  return (
    <span
      role="status"
      className={cn("inline-flex items-center gap-2 text-muted-foreground", className)}
    >
      <Loader2 className="size-4 animate-spin" aria-hidden="true" />
      <span className="sr-only">{label ?? s.loading}</span>
    </span>
  );
}

/**
 * A placeholder block shaped like content that is still loading. Size it with
 * `className`. Hidden from assistive tech: the surrounding region announces the
 * loading state. The pulse stops under `prefers-reduced-motion` (the global
 * rule only shortens animations, which would make an infinite pulse flicker).
 */
export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn("animate-pulse rounded-md bg-muted motion-reduce:animate-none", className)}
    />
  );
}

const PROGRESS_TONES = {
  default: "bg-primary",
  warning: "bg-warning",
  danger: "bg-destructive",
} as const;

/**
 * A determinate progress bar, or an indeterminate one when `value` is null. `tone` colours the
 * bar: `warning` near a limit, `danger` at it.
 */
export function Progress({
  value,
  max = 100,
  label,
  tone = "default",
  className,
}: {
  value: number | null;
  max?: number;
  label: string;
  tone?: keyof typeof PROGRESS_TONES;
  className?: string;
}) {
  const pct = value === null || max <= 0 ? null : Math.min(100, Math.max(0, (value / max) * 100));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={value === null ? undefined : max}
      aria-valuenow={value === null ? undefined : value}
      className={cn("h-1.5 w-full overflow-hidden rounded-full bg-secondary", className)}
    >
      <div
        className={cn(
          "h-full rounded-full transition-[width]",
          PROGRESS_TONES[tone],
          pct === null && "w-1/3 animate-pulse",
        )}
        style={pct === null ? undefined : { width: `${pct}%` }}
      />
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        // An open seat of the house: a dashed line around what is not there yet.
        "flex flex-col items-center rounded-lg border border-dashed border-border-strong px-6 py-14 text-center",
        className,
      )}
    >
      {icon ? (
        <div
          aria-hidden="true"
          className="mb-4 flex size-11 items-center justify-center rounded-full border bg-surface text-muted-foreground [&_svg]:size-5"
        >
          {icon}
        </div>
      ) : null}
      <p className="text-base font-semibold tracking-tight text-balance">{title}</p>
      {description ? (
        <p className="mt-1 max-w-md text-sm text-pretty text-muted-foreground">{description}</p>
      ) : null}
      {action ? <div className="mt-5 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}

export function Alert({
  tone = "info",
  title,
  children,
  className,
  action,
}: {
  tone?: "info" | "warning" | "danger" | "success";
  title?: ReactNode;
  children?: ReactNode;
  className?: string;
  action?: ReactNode;
}) {
  const tones = {
    info: "border-border bg-info-soft text-info",
    warning: "border-warning/25 bg-warning-soft text-warning",
    danger: "border-destructive/25 bg-destructive/8 text-destructive",
    success: "border-success/25 bg-success-soft text-success",
  };
  const Icon = { info: Info, warning: TriangleAlert, danger: CircleAlert, success: CircleCheck }[
    tone
  ];
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      className={cn(
        "flex flex-wrap items-start justify-between gap-x-3 gap-y-2 rounded-md border px-3.5 py-3 text-sm",
        tones[tone],
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        {/* As tall as a line of the text, so the mark sits on the first one. */}
        <span className="flex h-5 shrink-0 items-center" aria-hidden="true">
          <Icon className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          {title ? <p className="font-semibold">{title}</p> : null}
          {children ? <div className="text-pretty text-foreground">{children}</div> : null}
        </div>
      </div>
      {action}
    </div>
  );
}
