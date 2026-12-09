/**
 * What every renderer shows of a custom collection item: a card's title, subtitle,
 * image, text and link, read from the properties that carry an `x-odeon-role`, and the item's
 * other values as labelled, typed fields. The Rust core ports this function for the apps
 * (`crates/core/src/collection.rs`, `present_collection_item`), against
 * `packages/schema/vectors/collections.json`.
 *
 * Rules:
 *
 * - `title`: the string of the property whose role is `title`, when not empty. Else the item's
 *   `name`, else its `title`, when a string (and that property carries no role); else `""`.
 * - `subtitle`, `imageId`, `text`, `link`: the non-empty string of the property with that role
 *   (`image` gives the media id). Absent otherwise.
 * - `fields`: every other property of the root object the item has a value for, in
 *   `collectionPropertyOrder`. A property with a role, and the property the title fell back to,
 *   are left out. A field's `label` is the property's `title` annotation, else its name: one
 *   language, the schema's.
 * - A field's value is typed by its schema node: `ref` (`x-odeon-ref`), `enum`, `date`,
 *   `dateTime`, `url` (by `format`), else `text` for a string; `integer`, `number`, `boolean`; an
 *   array of those is a `list` of them (a multi-value choice is a `list` of `enum`). A credits
 *   array (`x-odeon-credits`) is `credits`: each item with a non-empty `role` and at least one
 *   non-empty name, its names kept in order without the empty ones. An empty string, an empty
 *   list, credits with no such item, a value of another type than its node's, an object and any
 *   other array of objects or arrays are left out. A nested object has no label of its own a card
 *   could use. An `enum` gives the stored value because the schema has no labels for enum values.
 *
 * An activity's fields (`presentActivityFields`) follow the rules of `fields`, over every property
 * of its type's schema: the activity has its own title, picture and text, so no property is taken
 * for them and none is left out for a role.
 *
 * Items are as feeds serve them: translatable values are already plain strings. The schema is
 * read leniently: one outside the subset presents what it can, and no schema at all gives the
 * title fallback and no fields.
 */
import {
  collectionPropertyOrder,
  CREDITS_KEYWORD,
  REF_KEYWORD,
  ROLE_KEYWORD,
  type Credit,
} from "./collections.ts";

/** A single value of a field, typed for local formatting. */
export type CollectionScalarValue =
  | { kind: "text"; value: string }
  | { kind: "integer"; value: number }
  | { kind: "number"; value: number }
  | { kind: "boolean"; value: boolean }
  /** `YYYY-MM-DD`. */
  | { kind: "date"; value: string }
  /** A UTC instant ending in `Z`. */
  | { kind: "dateTime"; value: string }
  /** An http(s) URL. */
  | { kind: "url"; value: string }
  /** One of the property's `enum` values, as stored (not a label). */
  | { kind: "enum"; value: string }
  /**
   * The uuid of a `participant`, `place`, `session`, `activity`, `media` item or
   * `collection:<key>` item.
   */
  | { kind: "ref"; target: string; id: string };

/**
 * A field's value: a scalar, a list of scalars (an array property), or credits (an
 * `x-odeon-credits` property), each `{ role, names }`.
 */
export type CollectionFieldValue =
  | CollectionScalarValue
  | { kind: "list"; items: CollectionScalarValue[] }
  | { kind: "credits"; credits: Credit[] };

export interface CollectionField {
  /** The property's name. */
  name: string;
  /** The property's `title` annotation, else its name. */
  label: string;
  value: CollectionFieldValue;
}

export interface CollectionItemPresentation {
  /** Always present; `""` when the item has nothing to be named by. */
  title: string;
  subtitle?: string;
  /** A media id: the `image` role's value. */
  imageId?: string;
  /** Plain text, shown as paragraphs (split on blank lines), not markdown. */
  text?: string;
  /** An http(s) URL. */
  link?: string;
  fields: CollectionField[];
}

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const nonEmpty = (v: unknown): string | undefined =>
  typeof v === "string" && v !== "" ? v : undefined;

function scalar(node: Json, value: unknown): CollectionScalarValue | undefined {
  switch (node.type) {
    case "string": {
      const s = nonEmpty(value);
      if (s === undefined) return undefined;
      if (typeof node[REF_KEYWORD] === "string") {
        return { kind: "ref", target: node[REF_KEYWORD], id: s };
      }
      if (Array.isArray(node.enum)) return { kind: "enum", value: s };
      if (node.format === "date") return { kind: "date", value: s };
      if (node.format === "date-time") return { kind: "dateTime", value: s };
      if (node.format === "uri") return { kind: "url", value: s };
      return { kind: "text", value: s };
    }
    case "integer":
      return Number.isInteger(value) ? { kind: "integer", value: value as number } : undefined;
    case "number":
      return typeof value === "number" && Number.isFinite(value)
        ? { kind: "number", value }
        : undefined;
    case "boolean":
      return typeof value === "boolean" ? { kind: "boolean", value } : undefined;
    default:
      return undefined;
  }
}

function credits(value: unknown): CollectionFieldValue | undefined {
  if (!Array.isArray(value)) return undefined;
  const out = value.flatMap((c): Credit[] => {
    if (!isObject(c)) return [];
    const role = nonEmpty(c.role);
    const names = Array.isArray(c.names) ? c.names.flatMap((n) => nonEmpty(n) ?? []) : [];
    return role === undefined || !names.length ? [] : [{ role, names }];
  });
  return out.length ? { kind: "credits", credits: out } : undefined;
}

function fieldValue(node: Json, value: unknown): CollectionFieldValue | undefined {
  if (node.type !== "array") return scalar(node, value);
  if (node[CREDITS_KEYWORD] === true) return credits(value);
  if (!isObject(node.items) || !Array.isArray(value)) return undefined;
  const items = node.items;
  const list = value.flatMap((v) => scalar(items, v) ?? []);
  return list.length ? { kind: "list", items: list } : undefined;
}

/** The typed fields of `data` in `collectionPropertyOrder`, without those `skip` names. */
function presentFields(
  jsonSchema: unknown,
  data: Json,
  skip: (name: string) => boolean,
): CollectionField[] {
  const props =
    isObject(jsonSchema) && isObject(jsonSchema.properties) ? jsonSchema.properties : {};
  const fields: CollectionField[] = [];
  for (const name of collectionPropertyOrder(jsonSchema)) {
    if (skip(name)) continue;
    const node: Json = isObject(props[name]) ? props[name] : {};
    const value = fieldValue(node, data[name]);
    if (value === undefined) continue;
    const label = nonEmpty(node.title) ?? name;
    fields.push({ name, label, value });
  }
  return fields;
}

/**
 * What renderers show of an activity's `data`, as its feed serves it (flattened to one locale),
 * against its type's `jsonSchema`: every property with a value, in `collectionPropertyOrder`,
 * typed as `presentCollectionItem` types `fields`. No type, or a type without a schema, gives none.
 */
export function presentActivityFields(jsonSchema: unknown, data: unknown): CollectionField[] {
  return presentFields(jsonSchema, isObject(data) ? data : {}, () => false);
}

/** What renderers show of a custom item (`{ data }`, as its feed serves it); see the module docs. */
export function presentCollectionItem(
  jsonSchema: unknown,
  item: { data?: unknown },
): CollectionItemPresentation {
  const data = isObject(item.data) ? item.data : {};
  const props =
    isObject(jsonSchema) && isObject(jsonSchema.properties) ? jsonSchema.properties : {};
  const node = (name: string): Json => (isObject(props[name]) ? props[name] : {});
  const order = collectionPropertyOrder(jsonSchema);
  const roleOf = (name: string): unknown => node(name)[ROLE_KEYWORD];
  const byRole = (role: string): string | undefined => {
    const name = order.find((n) => roleOf(n) === role);
    return name === undefined ? undefined : nonEmpty(data[name]);
  };

  let title = byRole("title");
  let fallback: string | undefined;
  if (title === undefined) {
    fallback = ["name", "title"].find(
      (n) => typeof data[n] === "string" && roleOf(n) === undefined,
    );
    title = fallback === undefined ? "" : (data[fallback] as string);
  }
  const subtitle = byRole("subtitle");
  const imageId = byRole("image");
  const text = byRole("text");
  const link = byRole("link");

  const fields = presentFields(
    jsonSchema,
    data,
    (name) => name === fallback || roleOf(name) !== undefined,
  );

  return {
    title,
    ...(subtitle === undefined ? {} : { subtitle }),
    ...(imageId === undefined ? {} : { imageId }),
    ...(text === undefined ? {} : { text }),
    ...(link === undefined ? {} : { link }),
    fields,
  };
}
