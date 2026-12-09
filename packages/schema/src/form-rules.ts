/**
 * The rules of a form's answers, which the server and the browser apply alike: which elements
 * show (`formVisibleKeys`), what is wrong with an answer (`formFieldError`), the codes of those
 * errors and how they are written in a URL. The server has the last word; the browser applies
 * the same rules while the visitor fills the form in.
 *
 * Pure, and it imports nothing: the website's client runtime bundles this file.
 */

/** The codes a field of a submission can fail on. `duplicate` is the server's alone. */
export const FORM_ERROR_CODES = [
  "required",
  "email",
  "option",
  "too_long",
  "consent",
  "phone",
  "number",
  "range",
  "date",
  "duplicate",
] as const;
export type FormErrorCode = (typeof FORM_ERROR_CODES)[number];

/** The name of the consent checkbox. Like every `_` input it is the handler's, not a field. */
export const FORM_CONSENT_KEY = "_consent";
/** What a ticked checkbox posts, and what a `showIf` reads of it. An unticked one reads `no`. */
export const FORM_CHECKBOX_ON = "yes";
export const FORM_CHECKBOX_OFF = "no";

/** The longest answers the rules take, in characters: what a control's `maxlength` is. */
export const FORM_ANSWER_MAX = 5000;
/** RFC 5321 caps a mailbox at 254 characters. */
export const FORM_EMAIL_MAX = 254;
export const FORM_PHONE_MAX = 30;
/** A number as typed: more is no amount a form asks for. */
export const FORM_NUMBER_MAX = 30;

/**
 * What a form takes for an email address: one `@`, something before it, and after it a domain
 * with a dot. Letters of any script pass, in the name and in the domain (`jörg@müller.de`).
 * Whitespace does not, nor the characters that separate or quote addresses in a mail header
 * (`, ; : < > ( ) [ ] " \`), so an accepted address is safe as a `Reply-To`.
 */
export const FORM_EMAIL_PATTERN =
  /^[^\s@,;:<>()[\]"\\]+@[^\s@,;:<>()[\]"\\.]+(\.[^\s@,;:<>()[\]"\\.]+)+$/;

/**
 * The one rule for "this is an email address" of forms: validation of an `email` field, a
 * submission's `emails`, the `onePerEmail` check and the staff's `email` filter all apply it.
 * `value` is read as it is: trim first.
 */
export function isFormEmail(value: string): boolean {
  return value.length <= FORM_EMAIL_MAX && FORM_EMAIL_PATTERN.test(value);
}

/** Digits with the usual separators, an optional leading `+`. At least five digits. */
const PHONE_PATTERN = /^\+?[0-9 ().\-/]{5,30}$/;
const PHONE_MIN_DIGITS = 5;

export function isFormPhone(value: string): boolean {
  return PHONE_PATTERN.test(value) && value.replace(/\D/g, "").length >= PHONE_MIN_DIGITS;
}

/** A decimal number, with a dot or a comma. */
const NUMBER_PATTERN = /^-?\d+([.,]\d+)?$/;

/**
 * A typed number as the decimal string that is stored: a dot, no leading zeros, no trailing
 * zeros of the fraction, no sign on zero (`"012,50"` is `"12.5"`). Null when it is no number.
 */
export function normalizeFormNumber(value: string): string | null {
  if (value.length > FORM_NUMBER_MAX || !NUMBER_PATTERN.test(value)) return null;
  const negative = value.startsWith("-");
  const [whole = "", fraction = ""] = value.replace("-", "").replace(",", ".").split(".");
  const int = whole.replace(/^0+(?=\d)/, "");
  const frac = fraction.replace(/0+$/, "");
  const out = frac ? `${int}.${frac}` : int;
  return negative && /[1-9]/.test(out) ? `-${out}` : out;
}

/** Whether `value` is `YYYY-MM-DD` and a day the calendar has. */
export function isFormDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return (
    year >= 1 &&
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/** What the rules read of an element of a form: a stored field fits, and so does the DOM's. */
export interface FormRuleField {
  key: string;
  /** A `FormFieldType`, or `consent` for the consent box. */
  type: string;
  required?: boolean | undefined;
  /** The values of a `select` or `multiselect`. */
  options?: readonly string[] | undefined;
  min?: number | undefined;
  max?: number | undefined;
  showIf?: { field: string; in: readonly string[] } | undefined;
}

/**
 * The one visibility rule of a form: the keys of the elements that show, layout elements
 * included. `valuesOf(key)` is every value posted under a key: none for an unticked checkbox,
 * `yes` for a ticked one, the chosen values of a `multiselect`.
 *
 * - A `step` shows unless its own `showIf` hides it. Every other element is in the step the
 *   nearest `step` before it starts (none: the first, untitled step, which always shows), and is
 *   hidden with it.
 * - An element with a `showIf` shows when the field it names shows and its answer matches: a
 *   `select`'s value is one of `in`, any chosen value of a `multiselect` is, or a `checkbox` reads
 *   `yes` when ticked and `no` when not.
 *
 * A hidden field is not validated and its answer is not stored.
 */
export function formVisibleKeys(
  fields: readonly Pick<FormRuleField, "key" | "type" | "showIf">[],
  valuesOf: (key: string) => readonly string[],
): Set<string> {
  const visible = new Set<string>();
  const types = new Map<string, string>();
  let stepVisible = true;
  for (const f of fields) {
    let shown: boolean = f.type === "step" || stepVisible;
    const condition = f.showIf;
    if (shown && condition) {
      const type = types.get(condition.field);
      const posted = valuesOf(condition.field);
      const values =
        type === "checkbox"
          ? [posted[0] === FORM_CHECKBOX_ON ? FORM_CHECKBOX_ON : FORM_CHECKBOX_OFF]
          : type === "multiselect"
            ? posted.map((v) => v.trim())
            : type === "select"
              ? [(posted[0] ?? "").trim()]
              : [];
      shown = visible.has(condition.field) && values.some((v) => condition.in.includes(v));
    }
    if (f.type === "step") stepVisible = shown;
    if (shown) visible.add(f.key);
    types.set(f.key, f.type);
  }
  return visible;
}

/**
 * What is wrong with the answer of a field that shows, or null. `values` is every value posted
 * under its key; text is trimmed before any check. Layout elements have no answer and no error.
 */
export function formFieldError(
  field: FormRuleField,
  values: readonly string[],
): Exclude<FormErrorCode, "duplicate"> | null {
  const { type } = field;
  if (type === "step" || type === "info") return null;
  if (type === "consent") return values[0] === FORM_CHECKBOX_ON ? null : "consent";
  if (type === "checkbox") {
    return field.required && values[0] !== FORM_CHECKBOX_ON ? "required" : null;
  }
  if (type === "multiselect") {
    const chosen = values.map((v) => v.trim()).filter(Boolean);
    if (!chosen.length) return field.required ? "required" : null;
    return chosen.some((v) => !field.options?.includes(v)) ? "option" : null;
  }
  const value = (values[0] ?? "").trim();
  if (value === "") return field.required ? "required" : null;
  if (value.length > FORM_ANSWER_MAX) return "too_long";
  if (type === "email") return isFormEmail(value) ? null : "email";
  if (type === "select") return field.options?.includes(value) ? null : "option";
  if (type === "phone") return isFormPhone(value) ? null : "phone";
  if (type === "date") return isFormDate(value) ? null : "date";
  if (type === "number") {
    const number = normalizeFormNumber(value);
    if (number === null) return "number";
    const n = Number(number);
    if ((field.min !== undefined && n < field.min) || (field.max !== undefined && n > field.max)) {
      return "range";
    }
  }
  return null;
}

/**
 * Field errors as the `fields` parameter of a form's outcome: `key:code,key:code`, one entry per
 * field, the first error of each. Nothing typed goes in.
 */
export function encodeFieldErrors(errors: readonly { key: string; code: FormErrorCode }[]): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const error of errors) {
    if (seen.has(error.key)) continue;
    seen.add(error.key);
    out.push(`${error.key}:${error.code}`);
  }
  return out.join(",");
}

/**
 * The `fields` parameter as field key to error code. The URL is the visitor's to write, so only
 * `keys` the form has (and the consent box) and codes of `FORM_ERROR_CODES` are kept, the first
 * entry of each key.
 */
export function decodeFieldErrors(
  value: string | null | undefined,
  keys: readonly string[],
): Map<string, FormErrorCode> {
  const known = new Set([...keys, FORM_CONSENT_KEY]);
  const out = new Map<string, FormErrorCode>();
  for (const part of (value ?? "").split(",")) {
    const [key = "", code = ""] = part.split(":");
    if (known.has(key) && (FORM_ERROR_CODES as readonly string[]).includes(code) && !out.has(key)) {
      out.set(key, code as FormErrorCode);
    }
  }
  return out;
}
