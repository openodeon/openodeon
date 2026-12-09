/**
 * The form generated from a schema: one row per described field, its widget picked by kind, with
 * translatable fields edited one locale at a time. Values live in a TanStack Form; checks run on
 * save (`validate.ts`) and their messages show under each field.
 */
import { msg } from "@openodeon/i18n";
import { Badge, Field, ToggleGroup, ToggleGroupItem, cn } from "@openodeon/ui";
import { useForm } from "@tanstack/react-form";
import { Check, Circle } from "lucide-react";
import { useContext, type ReactNode } from "react";
import { useFormat } from "../i18n/format.ts";
import { languageName, useI18n, useT } from "../i18n/i18n.tsx";
import type { FieldDesc } from "./describe.ts";
import { byteLength, SHOW_COUNTER_AT } from "./limits.ts";
import { isEmpty } from "./patch.ts";
import type { FieldError, FormErrors } from "./validate.ts";
import { EditLocale, fieldSize, fieldSizeClass, useLabel, type Widget } from "./widget.ts";
import { widgetFor } from "./widgets/index.ts";

export const F = {
  required: msg("admin.form.required", "required"),
  localeSwitcher: msg("admin.form.locale_switcher", "Edit in"),
  filled: msg("admin.form.locale.filled", "Filled in: {locales}"),
  missing: msg("admin.form.locale.missing", "Missing: {locales}"),
  missingCount: msg(
    "admin.form.locale.missing_count",
    "{count, plural, one {# field to translate} other {# fields to translate}}",
  ),
  inLocale: msg("admin.form.error.in_locale", "{message} ({locale})"),
  translatorOnly: msg(
    "admin.form.translator_only",
    "Your role can only translate: fields in {locale} are read-only.",
  ),
  bytes: msg("admin.form.bytes", "{used} of {max}"),
  chars: msg("admin.form.chars", "{used}/{max}"),
};

export type Values = Record<string, unknown>;

/** A TanStack Form over a flat record of field values. */
export function useSchemaForm(
  defaultValues: Values,
  onSubmit: (values: Values) => Promise<void> | void,
) {
  return useForm({ defaultValues, onSubmit: ({ value }) => onSubmit(value as Values) });
}

export type SchemaFormApi = ReturnType<typeof useSchemaForm>;

/** A custom row replacing a field (and those it lists in `covers`), e.g. a session's timing. */
export interface CustomRow {
  covers: string[];
  render: (args: {
    values: Values;
    set: (name: string, value: unknown) => void;
    errors: FormErrors;
    disabled: boolean;
  }) => ReactNode;
  /** Checks of the row's own state before saving, over all form values. */
  validate?: (values: Values) => FormErrors;
}

export interface SchemaFormProps {
  form: SchemaFormApi;
  fields: FieldDesc[];
  errors: FormErrors;
  onFieldChange?: (name: string) => void;
  /** The event's content locales, default first; empty outside an event (media). */
  locales: string[];
  /** The locale translatable fields are edited in. */
  locale: string;
  /** Whether a field may be edited in the current locale (a translator edits translations only). */
  canEdit: (field: FieldDesc, locale: string) => boolean;
  custom?: Record<string, CustomRow>;
}

/**
 * A custom row that puts fields under a heading of their own, with a sentence of what they are
 * for: a part of a form that shows somewhere else than the rest (a form's texts on its own page).
 * The fields keep their widgets, help and checks, in the locale being edited.
 */
export function headedRow(
  fields: FieldDesc[],
  heading: string,
  description: string,
  locales: string[],
): CustomRow {
  return {
    covers: fields.map((f) => f.name),
    render: ({ values, set, errors, disabled }) => (
      <HeadedFields
        fields={fields}
        heading={heading}
        description={description}
        locales={locales}
        values={values}
        set={set}
        errors={errors}
        disabled={disabled}
      />
    ),
  };
}

function HeadedFields({
  fields,
  heading,
  description,
  locales,
  values,
  set,
  errors,
  disabled,
}: {
  fields: FieldDesc[];
  heading: string;
  description: string;
  locales: string[];
  values: Values;
  set: (name: string, value: unknown) => void;
  errors: FormErrors;
  disabled: boolean;
}) {
  const locale = useContext(EditLocale) ?? locales[0] ?? "";
  return (
    <fieldset className="flex flex-col gap-5 border-t pt-5">
      <legend className="float-start mb-1 flex w-full flex-col gap-1">
        <span className="text-sm font-semibold">{heading}</span>
        <span className="text-sm text-muted-foreground">{description}</span>
      </legend>
      {fields.map((f) => (
        <FieldRow
          key={f.name}
          field={f}
          value={values[f.name]}
          onChange={(v) => set(f.name, v)}
          error={errors[f.name]}
          locales={locales}
          locale={locale}
          disabled={disabled || !!f.readOnly}
        />
      ))}
    </fieldset>
  );
}

/** Whether a translatable value has text in `locale`. */
export function filledIn(value: unknown, locale: string): boolean {
  return (
    !!value && typeof value === "object" && !isEmpty((value as Record<string, unknown>)[locale])
  );
}

export function SchemaFormFields({
  form,
  fields,
  errors,
  onFieldChange,
  locales,
  locale,
  canEdit,
  custom = {},
}: SchemaFormProps) {
  const covered = new Set(Object.values(custom).flatMap((c) => c.covers));
  const field = (f: FieldDesc, inRow: boolean) => (
    <form.Field key={f.name} name={f.name}>
      {(fa) => (
        <FieldRow
          field={f}
          value={fa.state.value}
          onChange={(v) => {
            fa.handleChange(v as never);
            onFieldChange?.(f.name);
          }}
          error={errors[f.name]}
          locales={locales}
          locale={locale}
          disabled={!!f.readOnly || !canEdit(f, locale)}
          inRow={inRow}
        />
      )}
    </form.Field>
  );
  return (
    <EditLocale.Provider value={locale}>
      <div className="flex flex-col gap-6">
        {formRows(fields, custom, covered).map((row) => {
          const f = row[0]!;
          const own = custom[f.name];
          if (own) {
            return (
              <form.Subscribe key={f.name} selector={(s) => s.values}>
                {(values) =>
                  own.render({
                    values: values as Values,
                    errors,
                    disabled: !!f.readOnly || !canEdit(f, locale),
                    set: (name, v) => {
                      form.setFieldValue(name, v as never);
                      onFieldChange?.(name);
                    },
                  })
                }
              </form.Subscribe>
            );
          }
          if (row.length === 1) return field(f, false);
          return (
            <div
              key={f.name}
              className={cn(
                "grid items-start gap-x-4 gap-y-5",
                row.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2",
              )}
            >
              {row.map((x) => field(x, true))}
            </div>
          );
        })}
      </div>
    </EditLocale.Provider>
  );
}

/**
 * The form's rows: consecutive fields that need little room share one (a first and a last day, a
 * kind and what it is inside, a latitude and a longitude, two images), every other field has its
 * own. A row holds two fields, or three when a run ends on three: its columns are equal, so the
 * controls of every row start and end on the same lines.
 */
export function formRows(
  fields: FieldDesc[],
  custom: Record<string, CustomRow> = {},
  covered: ReadonlySet<string> = new Set(),
): FieldDesc[][] {
  const runs: FieldDesc[][] = [];
  let family: string | null = null;
  for (const f of fields) {
    if (custom[f.name]) {
      runs.push([f]);
      family = null;
      continue;
    }
    if (covered.has(f.name)) continue;
    const size = fieldSize(f);
    // A choice and a number go together (a participant and its rank); media only with media.
    const next =
      size === "media" ? "media" : size === "choice" || size === "short" ? "compact" : null;
    if (next && next === family) runs[runs.length - 1]!.push(f);
    else runs.push([f]);
    family = next;
  }
  return runs.flatMap((run) => {
    const rows: FieldDesc[][] = [];
    let rest = run;
    while (rest.length > 3) {
      rows.push(rest.slice(0, 2));
      rest = rest.slice(2);
    }
    rows.push(rest);
    return rows;
  });
}

/** One field: label, help, locale markers and limits, the widget and its error. */
export function FieldRow({
  field,
  value,
  onChange,
  error,
  locales,
  locale,
  disabled,
  widget,
  inRow = false,
}: {
  field: FieldDesc;
  value: unknown;
  onChange: (v: unknown) => void;
  error: FieldError | undefined;
  locales: string[];
  locale: string;
  disabled: boolean;
  /** Replaces the kind's widget (the collection schema builder). */
  widget?: Widget;
  /** The field shares its row with others (`formRows`). */
  inRow?: boolean;
}) {
  const t = useT();
  const { locale: ui } = useI18n();
  const label = useLabel();
  const Widget = widget ?? widgetFor(field);
  const map =
    field.translatable && value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : undefined;
  const shown = field.translatable ? map?.[locale] : value;
  // The default locale is the first of the event's.
  const fallback =
    field.translatable && locales[0] && locale !== locales[0] && !isEmpty(map?.[locales[0]])
      ? { locale: locales[0], value: map![locales[0]] }
      : undefined;
  const set = (v: unknown) => {
    if (!field.translatable) return onChange(isEmpty(v) ? undefined : v);
    const next = { ...map };
    if (isEmpty(v)) delete next[locale];
    else next[locale] = v;
    onChange(Object.keys(next).length ? next : undefined);
  };
  // Which language the problem is in only says something when there are several.
  const errorText = error
    ? error.locale && locales.length > 1
      ? t(F.inLocale, {
          message: t(error.message, error.values),
          locale: languageName(error.locale, ui),
        })
      : t(error.message, error.values)
    : undefined;
  const group =
    ["links", "details", "list", "tags", "object"].includes(field.kind) ||
    (field.kind === "relation" && field.multiple);
  return (
    <Field
      label={label(field.label)}
      help={field.help ? label(field.help) : undefined}
      error={errorText}
      requiredLabel={field.required ? t(F.required) : undefined}
      group={group}
      inline={field.kind === "boolean" && !widget}
      className={widget ? undefined : fieldSizeClass(fieldSize(field), inRow)}
      aside={
        <span className="flex flex-wrap items-center gap-2">
          {field.translatable ? (
            <LocaleMarks value={value} locales={locales} current={locale} />
          ) : null}
          <Limits field={field} value={shown} />
        </span>
      }
    >
      <div lang={field.translatable ? locale : undefined}>
        {/* eslint-disable-next-line react/static-components -- a component looked up, not made here */}
        <Widget
          field={field}
          value={shown}
          onChange={set}
          disabled={disabled}
          locale={field.translatable ? locale : null}
          fallback={fallback}
        />
      </div>
    </Field>
  );
}

/** Which locales of a translatable field are filled in: a check per filled locale. */
function LocaleMarks({
  value,
  locales,
  current,
}: {
  value: unknown;
  locales: string[];
  current: string;
}) {
  const t = useT();
  const { locale: ui } = useI18n();
  if (locales.length < 2) return null;
  const filled = locales.filter((l) => filledIn(value, l));
  const missing = locales.filter((l) => !filledIn(value, l));
  const names = (ls: string[]) => ls.map((l) => languageName(l, ui)).join(", ");
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <span className="sr-only">
        {filled.length ? t(F.filled, { locales: names(filled) }) : null}{" "}
        {missing.length ? t(F.missing, { locales: names(missing) }) : null}
      </span>
      {locales.map((l) => {
        const ok = filled.includes(l);
        return (
          <span
            key={l}
            aria-hidden="true"
            className={cn(
              "inline-flex h-[1.125rem] items-center gap-0.5 rounded px-1 font-mono text-[10px] tracking-wide uppercase",
              ok ? "text-success" : "text-muted-foreground",
              // The language being edited is the one on a ground.
              l === current && (ok ? "bg-success-soft" : "bg-muted"),
            )}
          >
            {ok ? <Check className="size-3" /> : <Circle className="size-2.5" />}
            {l}
          </span>
        );
      })}
    </span>
  );
}

/** A byte counter for translatable text (64 KB) and a character counter under `maxLength`. */
function Limits({ field, value }: { field: FieldDesc; value: unknown }) {
  const t = useT();
  const f = useFormat();
  if (typeof value !== "string") return null;
  if (field.maxLength) {
    const used = [...value].length;
    if (used / field.maxLength < SHOW_COUNTER_AT) return null;
    return (
      <span
        className={cn("tabular-nums", used > field.maxLength && "font-semibold text-destructive")}
      >
        {t(F.chars, { used: f.number(used), max: f.number(field.maxLength) })}
      </span>
    );
  }
  if (field.maxBytes) {
    const used = byteLength(value);
    if (used / field.maxBytes < SHOW_COUNTER_AT) return null;
    return (
      <span
        className={cn("tabular-nums", used > field.maxBytes && "font-semibold text-destructive")}
      >
        {t(F.bytes, { used: f.bytes(used), max: f.bytes(field.maxBytes) })}
      </span>
    );
  }
  return null;
}

/**
 * The locale translatable fields are edited in, with how many fields still miss a translation in
 * each locale.
 */
export function LocaleSwitcher({
  locales,
  value,
  onChange,
  missing,
  label,
}: {
  locales: string[];
  value: string;
  onChange: (l: string) => void;
  missing: (l: string) => number;
  /** In place of "Edit in", where nothing is edited (a preview's language). */
  label?: string;
}) {
  const t = useT();
  const { locale: ui } = useI18n();
  if (locales.length < 2) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm text-muted-foreground" id="locale-switcher-label">
        {label ?? t(F.localeSwitcher)}
      </span>
      <ToggleGroup
        type="single"
        value={value}
        onValueChange={(v) => v && onChange(v)}
        aria-labelledby="locale-switcher-label"
        className="rounded-[1.125rem] bg-muted p-0.5"
      >
        {locales.map((l) => {
          const n = missing(l);
          return (
            <ToggleGroupItem
              key={l}
              value={l}
              aria-label={`${languageName(l, ui)}${n ? `, ${t(F.missingCount, { count: n })}` : ""}`}
            >
              <span className="font-mono text-xs uppercase">{l}</span>
              <span className="hidden text-xs sm:inline">{languageName(l, ui)}</span>
              {n ? (
                <Badge tone="warning" aria-hidden="true" className="px-1.5 py-0">
                  {n}
                </Badge>
              ) : null}
            </ToggleGroupItem>
          );
        })}
      </ToggleGroup>
    </div>
  );
}
