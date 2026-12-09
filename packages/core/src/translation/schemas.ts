/**
 * Input and output schemas of the translation services: what the services validate and
 * what the `/v1` routes, the OpenAPI document and the catalog publish.
 */
import { localeTag, uuid } from "@openodeon/schema";
import { z } from "zod";
import { glossaryHitSchema } from "./glossary.ts";
import { UNIT_STATES } from "./units.ts";

/** Units per page and per bulk write. */
export const UNITS_LIMIT_DEFAULT = 100;
export const UNITS_LIMIT_MAX = 500;
export const WRITE_MAX = 500;

const unitState = z.enum(UNIT_STATES);

export const translationUnitSchema = z
  .object({
    id: z
      .string()
      .describe(
        "`<entity_type>:<entity id>:<field>`, or `...:<index>:<key>` for a string inside `links` or `details`. For a page, the site document, a form, the app document and the app controls, the field is the path of the value, made of object keys and item ids: `page:<id>:blocks:<block id>:items:<item id>:caption`, `site:<id>:navigation:<item id>:label`, `form:<id>:fields:<field key>:label`, `app:<id>:screens:<screen id>:blocks:<block id>:heading`, `app_controls:<id>:maintenance:message`. A translatable property of an activity's `data` is `activity:<id>:data:<property>`, a role's label of an activity type `activity_type:<id>:roles:<role key>:label`",
      ),
    entityType: z
      .string()
      .describe(
        "Snake case: `session`, `collection_item`, `media`, `page`, `site`, `form`, `app`, `app_controls`, ...",
      ),
    entityId: uuid,
    field: z
      .string()
      .describe("A translatable field, or the path of a value below the top level, joined by `:`"),
    index: z.number().int().optional().describe("Item of a `links` or `details` list"),
    key: z.enum(["label", "value"]).optional(),
    sourceLocale: z.string().describe("The event's default locale"),
    locale: z.string().describe("The target locale"),
    state: unitState,
    listMismatch: z
      .boolean()
      .optional()
      .describe("The target list has another length than the source list: translate all of it"),
    source: z.string(),
    sourceHash: z
      .string()
      .describe("sha256 of the source text's canonical JSON. Send it back with the translation."),
    target: z.string().nullable(),
    context: z.object({
      entityLabel: z.string().nullable().describe("Name or title of the entity, in the source"),
      fieldLabelId: z
        .string()
        .nullable()
        .describe("Message id of the field's label, in the admin catalog"),
      fieldTitle: z
        .string()
        .nullable()
        .describe("A custom collection property's title, or an activity type field's"),
      kind: z.enum(["text", "markdown", "slug"]),
      list: z.enum(["links", "details"]).optional(),
      maxBytes: z.number().int().describe("UTF-8 bytes"),
      maxLength: z.number().int().nullable().describe("Characters, when tighter than maxBytes"),
      link: z.object({ kind: z.string(), url: z.string() }).optional(),
      collection: z.string().optional().describe("Key of a custom item's collection"),
    }),
    glossary: z.array(glossaryHitSchema).describe("Glossary terms found in the source text"),
  })
  .meta({ id: "TranslationUnit" });

const STATES_RE = new RegExp(`^(${UNIT_STATES.join("|")})(,(${UNIT_STATES.join("|")}))*$`);

/** Splits a comma-separated query value. */
export const commaList = (v: string | undefined) =>
  v === undefined ? undefined : v.split(",").filter(Boolean);

export const unitQuerySchema = z.object({
  event: uuid,
  locale: localeTag,
  state: z
    .string()
    .regex(STATES_RE)
    .optional()
    .describe("`missing`, `outdated` or `current`, comma-separated. Default: all."),
  entityType: z
    .string()
    .regex(/^[a-z_]+(,[a-z_]+)*$/)
    .optional()
    .describe("Snake case entity types (`session`, `collection_item`), comma-separated"),
  entity: uuid.optional().describe("One entity's units"),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(UNITS_LIMIT_MAX).optional(),
});

export const unitPageSchema = z
  .object({ items: z.array(translationUnitSchema), nextCursor: z.string().nullable() })
  .meta({ id: "TranslationUnitPage" });

const countsSchema = z.object({
  total: z.number().int(),
  missing: z.number().int(),
  outdated: z.number().int(),
  current: z.number().int(),
});

export const progressQuerySchema = z.object({
  event: uuid,
  locale: localeTag.optional().describe("One locale; default every enabled locale but the source"),
});

export const progressSchema = z
  .object({
    sourceLocale: z.string(),
    locales: z.array(
      z.object({
        locale: z.string(),
        counts: countsSchema,
        entityTypes: z.record(z.string(), countsSchema),
      }),
    ),
  })
  .meta({ id: "TranslationProgress" });

export const unitWriteSchema = z.object({
  id: z.string(),
  target: z
    .string()
    .nullable()
    .describe("The translation. `null` removes it (whole fields only, not list items)."),
  sourceHash: z
    .string()
    .optional()
    .describe("The unit's `sourceHash` when it was read: a changed source is reported `outdated`"),
});

export const writeInputSchema = z
  .object({
    event: uuid,
    locale: localeTag,
    units: z.array(unitWriteSchema).min(1).max(WRITE_MAX),
  })
  .meta({ id: "TranslationWrite" });

export const UNIT_RESULTS = [
  "written",
  "unchanged",
  "confirmed",
  "skipped",
  "outdated",
  "failed",
] as const;

export const unitResultSchema = z.object({
  id: z.string(),
  result: z
    .enum(UNIT_RESULTS)
    .describe(
      "`written`; `unchanged` (same text); `confirmed` (same text, an outdated translation marked current); `skipped` (no translation in the file); `outdated` (the source changed: not written); `failed` (see `code`)",
    ),
  code: z.string().optional(),
  sourceHash: z.string().optional().describe("The current source hash, for `outdated`"),
});
export type UnitResult = z.infer<typeof unitResultSchema>;

export const writeResultSchema = z
  .object({ results: z.array(unitResultSchema) })
  .meta({ id: "TranslationWriteResult" });

export const EXPORT_FORMATS = ["xliff", "csv"] as const;

export const exportQuerySchema = z.object({
  event: uuid,
  locale: localeTag,
  format: z.enum(EXPORT_FORMATS).default("xliff"),
  scope: z.enum(["all", "todo"]).default("all").describe("`todo`: only missing and outdated units"),
  bom: z
    .enum(["true", "false"])
    .default("false")
    .describe("CSV: start with a UTF-8 byte order mark, for spreadsheets"),
});

export const importQuerySchema = z.object({
  event: uuid,
  locale: localeTag,
  format: z.enum(EXPORT_FORMATS),
});

const countsByResult = z.record(z.string(), z.number().int());

export const importReportSchema = z
  .object({
    total: z.number().int(),
    counts: countsByResult.describe("Units per result"),
    units: z
      .array(unitResultSchema)
      .describe("Units that were not written or unchanged (at most 10,000)"),
  })
  .meta({ id: "TranslationImportReport" });

export const importStatusSchema = z
  .object({
    id: uuid,
    eventId: uuid,
    locale: z.string(),
    format: z.enum(EXPORT_FORMATS),
    status: z.enum(["queued", "running", "succeeded", "failed"]),
    jobRunId: uuid.nullable(),
    error: z.string().nullable(),
    progress: z.object({ done: z.number().int(), total: z.number().int() }),
    report: importReportSchema,
    createdAt: z.string(),
    finishedAt: z.string().nullable(),
  })
  .meta({ id: "TranslationImport" });

export const importResultSchema = z
  .object({
    mode: z.enum(["sync", "job"]),
    report: importReportSchema.optional().describe("When applied at once"),
    import: importStatusSchema.optional().describe("When applied by a job"),
  })
  .meta({ id: "TranslationImportResult" });
