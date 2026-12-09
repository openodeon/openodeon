/**
 * What an open card of the form builder edits: the element's text in the language being edited,
 * its help text and placeholder, its type and what the type takes (choices and how they show,
 * bounds), whether an answer is required, the rule that shows it only for some answers, and under
 * "Advanced" its name in exports. A role that may only translate edits the texts outside the
 * default language; a role that may not edit sees everything disabled.
 */
import {
  FORM_FIELD_TYPES,
  FORM_OPTIONS_MAX,
  isFormAnswerType,
  type FormFieldType,
} from "@openodeon/schema";
import {
  Button,
  Checkbox,
  Field,
  Input,
  Select,
  Textarea,
  ToggleGroup,
  ToggleGroupItem,
  cn,
  useFieldControl,
} from "@openodeon/ui";
import { ArrowDown, ArrowUp, ChevronRight, Copy, Plus, Trash2, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useFormat } from "../../i18n/format.ts";
import { languageName, useI18n, useT } from "../../i18n/i18n.tsx";
import {
  CHECKBOX_VALUES,
  conditionSources,
  conditionValues,
  isChoice,
  keyFrom,
  takesPlaceholder,
  type FormElement,
  type FormOption,
  type IssueCode,
  type Labels,
} from "./model.ts";
import { FF } from "./strings.ts";

const LABEL_MAX = 120;
const HELP_MAX = 500;

export interface FieldCardProps {
  fields: readonly FormElement[];
  index: number;
  locale: string;
  defaultLocale: string;
  /** The role may change the form: types, keys, choices, rules, order. */
  structure: boolean;
  /** The role may change the texts in the language being edited. */
  labels: boolean;
  /** What is wrong with the element, once it is time to say so. */
  issues: readonly IssueCode[];
  /** The id of the first input, which takes the focus when the card opens. */
  firstId: string;
  onLabel(text: string): void;
  onPatch(patch: Partial<FormElement>): void;
  onType(type: FormFieldType): void;
  /** `edited`: the position of the one choice whose text or stored value was typed in. */
  onOptions(options: FormOption[], edited?: number): void;
  onKey(key: string): void;
  onDuplicate(): void;
  onDelete(): void;
  canDuplicate: boolean;
}

/** One language of a text: the map with it set, or without it when empty. */
function withText(map: Labels | undefined, locale: string, text: string): Labels | undefined {
  const next = { ...map };
  if (text) next[locale] = text;
  else delete next[locale];
  return Object.keys(next).length ? next : undefined;
}

function Problem({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="text-[0.8125rem] font-medium text-destructive">
      {children}
    </p>
  );
}

/** An input that reads its id and state from the `Field` around it. */
function FieldInput(props: React.ComponentProps<typeof Input>) {
  return <Input {...useFieldControl()} {...props} />;
}

export function FieldCard(props: FieldCardProps) {
  const { fields, index, locale, defaultLocale, structure, labels, issues, firstId } = props;
  const t = useT();
  const { locale: ui } = useI18n();
  const el = fields[index]!;
  const has = (code: IssueCode) => issues.includes(code);
  const sourceName = languageName(defaultLocale, ui);
  const translating = locale !== defaultLocale;
  const [advanced, setAdvanced] = useState(false);
  const advancedId = useId();
  const answer = isFormAnswerType(el.type);

  /** Under a text in another language: what the default language says. */
  const source = (map: Labels | undefined, always = false) => {
    if (!translating) return undefined;
    const text = map?.[defaultLocale];
    if (text)
      return <span lang={defaultLocale}>{t(FF.source, { language: sourceName, text })}</span>;
    return always ? t(FF.noSource, { language: sourceName }) : undefined;
  };

  const labelName =
    el.type === "step" ? FF.stepTitle : el.type === "info" ? FF.infoHeading : FF.question;

  return (
    <div className="flex flex-col gap-4 border-t px-3 pt-4 pb-3 sm:px-4">
      <div className="grid items-start gap-4 sm:grid-cols-[minmax(0,1fr)_11rem]">
        <Field
          id={firstId}
          label={t(labelName)}
          help={source(el.label, true)}
          error={has("label") ? t(FF.issues.label, { language: sourceName }) : undefined}
        >
          <FieldInput
            value={el.label[locale] ?? ""}
            maxLength={LABEL_MAX}
            disabled={!labels}
            lang={locale}
            dir="auto"
            autoComplete="off"
            onChange={(e) => props.onLabel(e.target.value)}
          />
        </Field>
        {el.type === "step" ? null : (
          <Field label={t(FF.type)}>
            <Select
              value={el.type}
              disabled={!structure}
              onChange={(e) => props.onType(e.target.value as FormFieldType)}
            >
              {FORM_FIELD_TYPES.filter((x) => x !== "step").map((x) => (
                <option key={x} value={x}>
                  {t(FF.types[x])}
                </option>
              ))}
            </Select>
          </Field>
        )}
      </div>

      <Field
        label={t(el.type === "info" ? FF.infoText : FF.help)}
        help={
          source(el.help) ??
          (el.type === "info" ? undefined : t(el.type === "step" ? FF.stepHelpHint : FF.helpHint))
        }
        error={has("help") ? t(FF.issues.help) : undefined}
      >
        <Textarea
          value={el.help?.[locale] ?? ""}
          rows={2}
          maxLength={HELP_MAX}
          disabled={!labels}
          lang={locale}
          dir="auto"
          className="field-sizing-content min-h-[4.25rem]"
          onChange={(e) => props.onPatch({ help: withText(el.help, locale, e.target.value) })}
        />
      </Field>

      {takesPlaceholder(el.type) ? (
        <Field
          label={t(FF.placeholder)}
          help={source(el.placeholder) ?? t(FF.placeholderHint)}
          error={has("placeholder") ? t(FF.issues.placeholder) : undefined}
        >
          <FieldInput
            value={el.placeholder?.[locale] ?? ""}
            maxLength={LABEL_MAX}
            disabled={!labels}
            lang={locale}
            dir="auto"
            autoComplete="off"
            onChange={(e) =>
              props.onPatch({ placeholder: withText(el.placeholder, locale, e.target.value) })
            }
          />
        </Field>
      ) : null}

      {isChoice(el.type) ? (
        <Choices
          options={el.options ?? []}
          locale={locale}
          defaultLocale={defaultLocale}
          structure={structure}
          labels={labels}
          problems={
            <>
              {has("options") ? <Problem>{t(FF.issues.options)}</Problem> : null}
              {has("optionLabels") ? <Problem>{t(FF.issues.optionLabels)}</Problem> : null}
              {has("optionValues") ? <Problem>{t(FF.issues.optionValues)}</Problem> : null}
            </>
          }
          onChange={props.onOptions}
        />
      ) : null}

      {el.type === "select" ? (
        <Field label={t(FF.showAs)} group>
          <ToggleGroup
            type="single"
            value={el.display === "radio" ? "radio" : "dropdown"}
            disabled={!structure}
            onValueChange={(v) =>
              v && props.onPatch({ display: v === "radio" ? "radio" : undefined })
            }
            aria-label={t(FF.showAs)}
            className="self-start rounded-[1.125rem] bg-muted p-0.5"
          >
            <ToggleGroupItem value="dropdown">{t(FF.dropdown)}</ToggleGroupItem>
            <ToggleGroupItem value="radio">{t(FF.list)}</ToggleGroupItem>
          </ToggleGroup>
        </Field>
      ) : null}

      {el.type === "number" ? (
        <div className="flex flex-col gap-1.5">
          <div className="grid max-w-sm grid-cols-2 gap-4">
            <Bound
              label={t(FF.min)}
              value={el.min}
              disabled={!structure}
              invalid={has("range")}
              onChange={(min) => props.onPatch({ min })}
            />
            <Bound
              label={t(FF.max)}
              value={el.max}
              disabled={!structure}
              invalid={has("range")}
              onChange={(max) => props.onPatch({ max })}
            />
          </div>
          {has("range") ? <Problem>{t(FF.issues.range)}</Problem> : null}
        </div>
      ) : null}

      {answer ? (
        <Field label={t(FF.required)} help={t(FF.requiredHelp)} inline>
          <RequiredBox
            checked={el.required ?? false}
            disabled={!structure}
            // Stored as the schema stores it: present when required, absent when not.
            onChange={(required) => props.onPatch({ required: required || undefined })}
          />
        </Field>
      ) : null}

      <Condition
        fields={fields}
        index={index}
        locale={locale}
        defaultLocale={defaultLocale}
        disabled={!structure}
        issues={issues}
        onChange={(showIf) => props.onPatch({ showIf })}
      />

      {answer || has("key") || has("duplicate") ? (
        <div className="flex flex-col gap-3">
          <button
            type="button"
            aria-expanded={advanced}
            aria-controls={advancedId}
            onClick={() => setAdvanced((v) => !v)}
            className="flex items-center gap-1 self-start rounded-sm text-[0.8125rem] font-medium text-muted-foreground hover:text-foreground"
          >
            <ChevronRight
              aria-hidden="true"
              className={cn("size-4 transition-transform duration-150", advanced && "rotate-90")}
            />
            {t(FF.advanced)}
          </button>
          {advanced || has("key") || has("duplicate") ? (
            <div id={advancedId}>
              <Field
                label={t(FF.key)}
                help={t(FF.keyHelp)}
                error={
                  has("key")
                    ? t(FF.issues.key)
                    : has("duplicate")
                      ? t(FF.issues.duplicate)
                      : undefined
                }
              >
                <FieldInput
                  value={el.key}
                  disabled={!structure}
                  maxLength={40}
                  spellCheck={false}
                  autoCapitalize="off"
                  autoComplete="off"
                  className="max-w-xs font-mono text-xs"
                  onChange={(e) =>
                    props.onKey(e.target.value.toLowerCase().replace(/[\s-]+/g, "_"))
                  }
                />
              </Field>
            </div>
          ) : null}
        </div>
      ) : null}

      {structure ? (
        <div className="flex flex-wrap items-center gap-1 border-t pt-3">
          <Button
            variant="ghost"
            size="sm"
            onClick={props.onDuplicate}
            disabled={!props.canDuplicate}
          >
            <Copy aria-hidden="true" />
            {t(FF.duplicate)}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={props.onDelete}
            className="text-muted-foreground hover:text-destructive"
          >
            <Trash2 aria-hidden="true" />
            {t(FF.remove)}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function RequiredBox({
  checked,
  disabled,
  onChange,
}: {
  checked: boolean;
  disabled: boolean;
  onChange(v: boolean): void;
}) {
  return (
    <Checkbox
      {...useFieldControl()}
      checked={checked}
      disabled={disabled}
      onChange={(e) => onChange(e.target.checked)}
    />
  );
}

function Bound({
  label,
  value,
  disabled,
  invalid,
  onChange,
}: {
  label: string;
  value: number | undefined;
  disabled: boolean;
  invalid: boolean;
  onChange(v: number | undefined): void;
}) {
  return (
    <Field label={label}>
      <FieldInput
        type="number"
        inputMode="decimal"
        step="any"
        value={value ?? ""}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        onChange={(e) => {
          const n = e.target.value === "" ? Number.NaN : Number(e.target.value);
          onChange(Number.isFinite(n) ? n : undefined);
        }}
      />
    </Field>
  );
}

/**
 * The choices of a `select` or a `multiselect`: a label each in the language being edited, in
 * order. The value stored for a choice is made from its label until someone types one, under
 * "Stored values".
 */
function Choices({
  options,
  locale,
  defaultLocale,
  structure,
  labels,
  problems,
  onChange,
}: {
  options: FormOption[];
  locale: string;
  defaultLocale: string;
  structure: boolean;
  labels: boolean;
  problems: ReactNode;
  onChange(options: FormOption[], edited?: number): void;
}) {
  const t = useT();
  const f = useFormat();
  const [values, setValues] = useState(false);
  const base = useId();
  /** The choice whose label takes the focus once the list has drawn again. */
  const focusAt = useRef<number | null>(null);
  useEffect(() => {
    const i = focusAt.current;
    if (i === null) return;
    focusAt.current = null;
    document.getElementById(`${base}-${i}`)?.focus();
  });
  const set = (i: number, p: Partial<FormOption>) =>
    onChange(
      options.map((o, j) => (j === i ? { ...o, ...p } : o)),
      i,
    );
  const move = (from: number, to: number) => {
    const next = [...options];
    const [o] = next.splice(from, 1);
    next.splice(to, 0, o!);
    onChange(next);
  };
  const full = options.length >= FORM_OPTIONS_MAX;
  const add = () => {
    if (full) return;
    focusAt.current = options.length;
    onChange([
      ...options,
      {
        value: keyFrom(
          "",
          options.map((x) => x.value),
          `option_${options.length + 1}`,
        ),
        label: {},
      },
    ]);
  };
  const removeOption = (i: number) => onChange(options.filter((_, j) => j !== i));
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="float-start mb-1.5 w-full text-sm font-medium">{t(FF.options)}</legend>
      <ol
        className={cn(
          "grid items-center gap-x-1.5 gap-y-1.5",
          // With the stored values, a narrow card stacks each choice: its label, then its value.
          values
            ? "grid-cols-1 sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)_auto]"
            : "grid-cols-[minmax(0,1fr)_auto]",
        )}
      >
        {options.map((o, i) => (
          // Choices have no id of their own; their position is their identity while editing.
          <li
            key={i}
            className={cn(
              values
                ? "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-1.5 gap-y-1 max-sm:pb-1.5 sm:contents"
                : "contents",
            )}
          >
            <Input
              id={`${base}-${i}`}
              value={o.label[locale] ?? ""}
              disabled={!labels}
              maxLength={LABEL_MAX}
              lang={locale}
              dir="auto"
              autoComplete="off"
              enterKeyHint={structure ? "next" : undefined}
              placeholder={locale !== defaultLocale ? o.label[defaultLocale] : undefined}
              aria-label={t(FF.optionLabel, { n: i + 1 })}
              className={cn("h-8", values && "max-sm:col-start-1 max-sm:row-start-1")}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Enter") {
                  // Never the form's save: on to the next choice, a new one after the last.
                  e.preventDefault();
                  if (i < options.length - 1) document.getElementById(`${base}-${i + 1}`)?.focus();
                  else if (structure) add();
                } else if (
                  e.key === "Backspace" &&
                  structure &&
                  options.length > 1 &&
                  Object.keys(o.label).length === 0
                ) {
                  // An empty choice goes with one more Backspace, as a line of a list does.
                  e.preventDefault();
                  focusAt.current = Math.max(0, i - 1);
                  removeOption(i);
                }
              }}
              onChange={(e) => {
                const label = withText(o.label, locale, e.target.value) ?? {};
                // The stored value follows the label while it is the one made from it.
                const others = options.filter((_, j) => j !== i).map((x) => x.value);
                const auto =
                  structure &&
                  locale === defaultLocale &&
                  (o.value === "" ||
                    /^option_\d+$/.test(o.value) ||
                    o.value === keyFrom(o.label[defaultLocale] ?? "", others, `option_${i + 1}`));
                set(i, {
                  label,
                  ...(auto ? { value: keyFrom(e.target.value, others, `option_${i + 1}`) } : {}),
                });
              }}
            />
            {values ? (
              <Input
                value={o.value}
                disabled={!structure}
                maxLength={LABEL_MAX}
                spellCheck={false}
                autoCapitalize="off"
                autoComplete="off"
                aria-label={t(FF.optionValue, { n: i + 1 })}
                className="h-8 font-mono text-xs max-sm:col-start-1 max-sm:row-start-2"
                onChange={(e) => set(i, { value: e.target.value })}
              />
            ) : null}
            {structure ? (
              <span
                className={cn(
                  "flex items-center",
                  values && "max-sm:col-start-2 max-sm:row-start-1",
                )}
              >
                <Button
                  variant="ghost"
                  size="icon-sm"
                  disabled={i === 0}
                  aria-label={t(FF.moveOptionUp, { n: i + 1 })}
                  onClick={() => move(i, i - 1)}
                  className="hidden text-muted-foreground sm:inline-flex"
                >
                  <ArrowUp aria-hidden="true" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  disabled={i === options.length - 1}
                  aria-label={t(FF.moveOptionDown, { n: i + 1 })}
                  onClick={() => move(i, i + 1)}
                  className="text-muted-foreground"
                >
                  <ArrowDown aria-hidden="true" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t(FF.removeOption, { n: i + 1 })}
                  onClick={() => removeOption(i)}
                  className="text-muted-foreground"
                >
                  <X aria-hidden="true" />
                </Button>
              </span>
            ) : (
              <span />
            )}
          </li>
        ))}
      </ol>
      {problems}
      {structure ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Button variant="ghost" size="sm" disabled={full} onClick={add}>
            <Plus aria-hidden="true" />
            {t(FF.addOption)}
          </Button>
          <label className="ms-auto flex items-center gap-2 text-[0.8125rem] text-muted-foreground">
            <Checkbox checked={values} onChange={(e) => setValues(e.target.checked)} />
            {t(FF.optionValues)}
          </label>
        </div>
      ) : null}
      {full ? (
        <p className="text-xs text-muted-foreground">
          {t(FF.optionsFull, { max: f.number(FORM_OPTIONS_MAX) })}
        </p>
      ) : null}
      {values ? <p className="text-xs text-muted-foreground">{t(FF.optionValuesHelp)}</p> : null}
    </fieldset>
  );
}

/**
 * "Show only when": an earlier choice or checkbox, then the answers the element shows for.
 * Choosing "Always shown" takes the rule away. A rule that reads nothing any more (its field is
 * gone, moved below, or has no name) says so and offers to go; one that names an answer its field
 * no longer has offers to keep the others.
 */
function Condition({
  fields,
  index,
  locale,
  defaultLocale,
  disabled,
  issues,
  onChange,
}: {
  fields: readonly FormElement[];
  index: number;
  locale: string;
  defaultLocale: string;
  disabled: boolean;
  issues: readonly IssueCode[];
  onChange(showIf: FormElement["showIf"]): void;
}) {
  const t = useT();
  const el = fields[index]!;
  const sources = conditionSources(fields, index);
  const source = sources.find((s) => s.key === el.showIf?.field);
  const text = (m: Labels, fallback: string) => m[locale] || m[defaultLocale] || fallback;
  if (!sources.length && !el.showIf) {
    return (
      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium">{t(FF.showIf)}</span>
        <p
          className="text-[0.8125rem] text-pretty text-muted-foreground"
          data-testid="show-if-none"
        >
          {t(FF.showIfNone)}
        </p>
      </div>
    );
  }
  const answers: { value: string; label: string }[] = !source
    ? []
    : source.type === "checkbox"
      ? CHECKBOX_VALUES.map((v) => ({ value: v, label: t(v === "yes" ? FF.ticked : FF.notTicked) }))
      : (source.options ?? []).map((o) => ({ value: o.value, label: text(o.label, o.value) }));
  const chosen = el.showIf?.in ?? [];
  const orphan = el.showIf !== undefined && !source;
  return (
    <div className="flex flex-col gap-2" data-testid="show-if">
      <Field label={t(FF.showIf)}>
        <Select
          value={source ? source.key : orphan ? "?" : ""}
          disabled={disabled}
          aria-invalid={orphan || undefined}
          className="max-w-sm"
          onChange={(e) => {
            const next = sources.find((s) => s.key === e.target.value);
            if (!next) return onChange(undefined);
            // A rule starts on the first answer: the checkbox ticked, the first choice.
            const first = next.type === "checkbox" ? "yes" : next.options?.[0]?.value;
            onChange({ field: next.key, in: first ? [first] : [] });
          }}
        >
          <option value="">{t(FF.always)}</option>
          {orphan ? (
            <option value="?" disabled>
              {t(FF.missingSource)}
            </option>
          ) : null}
          {sources.map((s) => (
            <option key={s.key} value={s.key}>
              {text(s.label, s.key)}
            </option>
          ))}
        </Select>
      </Field>
      {orphan ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="show-if-orphan">
          <Problem>{t(FF.issues.conditionSource)}</Problem>
          {disabled ? null : (
            <Button variant="outline" size="sm" onClick={() => onChange(undefined)}>
              {t(FF.removeRule)}
            </Button>
          )}
        </div>
      ) : null}
      {source ? (
        <fieldset className="flex flex-col gap-1.5 border-s-2 ps-3">
          <legend className="float-start mb-1 w-full text-[0.8125rem] text-muted-foreground">
            {t(FF.showIfAnswers)}
          </legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1.5">
            {answers.map((a) => (
              <label key={a.value} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={chosen.includes(a.value)}
                  disabled={disabled}
                  onChange={(e) => {
                    const set = new Set(chosen);
                    if (e.target.checked) set.add(a.value);
                    else set.delete(a.value);
                    // In the order of the answers, whatever the order they were ticked in.
                    onChange({
                      field: source.key,
                      in: answers.map((x) => x.value).filter((v) => set.has(v)),
                    });
                  }}
                />
                {a.label}
              </label>
            ))}
          </div>
          {issues.includes("condition") ? <Problem>{t(FF.issues.condition)}</Problem> : null}
          {issues.includes("conditionAnswers") ? (
            <div
              className="flex flex-wrap items-center gap-x-3 gap-y-1"
              data-testid="show-if-answers"
            >
              <Problem>{t(FF.issues.conditionAnswers)}</Problem>
              {disabled ? null : (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const kept = chosen.filter((v) => conditionValues(source).includes(v));
                    onChange(kept.length ? { field: source.key, in: kept } : undefined);
                  }}
                >
                  {t(FF.removeAnswers)}
                </Button>
              )}
            </div>
          ) : null}
        </fieldset>
      ) : null}
    </div>
  );
}
