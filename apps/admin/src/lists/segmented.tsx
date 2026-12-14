/**
 * A choice of one among a few, shown all at once as one segmented control: a radio group whose
 * buttons sit side by side and wrap on a narrow screen. Tab reaches the chosen one, the arrow keys,
 * Home and End choose another, as in a group of radio buttons.
 */
import { cn } from "@openodeon/ui";
import { useRef, type KeyboardEvent, type ReactNode } from "react";

export interface SegmentedOption<V extends string> {
  value: V;
  label: string;
  /** A small mark before the label (a state's dot), hidden from assistive technology. */
  mark?: ReactNode;
}

export function Segmented<V extends string>({
  label,
  value,
  options,
  onChange,
  disabled = false,
  className,
}: {
  label: string;
  value: V;
  options: readonly SegmentedOption<V>[];
  onChange: (value: V) => void;
  disabled?: boolean;
  className?: string;
}) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  // A value none of the options has (none chosen yet) still leaves the first one reachable.
  const current = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step: Record<string, number | "first" | "last"> = {
      ArrowRight: 1,
      ArrowLeft: -1,
      ArrowDown: 1,
      ArrowUp: -1,
      Home: "first",
      End: "last",
    };
    const s = step[e.key];
    if (s === undefined || disabled) return;
    e.preventDefault();
    const n = options.length;
    const next = s === "first" ? 0 : s === "last" ? n - 1 : (current + s + n) % n;
    onChange(options[next]!.value);
    buttons.current[next]?.focus();
  };
  return (
    <div
      role="radiogroup"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cn(
        "inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-[1.125rem] bg-muted p-0.5",
        className,
      )}
    >
      {options.map((o, k) => {
        const on = k === current;
        return (
          <button
            key={o.value}
            ref={(el) => {
              buttons.current[k] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            disabled={disabled}
            onClick={() => onChange(o.value)}
            className={cn(
              // The chosen one keeps a border, which forced colors still draw.
              "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm whitespace-nowrap transition-[background-color,border-color,color,box-shadow] duration-150 disabled:pointer-events-none disabled:opacity-60",
              on
                ? "border-border-strong bg-surface font-medium text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {o.mark ? (
              <span aria-hidden="true" className="flex">
                {o.mark}
              </span>
            ) : null}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
