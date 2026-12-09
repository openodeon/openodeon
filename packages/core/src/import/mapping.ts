/**
 * Import mappings: how the columns of a file become the fields of one resource.
 *
 * A mapping names its target resource, the key column whose values become `import_refs`, the
 * status new items get, how to read dates, and per target field one source (or several, for a
 * translatable field fed in several locales, links, details and tags): a column or a constant,
 * with options for locales, enum values, lists and relations.
 *
 * The fields a target accepts come from its resource definition: every field of the
 * entity except the id, the version, the owner (set from the import), the publication fields
 * (set by `status`) and JSON fields (an activity's `data`). Sessions add `date`, `startTime`,
 * `endTime` and `doorsTime`, for files that keep the date and the times in separate columns;
 * participants add `rank`, their lineup entry's billing rank in the import's edition.
 *
 * A list of participants (a session's, an activity's) is a relation to participants: each source
 * names some, with their `billing` in a session (`headliner` by default) or their `role` in an
 * activity, so a file with a Director column and a Cast column maps both onto one list. A session
 * names its activities by their keys (`match: "key"`): the external ids an activities import
 * recorded for them, so a file of films and a file of screenings are imported one after the other.
 *
 * Participants, activities, places and partners belong to the event. An import that names an
 * edition also puts each one in it (`ENTRIES` in run.ts), and one that names none only adds them
 * to the event.
 */
import {
  defOf,
  fieldMeta,
  isTranslatable,
  linkKindSchema,
  localeTag,
  publicationStatusSchema,
  SESSION_BILLINGS,
  slug,
  unwrapSchema,
  type FeedCollection,
  type FieldKind,
  type RelationTarget,
} from "@openodeon/schema";
import { z } from "zod";
import type { ResourceDef } from "../resources/define.ts";
import { resourceDef } from "../resources/defs.ts";

/**
 * The resources an import fills, in the order the API lists them: each a served entity of the
 * schema's list, by its feed's name, which is its resource's. Which ones import, and what each
 * takes besides its fields, is this module's.
 */
export const IMPORT_TARGETS = [
  "sessions",
  "activities",
  "participants",
  "places",
  "categories",
  "tags",
  "partners",
  "faqs",
  "articles",
] as const satisfies readonly FeedCollection[];
export type ImportTarget = (typeof IMPORT_TARGETS)[number];

/** Resources a relation field can be resolved to by name, and created in when missing. */
export const NAMED_TARGETS: Partial<Record<string, string>> = {
  participant: "participants",
  place: "places",
  category: "categories",
  tag: "tags",
  activityType: "activity-types",
};

export const fieldSourceSchema = z
  .strictObject({
    column: z.string().min(1).max(500).optional().describe("Column the value comes from."),
    constant: z
      .union([z.string().max(65_536), z.number(), z.boolean()])
      .optional()
      .describe("A value for every row, instead of a column."),
    locale: localeTag
      .optional()
      .describe("Locale of a translatable field's value. Default: the event's default locale."),
    values: z
      .record(z.string().max(500), z.string().max(500))
      .optional()
      .describe("Cell values to replace before reading them, e.g. `Concert` to `performance`."),
    separator: z
      .string()
      .min(1)
      .max(10)
      .optional()
      .describe("Splits a cell into a list (participants, tags)."),
    match: z
      .enum(["name", "id", "key"])
      .optional()
      .describe(
        "How a relation finds its target: by name in any locale (the default), by id, or by the key an earlier import recorded for it (`key`, the default for a session's activities).",
      ),
    source: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .describe(
        "With `match: key`: the `source` of the import that recorded the keys. Without it, a key of any import of the event matches.",
      ),
    billing: z
      .enum(SESSION_BILLINGS)
      .optional()
      .describe(
        "The billing of the participants a session's `participants` source names. Default `headliner`.",
      ),
    role: slug
      .optional()
      .describe(
        "The role, a key of the activity's type, of the participants an activity's `participants` source names.",
      ),
    create: z
      .boolean()
      .optional()
      .describe("Create a related item that no name matches, instead of failing the row."),
    kind: z
      .string()
      .min(1)
      .max(100)
      .optional()
      .describe("Tag group of tags, or the kind of places and participants created."),
    linkKind: linkKindSchema.optional().describe("Kind of the link a `links` source adds."),
    label: z
      .string()
      .min(1)
      .max(500)
      .optional()
      .describe("Label of a `details` pair (default: the column name) or of a link."),
    slugify: z
      .boolean()
      .optional()
      .describe("Turn the value into a slug (`Hello World` to `hello-world`)."),
  })
  .refine((s) => (s.column === undefined) !== (s.constant === undefined), {
    message: "column_or_constant",
  })
  .meta({ id: "ImportFieldSource" });
export type FieldSource = z.infer<typeof fieldSourceSchema>;

export const importMappingSchema = z
  .strictObject({
    version: z.literal(1).default(1),
    target: z.enum(IMPORT_TARGETS),
    source: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .describe(
        "Names where the keys come from, for `import_refs`. Default `<kind>:<edition or event id>`.",
      ),
    key: z
      .strictObject({ column: z.string().min(1).max(500) })
      .optional()
      .describe(
        "Column holding each row's id in the source (ICS: `UID`). Importing a row with the same key again updates the item it created. Without one, only applying this same import again is idempotent.",
      ),
    status: publicationStatusSchema
      .default("draft")
      .describe("Status of the items an import creates. Items it updates keep theirs."),
    dateFormat: z
      .enum(["ymd", "dmy", "mdy"])
      .default("ymd")
      .describe("Order of day, month and year in dates written with `/`, `.` or `-`."),
    festivalDay: z
      .boolean()
      .default(false)
      .describe(
        "Dates are festival days: a time before the edition's `dayStartsAt` is on the next calendar day.",
      ),
    fields: z
      .record(z.string().max(100), z.union([fieldSourceSchema, z.array(fieldSourceSchema).max(50)]))
      .default({})
      .describe("Per target field, one source or a list of them."),
  })
  .meta({ id: "ImportMapping" });
export type ImportMapping = z.infer<typeof importMappingSchema>;

/** A mapping problem: a stable code with the field and column it is about. */
export interface MappingProblem {
  code: string;
  field?: string;
  column?: string;
}

/** How a target field is read. */
export type FieldType =
  | { type: "text"; translatable: boolean }
  | { type: "links" }
  | { type: "details" }
  | { type: "enum"; values: readonly string[] }
  | { type: "number"; integer: boolean }
  | { type: "boolean" }
  | { type: "date" }
  | { type: "datetime" }
  | { type: "time" }
  | {
      type: "relation";
      target: RelationTarget | "tag" | "media";
      many: boolean;
      /**
       * The list holds objects naming the target (`{ participantId, billing }` of a session,
       * `{ participantId, role }` of an activity), with this option of the source.
       */
      item?: { field: string; option: "billing" | "role" };
    };

export interface TargetField {
  name: string;
  field: FieldType;
  /** Needed to create an item. */
  required: boolean;
  /**
   * Not a field of the entity: `date`, `startTime`, `endTime` and `doorsTime` of sessions, `rank`
   * of participants.
   */
  virtual?: boolean;
}

const SKIP = new Set(["id", "schemaVersion", "status", "publishedAt", "position"]);

/** The relation the objects of a list field name, and the other field each object has. */
function listItem(
  inner: z.ZodType,
): { target: RelationTarget; field: string; other: string } | null {
  const d = defOf(inner);
  if (d.type !== "array") return null;
  const item = defOf(unwrapSchema(d.element as z.ZodType).inner);
  if (item.type !== "object") return null;
  const entries = Object.entries(item.shape as Record<string, z.ZodType>);
  const rel = entries.find(([, f]) => fieldMeta(f)?.kind === "relation");
  const other = entries.find(([, f]) => fieldMeta(f)?.kind !== "relation");
  const target = rel && fieldMeta(rel[1])?.ref;
  return target && other && entries.length === 2
    ? { target, field: rel[0], other: other[0] }
    : null;
}

function typeOf(s: z.ZodType): FieldType | null {
  const meta = fieldMeta(s);
  const kind: FieldKind | undefined = meta?.kind;
  const inner = unwrapSchema(s).inner;
  // JSON values (an activity's `data`) are not read from cells.
  if (kind === "json") return null;
  if (kind === "list") {
    const item = listItem(inner);
    if (!item || (item.other !== "billing" && item.other !== "role")) return null;
    return {
      type: "relation",
      target: item.target,
      many: true,
      item: { field: item.field, option: item.other },
    };
  }
  if (kind === "links") return { type: "links" };
  if (kind === "details") return { type: "details" };
  if (isTranslatable(s)) return { type: "text", translatable: true };
  if (kind === "relation" && meta?.ref) {
    return { type: "relation", target: meta.ref, many: defOf(inner).type === "array" };
  }
  if (kind === "tags") return { type: "relation", target: "tag", many: true };
  if (kind === "media") return { type: "relation", target: "media", many: false };
  const d = defOf(inner);
  if (d.type === "enum") return { type: "enum", values: Object.values(d.entries) as string[] };
  if (d.type === "number") return { type: "number", integer: !inner.safeParse(0.5).success };
  if (d.type === "boolean") return { type: "boolean" };
  if (kind === "date") return { type: "date" };
  if (kind === "datetime") return { type: "datetime" };
  return { type: "text", translatable: false };
}

const cache = new Map<string, TargetField[]>();

/** The fields a mapping for `target` may name, in the entity's order. */
export function targetFields(target: ImportTarget): TargetField[] {
  const hit = cache.get(target);
  if (hit) return hit;
  const def: ResourceDef = resourceDef(target);
  const shape = def.entity.schema.shape as unknown as Record<string, z.ZodType>;
  const out: TargetField[] = [];
  for (const [name, s] of Object.entries(shape)) {
    if (SKIP.has(name) || name === def.parent?.field) continue;
    // The server's (a session's short id): no file writes it.
    if (fieldMeta(s)?.readOnly) continue;
    const field = typeOf(s);
    if (field) out.push({ name, field, required: !s.safeParse(undefined).success });
  }
  if (target === "sessions") {
    out.push(
      { name: "date", field: { type: "date" }, required: false, virtual: true },
      { name: "startTime", field: { type: "time" }, required: false, virtual: true },
      { name: "endTime", field: { type: "time" }, required: false, virtual: true },
      { name: "doorsTime", field: { type: "time" }, required: false, virtual: true },
    );
  }
  if (target === "participants") {
    out.push({
      name: "rank",
      field: { type: "number", integer: true },
      required: false,
      virtual: true,
    });
  }
  cache.set(target, out);
  return out;
}

/** Whether the target's items belong to an edition (the import must name one). */
export function needsEdition(target: ImportTarget): boolean {
  return resourceDef(target).scope === "edition";
}

export const sourcesOf = (v: FieldSource | FieldSource[] | undefined): FieldSource[] =>
  v === undefined ? [] : Array.isArray(v) ? v : [v];

/**
 * Problems that keep a mapping from being previewed or applied, against the file's columns and
 * the event's locales. Rows are not read: their problems come with the preview.
 */
export function mappingProblems(
  mapping: ImportMapping,
  ctx: { columns: readonly string[]; enabledLocales: readonly string[]; hasEdition: boolean },
): MappingProblem[] {
  const problems: MappingProblem[] = [];
  const columns = new Set(ctx.columns);
  const fields = new Map(targetFields(mapping.target).map((f) => [f.name, f]));
  if (needsEdition(mapping.target) && !ctx.hasEdition) problems.push({ code: "edition_required" });
  if (mapping.target === "participants" && mapping.fields.rank && !ctx.hasEdition) {
    problems.push({ code: "edition_required", field: "rank" });
  }
  if (mapping.key && !columns.has(mapping.key.column)) {
    problems.push({ code: "unknown_column", field: "key", column: mapping.key.column });
  }
  for (const [name, value] of Object.entries(mapping.fields)) {
    const f = fields.get(name);
    if (!f) {
      problems.push({ code: "unknown_field", field: name });
      continue;
    }
    const list = sourcesOf(value);
    const multi =
      f.field.type === "links" ||
      f.field.type === "details" ||
      (f.field.type === "text" && f.field.translatable) ||
      (f.field.type === "relation" && (f.field.target === "tag" || f.field.item !== undefined));
    if (list.length > 1 && !multi) problems.push({ code: "single_source", field: name });
    const seenLocales = new Set<string>();
    for (const s of list) {
      if (s.column !== undefined && !columns.has(s.column)) {
        problems.push({ code: "unknown_column", field: name, column: s.column });
      }
      const localized =
        f.field.type === "links" ||
        f.field.type === "details" ||
        (f.field.type === "text" && f.field.translatable);
      if (s.locale !== undefined) {
        if (!localized) problems.push({ code: "locale_not_allowed", field: name });
        else if (!ctx.enabledLocales.includes(s.locale)) {
          problems.push({ code: "locale_not_enabled", field: name, column: s.column });
        }
      }
      if (f.field.type === "text" && f.field.translatable) {
        const l = s.locale ?? "";
        if (seenLocales.has(l))
          problems.push({ code: "duplicate_locale", field: name, column: s.column });
        seenLocales.add(l);
      }
      if (f.field.type === "relation" && f.field.target === "tag" && !s.kind && s.match !== "id") {
        problems.push({ code: "tag_kind_required", field: name, column: s.column });
      }
      if (s.create && (f.field.type !== "relation" || !NAMED_TARGETS[f.field.target])) {
        problems.push({ code: "create_not_allowed", field: name });
      }
      const item = f.field.type === "relation" ? f.field.item : undefined;
      if (s.billing !== undefined && item?.option !== "billing") {
        problems.push({ code: "option_not_allowed", field: name });
      }
      if (s.role !== undefined && item?.option !== "role") {
        problems.push({ code: "option_not_allowed", field: name });
      }
      const byKey = f.field.type === "relation" && f.field.target === "activity";
      if (s.match === "key" && !byKey)
        problems.push({ code: "match_by_key_not_allowed", field: name });
      if (s.source !== undefined && !(byKey && (s.match ?? "key") === "key")) {
        problems.push({ code: "option_not_allowed", field: name });
      }
    }
  }
  if (mapping.target === "sessions") {
    const has = (n: string) => sourcesOf(mapping.fields[n]).length > 0;
    for (const n of ["startTime", "endTime", "doorsTime"]) {
      if (has(n) && !has("date")) problems.push({ code: "date_required", field: n });
    }
  }
  // Fields an item needs to be created. Session times are checked per row.
  for (const f of fields.values()) {
    if (!f.required) continue;
    if (sourcesOf(mapping.fields[f.name]).length === 0) {
      problems.push({ code: "required_field_unmapped", field: f.name });
    }
  }
  return problems;
}
