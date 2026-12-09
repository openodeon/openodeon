/**
 * Checks a form's values before they are sent, so limits and formats show next to the field instead
 * of coming back from the server. Entities are checked with their zod schema (including the
 * cross-field rules); custom collection items with `validateCollectionItem`. Both produce a message
 * per top-level field, in the admin catalog.
 */
import { msg, type MessageDescriptor, type Values } from "@openodeon/i18n";
import { textProblem, validateCollectionItem } from "@openodeon/schema";
import type { z } from "zod";
import type { FieldDesc } from "./describe.ts";
import { isKnownLanguage } from "./languages.ts";

export interface FieldError {
  message: MessageDescriptor;
  values?: Values;
  /** The locale the problem is in, for translatable fields. */
  locale?: string;
  /** The other fields a cross-field rule read: changing one of them may settle the problem too. */
  with?: string[];
}

export type FormErrors = Record<string, FieldError>;

/**
 * The errors left once `name` was edited: its own goes, and so does a cross-field one it takes
 * part in (the last day's, when the first day changes). The next save checks again.
 */
export function withoutErrorsOf(errors: FormErrors, name: string): FormErrors {
  return Object.fromEntries(
    Object.entries(errors).filter(([k, e]) => k !== name && !e.with?.includes(name)),
  );
}

export const M = {
  required: msg("admin.form.error.required", "Fill in this field."),
  requiredLocale: msg("admin.form.error.required_translatable", "Fill in at least one language."),
  tooShort: msg(
    "admin.form.error.too_short",
    "{min, plural, one {At least # character.} other {At least # characters.}}",
  ),
  tooLong: msg(
    "admin.form.error.too_long",
    "{max, plural, one {At most # character.} other {At most # characters.}}",
  ),
  tooSmall: msg("admin.form.error.too_small", "At least {min}."),
  tooBig: msg("admin.form.error.too_big", "At most {max}."),
  integer: msg("admin.form.error.integer", "Enter a whole number."),
  number: msg("admin.form.error.number", "Enter a number."),
  slug: msg("admin.form.error.slug", "Use lowercase letters, digits and dashes, like summer-2027."),
  url: msg("admin.form.error.url", "Enter an address starting with http:// or https://."),
  color: msg("admin.form.error.color", "Enter a color like #1A2B3C."),
  time: msg("admin.form.error.time", "Enter a time like 21:30."),
  date: msg("admin.form.error.date", "Enter a date."),
  datetime: msg("admin.form.error.datetime", "Enter a date and a time."),
  timezone: msg("admin.form.error.timezone", "Choose a time zone."),
  locale: msg("admin.form.error.locale", "Enter a language tag like fr or pt-BR."),
  language: msg("admin.form.error.language", "Choose a language from the list."),
  unknownLanguage: msg(
    "admin.form.error.unknown_language",
    "“{tag}” is not a known language. Choose one from the list.",
  ),
  duplicateLanguage: msg(
    "admin.form.error.duplicate_language",
    "“{tag}” is listed twice. Remove one of them.",
  ),
  email: msg("admin.form.error.email", "Enter an email address like name@example.org."),
  enum: msg("admin.form.error.enum", "Choose one of the options."),
  textTooLong: msg(
    "admin.form.error.text_too_long",
    "Too long: at most 64 KB of text per language.",
  ),
  dataUri: msg(
    "admin.form.error.data_uri",
    "Embedded files (data: addresses) are not allowed. Add the file to the media library and pick it instead.",
  ),
  json: msg("admin.form.error.json", "This is not valid JSON."),
  invalid: msg("admin.form.error.invalid", "This value is not valid."),
  tooFewItems: msg(
    "admin.form.error.too_few_items",
    "{min, plural, one {Add at least # item.} other {Add at least # items.}}",
  ),
  tooManyItems: msg(
    "admin.form.error.too_many_items",
    "{max, plural, one {At most # item.} other {At most # items.}}",
  ),
  reference: msg("admin.form.error.reference", "Choose an item from the list."),
  unknownField: msg(
    "admin.form.error.unknown_field",
    "This field is not part of the collection any more.",
  ),
};

/** Messages of the entities' cross-field rules, by `<Entity>.<path>` (list positions left out). */
const RULES: Record<string, MessageDescriptor> = {
  "Session.activityIds": msg(
    "admin.form.rule.session_what",
    "Name what is on: an activity, a participant or a label.",
  ),
  "Session.endsAt": msg(
    "admin.form.rule.session_ends",
    "The end needs a start and cannot be before it.",
  ),
  "Session.day": msg(
    "admin.form.rule.session_day",
    "A session with a start time has no separate day.",
  ),
  "Session.doorsAt": msg(
    "admin.form.rule.session_doors",
    "The doors need a start time and cannot open after it.",
  ),
  "Session.priceMax": msg(
    "admin.form.rule.session_price_max",
    "The highest price needs a lowest price and cannot be below it.",
  ),
  "Session.currency": msg(
    "admin.form.rule.session_currency",
    "A price needs a currency, unless it is free; a currency needs a price.",
  ),
  "Session.postponedAt": msg(
    "admin.form.rule.session_postponed",
    "A session is either cancelled or postponed, not both.",
  ),
  "Place.longitude": msg(
    "admin.form.rule.place_coordinates",
    "Give both latitude and longitude, or neither.",
  ),
  "Place.parentId": msg("admin.form.rule.self_reference", "An item cannot be inside itself."),
  "Participant.memberOfId": msg(
    "admin.form.rule.self_reference",
    "An item cannot be inside itself.",
  ),
  "Edition.endsOn": msg(
    "admin.form.rule.edition_dates",
    "Give both the first and the last day, the last not before the first.",
  ),
  "Code.value": msg(
    "admin.form.rule.code_value",
    "Give the effect its value: a price or an amount for one that changes the price, a percentage up to 100. A code that only unlocks has none.",
  ),
  "Code.ticketTypeIds": msg("admin.form.rule.code_types", "Choose at least one ticket type."),
  "Code.allocationId": msg("admin.form.rule.code_pool", "Choose the pool."),
  "Code.sessionId": msg("admin.form.rule.code_session", "Choose the session."),
  "Code.validUntil": msg(
    "admin.form.rule.code_valid_until",
    "The end of the validity must come after its start.",
  ),
  "Event.locales.defaultLocale": msg(
    "admin.form.rule.default_locale",
    "The default language must be one of the event's languages. Add it to the list, or choose another default language.",
  ),
};

/** The other fields those rules read, by the same key. */
const RULE_FIELDS: Record<string, string[]> = {
  "Session.activityIds": ["participants", "label"],
  "Session.endsAt": ["startsAt"],
  "Session.day": ["startsAt"],
  "Session.doorsAt": ["startsAt"],
  "Session.priceMax": ["priceMin"],
  "Session.currency": ["priceMin", "priceMax"],
  "Session.postponedAt": ["cancelledAt"],
  "Place.longitude": ["latitude"],
  "Edition.endsOn": ["startsOn"],
  "Code.value": ["effect"],
  "Code.ticketTypeIds": ["appliesTo"],
  "Code.allocationId": ["appliesTo"],
  "Code.sessionId": ["appliesTo"],
  "Code.validUntil": ["validFrom"],
};

const FORMAT_BY_KIND: Partial<Record<string, MessageDescriptor>> = {
  slug: M.slug,
  color: M.color,
  time: M.time,
  date: M.date,
  datetime: M.datetime,
  timezone: M.timezone,
  locale: M.locale,
  enum: M.enum,
  relation: M.reference,
  media: M.reference,
  tags: M.reference,
};

/** The problem of a translatable value's strings (64 KB, `data:` URI), with its locale. */
function textLimits(value: unknown): FieldError | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  for (const [locale, v] of Object.entries(value as Record<string, unknown>)) {
    const strings: string[] = [];
    const walk = (x: unknown) => {
      if (typeof x === "string") strings.push(x);
      else if (Array.isArray(x)) x.forEach(walk);
      else if (x && typeof x === "object") Object.values(x).forEach(walk);
    };
    walk(v);
    for (const s of strings) {
      const p = textProblem(s);
      if (p === "too_long") return { message: M.textTooLong, locale };
      if (p === "data_uri") return { message: M.dataUri, locale };
    }
  }
  return null;
}

function issueError(
  issue: z.core.$ZodIssue,
  field: FieldDesc | undefined,
  entityName: string,
): FieldError {
  const path = issue.path.map(String);
  const key = `${entityName}.${path.filter((p) => !/^\d+$/.test(p)).join(".")}`;
  const locale = field?.translatable && path.length > 1 ? path[1] : undefined;
  const withLocale = (e: FieldError): FieldError => (locale ? { ...e, locale } : e);
  if (issue.code === "custom") {
    const rule = RULES[key];
    const others = RULE_FIELDS[key];
    if (rule) return others ? { message: rule, with: others } : { message: rule };
    if (issue.message === "text_too_long_or_data_uri") return { message: M.invalid };
    if (field?.translatable) return { message: M.requiredLocale };
    return { message: M.invalid };
  }
  if (issue.code === "invalid_type") {
    if (issue.input === undefined)
      return withLocale({
        message: field?.translatable && path.length === 1 ? M.requiredLocale : M.required,
      });
    return withLocale({ message: field?.kind === "number" ? M.number : M.invalid });
  }
  if (issue.code === "too_small") {
    const min = Number(issue.minimum);
    if (issue.origin === "string")
      return withLocale({ message: min <= 1 ? M.required : M.tooShort, values: { min } });
    if (issue.origin === "array") return withLocale({ message: M.tooFewItems, values: { min } });
    return withLocale({ message: M.tooSmall, values: { min } });
  }
  if (issue.code === "too_big") {
    const max = Number(issue.maximum);
    if (issue.origin === "string") return withLocale({ message: M.tooLong, values: { max } });
    if (issue.origin === "array") return withLocale({ message: M.tooManyItems, values: { max } });
    return withLocale({ message: M.tooBig, values: { max } });
  }
  if (issue.code === "invalid_format") {
    if (issue.format === "url" || path.includes("url")) return withLocale({ message: M.url });
    if (issue.format === "email") return withLocale({ message: M.email });
    const m = field ? FORMAT_BY_KIND[field.kind] : undefined;
    return withLocale({ message: m ?? M.invalid });
  }
  if (issue.code === "invalid_value") return withLocale({ message: M.enum });
  if (issue.code === "invalid_key") return { message: M.locale };
  if (field?.kind === "number" && issue.code === "not_multiple_of") return { message: M.integer };
  return withLocale({ message: (field && FORMAT_BY_KIND[field.kind]) ?? M.invalid });
}

/** The lists of language tags a field's value holds: a language, a list of them, or an object with either. */
function languageLists(field: FieldDesc, value: unknown): string[][] {
  if (field.kind === "locale") return typeof value === "string" ? [[value]] : [];
  if (field.kind === "list" && field.item?.kind === "locale") {
    return Array.isArray(value) ? [value.map((v) => (typeof v === "string" ? v : ""))] : [];
  }
  if (field.kind === "object" && value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    return (field.fields ?? []).flatMap((f) => languageLists(f, obj[f.name]));
  }
  return [];
}

/**
 * The problem of a field's languages: one left empty, one that is not a real language, or one
 * listed twice. The schema only checks a tag's shape, so `klingon` and `xx` would pass it. A tag
 * the stored item already holds is accepted as it is: it may have come through the API, and
 * refusing it here would block every other change to the item.
 */
export function languageProblem(
  field: FieldDesc,
  value: unknown,
  stored: unknown,
): FieldError | null {
  const kept = new Set(languageLists(field, stored).flat());
  for (const tags of languageLists(field, value)) {
    const seen = new Set<string>();
    for (const tag of tags) {
      if (!tag.trim()) return { message: M.language };
      if (!kept.has(tag) && !isKnownLanguage(tag)) {
        return { message: M.unknownLanguage, values: { tag } };
      }
      if (seen.has(tag)) return { message: M.duplicateLanguage, values: { tag } };
      seen.add(tag);
    }
  }
  return null;
}

/**
 * Checks an entity document. `doc` is the whole document as it would be stored (the caller adds
 * `id` and `schemaVersion`), so the entity's cross-field rules run too. `stored` is the item as it
 * was read, when it exists.
 */
export function validateEntity(
  schema: z.ZodType,
  entityName: string,
  fields: FieldDesc[],
  doc: Record<string, unknown>,
  stored?: Record<string, unknown>,
): FormErrors {
  const errors: FormErrors = {};
  const byName = new Map(fields.map((f) => [f.name, f]));
  for (const f of fields) {
    const e = f.translatable
      ? textLimits(doc[f.name])
      : languageProblem(f, doc[f.name], stored?.[f.name]);
    if (e) errors[f.name] = e;
  }
  const r = schema.safeParse(doc);
  if (!r.success) {
    for (const issue of r.error.issues) {
      const name = String(issue.path[0] ?? "");
      if (errors[name]) continue;
      // An object field (event languages) reports the nested path on its own name.
      errors[name] = issueError(issue, byName.get(name), entityName);
    }
  }
  return errors;
}

/** Checks a custom collection item's `data` against the collection's JSON Schema. */
export function validateItemData(
  jsonSchema: Record<string, unknown>,
  fields: FieldDesc[],
  data: Record<string, unknown>,
): FormErrors {
  const errors: FormErrors = {};
  const byName = new Map(fields.map((f) => [f.name, f]));
  const r = validateCollectionItem(jsonSchema, data);
  if (r.ok) return errors;
  for (const issue of r.issues) {
    const parts = issue.path
      .split("/")
      .slice(1)
      .map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"));
    const name = parts[0] ?? "";
    if (errors[name]) continue;
    const f = byName.get(name);
    const locale = f?.translatable && parts.length > 1 ? parts[1] : undefined;
    const base: FieldError = (() => {
      switch (issue.code) {
        case "required":
          return { message: f?.translatable ? M.requiredLocale : M.required };
        case "translatable":
          return { message: M.requiredLocale };
        case "min_length":
          return { message: M.tooShort, values: { min: f?.minLength ?? 1 } };
        case "max_length":
          return { message: M.tooLong, values: { max: f?.maxLength ?? 0 } };
        case "minimum":
          return { message: M.tooSmall, values: { min: f?.min ?? 0 } };
        case "maximum":
          return { message: M.tooBig, values: { max: f?.max ?? 0 } };
        case "min_items":
          return { message: M.tooFewItems, values: { min: f?.minItems ?? 1 } };
        case "max_items":
          return { message: M.tooManyItems, values: { max: f?.maxItems ?? 1 } };
        case "enum":
          return { message: M.enum };
        case "format":
          return {
            message: (f && FORMAT_BY_KIND[f.kind]) ?? (f?.kind === "text" ? M.url : M.invalid),
          };
        case "ref":
          return { message: M.reference };
        case "too_long":
          return { message: M.textTooLong };
        case "data_uri":
          return { message: M.dataUri };
        case "additional_property":
          return { message: M.unknownField };
        case "type":
          return { message: f?.kind === "number" ? (f.integer ? M.integer : M.number) : M.invalid };
        default:
          return { message: M.invalid };
      }
    })();
    errors[name] = locale ? { ...base, locale } : base;
  }
  return errors;
}
