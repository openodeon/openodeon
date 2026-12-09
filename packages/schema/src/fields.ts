/**
 * Field metadata and naming registries.
 *
 * Every user-editable zod field is declared through `field(schema, meta)`. The metadata lives in
 * `fieldRegistry` (a zod 4 registry) and is read with `fieldMeta(schema)`. Admin forms, JSON
 * Schema and codegen read it from there. Labels and help are message descriptors (see `i18n.ts`),
 * never bare strings.
 *
 * Shared object and enum types that need a stable name in Swift, Kotlin and Rust are tagged with
 * `named(name, schema)`.
 */
import { z } from "zod";
import type { MessageDescriptor } from "./i18n.ts";

/**
 * What a field holds, for admin forms and generated docs:
 *
 * - `text`: one line of plain text. `markdown`: CommonMark text.
 * - `id`: an opaque id the admin doesn't edit. `slug`: lowercase letters, digits and dashes.
 * - `date`: calendar date `YYYY-MM-DD`. `datetime`: UTC instant. `time`: local time `HH:MM`.
 * - `timezone`: IANA time zone. `locale`: BCP 47 tag.
 * - `number`: integer or decimal (`min` and `max` bound it). `boolean`: yes or no.
 * - `enum`: one of `options`. `color`: `#RRGGBB`.
 * - `query`: a `DataQuery` (`sources` names the sources it accepts). `object`: nested fields.
 * - `list`: a list of plain values, or with `itemKind: "object"` a list of objects whose fields
 *   have their own metadata.
 * - `link`: a `LinkTarget`. `blocks`: a list of stored blocks (a page's content).
 * - `formFields`: the field definitions of a form.
 * - `media`: id of a `Media` item. `tags`: list of `Tag` ids.
 * - `relation`: id (or ordered list of ids) of another entity, named by `ref`.
 * - `links`: translatable list of typed links. `details`: translatable list of label and value pairs.
 * - `json`: free JSON (a custom collection's or an activity type's JSON Schema, or the data of an
 *   item or an activity).
 * - `geometry`: a map feature's GeoJSON `Point`, `LineString` or `Polygon`, drawn on a
 *   map rather than typed in.
 */
export const FIELD_KINDS = [
  "text",
  "markdown",
  "id",
  "slug",
  "date",
  "datetime",
  "time",
  "timezone",
  "locale",
  "number",
  "boolean",
  "enum",
  "color",
  "query",
  "object",
  "list",
  "media",
  "tags",
  "relation",
  "links",
  "details",
  "json",
  "link",
  "blocks",
  "formFields",
  "geometry",
] as const;
export type FieldKind = (typeof FIELD_KINDS)[number];

/** Entities a `relation` field can point at, by entity type. */
export const RELATION_TARGETS = [
  "edition",
  "participant",
  "place",
  "partner",
  "promo",
  "category",
  "session",
  "activity",
  "activityType",
  "collection",
  "map",
  "ticketType",
  "priceList",
  "paymentAccount",
  "allocation",
] as const;
export type RelationTarget = (typeof RELATION_TARGETS)[number];

export interface EnumOption {
  value: string;
  label: MessageDescriptor;
}

/**
 * The image a `media` field is best given, in pixels: what covers the largest box the field is
 * drawn in, on a dense screen. With a `height` the image is cropped towards that shape; without
 * one it keeps its own proportions and only the width counts.
 */
export interface ImageSize {
  width: number;
  height?: number;
}

export interface FieldMeta {
  kind: FieldKind;
  label: MessageDescriptor;
  help?: MessageDescriptor;
  /** The field holds `{ [locale]: value }`. Set by `field()` when the schema is `translatable(...)`. */
  translatable?: boolean;
  /** Labels for enum options, in enum order. */
  options?: readonly EnumOption[];
  min?: number;
  max?: number;
  /** For `relation`: the entity the id points at. */
  ref?: RelationTarget;
  /** For `media`: the size to recommend where the field is edited. */
  image?: ImageSize;
  /** For `media`: the content types the field takes, when not every type of the library. */
  accept?: readonly string[];
  /** For `list`: the kind of each item (`locale` for a list of language tags). */
  itemKind?: FieldKind;
  /** For `query`: the sources the field accepts. Its schema refuses any other. */
  sources?: readonly string[];
  /**
   * For `link`: the kinds of link the field accepts, when not every one of `LINK_TARGET_KINDS`.
   * Its schema (`linkTargetOf`) refuses any other.
   */
  linkKinds?: readonly string[];
  /** Set by the server: clients show it and never write it (a media item's file, type and size). */
  readOnly?: boolean;
  /**
   * The field names the item, so a list's text search (`q`) matches it: names, titles,
   * slugs, short identifying text. On a `relation`, the search also matches items whose target's
   * searchable fields match (a lineup entry by its participant's name). On `json` (a custom
   * collection item's `data`, an activity's), its top-level strings and translatable strings. On a
   * `list` of objects, the `relation` fields of its items (a session by its participants).
   *
   * Long bodies (bios, descriptions, article bodies, answers) are left unmarked. A search for an
   * artist would return every article and session that mentions them, in no ranked order, and
   * bodies are most of the text, so the terms table would be several times larger.
   */
  searchable?: boolean;
}

export const fieldRegistry = z.registry<FieldMeta>();

/**
 * Name registry used by codegen for shared types (`Session`, `DataQuery`, ...). `flat` is the name
 * of the type's flattened form when it differs (see `named`).
 */
export const typeNameRegistry = z.registry<{ name: string; flat?: string }>();

/** Schemas created by `translatable()`. */
export const translatableRegistry = z.registry<{ translatable: true }>();

/** Internal def of a zod schema (zod 4 `_zod.def`). Only the subset of zod the schema uses is supported. */
export function defOf(schema: z.ZodType): any {
  return (schema as any)._zod.def;
}

/** Strip optional and nullable wrappers. */
export function unwrapSchema(schema: z.ZodType): { inner: z.ZodType; optional: boolean } {
  let s = schema;
  let optional = false;
  for (;;) {
    const d = defOf(s);
    if (d.type === "optional" || d.type === "nullable") {
      optional = true;
      s = d.innerType;
    } else {
      return { inner: s, optional };
    }
  }
}

/** Whether a schema (possibly optional) was made with `translatable()`. */
export function isTranslatable(schema: z.ZodType): boolean {
  if (fieldRegistry.get(schema)?.translatable) return true;
  return translatableRegistry.has(unwrapSchema(schema).inner);
}

/**
 * Attach field metadata to a schema. The schema is cloned first, so a shared schema can be used by
 * several fields with different labels. `translatable` is set from the schema, not by the caller.
 */
export function field<T extends z.ZodType>(schema: T, meta: Omit<FieldMeta, "translatable">): T {
  const copy = schema.clone() as T;
  const name = typeNameRegistry.get(schema);
  if (name) typeNameRegistry.add(copy, name);
  if (translatableRegistry.has(schema)) translatableRegistry.add(copy, { translatable: true });
  fieldRegistry.add(copy, isTranslatable(schema) ? { ...meta, translatable: true } : meta);
  return copy;
}

/** Field metadata of a schema, if declared through `field()`. */
export function fieldMeta(schema: z.ZodType): FieldMeta | undefined {
  return fieldRegistry.get(schema);
}

/**
 * Give a schema a stable cross-language type name. Returns the same schema instance. A type that
 * holds translatable values has a flattened form (`flattenSchema`), which keeps the name unless
 * `flat` gives it its own: needed when generated code holds both forms, as for a form's fields.
 */
export function named<T extends z.ZodType>(name: string, schema: T, flat?: string): T {
  typeNameRegistry.add(schema, flat ? { name, flat } : { name });
  return schema;
}

export function typeName(schema: z.ZodType): string | undefined {
  return typeNameRegistry.get(schema)?.name;
}
