import { createContext, useContext, useId, type ReactNode } from "react";
import { cn } from "./cn.ts";

interface FieldIds {
  /** Absent for a group: its controls are named by their own labels, under the legend. */
  id: string | undefined;
  /** The label's id, for a control named by its label and its own content (a combobox). */
  labelId: string;
  helpId: string;
  errorId: string;
  invalid: boolean;
  describedBy: string | undefined;
}

const FieldCtx = createContext<FieldIds | null>(null);

/** Ids and ARIA attributes for the control inside a `Field`. */
export function useFieldControl(): {
  id?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
} {
  const f = useContext(FieldCtx);
  if (!f) return {};
  return {
    ...(f.id ? { id: f.id } : {}),
    "aria-describedby": f.describedBy,
    "aria-invalid": f.invalid || undefined,
  };
}

/**
 * A control that asks for its own width (`w-auto`: a date, a short select) keeps it: the column
 * would otherwise stretch it to the field's width.
 */
const intrinsic = "[&>input.w-auto]:self-start [&>select.w-auto]:self-start";

/**
 * The id of the label of the `Field` around a control, when the label points at it. A control
 * whose own text is its value (a combobox's button) names itself with both, so the value is read
 * after the label instead of being replaced by it.
 */
export function useFieldLabelId(): string | undefined {
  const f = useContext(FieldCtx);
  return f?.id ? f.labelId : undefined;
}

export interface FieldProps {
  label: ReactNode;
  /** Shown under the control; under the label for a group, whose controls may run long. */
  help?: ReactNode;
  error?: ReactNode;
  /** Next to the label, at the end: a counter, a locale marker. */
  aside?: ReactNode;
  /** Text appended to the label for screen readers and shown as a mark, e.g. "required". */
  requiredLabel?: string;
  /** A group of controls (radio list, a list editor): rendered as a fieldset with a legend. */
  group?: boolean;
  /** A switch or a checkbox: the control comes first, on the label's line, with the help under the label. */
  inline?: boolean;
  className?: string;
  children: ReactNode;
  id?: string;
}

/**
 * A labelled form field: label, the control, an error announced to screen readers, and optional
 * help. The control reads its id and ARIA attributes with `useFieldControl()`.
 */
export function Field({
  label,
  help,
  error,
  aside,
  requiredLabel,
  group,
  inline,
  className,
  children,
  id,
}: FieldProps) {
  const auto = useId();
  const base = id ?? auto;
  const ids: FieldIds = {
    id: group ? undefined : base,
    labelId: `${base}-label`,
    helpId: `${base}-help`,
    errorId: `${base}-error`,
    invalid: Boolean(error),
    describedBy:
      [help ? `${base}-help` : "", error ? `${base}-error` : ""].filter(Boolean).join(" ") ||
      undefined,
  };
  const labelContent = (
    <>
      {label}
      {requiredLabel ? (
        <span className="ms-0.5 text-destructive" title={requiredLabel}>
          <span aria-hidden="true">*</span>
          {/* `whitespace-pre`: a leading space collapses at the start of the sr-only box, and the
              accessible name would read "Name(required)". */}
          <span className="sr-only whitespace-pre"> ({requiredLabel})</span>
        </span>
      ) : null}
    </>
  );
  const head = (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      {group ? (
        <legend id={ids.labelId} className="text-sm font-medium">
          {labelContent}
        </legend>
      ) : (
        <label id={ids.labelId} htmlFor={base} className="text-sm font-medium">
          {labelContent}
        </label>
      )}
      {aside ? <div className="text-xs text-muted-foreground">{aside}</div> : null}
    </div>
  );
  const helpText = help ? (
    <p id={ids.helpId} className="text-[0.8125rem] leading-snug text-pretty text-muted-foreground">
      {help}
    </p>
  ) : null;
  const errorText = error ? (
    <p id={ids.errorId} role="alert" className="text-[0.8125rem] font-medium text-destructive">
      {error}
    </p>
  ) : null;
  if (inline && !group) {
    return (
      <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
        <div className="flex min-w-0 items-start gap-3">
          {/* As tall as the label's line, so a switch sits on it whatever its own height. */}
          <div className="flex h-5 shrink-0 items-center">
            <FieldCtx.Provider value={ids}>{children}</FieldCtx.Provider>
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            {head}
            {helpText}
          </div>
        </div>
        {errorText}
      </div>
    );
  }
  // Under the control, help never pushes one field's box below its neighbour's in a row.
  const body = (
    <>
      {head}
      {group ? helpText : null}
      <FieldCtx.Provider value={ids}>{children}</FieldCtx.Provider>
      {errorText}
      {group ? null : helpText}
    </>
  );
  return group ? (
    <fieldset
      className={cn("flex min-w-0 flex-col gap-1.5", intrinsic, className)}
      // The legend sits in the heading row, not first in the fieldset: named by id as well.
      aria-labelledby={ids.labelId}
      aria-describedby={ids.describedBy}
    >
      {body}
    </fieldset>
  ) : (
    <div className={cn("flex min-w-0 flex-col gap-1.5", intrinsic, className)}>{body}</div>
  );
}
