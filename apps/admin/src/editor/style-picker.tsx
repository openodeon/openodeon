/**
 * The styles of a block as tiles, each with a glyph of its look and its name: one is always
 * chosen. The inspector opens a block's form with it, since the style decides which fields the
 * form has, and the picker offers it for a new block.
 */
import type { BlockDefinition } from "@openodeon/schema";
import { cn } from "@openodeon/ui";
import { useId } from "react";
import { useT } from "../i18n/i18n.tsx";
import { variantIcon, variantLabel } from "./catalog.ts";

/** As many columns as styles, up to four: the tiles of a block fill one row of the panel. */
const COLUMNS: Record<number, string> = {
  2: "grid-cols-2",
  3: "grid-cols-3",
  4: "grid-cols-4",
};

export function StylePicker({
  def,
  value,
  onChange,
  label,
  disabled = false,
  className,
}: {
  def: BlockDefinition;
  /** The chosen style: one of the definition's variants. */
  value: string;
  onChange: (variant: string) => void;
  label: string;
  disabled?: boolean;
  className?: string;
}) {
  const t = useT();
  const name = useId();
  return (
    <fieldset className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <legend className="mb-1.5 text-sm font-medium">{label}</legend>
      <div className={cn("grid gap-1.5", COLUMNS[def.variants.length] ?? "grid-cols-4")}>
        {def.variants.map((v) => {
          const l = variantLabel(v);
          const Icon = variantIcon(def.type, v);
          const on = v === value;
          return (
            <label
              key={v}
              className={cn(
                "flex min-w-0 cursor-pointer flex-col items-center gap-1.5 rounded-lg border px-1.5 py-2.5 text-center text-xs leading-tight transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                on
                  ? "border-primary bg-accent font-medium text-accent-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
                disabled && "cursor-not-allowed opacity-60 hover:bg-transparent",
              )}
            >
              <input
                type="radio"
                name={name}
                value={v}
                checked={on}
                disabled={disabled}
                onChange={() => onChange(v)}
                className="sr-only"
              />
              <Icon className="size-5 shrink-0" aria-hidden="true" />
              <span className="max-w-full break-words">{typeof l === "string" ? l : t(l)}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
