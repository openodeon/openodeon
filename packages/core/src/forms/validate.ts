/**
 * Validation of a form submission against the form's field list. A browser enforces `required`
 * and input types, but nothing stops a script from posting anything at all, so the server checks
 * every rule here and stores only what passes.
 *
 * The rules themselves (which elements show, what is wrong with an answer, the codes) are
 * `form-rules.ts` of `@openodeon/schema`, which the browser applies too. This file reads a post,
 * cleans its answers into what is stored and collects the errors of a whole submission.
 */

import {
  FORM_CHECKBOX_ON,
  FORM_CONSENT_KEY,
  formFieldError,
  formVisibleKeys,
  normalizeFormNumber,
  type FormAnswer,
  type FormErrorCode,
  type FormFieldType,
} from "@openodeon/schema";

/** What validation reads of a field: a stored `FormField` and a feed item's field both fit. */
export interface FormFieldDef {
  key: string;
  type: FormFieldType;
  required?: boolean;
  options?: readonly { value: string }[];
  min?: number;
  max?: number;
  showIf?: { field: string; in: readonly string[] };
}

/**
 * Anything a value can be read from: `FormData`, a `Map`, `URLSearchParams` or a plain object.
 * A multiselect's values are the repeated entries of its key (`getAll`) or a list.
 */
export type SubmissionSource =
  | Record<string, unknown>
  | { get(name: string): unknown; getAll?(name: string): unknown };

export interface SubmissionError {
  key: string;
  code: FormErrorCode;
}

export interface SubmissionResult {
  ok: boolean;
  /**
   * One entry per visible field that takes an answer, in field order: text trimmed (on one line
   * for every type but `textarea`), a checkbox's boolean, a multiselect's values in option order,
   * a number as a decimal string with a dot, a date as `YYYY-MM-DD`. Only meaningful when `ok`.
   */
  data: Record<string, FormAnswer>;
  /** True when the consent box was ticked, whether or not consent was required. */
  consent: boolean;
  errors: SubmissionError[];
}

/**
 * Every value `source` holds under `key`, as text: the repeated entries of a `FormData`, the
 * items of a list, or one string. Files and other values are not answers.
 */
function readAll(source: SubmissionSource, key: string): string[] {
  const s = source as { get?: unknown; getAll?: unknown };
  const raw =
    typeof s.getAll === "function"
      ? (s.getAll as (name: string) => unknown)(key)
      : typeof s.get === "function"
        ? (s.get as (name: string) => unknown)(key)
        : Object.hasOwn(source, key)
          ? (source as Record<string, unknown>)[key]
          : undefined;
  return (Array.isArray(raw) ? raw : [raw]).filter((v): v is string => typeof v === "string");
}

/** The first value of `key`, or the empty string. */
const read = (source: SubmissionSource, key: string) => readAll(source, key)[0] ?? "";

/**
 * The types whose answer is one line: a run of line breaks in it is one space. A browser's input
 * holds none, so only a script sends one.
 */
const SINGLE_LINE_TYPES: readonly FormFieldType[] = ["text", "email", "phone", "number", "date"];
const LINE_BREAKS = /[\n\v\f\r\u0085\u2028\u2029]+/g;

/**
 * `value` trimmed, and on one line when `type` is a single-line type. A line break of any other
 * answer is one `\n`: an HTML form posts `\r\n` for each, which a browser's `maxlength` counts as
 * one character.
 */
function cleanAnswer(type: FormFieldType, value: string): string {
  const text = SINGLE_LINE_TYPES.includes(type)
    ? value.replace(LINE_BREAKS, " ")
    : value.replace(/\r\n?/g, "\n");
  return text.trim();
}

/** Whether `type` is a layout element (`info`, `step`), which takes no answer. */
const isLayout = (type: FormFieldType) => type === "info" || type === "step";

/**
 * The keys of the elements that show for `answers`, layout elements included: `formVisibleKeys`
 * of `@openodeon/schema` over a post as sent (`yes` for a ticked checkbox, a list or repeated
 * entries for a `multiselect`). A hidden field is not validated and its answer is not stored.
 */
export function visibleFieldKeys(
  fields: readonly FormFieldDef[],
  answers: SubmissionSource,
): Set<string> {
  return formVisibleKeys(fields, (key) => readAll(answers, key));
}

/**
 * Checks `source` against `fields`. Keys not in `fields` are ignored, and a field missing from
 * `source` counts as empty. Text is trimmed before any check and returned trimmed, and the answer
 * of a single-line type (`text`, `email`, `phone`, `number`, `date`) has each line break turned
 * into a space, so only a `textarea` is stored with several lines. What is wrong with an answer
 * is `formFieldError` of `@openodeon/schema`. Layout elements and hidden fields
 * (`visibleFieldKeys`) are skipped: no check, no entry in `data`. With
 * `consentRequired`, consent must be given: `opts.consent` when the caller read it itself (the
 * API's `consent` boolean), else the `_consent` box of `source`.
 */
export function validateSubmission(
  fields: readonly FormFieldDef[],
  source: SubmissionSource,
  opts: { consentRequired?: boolean; consent?: boolean } = {},
): SubmissionResult {
  const data: Record<string, FormAnswer> = {};
  const errors: SubmissionError[] = [];
  const visible = visibleFieldKeys(fields, source);
  for (const f of fields) {
    if (isLayout(f.type) || !visible.has(f.key)) continue;
    const options = (f.options ?? []).map((o) => o.value);
    let values: string[];
    if (f.type === "checkbox") {
      values = [read(source, f.key)];
      data[f.key] = values[0] === FORM_CHECKBOX_ON;
    } else if (f.type === "multiselect") {
      values = readAll(source, f.key);
      const chosen = new Set(values.map((v) => v.trim()));
      data[f.key] = options.filter((o) => chosen.has(o));
    } else {
      const value = cleanAnswer(f.type, read(source, f.key));
      values = [value];
      data[f.key] = (f.type === "number" ? normalizeFormNumber(value) : null) ?? value;
    }
    const code = formFieldError({ ...f, options }, values);
    if (code) errors.push({ key: f.key, code });
  }
  const consent = opts.consent ?? read(source, FORM_CONSENT_KEY) === FORM_CHECKBOX_ON;
  if (opts.consentRequired && !consent) errors.push({ key: FORM_CONSENT_KEY, code: "consent" });
  return { ok: errors.length === 0, data, consent, errors };
}
