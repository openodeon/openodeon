/**
 * The input and output schemas of a resource, derived from its entity: what the service validates
 * and what the API, the OpenAPI document and the catalog publish. Translatable fields stay
 * `{ locale: value }` on the management API.
 */
import { utcInstant, uuid } from "@openodeon/schema";
import { z } from "zod";
import { listSchema } from "../page.ts";
import type { ResourceDef } from "./define.ts";
import { isSearchable, SEARCH_MAX } from "./search.ts";

/** The fields `q` searches, for its description: `name`, `participantId` (its name). */
function searchedFields(def: ResourceDef): string {
  return [
    ...def.search.columns.map((c) => `\`${c.field}\``),
    ...def.search.relations.map((r) => `\`${r.field}\` by the ${r.target}'s name`),
  ].join(", ");
}

export const LIST_LIMIT_DEFAULT = 100;
export const LIST_LIMIT_MAX = 500;
export const BULK_MAX = 500;
export const REORDER_MAX = 1000;

const shapeOf = (def: ResourceDef) =>
  def.entity.schema.shape as unknown as Record<string, z.ZodType>;

/** Fields a client never sets: the id after creation, the version, the organization. */
function internal(def: ResourceDef): Set<string> {
  return new Set(["id", "schemaVersion", ...(def.name === "events" ? ["orgId"] : [])]);
}

const cache = new Map<string, z.ZodType>();
function memo<T extends z.ZodType>(key: string, make: () => T): T {
  let s = cache.get(key);
  if (!s) cache.set(key, (s = make()));
  return s as T;
}

const pascal = (def: ResourceDef) => def.entity.name;

/**
 * A field's input schema: its entity schema, after `normalize` when the resource has one for it
 * (`z.preprocess`, whose JSON Schema is the field's own). Null and absent pass through untouched,
 * so an update can still remove the field.
 */
function inputField(def: ResourceDef, field: string, s: z.ZodType): z.ZodType {
  const fn = def.normalize?.[field];
  if (!fn) return s;
  return z.preprocess((v) => (v === null || v === undefined ? v : fn(v)), s);
}

const mediaUrlSchema = z
  .url()
  .optional()
  .describe(
    "Public URL of the original file; `<url>/<variant>` is a resized image. Absent when the server has no public URL.",
  );

const mapTilesUrlSchema = z
  .url()
  .optional()
  .describe(
    "Public URL of the map's tile file, the PMTiles archive `tiles.name` names, read with range requests. Absent without a file, or when the server has no public URL.",
  );

/** A stored item as the API returns it: the document, its owner when not in it, and its version. */
export function resourceSchema(def: ResourceDef): z.ZodObject {
  return memo(`${def.name}:resource`, () =>
    z
      .object({
        ...shapeOf(def),
        ...(def.parent && !def.parent.inDoc ? { [def.parent.field]: uuid } : {}),
        ...(def.name === "media" ? { url: mediaUrlSchema } : {}),
        ...(def.name === "maps" ? { tilesUrl: mapTilesUrlSchema } : {}),
        updatedAt: utcInstant.describe(
          "Changes with every write of the item. Send it back in `If-Match` to update only that version.",
        ),
        createdAt: utcInstant,
      })
      .meta({ id: `${pascal(def)}Resource` }),
  );
}

/** Create input: the document without its version; `id` optional; `position` and `status` default. */
/**
 * True for a resource made in an event (its parent is the event: participants, pages, editions…).
 * Its create and bulk routes name the event in `?event=` (MCP: `event`), never in the body.
 */
export function inEvent(def: ResourceDef): boolean {
  return def.parent?.kind === "event";
}

/** Create input as the service takes it: with the parent's id (`eventId`, `editionId`…). */
export function createSchema(def: ResourceDef): z.ZodObject {
  return memo(`${def.name}:create`, () => {
    const out: Record<string, z.ZodType> = {};
    const skip = new Set([...internal(def), ...(def.serverSet ?? [])]);
    for (const [k, s] of Object.entries(shapeOf(def))) {
      if (skip.has(k)) continue;
      const f = inputField(def, k, s);
      out[k] = k === "position" || k === "status" ? f.optional() : f;
    }
    out.id = uuid
      .optional()
      .describe("Choose the id, for idempotent creates. Generated if absent.");
    if (def.parent && !def.parent.inDoc) out[def.parent.field] = uuid;
    Object.assign(out, def.createInput);
    return z.object(out);
  });
}

/** The body of a create: the create input without the event of a resource made in one. */
export function createBodySchema(def: ResourceDef): z.ZodObject {
  return memo(`${def.name}:createBody`, () =>
    (inEvent(def)
      ? createSchema(def).omit({ [def.parent!.field]: true } as Record<string, true>)
      : createSchema(def)
    ).meta({ id: `${pascal(def)}Create` }),
  );
}

/** The `event` an operation on a resource made in an event takes beside its body (MCP). */
export const eventInput = uuid.describe("The event (uuid): `?event=` in REST.");

/** Fields an update cannot change. */
export function immutableFields(def: ResourceDef): Set<string> {
  return new Set([
    ...internal(def),
    ...(def.parent ? [def.parent.field] : []),
    ...(def.immutable ?? []),
    ...(def.kept ?? []),
    ...(def.serverSet ?? []),
  ]);
}

/**
 * Update input: any subset of the writable fields. `null` removes an optional field (JSON merge
 * patch). A `kept` field (an event's `kind`) may be sent with the value it holds; another value is
 * `400 immutable_field`.
 */
export function updateSchema(def: ResourceDef): z.ZodObject {
  return memo(`${def.name}:update`, () => {
    const out: Record<string, z.ZodType> = {};
    const skip = immutableFields(def);
    const kept = new Set(def.kept ?? []);
    for (const [k, s] of Object.entries(shapeOf(def))) {
      if (kept.has(k)) {
        out[k] = s.optional().describe("Cannot change: another value is `400 immutable_field`.");
        continue;
      }
      if (skip.has(k)) continue;
      const f = inputField(def, k, s);
      out[k] = s.safeParse(undefined).success ? f.nullable().optional() : f.optional();
    }
    return z.object(out).meta({ id: `${pascal(def)}Update` });
  });
}

export function listSortNames(def: ResourceDef): string[] {
  return [
    ...(def.hasPosition ? ["position"] : []),
    ...Object.keys(def.sorts ?? {}),
    "createdAt",
    "updatedAt",
  ];
}

export function defaultSort(def: ResourceDef): string {
  return def.defaultSort ?? (def.hasPosition ? "position" : "createdAt");
}

/** Filters a list accepts: the owner columns the table has, status, tag, deleted. */
export function listFilters(def: ResourceDef, ownerColumns: string[]): string[] {
  const names: Record<string, string> = {
    event_id: "event",
    edition_id: "edition",
    collection_id: "collection",
  };
  return [
    ...ownerColumns.map((c) => names[c]!).filter(Boolean),
    ...(def.hasStatus ? ["status"] : []),
    ...(def.hasTags ? ["tag"] : []),
  ];
}

export function listQuerySchema(def: ResourceDef, ownerColumns: string[]): z.ZodObject {
  return memo(`${def.name}:list`, () => {
    const sorts = listSortNames(def);
    const out: Record<string, z.ZodType> = {};
    for (const f of listFilters(def, ownerColumns)) {
      out[f] =
        f === "status"
          ? z.enum(["draft", "published"]).optional()
          : z.string().optional().describe(`Only items of this ${f} (uuid).`);
    }
    for (const [name, f] of Object.entries(def.filters ?? {})) {
      out[name] = (Array.isArray(f.type) ? z.enum(f.type as [string, ...string[]]) : z.string())
        .optional()
        .describe(f.description);
    }
    if (isSearchable(def)) {
      out.q = z
        .string()
        .max(SEARCH_MAX)
        .optional()
        .describe(
          `Text search over what names an item (${searchedFields(def)}), in any locale, ignoring case and accents. Every word must match; the last one may be the start of a word. Empty means no search. Keeps \`sort\` and the other filters.`,
        );
    }
    out.deleted = z
      .enum(["true", "false"])
      .optional()
      .describe("`true` lists deleted items (to restore them) instead of live ones.");
    out.sort = z
      .enum([...sorts, ...sorts.map((s) => `-${s}`)] as [string, ...string[]])
      .optional()
      .describe(`Order; \`-\` sorts descending. Default \`${defaultSort(def)}\`.`);
    out.cursor = z.string().optional().describe("`nextCursor` of the previous page.");
    out.limit = z.coerce.number().int().min(1).max(LIST_LIMIT_MAX).optional();
    return z.object(out);
  });
}

export function pageSchema(def: ResourceDef) {
  return memo(`${def.name}:page`, () => listSchema(resourceSchema(def), `${pascal(def)}Page`));
}

/** Bulk input as the service takes it: items with their parent's id, as `createSchema`. */
export function bulkSchema(def: ResourceDef) {
  return memo(`${def.name}:bulk`, () => bulkOf(def, createSchema(def)));
}

/** The body of a bulk upsert: items without the event of a resource made in one. */
export function bulkBodySchema(def: ResourceDef) {
  return memo(`${def.name}:bulkBody`, () =>
    bulkOf(def, createBodySchema(def)).meta({ id: `${pascal(def)}Bulk` }),
  );
}

function bulkOf(def: ResourceDef, create: z.ZodObject) {
  return z.object({
    source: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .describe("Names the external system `ref`s come from. Required with `ref`."),
    items: z
      .array(
        create.partial().extend({
          ref: z
            .string()
            .min(1)
            .max(500)
            .optional()
            .describe("The item's id in `source`: upserting the same ref again updates it."),
        }),
      )
      .min(1)
      .max(BULK_MAX),
  });
}

export const bulkResultSchema = z
  .object({
    items: z.array(
      z.object({
        id: uuid,
        ref: z.string().optional(),
        result: z.enum(["created", "updated", "unchanged"]),
      }),
    ),
  })
  .meta({ id: "BulkResult" });

export const reorderSchema = z
  .object({
    items: z
      .array(z.object({ id: uuid, position: z.int() }))
      .min(1)
      .max(REORDER_MAX),
  })
  .meta({ id: "Reorder" });

export const scheduleSchema = z.object({ publishedAt: utcInstant }).meta({ id: "Schedule" });

/**
 * The body of a publication of many items: one action for all of them, each item with the version
 * read. `publishedAt` is the time of `schedule`, and only of it.
 */
export const publicationSchema = z
  .object({
    action: z
      .enum(["publish", "unpublish", "schedule"])
      .describe(
        "`publish`: public now. `unpublish`: back to draft. `schedule`: public from `publishedAt`.",
      ),
    publishedAt: utcInstant.optional().describe("With `schedule` only: when the items go public."),
    items: z
      .array(
        z.object({
          id: uuid,
          ifMatch: z
            .string()
            .optional()
            .describe("The `updatedAt` read; the whole write fails with 412 if it changed since."),
        }),
      )
      .min(1)
      .max(BULK_MAX),
  })
  .refine((b) => (b.action === "schedule") === (b.publishedAt !== undefined), {
    path: ["publishedAt"],
    message: "publishedAt goes with schedule, and only with it",
  })
  .meta({ id: "Publication" });

/** What a publication of many items returns: each item as it is now, in the order sent. */
export function publicationResultSchema(def: ResourceDef) {
  return memo(`${def.name}:publication`, () =>
    z.object({ items: z.array(resourceSchema(def)) }).meta({ id: `${pascal(def)}Publication` }),
  );
}
