/**
 * What an import mapping may name for each target, read from the entity schemas as the
 * server does (`targetFields` in packages/core): every described field of the entity except its
 * id, version, owner and publication fields and an activity's `data`, plus the session date and
 * times (start, end, doors) kept in separate columns and a participant's billing rank. A session's
 * or an activity's participants are a relation to participants, each source with the billing or
 * the role of those it names. The server checks the mapping again
 * (`mappingProblems`); this only builds the editor.
 */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import {
  Activity,
  Article,
  Faq,
  Participant,
  Partner,
  Place,
  Session,
  Tag,
  Category,
} from "@openodeon/schema";
import type { ImportFieldSource, ImportMapping } from "@openodeon/sdk";
import type { z } from "zod";
import { describeEntity, type FieldDesc, type Label } from "../forms/describe.ts";

export type ImportTarget = ImportMapping["target"];

export const TARGETS: Record<ImportTarget, { schema: z.ZodObject; edition: boolean }> = {
  sessions: { schema: Session.schema, edition: true },
  activities: { schema: Activity.schema, edition: false },
  participants: { schema: Participant.schema, edition: false },
  places: { schema: Place.schema, edition: false },
  categories: { schema: Category.schema, edition: false },
  tags: { schema: Tag.schema, edition: false },
  partners: { schema: Partner.schema, edition: false },
  faqs: { schema: Faq.schema, edition: false },
  articles: { schema: Article.schema, edition: false },
};

export const VIRTUAL: Record<string, MessageDescriptor> = {
  date: msg("admin.import.field.date", "Date"),
  startTime: msg("admin.import.field.start_time", "Start time"),
  endTime: msg("admin.import.field.end_time", "End time"),
  doorsTime: msg("admin.import.field.doors_time", "Doors time"),
  rank: msg("admin.import.field.rank", "Billing rank on the lineup"),
};

// An activity's `data` is its type's fields: JSON, which a column does not map onto.
const SKIP = new Set(["id", "schemaVersion", "status", "publishedAt", "position", "data"]);

export interface TargetField {
  name: string;
  label: Label;
  /** How sources of this field are edited. */
  type:
    | "text"
    | "translatable"
    | "links"
    | "details"
    | "relation"
    | "tags"
    | "media"
    | "enum"
    | "number"
    | "boolean"
    | "date"
    | "datetime"
    | "time";
  /** Relations: the target, and whether it holds a list. */
  ref?: string;
  many?: boolean;
  slug?: boolean;
  required: boolean;
  desc?: FieldDesc;
}

/** A session's or an activity's participants: a list of objects, mapped as a relation. */
const PARTICIPANTS: FieldDesc = {
  name: "participants",
  kind: "relation",
  label: { text: "" },
  translatable: false,
  required: false,
  multiple: true,
  ref: "participant",
};

function typeOf(f: FieldDesc): TargetField["type"] {
  if (f.kind === "links") return "links";
  if (f.kind === "details") return "details";
  if (f.translatable) return "translatable";
  if (f.kind === "tags") return "tags";
  if (f.kind === "media") return "media";
  if (f.kind === "relation") return "relation";
  if (f.kind === "enum") return "enum";
  if (f.kind === "number") return "number";
  if (f.kind === "boolean") return "boolean";
  if (f.kind === "date") return "date";
  if (f.kind === "datetime") return "datetime";
  if (f.kind === "time") return "time";
  return "text";
}

const cache = new Map<ImportTarget, TargetField[]>();

export function targetFields(target: ImportTarget): TargetField[] {
  const hit = cache.get(target);
  if (hit) return hit;
  const shape = TARGETS[target].schema.shape as Record<string, z.ZodType>;
  const out: TargetField[] = describeEntity(TARGETS[target].schema)
    .filter((f) => !SKIP.has(f.name))
    .map((f) => (f.name === "participants" ? { ...PARTICIPANTS, label: f.label } : f))
    .map((f) => ({
      name: f.name,
      label: f.label,
      type: typeOf(f),
      ...(f.ref ? { ref: f.ref } : {}),
      many: f.multiple,
      slug: f.kind === "slug",
      required: !shape[f.name]!.safeParse(undefined).success,
      desc: f,
    }));
  if (target === "sessions") {
    out.push(
      { name: "date", label: VIRTUAL.date!, type: "date", required: false },
      { name: "startTime", label: VIRTUAL.startTime!, type: "time", required: false },
      { name: "endTime", label: VIRTUAL.endTime!, type: "time", required: false },
      { name: "doorsTime", label: VIRTUAL.doorsTime!, type: "time", required: false },
    );
  }
  if (target === "participants") {
    out.push({ name: "rank", label: VIRTUAL.rank!, type: "number", required: false });
  }
  cache.set(target, out);
  return out;
}

/** Fields that take several sources: one per language, link, detail or tag group. */
export const multiSource = (f: TargetField) =>
  f.type === "translatable" || f.type === "links" || f.type === "details" || f.type === "tags";

/** Fields whose sources name a language. */
export const localized = (f: TargetField) =>
  f.type === "translatable" || f.type === "links" || f.type === "details";

/** Relation targets the server can find by name and create when missing. */
export const NAMED = new Set(["participant", "place", "category", "tag", "activityType"]);

export const sourcesOf = (
  v: ImportFieldSource | ImportFieldSource[] | undefined,
): ImportFieldSource[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
