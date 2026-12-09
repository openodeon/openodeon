/**
 * A list's filters as pills that say what they narrow by. A pill reads "Place" until a value is
 * chosen, then "Place Main stage" with a button that takes the filter off, so what a list is
 * narrowed by is read from the bar without opening anything. A choice among a few opens as a menu,
 * among many as a list with a search; days open as date boxes; a yes-or-no filter is pressed.
 */
import {
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  Input,
  OptionList,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tooltip,
} from "@openodeon/ui";
import { Check, ChevronDown, X } from "lucide-react";
import { forwardRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { DL } from "./data-list/strings.ts";

/** More choices than this are searched in a list; fewer are a menu. */
const MENU_MAX = 8;

const shell = (on: boolean) =>
  cn(
    "inline-flex h-9 max-w-full items-center rounded-full border text-sm whitespace-nowrap transition-[border-color,background-color] duration-150",
    on
      ? "border-border-strong bg-muted"
      : "border-input bg-surface hover:border-[color-mix(in_oklab,var(--input)_55%,var(--foreground))] has-[[data-state=open]]:border-foreground",
  );

/** The pill's face: what it filters by, then the chosen value or the mark that it opens. */
const Face = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { label: string; chosen?: string }
>(({ label, chosen, className, ...props }, ref) => (
  <button
    ref={ref}
    type="button"
    className={cn(
      "inline-flex h-full min-w-0 items-center gap-1.5 rounded-full ps-3.5",
      chosen ? "pe-1.5" : "pe-2.5",
      className,
    )}
    {...props}
  >
    <span className={chosen ? "text-muted-foreground" : undefined}>{label}</span>
    {/* Read between the two, drawn by neither: the gap is the flex box's. */}
    {chosen ? " " : null}
    {chosen ? (
      <span className="max-w-48 truncate font-medium">{chosen}</span>
    ) : (
      <ChevronDown className="size-4 text-muted-foreground" aria-hidden="true" />
    )}
  </button>
));
Face.displayName = "Face";

function Pill({
  label,
  on,
  clear,
  children,
}: {
  label: string;
  on: boolean;
  clear: () => void;
  children: ReactNode;
}) {
  const t = useT();
  return (
    <span className={shell(on)}>
      {children}
      {on ? (
        <button
          type="button"
          onClick={clear}
          aria-label={t(DL.removeFilter, { name: label })}
          className="me-1 flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-surface hover:text-foreground"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      ) : null}
    </span>
  );
}

export interface PillOption {
  value: string;
  label: string;
}

/** One value among `options`, the first of which (`""`) is every item. */
export function FilterPill({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly PillOption[];
  onChange: (value: string) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const chosen = value ? options.find((o) => o.value === value)?.label : undefined;
  const face = <Face label={label} chosen={chosen} />;
  return (
    <Pill label={label} on={Boolean(chosen)} clear={() => onChange("")}>
      {options.length <= MENU_MAX ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>{face}</DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
              {options.map((o) => (
                <DropdownMenuRadioItem key={o.value} value={o.value}>
                  {o.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>{face}</PopoverTrigger>
          <PopoverContent className="w-72 p-1.5">
            <OptionList
              options={[...options]}
              selected={[value]}
              searchPlaceholder={t(DL.search)}
              onPick={(v) => {
                onChange(v);
                setOpen(false);
              }}
            />
          </PopoverContent>
        </Popover>
      )}
    </Pill>
  );
}

export interface DateField {
  id: string;
  label: string;
  /** `YYYY-MM-DD`, or `""`. */
  value: string;
  onChange: (value: string) => void;
}

/** Days, each in a date box of its own: one day, or the two ends of a range. */
export function FilterDates({ label, fields }: { label: string; fields: readonly DateField[] }) {
  const f = useFormat();
  const set = fields.filter((x) => x.value);
  const [first, last] = fields;
  const chosen =
    fields.length === 2 && first!.value && last!.value
      ? f.dateRange(first!.value, last!.value)
      : set.length
        ? set
            .map((x) => (fields.length > 1 ? `${x.label} ${f.date(x.value)}` : f.date(x.value)))
            .join(" · ")
        : undefined;
  return (
    <Pill label={label} on={set.length > 0} clear={() => fields.forEach((x) => x.onChange(""))}>
      <Popover>
        <PopoverTrigger asChild>
          <Face label={label} chosen={chosen} />
        </PopoverTrigger>
        <PopoverContent className="flex flex-col gap-3">
          {fields.map((x) => (
            <label key={x.id} className="flex flex-col gap-1 text-sm">
              <span className="text-muted-foreground">{x.label}</span>
              <Input type="date" value={x.value} onChange={(e) => x.onChange(e.target.value)} />
            </label>
          ))}
        </PopoverContent>
      </Popover>
    </Pill>
  );
}

/** A filter that is on or off, pressed like a button; `hint` says what it keeps, on hover. */
export function FilterToggle({
  label,
  hint,
  pressed,
  onChange,
}: {
  label: string;
  hint?: string;
  pressed: boolean;
  onChange: (pressed: boolean) => void;
}) {
  const button = (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={() => onChange(!pressed)}
      className={cn(shell(pressed), "gap-1.5 px-3.5", pressed && "font-medium")}
    >
      {pressed ? <Check className="size-4" aria-hidden="true" /> : null}
      {label}
    </button>
  );
  return hint ? <Tooltip content={hint}>{button}</Tooltip> : button;
}
