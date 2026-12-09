/**
 * Turns a schema into the list of fields a generated form renders. Two sources:
 *
 * - an entity's zod schema, through its field metadata (`fieldMeta`: kind, label, help, options,
 *   translatable, min, max, ref), and the zod checks for limits;
 * - a custom collection's JSON Schema (the subset `validateCollectionSchema` accepts), whose
 *   `title` and `description` are the organizer's own text.
 *
 * Widgets only see `FieldDesc`, so both sources share them.
 */
import {
  collectionPropertyOrder,
  CREDITS_KEYWORD,
  defOf,
  fieldMeta,
  isTranslatable,
  REF_KEYWORD,
  TEXT_MAX_BYTES,
  TRANSLATABLE_KEYWORD,
  unwrapSchema,
  type EnumOption,
  type FieldKind,
  type ImageSize,
  type MessageDescriptor,
} from "@openodeon/schema";
import type { z } from "zod";

/** A label: a catalog message, or the organizer's own text for custom collections. */
export type Label = MessageDescriptor | { text: string };

export interface FieldOption {
  value: string;
  label: Label;
}

export interface FieldDesc {
  name: string;
  kind: FieldKind;
  label: Label;
  help?: Label;
  translatable: boolean;
  required: boolean;
  /** `relation` holding an ordered list of ids, `tags`, or a list of plain values. */
  multiple: boolean;
  /** `relation` and `media` targets: `participant`, `place`, `category`, `edition`, `collection`, `session`, `media`, `collection:<key>`. */
  ref?: string;
  options?: FieldOption[];
  /** `enum`: what the empty choice of an optional field says, when not "None". */
  emptyLabel?: Label;
  min?: number;
  max?: number;
  minLength?: number;
  maxLength?: number;
  integer?: boolean;
  /** Translatable strings: the byte limit of each value. */
  maxBytes?: number;
  minItems?: number;
  maxItems?: number;
  /** `object`: nested fields. */
  fields?: FieldDesc[];
  /** `list`: the item's kind (custom collections: a list of strings, numbers, ...). */
  item?: FieldDesc;
  /** `media`: the size of image to recommend beside the field. */
  image?: ImageSize;
  /** `media`: the content types the field takes, when not every type of the library. */
  accept?: string[];
  /** `query`: the sources the field accepts; its schema refuses any other. */
  sources?: string[];
  /** `link`: the kinds of link the field accepts, when not every kind; its schema refuses any other. */
  linkKinds?: string[];
  /** `link`: the link takes no label of its own (a promo's: the image is what a person taps). */
  noLinkLabel?: boolean;
  /** Set by the server: shown, never edited (a media item's file, type and size). */
  readOnly?: boolean;
  /**
   * A widget other than the kind's, by its name in `WIDGETS` (`paragraph` for a long plain
   * text, which the schema describes as text).
   */
  widget?: string;
}

const optionsOf = (o: readonly EnumOption[] | undefined): FieldOption[] | undefined =>
  o?.map((x) => ({ value: x.value, label: x.label }));

/** The value schema of a translatable record (`{ locale: value }` -> value). */
function valueSchema(schema: z.ZodType): z.ZodType {
  const { inner } = unwrapSchema(schema);
  const d = defOf(inner);
  return d.type === "record" ? (d.valueType as z.ZodType) : inner;
}

/**
 * Text fields that hold a sentence or two, which the schema describes like any one-line text:
 * they get the wrapping field (`paragraph` in `WIDGETS`).
 */
const PARAGRAPHS = new Set(["seoDescription"]);

/** A field of a zod object, or null when it has no field metadata (internal fields). */
export function describeZodField(name: string, schema: z.ZodType): FieldDesc | null {
  const meta = fieldMeta(schema);
  if (!meta) return null;
  const translatable = isTranslatable(schema);
  const { inner, optional } = unwrapSchema(schema);
  const value = translatable ? valueSchema(schema) : inner;
  const leaf = unwrapSchema(value).inner as any;
  const vd = defOf(leaf);
  const desc: FieldDesc = {
    name,
    kind: meta.kind,
    label: meta.label,
    ...(meta.help ? { help: meta.help } : {}),
    translatable,
    required: !optional,
    multiple: vd.type === "array",
    ...(meta.ref ? { ref: meta.ref } : {}),
    ...(meta.options ? { options: optionsOf(meta.options) } : {}),
  };
  if (PARAGRAPHS.has(name) && meta.kind === "text") desc.widget = "paragraph";
  if (meta.readOnly) desc.readOnly = true;
  if (meta.image) desc.image = meta.image;
  if (meta.accept) desc.accept = [...meta.accept];
  if (meta.sources) desc.sources = [...meta.sources];
  if (meta.linkKinds) desc.linkKinds = [...meta.linkKinds];
  // A link whose schema refuses a label: found by trying one, as no metadata says it.
  if (meta.kind === "link") {
    const sample = { kind: "url", url: "https://example.org" };
    const label = translatable ? "label" : { en: "label" };
    if (value.safeParse(sample).success && !value.safeParse({ ...sample, label }).success)
      desc.noLinkLabel = true;
  }
  if (meta.kind === "list" && meta.itemKind) {
    desc.item = {
      ...desc,
      name: `${name}[]`,
      kind: meta.itemKind,
      multiple: false,
      required: true,
    };
  }
  // A list of objects (a link list, cards): the item's own fields, for the object list widget.
  if (meta.kind === "list" && meta.itemKind === "object" && desc.item) {
    const element = vd.type === "array" ? unwrapSchema(leaf.element as z.ZodType).inner : null;
    if (element && defOf(element).type === "object") {
      const shape = (element as unknown as z.ZodObject).shape as Record<string, z.ZodType>;
      desc.item.fields = Object.entries(shape)
        .map(([k, s]) => describeZodField(k, s))
        .filter((f): f is FieldDesc => f !== null);
    }
  }
  if (meta.kind === "media") desc.ref = "media";
  if (meta.kind === "tags") desc.multiple = true;
  // zod's own bounds: `.minValue` and `.maxValue` of numbers, `.minLength` and `.maxLength` of strings.
  const bounded = (n: unknown): n is number => typeof n === "number" && Math.abs(n) < 2 ** 52;
  const min =
    meta.min ?? (vd.type === "number" && bounded(leaf.minValue) ? leaf.minValue : undefined);
  const max =
    meta.max ?? (vd.type === "number" && bounded(leaf.maxValue) ? leaf.maxValue : undefined);
  if (min !== undefined) desc.min = min;
  if (max !== undefined) desc.max = max;
  if (vd.type === "number" && leaf.isInt) desc.integer = true;
  if (vd.type === "string") {
    if (bounded(leaf.minLength) && leaf.minLength > 0) desc.minLength = leaf.minLength;
    if (bounded(leaf.maxLength)) desc.maxLength = leaf.maxLength;
  }
  if (translatable && (meta.kind === "text" || meta.kind === "markdown" || meta.kind === "slug")) {
    desc.maxBytes = TEXT_MAX_BYTES;
  }
  if (meta.kind === "object" && defOf(inner).type === "object") {
    const shape = (inner as unknown as z.ZodObject).shape as Record<string, z.ZodType>;
    desc.fields = Object.entries(shape)
      .map(([k, s]) => describeZodField(k, s))
      .filter((f): f is FieldDesc => f !== null);
  }
  return desc;
}

/** Every described field of an entity, in schema order. */
export function describeEntity(schema: z.ZodObject): FieldDesc[] {
  return Object.entries(schema.shape as Record<string, z.ZodType>)
    .map(([k, s]) => describeZodField(k, s))
    .filter((f): f is FieldDesc => f !== null);
}

// Custom collections

type Json = Record<string, unknown>;

/**
 * The size recommended for a custom collection's media: its image is cropped to 4:3 on the item's
 * page and to 16:9 in a grid.
 */
const COLLECTION_IMAGE: ImageSize = { width: 1600, height: 1200 };

/** The fields of a custom collection item, from the collection's JSON Schema (root object). */
export function describeJsonSchema(schema: Json): FieldDesc[] {
  const props = (schema.properties ?? {}) as Record<string, Json>;
  const required = new Set((schema.required ?? []) as string[]);
  // In `x-odeon-order`, else by name: the stored jsonb does not keep key order.
  return collectionPropertyOrder(schema).map((name) =>
    describeJsonNode(name, props[name]!, required.has(name)),
  );
}

function describeJsonNode(name: string, node: Json, required: boolean): FieldDesc {
  const label: Label = { text: typeof node.title === "string" && node.title ? node.title : name };
  const help: Label | undefined =
    typeof node.description === "string" && node.description
      ? { text: node.description }
      : undefined;
  const base = {
    name,
    label,
    ...(help ? { help } : {}),
    required,
    translatable: false,
    multiple: false,
  };
  switch (node.type) {
    case "string": {
      if (node[TRANSLATABLE_KEYWORD] === true) {
        return {
          ...base,
          kind:
            (node.maxLength as number | undefined) && (node.maxLength as number) <= 200
              ? "text"
              : "markdown",
          translatable: true,
          maxBytes: TEXT_MAX_BYTES,
          ...lengths(node),
        };
      }
      if (typeof node[REF_KEYWORD] === "string") {
        const ref = node[REF_KEYWORD] as string;
        return ref === "media"
          ? { ...base, kind: "media", ref, image: COLLECTION_IMAGE }
          : { ...base, kind: "relation", ref };
      }
      if (Array.isArray(node.enum)) {
        return {
          ...base,
          kind: "enum",
          options: (node.enum as string[]).map((v) => ({ value: v, label: { text: v } })),
        };
      }
      if (node.format === "date") return { ...base, kind: "date" };
      if (node.format === "date-time") return { ...base, kind: "datetime" };
      return { ...base, kind: "text", ...lengths(node) };
    }
    case "integer":
    case "number":
      return {
        ...base,
        kind: "number",
        integer: node.type === "integer",
        ...(typeof node.minimum === "number" ? { min: node.minimum } : {}),
        ...(typeof node.maximum === "number" ? { max: node.maximum } : {}),
      };
    case "boolean":
      return { ...base, kind: "boolean" };
    case "array": {
      const items = (node.items ?? {}) as Json;
      // Credits: roles, each with the names credited for it; a list per locale when translatable.
      if (node[CREDITS_KEYWORD] === true) {
        return {
          ...base,
          kind: "json",
          widget: "credits",
          translatable: node[TRANSLATABLE_KEYWORD] === true,
          ...(typeof node.minItems === "number" ? { minItems: node.minItems } : {}),
          ...(typeof node.maxItems === "number" ? { maxItems: node.maxItems } : {}),
        };
      }
      // A choice of several values: the chosen ones of the enum, in the order chosen.
      if (items.type === "string" && Array.isArray(items.enum)) {
        return {
          ...base,
          kind: "list",
          widget: "choices",
          multiple: true,
          options: (items.enum as string[]).map((v) => ({ value: v, label: { text: v } })),
          ...(typeof node.minItems === "number" ? { minItems: node.minItems } : {}),
          ...(typeof node.maxItems === "number" ? { maxItems: node.maxItems } : {}),
        };
      }
      if (items.type === "string" && typeof items[REF_KEYWORD] === "string") {
        return { ...base, kind: "relation", multiple: true, ref: items[REF_KEYWORD] as string };
      }
      if (items.type === "string" || items.type === "number" || items.type === "integer") {
        return {
          ...base,
          kind: "list",
          multiple: true,
          item: describeJsonNode(`${name}[]`, items, true),
          ...(typeof node.minItems === "number" ? { minItems: node.minItems } : {}),
          ...(typeof node.maxItems === "number" ? { maxItems: node.maxItems } : {}),
        };
      }
      return { ...base, kind: "json" };
    }
    default:
      return { ...base, kind: "json" };
  }
}

function lengths(node: Json) {
  return {
    ...(typeof node.minLength === "number" ? { minLength: node.minLength } : {}),
    ...(typeof node.maxLength === "number" ? { maxLength: node.maxLength } : {}),
  };
}
