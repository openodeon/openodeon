import {
  forwardRef,
  type InputHTMLAttributes,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { cn } from "./cn.ts";
import { useFieldControl } from "./field.tsx";

/**
 * What every boxed control shares (inputs, selects, the combobox's button). Focused, the ring takes
 * the border's place with a soft halo around it, instead of a second box drawn at a distance.
 */
export const controlBox =
  "rounded-md border border-input bg-surface text-sm text-surface-foreground transition-[border-color,box-shadow] duration-150 hover:border-[color-mix(in_oklab,var(--input)_55%,var(--foreground))] focus-visible:border-ring focus-visible:outline-offset-[-1px] focus-visible:shadow-[0_0_0_3px_color-mix(in_oklab,var(--ring)_16%,transparent)] disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-60 disabled:hover:border-input aria-[invalid=true]:border-destructive aria-[invalid=true]:focus-visible:shadow-[0_0_0_3px_color-mix(in_oklab,var(--destructive)_20%,transparent)]";

const control = `w-full px-3 placeholder:text-muted-foreground/80 ${controlBox}`;

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => (
    <input ref={ref} className={cn(control, "h-9", className)} {...useFieldControl()} {...props} />
  ),
);
Input.displayName = "Input";

export const Textarea = forwardRef<
  HTMLTextAreaElement,
  TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    className={cn(control, "min-h-24 py-2 leading-relaxed", className)}
    {...useFieldControl()}
    {...props}
  />
));
Textarea.displayName = "Textarea";

/** A native select: accessible, keyboard friendly and light. */
export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className, ...props }, ref) => (
    <select
      ref={ref}
      className={cn(control, "ui-select h-9 pe-8", className)}
      {...useFieldControl()}
      {...props}
    />
  ),
);
Select.displayName = "Select";

export const Checkbox = forwardRef<
  HTMLInputElement,
  Omit<InputHTMLAttributes<HTMLInputElement>, "type">
>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    type="checkbox"
    className={cn("ui-checkbox size-4 shrink-0", className)}
    {...props}
  />
));
Checkbox.displayName = "Checkbox";
