/**
 * Input and output schemas of the import operations: what the service validates, the `/v1/imports`
 * routes and the OpenAPI document publish, and the resource catalog lists for MCP tools.
 */
import { localeTag, uuid } from "@openodeon/schema";
import { z } from "zod";
import { LIST_LIMIT_MAX } from "../resources/schemas.ts";
import { IMPORT_TARGETS, importMappingSchema } from "./mapping.ts";

export const IMPORT_KINDS = ["csv", "ics"] as const;
export const IMPORT_STATUSES = ["uploaded", "previewed", "applying", "applied", "failed"] as const;

const importCreateShape = {
  editionId: uuid
    .optional()
    .describe(
      "The edition sessions go to, and the one imported participants, activities, places and partners are put in (its lineup, its activities, its places, its partners). Without it they are added to the event only.",
    ),
  kind: z.enum(IMPORT_KINDS).optional().describe("Read from the file when absent."),
  target: z
    .enum(IMPORT_TARGETS)
    .optional()
    .describe("Resource of the suggested mapping. Default `sessions`."),
  fileId: uuid.optional().describe("A file uploaded with `POST /v1/files`."),
  content: z.string().min(1).optional().describe("The file's text, instead of `fileId`."),
};
const fileOrContent = (v: { fileId?: string; content?: string }) =>
  (v.fileId === undefined) !== (v.content === undefined);
const fileOrContentError = { message: "file_or_content", path: ["fileId"] };

/** The body of `POST /v1/imports?event=`. */
export const importCreateBodySchema = z
  .strictObject(importCreateShape)
  .refine(fileOrContent, fileOrContentError)
  .meta({ id: "ImportCreate" });

/** An import to create, with its event: what the service and the MCP tool take. */
export const importCreateSchema = z
  .strictObject({ event: uuid.describe("The event the rows go to."), ...importCreateShape })
  .refine(fileOrContent, fileOrContentError);
export type ImportCreate = z.infer<typeof importCreateSchema>;

const problemSchema = z
  .object({
    code: z.string(),
    field: z.string().optional(),
    column: z.string().optional(),
  })
  .meta({ id: "ImportProblem" });

const rowResultSchema = z
  .object({
    row: z.int().describe("1-based record of the file: data rows of a CSV, VEVENTs of an ICS."),
    result: z.enum(["create", "update", "unchanged", "error"]),
    id: uuid.optional().describe("The item updated. A preview keeps no id for new items."),
    ref: z.string().optional(),
    errors: z.array(problemSchema).optional(),
    warnings: z.array(problemSchema).optional(),
  })
  .meta({ id: "ImportRowResult" });

export const importPreviewSchema = z
  .object({
    mappingHash: z.string().describe("Hash of the mapping previewed. Applying needs it current."),
    previewedAt: z.string(),
    totals: z.object({
      rows: z.int(),
      create: z.int(),
      update: z.int(),
      unchanged: z.int(),
      error: z.int(),
    }),
    rows: z.array(rowResultSchema),
    rowsTruncated: z.boolean(),
    related: z
      .array(
        z.object({
          resource: z.string(),
          count: z.int(),
          items: z.array(z.object({ name: z.string(), kind: z.string().optional() })),
        }),
      )
      .describe("Items rows would create because no name matched (`create: true`)."),
    samples: z
      .array(z.record(z.string(), z.unknown()))
      .describe("The first items created or changed, as they would be stored."),
  })
  .meta({ id: "ImportPreview" });
export type ImportPreview = z.infer<typeof importPreviewSchema>;

const inspectionSchema = z
  .object({
    rows: z.int(),
    columns: z.array(z.object({ name: z.string(), samples: z.array(z.string()), filled: z.int() })),
    dialect: z
      .object({
        delimiter: z.string(),
        quote: z.string(),
        bom: z.boolean(),
        encoding: z.literal("utf-8"),
        lineBreak: z.enum(["lf", "crlf", "cr"]),
      })
      .optional()
      .describe("CSV only."),
  })
  .meta({ id: "ImportInspection" });

export const importResourceSchema = z
  .object({
    id: uuid,
    eventId: uuid,
    editionId: uuid.nullable(),
    kind: z.enum(IMPORT_KINDS),
    fileId: uuid,
    status: z.enum(IMPORT_STATUSES),
    mapping: importMappingSchema,
    mappingProblems: z
      .array(problemSchema)
      .describe("What keeps the mapping from being previewed. Empty when it can be, and in lists."),
    inspection: inspectionSchema.optional().describe("The file's columns. Not in lists."),
    suggestedMapping: importMappingSchema
      .optional()
      .describe("The mapping proposed for `suggest`, when asked."),
    preview: importPreviewSchema.nullable().describe("Not in lists."),
    counts: z
      .record(z.string(), z.int())
      .describe(
        "What applying did so far: `created`, `updated`, `unchanged`, `failed`, `related.<resource>`.",
      ),
    job: z
      .object({
        id: uuid,
        status: z.enum(["queued", "running", "succeeded", "failed"]),
        done: z.int(),
        total: z.int().nullable(),
        error: z.string().nullable(),
      })
      .nullable()
      .describe("The job run applying it."),
    error: z.string().nullable().describe("Code of the failure of a failed import."),
    createdBy: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
    finishedAt: z.string().nullable(),
  })
  .meta({ id: "Import" });
export type ImportResource = z.infer<typeof importResourceSchema>;

export const importPageSchema = z
  .object({ items: z.array(importResourceSchema), nextCursor: z.string().nullable() })
  .meta({ id: "ImportPage" });

export const importListQuerySchema = z.object({
  event: z.string().optional().describe("Only imports into this event (uuid)."),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(LIST_LIMIT_MAX).optional(),
});

export const importGetQuerySchema = z.object({
  suggest: z
    .enum(IMPORT_TARGETS)
    .optional()
    .describe("Also return the mapping proposed for this target, as `suggestedMapping`."),
});

export const IMPORT_ITEM_KINDS = ["row", "related"] as const;
export const IMPORT_ITEM_OUTCOMES = ["created", "updated", "unchanged", "failed"] as const;

export const importItemsQuerySchema = z.object({
  outcome: z
    .enum(IMPORT_ITEM_OUTCOMES)
    .optional()
    .describe("Only entries with this outcome. Related items are always `created`."),
  kind: z
    .enum(IMPORT_ITEM_KINDS)
    .optional()
    .describe("`row`: the item of each row of the file. `related`: items rows created by name."),
  resource: z
    .string()
    .regex(/^[a-z][a-z-]*$/)
    .optional()
    .describe("Only items of this resource (`places`, `tags`, ...)."),
  locale: localeTag
    .optional()
    .describe("Locale of the labels. Default: the event's default locale."),
  cursor: z.string().optional().describe("`nextCursor` of the previous page."),
  limit: z.coerce.number().int().min(1).max(LIST_LIMIT_MAX).optional(),
});
export type ImportItemsQuery = z.infer<typeof importItemsQuerySchema>;

export const importItemSchema = z
  .object({
    row: z.int().describe("1-based record of the file, as in the preview."),
    kind: z
      .enum(IMPORT_ITEM_KINDS)
      .describe("`row` for the row's own item, `related` for an item the row created by name."),
    outcome: z.enum(IMPORT_ITEM_OUTCOMES),
    resource: z.string().describe("The item's resource: the mapping's target, or `places`, ..."),
    id: uuid.nullable().describe("The item; null for a failed row, which wrote nothing."),
    ref: z.string().nullable().describe("The row's key in the file, when the mapping has one."),
    label: z
      .string()
      .nullable()
      .describe("Its name or title now; null when it no longer exists or has none."),
    exists: z.boolean().describe("The item is still stored, deleted or not."),
    deleted: z.boolean().describe("It is deleted and kept as a tombstone."),
    errors: z
      .array(problemSchema)
      .describe("Why a failed row failed, as the preview reports it. Empty otherwise."),
  })
  .meta({ id: "ImportItem" });
export type ImportItem = z.infer<typeof importItemSchema>;

export const importItemPageSchema = z
  .object({
    items: z.array(importItemSchema),
    nextCursor: z
      .string()
      .nullable()
      .describe("Pass as `cursor` for the next page; null on the last page."),
  })
  .meta({ id: "ImportItemPage" });
export type ImportItemPage = z.infer<typeof importItemPageSchema>;
