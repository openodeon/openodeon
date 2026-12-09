/**
 * Custom collections: an event defines a `Collection` typed by a JSON Schema, and its
 * `CollectionItem`s hold `data` valid against that schema. Items are served as generic JSON in the
 * feed `collection:<key>`, flattened to one locale. An activity type's fields (`ActivityType`,
 * `activities.ts`) are a schema of the same subset, and an activity's `data` is checked the same way.
 *
 * Supported JSON Schema (draft 2020-12) subset. Every schema node has a `type` and may have `title`
 * and `description`; the root may also have `$schema` (the 2020-12 URI) and must be an object.
 *
 * | `type` | Keywords |
 * |---|---|
 * | `string` | `minLength`, `maxLength`, `format` (`date`, `date-time`, `uri`), `enum` (strings), `x-odeon-translatable`, `x-odeon-ref`, `x-odeon-role` |
 * | `integer`, `number` | `minimum`, `maximum` |
 * | `boolean` | |
 * | `object` | `properties`, `required`, `additionalProperties: false`, `x-odeon-order` |
 * | `array` | `items` (required), `minItems`, `maxItems`, `uniqueItems`, `x-odeon-credits`, `x-odeon-translatable` (credits only) |
 *
 * Anything else (`$ref`, `allOf`, `anyOf`, `oneOf`, `not`, `if`, `pattern`, `default`, a `type`
 * list, ...) is refused, so every platform reads the same small language. The subset can grow
 * additively.
 *
 * Two kinds of field are spelled with these keywords:
 * - A multi-value choice: an array whose `items` is a string with an `enum`, usually with
 *   `uniqueItems: true` (`{ type: "array", items: { type: "string", enum: [...] }, uniqueItems: true }`).
 *   Its value is the list of chosen enum values, in the order chosen.
 * - Credits: an array marked `x-odeon-credits: true` whose `items` is exactly `CREDITS_ITEMS`, each
 *   item `{ role, names }` (`{ role: "Director", names: ["Agnès Varda"] }`): people named in
 *   text, such as a film's crew, who are not participants. `creditsSchema()` writes the node.
 *
 * Extension keywords:
 * - `x-odeon-translatable: true` on a string property of the root object, or on a credits property
 *   of the root object: stored as `{ locale: value }`, served flattened to one locale. Each string
 *   value passes `textProblem` (64 KB, no `data:` URI) and the string's own `minLength`/`maxLength`;
 *   a credits value is a whole list per locale, each checked against the credits node. Not combined
 *   with `format`, `enum` or `x-odeon-ref`.
 * - `x-odeon-ref` on a string: the value is the uuid of a `participant`, `place`, `session`,
 *   `activity`, `media` item, or an item of the custom collection `collection:<key>`. Not combined
 *   with `format` or `enum`. Whether the target exists is checked by the API, not here.
 * - `x-odeon-order` on an object: its property names in the order forms and listings show them,
 *   each once and each one of `properties`. Stored schemas are jsonb, which does not keep key
 *   order. Properties it leaves out follow, sorted by name; without it every property is sorted by
 *   name (`collectionPropertyOrder`). The API completes it on every write.
 * - `x-odeon-role` on a string property of the root object: what the property is to every
 *   renderer, each role at most once per schema. `title`, `subtitle` and `text` (a
 *   longer plain text, shown as paragraphs) are plain strings, translatable or not, not combined
 *   with `format`, `enum` or `x-odeon-ref`. `image` needs `x-odeon-ref: "media"`, `link` needs
 *   `format: "uri"`. `presentCollectionItem` (collection-present.ts) reads them. An activity
 *   type's schema has none (`validateActivityTypeSchema`).
 * - `x-odeon-credits: true` on an array property of the root object: a credits field, as above.
 *
 * Formats: `date` is `YYYY-MM-DD`, `date-time` a UTC instant ending in `Z`, `uri` an http(s) URL.
 */
import { z } from "zod";
import {
  isoDate,
  nameField,
  positionField,
  publication,
  slug,
  utcInstant,
  uuid,
} from "./common.ts";
import { defineEntity } from "./entity.ts";
import { field } from "./fields.ts";
import { msg } from "./i18n.ts";
import { localeTag, textProblem, type Flattened } from "./locale.ts";

export const JSON_SCHEMA_DIALECT = "https://json-schema.org/draft/2020-12/schema";
export const TRANSLATABLE_KEYWORD = "x-odeon-translatable";
export const REF_KEYWORD = "x-odeon-ref";
export const ORDER_KEYWORD = "x-odeon-order";
export const ROLE_KEYWORD = "x-odeon-role";
export const CREDITS_KEYWORD = "x-odeon-credits";
/** The values of `x-odeon-role`: what a property is to every renderer. */
export const COLLECTION_ROLES = ["title", "subtitle", "text", "image", "link"] as const;
export type CollectionRole = (typeof COLLECTION_ROLES)[number];
/** Fixed targets of `x-odeon-ref`; `collection:<key>` names a custom collection. */
export const REF_TARGETS = ["participant", "place", "session", "activity", "media"] as const;
const COLLECTION_REF = /^collection:([a-z0-9]+(?:-[a-z0-9]+)*)$/;
const PROPERTY_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

const TYPES = ["string", "integer", "number", "boolean", "object", "array"] as const;
const FORMATS = ["date", "date-time", "uri"] as const;
const ANNOTATIONS = ["type", "title", "description"];
const KEYWORDS: Record<(typeof TYPES)[number], string[]> = {
  string: [
    "minLength",
    "maxLength",
    "format",
    "enum",
    TRANSLATABLE_KEYWORD,
    REF_KEYWORD,
    ROLE_KEYWORD,
  ],
  integer: ["minimum", "maximum"],
  number: ["minimum", "maximum"],
  boolean: [],
  object: ["properties", "required", "additionalProperties", ORDER_KEYWORD],
  array: ["items", "minItems", "maxItems", "uniqueItems", CREDITS_KEYWORD, TRANSLATABLE_KEYWORD],
};

/**
 * The `items` of a credits field: one credit, a role and the names credited for it, in order. A
 * credits node holds exactly this (compared as JSON, key order aside).
 */
export const CREDITS_ITEMS = {
  type: "object",
  properties: {
    role: { type: "string", minLength: 1 },
    names: { type: "array", items: { type: "string", minLength: 1 }, minItems: 1 },
  },
  required: ["role", "names"],
  additionalProperties: false,
} as const;

/** One credit of a credits field's value. */
export interface Credit {
  role: string;
  names: string[];
}

/** A credits field: `title` is its label, `translatable` stores one list per locale. */
export function creditsSchema(title?: string, translatable = false): Record<string, unknown> {
  return {
    type: "array",
    ...(title === undefined ? {} : { title }),
    [CREDITS_KEYWORD]: true,
    ...(translatable ? { [TRANSLATABLE_KEYWORD]: true } : {}),
    items: structuredClone(CREDITS_ITEMS),
  };
}

/** Whether two JSON values are equal, objects compared without regard to key order. */
function sameJson(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((v, i) => sameJson(v, b[i]))
    );
  }
  if (isObject(a) && isObject(b)) {
    const ka = Object.keys(a);
    return ka.length === Object.keys(b).length && ka.every((k) => k in b && sameJson(a[k], b[k]));
  }
  return a === b;
}

/** A problem at a JSON Pointer (`""` is the root, `/lineup/0`). `code` is stable, never prose. */
export interface CollectionIssue {
  path: string;
  code: string;
}

export type CollectionCheck = { ok: true } | { ok: false; issues: CollectionIssue[] };

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isCount = (v: unknown) => Number.isInteger(v) && (v as number) >= 0;
const pointer = (path: string, key: string | number) =>
  `${path}/${String(key).replace(/~/g, "~0").replace(/\//g, "~1")}`;
const result = (issues: CollectionIssue[]): CollectionCheck =>
  issues.length ? { ok: false, issues } : { ok: true };

/** Whether `x-odeon-ref` names a target this version knows. */
export function isRefTarget(value: unknown): boolean {
  return (
    typeof value === "string" &&
    ((REF_TARGETS as readonly string[]).includes(value) || COLLECTION_REF.test(value))
  );
}

function checkNode(node: unknown, path: string, topLevel: boolean, out: CollectionIssue[]) {
  if (!isObject(node)) return void out.push({ path, code: "not_a_schema" });
  const type = node.type;
  if (typeof type !== "string" || !(TYPES as readonly string[]).includes(type)) {
    return void out.push({ path: pointer(path, "type"), code: "unsupported_type" });
  }
  const allowed = new Set([...ANNOTATIONS, ...KEYWORDS[type as (typeof TYPES)[number]]]);
  if (path === "") allowed.add("$schema");
  for (const k of Object.keys(node)) {
    if (!allowed.has(k)) out.push({ path: pointer(path, k), code: "unsupported_keyword" });
  }
  for (const k of ["title", "description"]) {
    if (k in node && typeof node[k] !== "string")
      out.push({ path: pointer(path, k), code: "invalid" });
  }
  if ("$schema" in node && node.$schema !== JSON_SCHEMA_DIALECT) {
    out.push({ path: pointer(path, "$schema"), code: "unsupported_dialect" });
  }
  for (const k of ["minLength", "maxLength", "minItems", "maxItems"]) {
    if (k in node && !isCount(node[k])) out.push({ path: pointer(path, k), code: "invalid" });
  }
  for (const k of ["minimum", "maximum"]) {
    if (k in node && !Number.isFinite(node[k]))
      out.push({ path: pointer(path, k), code: "invalid" });
  }
  if ("uniqueItems" in node && typeof node.uniqueItems !== "boolean") {
    out.push({ path: pointer(path, "uniqueItems"), code: "invalid" });
  }
  switch (type) {
    case "string": {
      const translatable = TRANSLATABLE_KEYWORD in node;
      const ref = REF_KEYWORD in node;
      if ("format" in node && !(FORMATS as readonly unknown[]).includes(node.format)) {
        out.push({ path: pointer(path, "format"), code: "unsupported_format" });
      }
      if ("enum" in node) {
        const e = node.enum;
        if (
          !Array.isArray(e) ||
          e.length === 0 ||
          !e.every((v) => typeof v === "string") ||
          new Set(e).size !== e.length
        ) {
          out.push({ path: pointer(path, "enum"), code: "invalid" });
        }
      }
      if (translatable) {
        if (node[TRANSLATABLE_KEYWORD] !== true || !topLevel) {
          out.push({ path: pointer(path, TRANSLATABLE_KEYWORD), code: "invalid" });
        }
        if ("format" in node || "enum" in node || ref) {
          out.push({ path: pointer(path, TRANSLATABLE_KEYWORD), code: "conflicting_keywords" });
        }
      }
      if (ref) {
        if (!isRefTarget(node[REF_KEYWORD])) {
          out.push({ path: pointer(path, REF_KEYWORD), code: "unsupported_ref" });
        }
        if ("format" in node || "enum" in node) {
          out.push({ path: pointer(path, REF_KEYWORD), code: "conflicting_keywords" });
        }
      }
      if (ROLE_KEYWORD in node) checkRole(node, path, topLevel, out);
      break;
    }
    case "object": {
      const props = node.properties ?? {};
      if (!isObject(props)) {
        out.push({ path: pointer(path, "properties"), code: "invalid" });
        break;
      }
      const roles = new Set<unknown>();
      for (const [name, child] of Object.entries(props)) {
        const p = pointer(pointer(path, "properties"), name);
        if (!PROPERTY_NAME.test(name)) out.push({ path: p, code: "invalid_property_name" });
        checkNode(child, p, path === "", out);
        if (path === "" && isObject(child) && ROLE_KEYWORD in child) {
          const role = child[ROLE_KEYWORD];
          if (roles.has(role)) out.push({ path: pointer(p, ROLE_KEYWORD), code: "duplicate_role" });
          roles.add(role);
        }
      }
      if ("required" in node) {
        const r = node.required;
        if (
          !Array.isArray(r) ||
          new Set(r).size !== r.length ||
          !r.every((n) => typeof n === "string" && n in props)
        ) {
          out.push({ path: pointer(path, "required"), code: "invalid" });
        }
      }
      if (ORDER_KEYWORD in node) {
        const o = node[ORDER_KEYWORD];
        if (
          !Array.isArray(o) ||
          new Set(o).size !== o.length ||
          !o.every((n) => typeof n === "string" && Object.hasOwn(props, n))
        ) {
          out.push({ path: pointer(path, ORDER_KEYWORD), code: "invalid" });
        }
      }
      if ("additionalProperties" in node && node.additionalProperties !== false) {
        out.push({ path: pointer(path, "additionalProperties"), code: "invalid" });
      }
      break;
    }
    case "array": {
      const credits = CREDITS_KEYWORD in node;
      if (!("items" in node)) out.push({ path: pointer(path, "items"), code: "required" });
      else checkNode(node.items, pointer(path, "items"), false, out);
      if (credits) {
        if (node[CREDITS_KEYWORD] !== true || !topLevel) {
          out.push({ path: pointer(path, CREDITS_KEYWORD), code: "invalid" });
        }
        if ("items" in node && !sameJson(node.items, CREDITS_ITEMS)) {
          out.push({ path: pointer(path, "items"), code: "credits_mismatch" });
        }
      }
      // Only a credits list is translatable, as a whole list per locale.
      if (
        TRANSLATABLE_KEYWORD in node &&
        (node[TRANSLATABLE_KEYWORD] !== true || !topLevel || !credits)
      ) {
        out.push({ path: pointer(path, TRANSLATABLE_KEYWORD), code: "invalid" });
      }
      break;
    }
    default:
      break;
  }
}

/**
 * `x-odeon-role` on a string: a known role (`unsupported_role`) on a property of the root object
 * (`invalid`). `image` needs `x-odeon-ref: "media"` and `link` needs `format: "uri"`
 * (`role_mismatch`); `title`, `subtitle` and `text` refuse `format`, `enum` and `x-odeon-ref`
 * (`conflicting_keywords`).
 */
function checkRole(node: Json, path: string, topLevel: boolean, out: CollectionIssue[]) {
  const at = pointer(path, ROLE_KEYWORD);
  const role = node[ROLE_KEYWORD];
  if (!(COLLECTION_ROLES as readonly unknown[]).includes(role)) {
    return void out.push({ path: at, code: "unsupported_role" });
  }
  if (!topLevel) out.push({ path: at, code: "invalid" });
  if (role === "image") {
    if (node[REF_KEYWORD] !== "media") out.push({ path: at, code: "role_mismatch" });
  } else if (role === "link") {
    if (node.format !== "uri") out.push({ path: at, code: "role_mismatch" });
  } else if ("format" in node || "enum" in node || REF_KEYWORD in node) {
    out.push({ path: at, code: "conflicting_keywords" });
  }
}

/**
 * The property names of an object schema in display order: those `x-odeon-order` lists, then the
 * others sorted by name. Without `x-odeon-order`, every name sorted.
 */
export function collectionPropertyOrder(schema: unknown): string[] {
  if (!isObject(schema) || !isObject(schema.properties)) return [];
  const names = Object.keys(schema.properties);
  const listed = Array.isArray(schema[ORDER_KEYWORD])
    ? (schema[ORDER_KEYWORD] as unknown[]).filter(
        (n): n is string => typeof n === "string" && names.includes(n),
      )
    : [];
  const seen = new Set(listed);
  const rest = names.filter((n) => !seen.has(n)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return [...new Set(listed), ...rest];
}

/** Checks that a collection's JSON Schema stays inside the supported subset. */
export function validateCollectionSchema(schema: unknown): CollectionCheck {
  const issues: CollectionIssue[] = [];
  checkNode(schema, "", false, issues);
  if (!issues.length && (schema as Json).type !== "object") {
    issues.push({ path: "/type", code: "root_not_object" });
  }
  return result(issues);
}

function checkString(node: Json, value: string, path: string, out: CollectionIssue[]) {
  const length = [...value].length;
  if (typeof node.minLength === "number" && length < node.minLength) {
    out.push({ path, code: "min_length" });
  }
  if (typeof node.maxLength === "number" && length > node.maxLength) {
    out.push({ path, code: "max_length" });
  }
  if (Array.isArray(node.enum) && !node.enum.includes(value)) out.push({ path, code: "enum" });
  const format =
    node.format === "date"
      ? isoDate
      : node.format === "date-time"
        ? utcInstant
        : node.format === "uri"
          ? z.url({ protocol: /^https?$/ })
          : undefined;
  if (format && !format.safeParse(value).success) out.push({ path, code: "format" });
  if (REF_KEYWORD in node && !uuid.safeParse(value).success) out.push({ path, code: "ref" });
}

function stringsIn(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(stringsIn);
  if (isObject(value)) return Object.values(value).flatMap(stringsIn);
  return [];
}

function checkValue(node: Json, value: unknown, path: string, out: CollectionIssue[]) {
  if (node[TRANSLATABLE_KEYWORD] === true) {
    if (!isObject(value) || Object.keys(value).length === 0) {
      return void out.push({ path, code: "translatable" });
    }
    for (const [locale, v] of Object.entries(value)) {
      const p = pointer(path, locale);
      if (!localeTag.safeParse(locale).success) {
        out.push({ path: p, code: "translatable" });
        continue;
      }
      if (node.type === "array") {
        // A credits list per locale: every string in it passes `textProblem`.
        const { [TRANSLATABLE_KEYWORD]: _t, ...plain } = node;
        checkValue(plain, v, p, out);
        for (const problem of new Set(stringsIn(v).map(textProblem))) {
          if (problem) out.push({ path: p, code: problem });
        }
        continue;
      }
      if (typeof v !== "string") {
        out.push({ path: p, code: "translatable" });
        continue;
      }
      const problem = textProblem(v);
      if (problem) out.push({ path: p, code: problem });
      checkString(node, v, p, out);
    }
    return;
  }
  switch (node.type) {
    case "string":
      if (typeof value !== "string") return void out.push({ path, code: "type" });
      return checkString(node, value, path, out);
    case "integer":
    case "number":
      if (
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        (node.type === "integer" && !Number.isInteger(value))
      ) {
        return void out.push({ path, code: "type" });
      }
      if (typeof node.minimum === "number" && value < node.minimum) {
        out.push({ path, code: "minimum" });
      }
      if (typeof node.maximum === "number" && value > node.maximum) {
        out.push({ path, code: "maximum" });
      }
      return;
    case "boolean":
      if (typeof value !== "boolean") out.push({ path, code: "type" });
      return;
    case "array":
      if (!Array.isArray(value)) return void out.push({ path, code: "type" });
      if (typeof node.minItems === "number" && value.length < node.minItems) {
        out.push({ path, code: "min_items" });
      }
      if (typeof node.maxItems === "number" && value.length > node.maxItems) {
        out.push({ path, code: "max_items" });
      }
      if (
        node.uniqueItems === true &&
        value.some((v, i) => value.findIndex((w) => sameJson(v, w)) !== i)
      ) {
        out.push({ path, code: "unique_items" });
      }
      value.forEach((v, i) => checkValue(node.items as Json, v, pointer(path, i), out));
      return;
    case "object": {
      if (!isObject(value)) return void out.push({ path, code: "type" });
      const props = (node.properties ?? {}) as Record<string, Json>;
      for (const name of (node.required ?? []) as string[]) {
        if (value[name] === undefined) out.push({ path: pointer(path, name), code: "required" });
      }
      for (const [name, v] of Object.entries(value)) {
        if (v === undefined) continue;
        const child = props[name];
        if (child) checkValue(child, v, pointer(path, name), out);
        else if (node.additionalProperties === false) {
          out.push({ path: pointer(path, name), code: "additional_property" });
        }
      }
      return;
    }
    default:
      out.push({ path, code: "type" });
  }
}

/**
 * Checks an item's `data` against its collection's JSON Schema, which must already pass
 * `validateCollectionSchema`. Hand-written for the subset. Ajv compiles schemas with
 * `new Function`, which a strict Content Security Policy in the admin and the site forbids, is over
 * 100 KB minified, and would still need a separate check that a schema stays inside the subset.
 */
export function validateCollectionItem(schema: unknown, data: unknown): CollectionCheck {
  const s = validateCollectionSchema(schema);
  if (!s.ok) return { ok: false, issues: [{ path: "", code: "invalid_schema" }] };
  const issues: CollectionIssue[] = [];
  checkValue(schema as Json, data, "", issues);
  return result(issues);
}

/**
 * Flattens an item's `data` (or an activity's) to one locale: every `x-odeon-translatable`
 * property becomes the value `pick` returns for its `{ locale: value }` map (a string, or a credits
 * list), or is left out when `pick` returns `undefined`. `pick` already embodies the locale
 * fallback chain (the Rust core's `pick`). Other properties are copied as they are.
 */
export function flattenCollectionItem(
  schema: unknown,
  data: Record<string, unknown>,
  pick: (value: Record<string, unknown>) => unknown,
): Record<string, unknown> {
  const props = (
    isObject(schema) && isObject(schema.properties) ? schema.properties : {}
  ) as Record<string, Json>;
  const out: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(data)) {
    if (props[name]?.[TRANSLATABLE_KEYWORD] === true && isObject(value)) {
      const picked = pick(value);
      if (picked !== undefined) out[name] = picked;
    } else {
      out[name] = value;
    }
  }
  return out;
}

/** A custom collection of an event: exhibitors, fixtures, standings. */
export const Collection = defineEntity({
  // `Collection` would shadow Swift's and Kotlin's own `Collection` in generated code.
  name: "CustomCollection",
  schemaVersion: 1,
  shape: {
    id: uuid,
    key: field(slug, {
      kind: "slug",
      label: msg("field.collection.key.label", "Key"),
      help: msg(
        "field.collection.key.help",
        "Names the collection in feeds and references. It cannot change once items exist.",
      ),
      searchable: true,
    }),
    name: nameField(),
    jsonSchema: field(
      z.record(z.string(), z.unknown()).refine((s) => validateCollectionSchema(s).ok, {
        message: "unsupported_json_schema",
      }),
      {
        kind: "json",
        label: msg("field.collection.jsonSchema.label", "Fields"),
        help: msg(
          "field.collection.jsonSchema.help",
          "A JSON Schema describing the fields of every item.",
        ),
      },
    ),
  },
});
export type Collection = z.infer<typeof Collection.schema>;
/**
 * A collection as the `collections` feed serves it: `name` flattened to one locale,
 * `jsonSchema` as stored. Clients present the items of `collection:<key>` with it.
 */
export type CustomCollectionItem = Flattened<Collection, "name">;

/**
 * One item of a custom collection. `data` is checked against the collection's schema with
 * `validateCollectionItem` by whoever writes it (it needs the collection). Served as `CustomItem`.
 */
export const CollectionItem = defineEntity({
  name: "CollectionItem",
  itemName: "CustomItem",
  schemaVersion: 1,
  shape: {
    id: uuid,
    collectionId: field(uuid, {
      kind: "relation",
      ref: "collection",
      label: msg("field.collectionItem.collectionId.label", "Collection"),
    }),
    editionId: field(uuid.optional(), {
      kind: "relation",
      ref: "edition",
      label: msg("field.collectionItem.editionId.label", "Edition"),
    }),
    data: field(z.record(z.string(), z.unknown()), {
      kind: "json",
      label: msg("field.collectionItem.data.label", "Content"),
      searchable: true,
    }),
    position: positionField(),
    ...publication(),
  },
});
export type CollectionItem = z.infer<typeof CollectionItem.schema>;
/** A collection item in a feed: `data` flattened with `flattenCollectionItem`. */
export type CustomItem = CollectionItem;

/** Feed name of a custom collection: `collection:<key>`. */
export function customFeedName(key: string): string {
  if (!slug.safeParse(key).success) throw new Error(`invalid collection key "${key}"`);
  return `collection:${key}`;
}

/** The key of a custom collection feed name, or null when it isn't one. */
export function customFeedKey(name: string): string | null {
  return COLLECTION_REF.exec(name)?.[1] ?? null;
}
