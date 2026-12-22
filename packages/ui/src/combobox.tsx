import { Check, ChevronsUpDown, X } from "lucide-react";
import { Popover as P } from "radix-ui";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { cn } from "./cn.ts";
import { useFieldControl, useFieldLabelId } from "./field.tsx";
import { controlBox } from "./input.tsx";
import { useUiStrings } from "./strings.tsx";

export interface ComboboxOption {
  value: string;
  label: string;
  /** Second line, e.g. a kind or a date. */
  hint?: string;
  disabled?: boolean;
}

export interface ComboboxProps {
  options: ComboboxOption[];
  /** One value, or null. */
  value: string | null;
  onChange: (value: string | null) => void;
  placeholder: string;
  searchPlaceholder: string;
  /** What is chosen, read before the value, for a combobox outside a `Field`. */
  label?: string;
  /** Label of the button that clears the value; no clear button without it. */
  clearLabel?: string;
  disabled?: boolean;
  loading?: boolean;
  className?: string;
  /** Rendered after the options, e.g. a "Create" action. */
  footer?: ReactNode;
  /**
   * Server-side search: called with the search text as it changes (and "" when the popup closes),
   * and `options` are shown as given instead of being filtered here.
   */
  onQueryChange?: (query: string) => void;
  /** Called as the popup opens and closes, for options that load when it first opens. */
  onOpenChange?: (open: boolean) => void;
  /** The chosen value's label, when `options` (search results) may not include it. */
  selectedLabel?: string;
  /** Shown in the box after the chosen value's label, in the code face: a language's tag. */
  selectedHint?: string;
}

/**
 * How well an option answers the search text, lower first: its hint is it, its label starts with it, a word of
 * the label does, the label holds it, or only the hint does. "fr" lists France before Central
 * African Republic.
 */
function rank(o: ComboboxOption, q: string): number {
  const n = q.toLocaleLowerCase();
  const label = o.label.toLocaleLowerCase();
  // The hint is a code (a country's, a language's): typed in full, it is the answer.
  if (o.hint?.toLocaleLowerCase() === n) return -1;
  if (label.startsWith(n)) return 0;
  if (label.split(/[\s\-(/]+/).some((w) => w.startsWith(n))) return 1;
  return label.includes(n) ? 2 : 3;
}

function matches(o: ComboboxOption, q: string) {
  if (!q) return true;
  const n = q.toLocaleLowerCase();
  return (
    o.label.toLocaleLowerCase().includes(n) || (o.hint?.toLocaleLowerCase().includes(n) ?? false)
  );
}

/**
 * A searchable single select. The trigger is a button (it takes the field's id); the popup has a
 * search box driving a listbox with the arrow keys, Enter to choose and Escape to close.
 */
export function Combobox({
  options,
  value,
  onChange,
  placeholder,
  searchPlaceholder,
  label,
  clearLabel,
  disabled,
  loading,
  className,
  footer,
  onQueryChange,
  onOpenChange,
  selectedLabel,
  selectedHint,
}: ComboboxProps) {
  const control = useFieldControl();
  const labelId = useFieldLabelId();
  const [open, setOpenState] = useState(false);
  const setOpen = (next: boolean) => {
    setOpenState(next);
    onOpenChange?.(next);
  };
  const selected =
    options.find((o) => o.value === value) ??
    (value && selectedLabel ? { value, label: selectedLabel } : undefined);
  const clearable = Boolean(clearLabel && value && !disabled);
  return (
    <div className={cn("relative min-w-0", className)}>
      <P.Root open={open} onOpenChange={setOpen}>
        <P.Trigger asChild disabled={disabled}>
          <button
            type="button"
            {...control}
            // Named by the field's label and by its own text, the chosen value.
            aria-labelledby={labelId && control.id ? `${labelId} ${control.id}` : undefined}
            aria-haspopup="listbox"
            aria-expanded={open}
            className={cn(
              "flex h-9 w-full min-w-0 items-center ps-3 pe-9 text-start",
              controlBox,
              // Room for the clear button, which sits over the box before the chevron.
              clearable && "pe-16",
            )}
          >
            {label ? <span className="sr-only">{label}: </span> : null}
            <span className={cn("truncate", !selected && "text-muted-foreground")}>
              {selected ? selected.label : value ? value : placeholder}
            </span>
            {selected && selectedHint ? (
              <span className="ms-2 shrink-0 font-mono text-xs text-muted-foreground">
                {selectedHint}
              </span>
            ) : null}
          </button>
        </P.Trigger>
        <P.Portal>
          <P.Content
            sideOffset={4}
            align="start"
            className="ui-pop z-50 w-[var(--radix-popover-trigger-width)] min-w-64 rounded-lg border bg-surface p-1.5 text-surface-foreground shadow-lg"
          >
            <OptionList
              options={options}
              selected={value ? [value] : []}
              searchPlaceholder={searchPlaceholder}
              loading={loading}
              onQueryChange={onQueryChange}
              onPick={(v) => {
                onChange(v);
                setOpen(false);
              }}
            />
            {footer}
          </P.Content>
        </P.Portal>
      </P.Root>
      {/* Inside the box, so choosing a value never changes the control's width. */}
      {clearable ? (
        <button
          type="button"
          onClick={() => onChange(null)}
          className="absolute end-8 top-1/2 -translate-y-1/2 rounded-full p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          aria-label={clearLabel}
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      ) : null}
      <ChevronsUpDown
        className={cn(
          "pointer-events-none absolute end-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground",
          disabled && "opacity-60",
        )}
        aria-hidden="true"
      />
    </div>
  );
}

/** The search box and listbox of a combobox, also used inline (multi selection). */
export function OptionList({
  options,
  selected,
  searchPlaceholder,
  onPick,
  loading,
  className,
  onQueryChange,
}: {
  options: ComboboxOption[];
  selected: string[];
  searchPlaceholder: string;
  onPick: (value: string) => void;
  loading?: boolean;
  className?: string;
  /** Server-side search (see `ComboboxProps.onQueryChange`): `options` are not filtered here. */
  onQueryChange?: (query: string) => void;
}) {
  const s = useUiStrings();
  const id = useId();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const remote = onQueryChange !== undefined;
  const shown = useMemo(() => {
    if (remote || !query) return options.slice(0, 200);
    // The sort is stable: options that answer equally well keep the order they were given in.
    return options
      .filter((o) => matches(o, query))
      .sort((a, b) => rank(a, query) - rank(b, query))
      .slice(0, 200);
  }, [options, query, remote]);
  // The search ends with the popup: the next one starts from every option.
  const latest = useRef(onQueryChange);
  useEffect(() => {
    latest.current = onQueryChange;
  });
  useEffect(() => () => latest.current?.(""), []);
  const current = shown[Math.min(active, shown.length - 1)];
  const move = (d: number) => {
    if (!shown.length) return;
    const n = (Math.min(active, shown.length - 1) + d + shown.length) % shown.length;
    setActive(n);
    listRef.current?.querySelector(`[data-index="${n}"]`)?.scrollIntoView({ block: "nearest" });
  };
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <input
        type="search"
        role="combobox"
        aria-expanded="true"
        aria-controls={`${id}-list`}
        aria-activedescendant={current ? `${id}-${current.value}` : undefined}
        aria-autocomplete="list"
        aria-label={searchPlaceholder}
        placeholder={searchPlaceholder}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          onQueryChange?.(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            move(1);
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            move(-1);
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (current && !current.disabled) onPick(current.value);
          }
        }}
        className="h-9 w-full rounded-sm border border-input bg-surface px-2.5 text-sm placeholder:text-muted-foreground focus-visible:border-ring focus-visible:outline-offset-[-1px]"
      />
      <ul
        ref={listRef}
        id={`${id}-list`}
        role="listbox"
        className="max-h-64 overflow-y-auto"
        aria-busy={loading}
      >
        {loading ? (
          <li className="px-2 py-1.5 text-sm text-muted-foreground">{s.loading}</li>
        ) : shown.length === 0 ? (
          <li className="px-2 py-1.5 text-sm text-muted-foreground">{s.noResults}</li>
        ) : (
          shown.map((o, i) => {
            const isSelected = selected.includes(o.value);
            return (
              <li
                key={o.value}
                id={`${id}-${o.value}`}
                data-index={i}
                role="option"
                aria-selected={isSelected}
                aria-disabled={o.disabled || undefined}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => !o.disabled && onPick(o.value)}
                onMouseMove={() => setActive(i)}
                className={cn(
                  "flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm",
                  current?.value === o.value && "bg-muted",
                  o.disabled && "opacity-50",
                )}
              >
                <Check
                  className={cn("size-4 shrink-0", isSelected ? "opacity-100" : "opacity-0")}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{o.label}</span>
                  {o.hint ? (
                    <span className="block truncate text-xs text-muted-foreground">{o.hint}</span>
                  ) : null}
                </span>
              </li>
            );
          })
        )}
      </ul>
    </div>
  );
}
