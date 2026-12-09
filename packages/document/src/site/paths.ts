/**
 * Translatable values and references below the top level: where they are in a
 * page's blocks, in the site document and in a form's fields. Pure, and free of database code.
 *
 * A translatable leaf is named by a path of object keys and list item ids, never indexes, joined
 * with `:` (`blocks:<block id>:items:<item id>:caption`, `navigation:<item id>:label`,
 * `fields:<field key>:options:<option>:label`). The path is the `field` of its
 * `translation_state` rows, and with `page:<id>:`, `site:<id>:` or `form:<id>:` in front its
 * translation unit id.
 */
import {
  blockRegistry,
  canonicalJson,
  defOf,
  fieldMeta,
  Form,
  MARKDOWN_LINK_SCHEMES,
  Page,
  sha256Hex,
  Site,
  translatablePaths,
  unwrapSchema,
  type BlockRegistry,
  type StoredBlock,
} from "@openodeon/schema";
import type { z } from "zod";

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** `{ path: { locale: value } }` of every translatable leaf, as translation tracking takes them. */
export type Leaves = Record<string, Record<string, unknown> | undefined>;

/** Where the translatable values of the site document are: `title`, `navigation.*.label`, ... */
export const SITE_TRANSLATABLE = translatablePaths(Site.schema);

/** The translatable fields of a page besides its blocks. */
export const PAGE_TRANSLATABLE = ["slug", "title", "seoTitle", "seoDescription"] as const;

/** The id of a list item in a leaf's path, or undefined when the item has no address. */
type IdOf = (item: Json) => string | undefined;

/** A list of objects gives each item a stable `id`. */
export const itemId: IdOf = (item) => (typeof item.id === "string" ? item.id : undefined);

/** A path part: what block and item ids are, and what keeps a unit id an XML NMTOKEN. */
const PATH_PART = /^[A-Za-z0-9_.-]{1,64}$/;

/**
 * The path part of a form's list item: a field by its `key`, an option by its `value`.
 * A value is free text, so one that cannot be a path part (a space, a colon, more than 64
 * characters) is named by `.` and the first 16 hex digits of its sha256. Values are unique in
 * their field, and a path is only ever matched against the paths a form has, never decoded.
 */
export function formItemId(item: Record<string, unknown>): string | undefined {
  if (typeof item.key === "string") return item.key;
  if (typeof item.value !== "string") return undefined;
  return PATH_PART.test(item.value) && !item.value.startsWith(".")
    ? item.value
    : `.${sha256Hex(item.value).slice(0, 16)}`;
}

function walk(
  value: unknown,
  parts: readonly string[],
  at: string[],
  visit: (holder: Json, key: string, path: string) => void,
  idOf: IdOf = itemId,
): void {
  const [head, ...rest] = parts;
  if (head === undefined) return;
  if (head === "*") {
    if (!Array.isArray(value)) return;
    for (const item of value) {
      // An item without an id has no address.
      const id = isObject(item) ? idOf(item) : undefined;
      if (id !== undefined) walk(item, rest, [...at, id], visit, idOf);
    }
    return;
  }
  if (!isObject(value)) return;
  if (rest.length === 0) visit(value, head, [...at, head].join(":"));
  else walk(value[head], rest, [...at, head], visit, idOf);
}

/** The translatable leaves of `value` at `paths` (`items.*.caption`), each under its id path. */
export function leavesAt(
  value: unknown,
  paths: readonly string[],
  prefix: string[] = [],
  idOf: IdOf = itemId,
): Leaves {
  const out: Leaves = {};
  for (const p of paths) {
    walk(
      value,
      p.split("."),
      prefix,
      (holder, key, path) => {
        if (isObject(holder[key])) out[path] = holder[key];
      },
      idOf,
    );
  }
  return out;
}

/** Every block of a page with its children, in order. */
export function allBlocks(blocks: readonly StoredBlock[] | undefined): StoredBlock[] {
  return (blocks ?? []).flatMap((b) => [b, ...(b.children ?? [])]);
}

/** The translatable leaves of a page's blocks: `blocks:<block id>:heading`, ... */
export function blockLeaves(
  blocks: readonly StoredBlock[] | undefined,
  registry: BlockRegistry = blockRegistry,
): Leaves {
  const out: Leaves = {};
  for (const b of allBlocks(blocks)) {
    Object.assign(
      out,
      leavesAt(b.props, registry.get(b.type)?.translatable ?? [], ["blocks", b.id]),
    );
  }
  return out;
}

/** The translatable leaves of a stored page: its own fields, then those of its blocks. */
export function pageLeaves(page: Json, registry: BlockRegistry = blockRegistry): Leaves {
  return {
    ...leavesAt(page, PAGE_TRANSLATABLE),
    ...blockLeaves(page.blocks as StoredBlock[] | undefined, registry),
  };
}

/** The translatable leaves of a site document. */
export function siteLeaves(site: Json): Leaves {
  return leavesAt(site, SITE_TRANSLATABLE);
}

/** Where a form's translatable values are: `fields.*.label`, `fields.*.options.*.label`, ... */
export const FORM_TRANSLATABLE = translatablePaths(Form.schema);

/** The translatable leaves of a form: `fields:<key>:label`, `submitLabel`, ... */
export function formLeaves(form: Json): Leaves {
  return leavesAt(form, FORM_TRANSLATABLE, [], formItemId);
}

/** A translatable leaf with what a translation unit says about it. */
export interface LeafInfo {
  /** The leaf's path: the unit's `field`. */
  path: string;
  /** `{ locale: text }`. */
  value: Record<string, unknown>;
  kind: "text" | "markdown" | "slug";
  /** Message id of the field's label in the admin catalog. */
  labelId: string | null;
  /** Characters, when the field sets a bound. */
  maxLength: number | null;
  /** The kind and target of the link a label belongs to: context, never translated. */
  link?: { kind: string; url: string };
}

/** The schema of the value at `parts` (`items`, `*`, `caption`) under `schema`. */
function schemaAt(schema: z.ZodType | undefined, parts: readonly string[]): z.ZodType | undefined {
  let cur = schema;
  for (const part of parts) {
    if (!cur) return undefined;
    const d = defOf(unwrapSchema(cur).inner);
    if (part === "*") cur = d.type === "array" ? (d.element as z.ZodType) : undefined;
    else {
      cur = d.type === "object" ? (d.shape as Record<string, z.ZodType>)[part] : undefined;
    }
  }
  return cur;
}

const str = (v: unknown) => (typeof v === "string" ? v : undefined);

/**
 * A link's kind and what it points at, when `key` is the label of a `LinkTarget` or of an item
 * that holds one beside its label (a menu item).
 */
function linkContext(owner: Json, key: string): LeafInfo["link"] {
  if (key !== "label") return undefined;
  const holder = typeof owner.kind === "string" ? owner : owner.link;
  if (!isObject(holder) || typeof holder.kind !== "string") return undefined;
  const url =
    str(holder.url) ??
    str(holder.email) ??
    str(holder.phone) ??
    (str(holder.pageId) ? `page:${holder.pageId as string}` : undefined) ??
    (str(holder.screenId) ? `screen:${holder.screenId as string}` : undefined) ??
    (str(holder.entity) && str(holder.id)
      ? `${holder.entity as string}:${holder.id as string}`
      : undefined);
  return url === undefined ? undefined : { kind: holder.kind, url };
}

export function leafInfosAt(
  value: unknown,
  schema: z.ZodType | undefined,
  paths: readonly string[],
  prefix: string[],
  idOf: IdOf = itemId,
): LeafInfo[] {
  const out: LeafInfo[] = [];
  for (const p of paths) {
    const parts = p.split(".");
    const leaf = schemaAt(schema, parts);
    const meta = leaf ? fieldMeta(leaf) : undefined;
    const kind = meta?.kind === "markdown" || meta?.kind === "slug" ? meta.kind : "text";
    walk(
      value,
      parts,
      prefix,
      (holder, key, path) => {
        const map = holder[key];
        if (!isObject(map)) return;
        const link = linkContext(holder, key);
        out.push({
          path,
          value: map,
          kind,
          labelId: meta?.label.id ?? null,
          maxLength: meta?.max ?? null,
          ...(link ? { link } : {}),
        });
      },
      idOf,
    );
  }
  return out;
}

/** Sets or removes (`text` undefined) one locale of the leaf at `path`. False when there is none. */
export function setLeafAt(
  value: unknown,
  paths: readonly string[],
  prefix: string[],
  idOf: IdOf,
  path: string,
  locale: string,
  text: string | undefined,
): boolean {
  let done = false;
  for (const p of paths) {
    walk(
      value,
      p.split("."),
      prefix,
      (holder, key, at) => {
        if (at !== path || done || !isObject(holder[key])) return;
        const map = { ...holder[key] };
        if (text === undefined) delete map[locale];
        else map[locale] = text;
        holder[key] = map;
        done = true;
      },
      idOf,
    );
  }
  return done;
}

/** The leaves of a stored page with their unit context: its own fields, then its blocks'. */
export function pageLeafInfos(page: Json, registry: BlockRegistry = blockRegistry): LeafInfo[] {
  const out = leafInfosAt(page, Page.schema, PAGE_TRANSLATABLE, []);
  for (const b of allBlocks(page.blocks as StoredBlock[] | undefined)) {
    const def = registry.get(b.type);
    if (def) out.push(...leafInfosAt(b.props, def.props, def.translatable, ["blocks", b.id]));
  }
  return out;
}

/** Writes one locale of a page's leaf, in place. */
export function setPageLeaf(
  page: Json,
  path: string,
  locale: string,
  text: string | undefined,
  registry: BlockRegistry = blockRegistry,
): boolean {
  if (setLeafAt(page, PAGE_TRANSLATABLE, [], itemId, path, locale, text)) return true;
  for (const b of allBlocks(page.blocks as StoredBlock[] | undefined)) {
    const paths = registry.get(b.type)?.translatable ?? [];
    if (setLeafAt(b.props, paths, ["blocks", b.id], itemId, path, locale, text)) return true;
  }
  return false;
}

export function siteLeafInfos(site: Json): LeafInfo[] {
  return leafInfosAt(site, Site.schema, SITE_TRANSLATABLE, []);
}

export function setSiteLeaf(site: Json, path: string, locale: string, text: string | undefined) {
  return setLeafAt(site, SITE_TRANSLATABLE, [], itemId, path, locale, text);
}

export function formLeafInfos(form: Json): LeafInfo[] {
  return leafInfosAt(form, Form.schema, FORM_TRANSLATABLE, [], formItemId);
}

export function setFormLeaf(form: Json, path: string, locale: string, text: string | undefined) {
  return setLeafAt(form, FORM_TRANSLATABLE, [], formItemId, path, locale, text);
}

/** A copy of `value` whose leaves at `paths` hold only what the source locale holds. */
export function sourceOnly<T>(value: T, paths: readonly string[], source: string): T {
  const copy = structuredClone(value);
  for (const p of paths) {
    walk(copy, p.split("."), [], (holder, key) => {
      const leaf = holder[key];
      holder[key] = isObject(leaf) ? (leaf[source] ?? null) : (leaf ?? null);
    });
  }
  return copy;
}

const same = (a: unknown, b: unknown) => canonicalJson(a ?? null) === canonicalJson(b ?? null);

/**
 * Whether two site documents differ only in translatable leaves of locales other than `source`:
 * what a caller with `translations:write` alone may change.
 */
export function siteOnlyTranslations(prev: Json, next: Json, source: string): boolean {
  return same(
    sourceOnly(prev, SITE_TRANSLATABLE, source),
    sourceOnly(next, SITE_TRANSLATABLE, source),
  );
}

/** The same rule for a page: its translatable fields and the translatable props of its blocks. */
export function pageOnlyTranslations(
  prev: Json,
  next: Json,
  source: string,
  registry: BlockRegistry = blockRegistry,
): boolean {
  const strip = (page: Json) => {
    const copy = sourceOnly(page, PAGE_TRANSLATABLE, source);
    const block = (b: StoredBlock): StoredBlock => ({
      ...b,
      props: sourceOnly(b.props, registry.get(b.type)?.translatable ?? [], source),
      ...(b.children ? { children: b.children.map(block) } : {}),
    });
    const blocks = copy.blocks as StoredBlock[] | undefined;
    return { ...copy, blocks: (blocks ?? []).map(block) };
  };
  return same(strip(prev), strip(next));
}

/** What a link, a media field, a markdown destination, a page field or a `form` block names. */
export type RefTarget = "media" | "page" | "participant" | "place" | "article" | "session" | "form";

export interface Ref {
  target: RefTarget;
  id: string;
  /** JSON Pointer of the value inside the document walked. */
  path: string;
}

const pointer = (path: string, key: string | number) =>
  `${path}/${String(key).replace(/~/g, "~0").replace(/\//g, "~1")}`;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** A markdown link or image destination that names content: `](page:<id>`, `](media:<id>`. */
const MARKDOWN_DESTINATION = new RegExp(
  `\\]\\(\\s*<?(media|${MARKDOWN_LINK_SCHEMES.join("|")}):(${UUID})(?=[\\s>)])`,
  "gi",
);

/** The content the link and image destinations of a markdown text name, in order. */
export function markdownRefs(text: string): { target: RefTarget; id: string }[] {
  return [...text.matchAll(MARKDOWN_DESTINATION)].map((m) => ({
    target: m[1]!.toLowerCase() as RefTarget,
    id: m[2]!.toLowerCase(),
  }));
}

/**
 * The ids a value names, found through its schema's field metadata: media fields, the page,
 * entity or form of a link (`LinkTarget`), and the destinations of markdown texts (`page:<id>`,
 * `media:<id>`, `participant:<id>`, ...), in every locale.
 */
export function refsOf(schema: z.ZodType, value: unknown, path = ""): Ref[] {
  if (value === undefined || value === null) return [];
  const meta = fieldMeta(schema);
  const { inner } = unwrapSchema(schema);
  if (meta?.kind === "media") {
    return typeof value === "string" ? [{ target: "media", id: value, path }] : [];
  }
  if (meta?.kind === "markdown") {
    const texts: [string, unknown][] = isObject(value)
      ? Object.entries(value).map(([locale, text]) => [pointer(path, locale), text])
      : [[path, value]];
    return texts.flatMap(([at, text]) =>
      typeof text === "string" ? markdownRefs(text).map((r) => ({ ...r, path: at })) : [],
    );
  }
  if (meta?.kind === "link") {
    if (!isObject(value)) return [];
    if (value.kind === "page" && typeof value.pageId === "string") {
      return [{ target: "page", id: value.pageId, path: pointer(path, "pageId") }];
    }
    if (value.kind === "entity" && typeof value.id === "string") {
      return [{ target: value.entity as RefTarget, id: value.id, path: pointer(path, "id") }];
    }
    if (value.kind === "form" && typeof value.formId === "string") {
      return [{ target: "form", id: value.formId, path: pointer(path, "formId") }];
    }
    return [];
  }
  const d = defOf(inner);
  if (d.type === "array" && Array.isArray(value)) {
    return value.flatMap((v, i) => refsOf(d.element as z.ZodType, v, pointer(path, i)));
  }
  if (d.type === "object" && isObject(value)) {
    return Object.entries(d.shape as Record<string, z.ZodType>).flatMap(([k, s]) =>
      refsOf(s, value[k], pointer(path, k)),
    );
  }
  return [];
}

/** The ids one block names, each with its pointer inside the block's props. */
export function blockPropRefs(block: StoredBlock, registry: BlockRegistry = blockRegistry): Ref[] {
  const def = registry.get(block.type);
  if (!def) return [];
  const out = refsOf(def.props, block.props);
  // A `form` block names its form.
  if (block.type.startsWith("form@") && typeof block.props.formId === "string") {
    out.push({ target: "form", id: block.props.formId, path: "/formId" });
  }
  return out;
}

/** The ids the blocks of a page name, each with its pointer inside `blocks`. */
export function blockRefs(
  blocks: readonly StoredBlock[] | undefined,
  registry: BlockRegistry = blockRegistry,
  path = "",
): Ref[] {
  return (blocks ?? []).flatMap((b, i) => {
    const at = pointer(path, i);
    return [
      ...blockPropRefs(b, registry).map((r) => ({ ...r, path: `${at}/props${r.path}` })),
      ...blockRefs(b.children, registry, pointer(at, "children")),
    ];
  });
}

/**
 * The ids a site document names: media, links, the home page and the detail pages, a custom
 * collection's included.
 */
export function siteRefs(site: Json): Ref[] {
  const out = refsOf(Site.schema, site);
  if (typeof site.homePageId === "string") {
    out.push({ target: "page", id: site.homePageId, path: "/homePageId" });
  }
  if (isObject(site.detailPages)) {
    for (const [k, v] of Object.entries(site.detailPages)) {
      if (typeof v === "string") out.push({ target: "page", id: v, path: `/detailPages/${k}` });
    }
    // A custom collection's page, by collection key. The key itself is not checked: a
    // key that names no collection gives no pages, so a collection deleted or renamed later
    // leaves a key that does nothing.
    if (isObject(site.detailPages.collections)) {
      for (const [k, v] of Object.entries(site.detailPages.collections)) {
        if (typeof v === "string") {
          out.push({ target: "page", id: v, path: `/detailPages/collections/${k}` });
        }
      }
    }
  }
  return out;
}
