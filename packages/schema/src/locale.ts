/**
 * Content locales.
 *
 * An event sets a default locale and a list of enabled locales as BCP 47 tags. Any well-formed
 * tag is allowed (`fr`, `pt-BR`, `zh-Hant`, `x-klingon`). Values marked translatable hold
 * `{ [locale]: value }`; every other value holds one. An entity's translatable values are top-level
 * fields; block props and the site document hold them at any depth.
 *
 * The fallback chain (`fr-CA` → `fr` → the event's default locale) is implemented in the Rust
 * core, not here, so the server, website and apps resolve it the same way.
 */
import { z } from "zod";
import {
  defOf,
  field,
  fieldMeta,
  fieldRegistry,
  named,
  translatableRegistry,
  typeNameRegistry,
  unwrapSchema,
} from "./fields.ts";
import { msg } from "./i18n.ts";

/** Well-formed BCP 47 tag: subtags of 1 to 8 letters or digits, the first one letters only. */
export const localeTag = z.string().regex(/^[A-Za-z]{1,8}(-[A-Za-z0-9]{1,8})*$/);
export type LocaleTag = z.infer<typeof localeTag>;

export const eventLocalesSchema = named(
  "EventLocales",
  z
    .object({
      defaultLocale: field(localeTag, {
        kind: "locale",
        label: msg("field.eventLocales.defaultLocale.label", "Default language"),
      }),
      enabledLocales: field(z.array(localeTag).min(1), {
        kind: "list",
        itemKind: "locale",
        label: msg("field.eventLocales.enabledLocales.label", "Published languages"),
      }),
    })
    .refine((l) => l.enabledLocales.includes(l.defaultLocale), { path: ["defaultLocale"] }),
);
export type EventLocales = z.infer<typeof eventLocalesSchema>;

/** Largest translatable string value, in UTF-8 bytes (64 KB). The one place this limit is set. */
export const TEXT_MAX_BYTES = 65_536;

/** A `data:` URI: `data:[<media type>][;<parameters>],`. Content must link to media, not embed it. */
const DATA_URI = /\bdata:(?:[a-z]+\/[a-z0-9.+-]+)?(?:;[^,\s]*)?,/i;

const utf8 = new TextEncoder();

/**
 * Why a translatable string value is refused, or `null` when it is fine: over `TEXT_MAX_BYTES`
 * (`too_long`) or holding a `data:` URI (`data_uri`). Applies to every string inside a translatable
 * value, list items included, and to `x-odeon-translatable` properties of custom collections.
 */
export function textProblem(text: string): "too_long" | "data_uri" | null {
  // A UTF-16 code unit is at most 3 UTF-8 bytes; skip the encode for short strings.
  if (text.length * 3 > TEXT_MAX_BYTES && utf8.encode(text).length > TEXT_MAX_BYTES) {
    return "too_long";
  }
  return DATA_URI.test(text) ? "data_uri" : null;
}

function stringsOk(value: unknown): boolean {
  if (typeof value === "string") return textProblem(value) === null;
  if (Array.isArray(value)) return value.every(stringsOk);
  if (value && typeof value === "object") return Object.values(value).every(stringsOk);
  return true;
}

/**
 * A translatable value: `{ [locale]: value }`. Wrap it in `field()` to give it a label; the field
 * metadata then has `translatable: true`. A required translatable field needs at least one entry.
 * Every string in it, at any depth, passes `textProblem`.
 */
export function translatable<T extends z.ZodType>(value: T): z.ZodRecord<typeof localeTag, T> {
  const schema = z
    .record(localeTag, value)
    .refine((v) => Object.keys(v).length > 0)
    .refine(stringsOk, { message: "text_too_long_or_data_uri" });
  translatableRegistry.add(schema, { translatable: true });
  return schema;
}

export type Translated<T = string> = Record<LocaleTag, T>;

type TranslatedValue<X> = NonNullable<X> extends Record<string, infer V> ? V : never;

/** `T` with the translatable fields `K` flattened to one locale, keeping which ones are optional. */
export type Flattened<T, K extends keyof T> = Omit<T, K> & {
  [P in K as undefined extends T[P] ? never : P]: TranslatedValue<T[P]>;
} & { [P in K as undefined extends T[P] ? P : never]?: TranslatedValue<T[P]> };

/** A copy of `schema` holding `checks` (refinements, length bounds) of the schema it replaces. */
function withChecks<T extends z.ZodType>(schema: T, checks: unknown[] | undefined): T {
  return checks?.length ? (schema.check(...(checks as never[])) as T) : schema;
}

const flatCache = new WeakMap<z.ZodType, z.ZodType>();

/**
 * The per-locale (flattened) form of any schema: every translatable value inside it, at any depth
 * (a field, a key of a list item, a link's label), becomes its value schema. A schema that holds
 * no translatable value is returned as it is. A rebuilt object or list keeps its type name (or takes its `flat` name), its
 * field metadata (without `translatable`) and its checks, so a refinement that is carried over must
 * not read a translatable value.
 */
export function flattenSchema(schema: z.ZodType): z.ZodType {
  const cached = flatCache.get(schema);
  if (cached) return cached;
  const d = defOf(schema);
  let out = schema;
  switch (d.type) {
    case "optional":
    case "nullable": {
      const inner = flattenSchema(d.innerType);
      if (inner !== d.innerType) out = d.type === "optional" ? inner.optional() : inner.nullable();
      break;
    }
    case "record":
      if (translatableRegistry.has(schema)) {
        out = (d.valueType as z.ZodType).clone();
        // A named value (a promo's link) keeps its name.
        const name = typeNameRegistry.get(d.valueType as z.ZodType);
        if (name) typeNameRegistry.add(out, name);
      }
      break;
    case "array": {
      const element = flattenSchema(d.element);
      if (element !== d.element) out = withChecks(z.array(element), d.checks);
      break;
    }
    case "object": {
      const shape: Record<string, z.ZodType> = {};
      let changed = false;
      for (const [key, value] of Object.entries(d.shape as Record<string, z.ZodType>)) {
        shape[key] = flattenSchema(value);
        if (shape[key] !== value) changed = true;
      }
      if (changed) out = withChecks(z.object(shape), d.checks);
      break;
    }
  }
  if (out !== schema) {
    const name = typeNameRegistry.get(schema);
    if (name) typeNameRegistry.add(out, { name: name.flat ?? name.name });
    const meta = fieldMeta(schema);
    if (meta) {
      const { translatable: _translatable, ...rest } = meta;
      fieldRegistry.add(out, rest);
    }
  }
  flatCache.set(schema, out);
  return out;
}

/**
 * Where the translatable values of a schema are, as paths: `heading`, `link.label`,
 * `items.*.caption`. Parts are object keys, and `*` stands for every item of a list. The Rust
 * core's flatten takes these paths.
 */
export function translatablePaths(schema: z.ZodType, prefix = ""): string[] {
  const { inner } = unwrapSchema(schema);
  if (translatableRegistry.has(inner)) return [prefix];
  const d = defOf(inner);
  if (d.type === "array") return translatablePaths(d.element, `${prefix}.*`);
  if (d.type !== "object") return [];
  return Object.entries(d.shape as Record<string, z.ZodType>).flatMap(([key, value]) =>
    translatablePaths(value, prefix ? `${prefix}.${key}` : key),
  );
}

/**
 * Derive the per-locale (flattened) shape of an object schema: every translatable value becomes
 * its value schema, so `title: { en, fr }` becomes `title: string`. Feeds and snapshots are served
 * in this shape. `overrides` replaces fields whose item shape differs from the flattened stored
 * one, and adds fields only items have (a media item's `url`). `omit` leaves fields out (a page's
 * `blocks`). The root's own refinements are not carried over.
 */
export function flattenedSchema(
  schema: z.ZodObject,
  name: string,
  overrides: Record<string, z.ZodType> = {},
  omit: readonly string[] = [],
): z.ZodObject {
  const shape: Record<string, z.ZodType> = {};
  for (const [key, value] of Object.entries(schema.shape as Record<string, z.ZodType>)) {
    if (omit.includes(key)) continue;
    shape[key] = overrides[key] ?? flattenSchema(value);
  }
  for (const [key, value] of Object.entries(overrides)) shape[key] ??= value;
  return named(name, z.object(shape));
}
