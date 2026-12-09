/**
 * Custom collections.
 *
 * - A collection's `jsonSchema` must stay inside the supported subset (`validateCollectionSchema`,
 *   checked by the entity schema).
 * - Its `key` names its feed (`collection:<key>`) and cannot change once it has items, deleted ones
 *   included (`key_locked`): clients would keep items whose tombstones the new name never serves.
 * - Changing `jsonSchema` is accepted only when every live item still validates against the new
 *   schema, references included. The items are checked in the same transaction, in batches; up to
 *   `SCHEMA_CHANGE_MAX_ITEMS` live items. Otherwise the change fails with 409
 *   `schema_change_breaks_items` (with up to 20 item ids) or `collection_too_large`.
 * - A schema's `x-odeon-order` is completed on every write: properties it leaves out are appended,
 *   sorted by name, so the stored order names each property once.
 * - A collection with live items cannot be deleted (`collection_not_empty`): delete its items
 *   first, so clients get their tombstones. The feed of a deleted collection keeps being served,
 *   with those tombstones. A deleted collection keeps its key; removing it for good (`purge`)
 *   removes its items with it and frees the key, and the feed of that key keeps their tombstones
 *   (feed.ts).
 * - Items validate against their collection's schema (`validateCollectionItem`), and every
 *   `x-odeon-ref` value must name a live target of the same event.
 */
import type { Tx } from "@openodeon/db";
import {
  canonicalJson,
  collectionPropertyOrder,
  ORDER_KEYWORD,
  REF_KEYWORD,
  TRANSLATABLE_KEYWORD,
  validateCollectionItem,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { ServiceError } from "../errors.ts";
import { onlyTranslations } from "../write/translations.ts";
import type { Doc, Owner, ResourceHooks } from "./define.ts";
import { checkIds } from "./owner.ts";

/**
 * A schema change checks every live item inside the write's transaction, so the count is capped.
 * A larger collection would need the new schema stored as pending and a job to check the items,
 * which is not built.
 */
export const SCHEMA_CHANGE_MAX_ITEMS = 20_000;
const BATCH = 500;

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const pointer = (path: string, key: string | number) =>
  `${path}/${String(key).replace(/~/g, "~0").replace(/\//g, "~1")}`;

/** Every `x-odeon-ref` value in `data`: its target, id and JSON Pointer. */
export function collectRefs(
  schema: unknown,
  data: unknown,
  path = "",
): { target: string; id: string; path: string }[] {
  if (!isObject(schema)) return [];
  if (typeof schema[REF_KEYWORD] === "string" && typeof data === "string") {
    return [{ target: schema[REF_KEYWORD] as string, id: data, path }];
  }
  if (schema.type === "object" && isObject(data) && isObject(schema.properties)) {
    return Object.entries(schema.properties).flatMap(([k, s]) =>
      data[k] === undefined ? [] : collectRefs(s, data[k], pointer(path, k)),
    );
  }
  if (schema.type === "array" && Array.isArray(data)) {
    return data.flatMap((v, i) => collectRefs(schema.items, v, pointer(path, i)));
  }
  return [];
}

/** Names of the root properties that are `x-odeon-translatable`. */
export function translatableProps(schema: unknown): string[] {
  if (!isObject(schema) || !isObject(schema.properties)) return [];
  return Object.entries(schema.properties)
    .filter(([, s]) => isObject(s) && s[TRANSLATABLE_KEYWORD] === true)
    .map(([k]) => k);
}

/** Checks references in `data` against live rows. Throws 422 `reference_not_found` with `path`. */
export async function checkDataRefs(tx: Tx, owner: Owner, schema: unknown, data: unknown) {
  const byTarget = new Map<string, { id: string; path: string }[]>();
  for (const r of collectRefs(schema, data)) {
    byTarget.set(r.target, [...(byTarget.get(r.target) ?? []), r]);
  }
  for (const [target, refs] of byTarget) {
    try {
      await checkIds(
        tx,
        owner,
        target,
        refs.map((r) => r.id),
        "data",
      );
    } catch (err) {
      if (!(err instanceof ServiceError)) throw err;
      // Name the first broken reference.
      for (const r of refs) {
        try {
          await checkIds(tx, owner, target, [r.id], "data");
        } catch {
          throw new ServiceError("reference_not_found", 422, { field: "data", path: r.path });
        }
      }
      throw err;
    }
  }
}

export function checkData(schema: unknown, data: unknown) {
  const r = validateCollectionItem(schema, data);
  if (!r.ok) {
    const first = r.issues[0]!;
    throw new ServiceError("invalid_data", 400, {
      field: "data",
      path: first.path,
      issue: first.code,
    });
  }
}

export const collectionHooks: ResourceHooks = {
  async check({ w, op, owner, doc, prev }) {
    const id = doc.id as string;
    if (op === "delete") {
      const r = await w.tx.execute(
        sql`SELECT 1 FROM collection_items WHERE collection_id = ${id} AND deleted_at IS NULL LIMIT 1`,
      );
      if (r.rows.length) throw new ServiceError("collection_not_empty", 409);
      return;
    }
    // The document is written after this hook: complete the property order in place.
    if ((op === "create" || op === "update") && isObject(doc.jsonSchema)) {
      if (ORDER_KEYWORD in doc.jsonSchema) {
        doc.jsonSchema = {
          ...doc.jsonSchema,
          [ORDER_KEYWORD]: collectionPropertyOrder(doc.jsonSchema),
        };
      }
    }
    if (op !== "update" || !prev) return;
    if (prev.key !== doc.key) {
      const r = await w.tx.execute(
        sql`SELECT 1 FROM collection_items WHERE collection_id = ${id} LIMIT 1`,
      );
      if (r.rows.length) throw new ServiceError("key_locked", 409, { field: "key" });
    }
    if (canonicalJson(prev.jsonSchema) === canonicalJson(doc.jsonSchema)) return;
    const [{ n }] = (
      await w.tx.execute(
        sql`SELECT count(*)::integer AS n FROM collection_items
          WHERE collection_id = ${id} AND deleted_at IS NULL`,
      )
    ).rows as [{ n: number }];
    if (n > SCHEMA_CHANGE_MAX_ITEMS) {
      throw new ServiceError("collection_too_large", 409, { max: SCHEMA_CHANGE_MAX_ITEMS });
    }
    const itemOwner: Owner = {
      ...owner,
      collectionId: id,
      collectionSchema: doc.jsonSchema as Json,
    };
    const broken: string[] = [];
    let after = "00000000-0000-0000-0000-000000000000";
    for (;;) {
      const rows = (
        await w.tx.execute(sql`
          SELECT id, edition_id, data FROM collection_items
          WHERE collection_id = ${id} AND deleted_at IS NULL AND id > ${after}
          ORDER BY id LIMIT ${BATCH}`)
      ).rows as { id: string; edition_id: string | null; data: Json }[];
      for (const r of rows) {
        try {
          checkData(doc.jsonSchema, r.data);
          await checkDataRefs(
            w.tx,
            { ...itemOwner, editionId: r.edition_id },
            doc.jsonSchema,
            r.data,
          );
        } catch (err) {
          if (!(err instanceof ServiceError)) throw err;
          broken.push(r.id);
        }
        if (broken.length >= 20) break;
      }
      if (rows.length < BATCH || broken.length >= 20) break;
      after = rows.at(-1)!.id;
    }
    if (broken.length) throw new ServiceError("schema_change_breaks_items", 409, { ids: broken });
  },
};

export const collectionItemHooks: ResourceHooks = {
  translations(doc: Doc, owner: Owner) {
    const data = (doc.data ?? {}) as Json;
    return Object.fromEntries(
      translatableProps(owner.collectionSchema).map((p) => [
        p,
        isObject(data[p]) ? (data[p] as Json) : undefined,
      ]),
    );
  },
  // A translator may change `x-odeon-translatable` properties of `data` outside the source locale.
  onlyTranslations(prev: Doc, doc: Doc, owner: Owner) {
    const { data: before, ...restBefore } = prev;
    const { data: after, ...restAfter } = doc;
    return (
      onlyTranslations(restBefore, restAfter, [], owner.sourceLocale) &&
      onlyTranslations(
        (before ?? {}) as Json,
        (after ?? {}) as Json,
        translatableProps(owner.collectionSchema),
        owner.sourceLocale,
      )
    );
  },
  async check({ w, op, owner, doc, prev }) {
    if (op === "delete") return;
    if (op === "update" && prev && canonicalJson(prev.data) === canonicalJson(doc.data)) return;
    checkData(owner.collectionSchema, doc.data);
    const before = new Set(
      prev ? collectRefs(owner.collectionSchema, prev.data).map((r) => `${r.target} ${r.id}`) : [],
    );
    const added = collectRefs(owner.collectionSchema, doc.data).filter(
      (r) => !before.has(`${r.target} ${r.id}`),
    );
    const itemOwner = { ...owner, editionId: (doc.editionId as string | undefined) ?? null };
    for (const r of added) {
      try {
        await checkIds(w.tx, itemOwner, r.target, [r.id], "data");
      } catch (err) {
        if (!(err instanceof ServiceError)) throw err;
        throw new ServiceError("reference_not_found", 422, { field: "data", path: r.path });
      }
    }
  },
};
