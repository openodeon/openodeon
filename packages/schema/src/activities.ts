/**
 * Activities: what is on. A film, a show, a talk, a dance contest: everything descriptive about
 * it, once, however many times it is on.
 *
 * - `ActivityType` belongs to the event: what one of its activities is called ("Film", "Films"),
 *   what its sessions are called ("Screenings"), its fields (a JSON Schema of the custom
 *   collection subset, `collections.ts`) and the roles its participants can have ("Director").
 * - `Activity` belongs to the event, like a participant, so it is reused across editions. It has
 *   a page of its own on the website and a screen in the apps.
 * - `ActivityEntry` puts an activity in one edition, as `LineupEntry` does a participant: its
 *   order, the tags that are that year's (a section, a competition) and whether it is announced.
 *   The activity has no publication state of its own: it is public in an edition exactly when its
 *   entry there is. A session never makes it public.
 * - A `Session` (`entities.ts`) names activities in `activityIds`: the occurrences.
 */
import { z } from "zod";
import {
  descriptionField,
  imageIdField,
  linksField,
  optionalSlugField,
  positionField,
  publication,
  slug,
  tagIdsField,
  text,
  titleField,
  uuid,
} from "./common.ts";
import {
  ROLE_KEYWORD,
  validateCollectionSchema,
  type CollectionCheck,
  type CollectionIssue,
} from "./collections.ts";
import { MINIMUM_AGE_MAX } from "./entities.ts";
import { defineEntity } from "./entity.ts";
import { field, named } from "./fields.ts";
import { msg } from "./i18n.ts";
import { translatable, type Flattened } from "./locale.ts";

/** The most roles a type defines. */
export const ACTIVITY_ROLES_MAX = 50;
/** The most participants an activity lists. */
export const ACTIVITY_PARTICIPANTS_MAX = 200;

/**
 * Checks an activity type's `jsonSchema`: the custom collection subset (`validateCollectionSchema`),
 * without `x-odeon-role` (an activity has its own title, picture, text and links), which is
 * `unsupported_keyword` at the property's `/x-odeon-role`.
 */
export function validateActivityTypeSchema(schema: unknown): CollectionCheck {
  const base = validateCollectionSchema(schema);
  const issues: CollectionIssue[] = base.ok ? [] : [...base.issues];
  const props = (schema as { properties?: unknown } | null)?.properties;
  if (props && typeof props === "object" && !Array.isArray(props)) {
    for (const [name, node] of Object.entries(props as Record<string, unknown>)) {
      if (node && typeof node === "object" && ROLE_KEYWORD in node) {
        const at = `/properties/${name.replace(/~/g, "~0").replace(/\//g, "~1")}/${ROLE_KEYWORD}`;
        issues.push({ path: at, code: "unsupported_keyword" });
      }
    }
  }
  return issues.length ? { ok: false, issues } : { ok: true };
}

/**
 * A role a participant can have in an activity of the type: a stable `key` (what an activity
 * stores, never shown) and a translatable `label` ("Director", "Réalisation").
 */
export const activityRoleSchema = named(
  "ActivityRole",
  z.object({
    key: field(slug, {
      kind: "slug",
      label: msg("field.activityRole.key.label", "Key"),
      help: msg(
        "field.activityRole.key.help",
        "Names the role in activities. It cannot change while an activity uses it.",
      ),
    }),
    label: field(translatable(text), {
      kind: "text",
      label: msg("field.activityRole.label.label", "Name"),
    }),
  }),
  "ActivityRoleItem",
);
export type ActivityRole = z.infer<typeof activityRoleSchema>;

/**
 * A kind of activity of an event: "Film", "Concert", "Workshop". Belongs to the event, the same in
 * every edition, and always public, like a category.
 */
export const ActivityType = defineEntity({
  name: "ActivityType",
  schemaVersion: 1,
  shape: {
    id: uuid,
    name: field(translatable(text), {
      kind: "text",
      label: msg("field.activityType.name.label", "Name"),
      help: msg("field.activityType.name.help", "One activity of this type, e.g. Film."),
      searchable: true,
    }),
    namePlural: field(translatable(text), {
      kind: "text",
      label: msg("field.activityType.namePlural.label", "Plural"),
      help: msg("field.activityType.namePlural.help", "Several of them, e.g. Films."),
    }),
    sessionsName: field(translatable(text).optional(), {
      kind: "text",
      label: msg("field.activityType.sessionsName.label", "Its sessions are called"),
      help: msg(
        "field.activityType.sessionsName.help",
        "The heading over the times it is on, e.g. Screenings or Dates. Leave empty for the standard word.",
      ),
    }),
    // Absent: activities of the type have no fields.
    jsonSchema: field(
      z
        .record(z.string(), z.unknown())
        .refine((s) => validateActivityTypeSchema(s).ok, { message: "unsupported_json_schema" })
        .optional(),
      {
        kind: "json",
        label: msg("field.activityType.jsonSchema.label", "Fields"),
        help: msg(
          "field.activityType.jsonSchema.help",
          "A JSON Schema describing the fields every activity of this type has, such as a country or credits.",
        ),
      },
    ),
    roles: field(
      z
        .array(activityRoleSchema)
        .max(ACTIVITY_ROLES_MAX)
        .refine((rs) => new Set(rs.map((r) => r.key)).size === rs.length, {
          message: "duplicate_role",
        })
        .optional(),
      {
        kind: "list",
        itemKind: "object",
        label: msg("field.activityType.roles.label", "Roles"),
        help: msg(
          "field.activityType.roles.help",
          "What a participant can be in an activity of this type, e.g. Director or Speaker.",
        ),
      },
    ),
    position: positionField(),
  },
});
export type ActivityType = z.infer<typeof ActivityType.schema>;
/** An activity type in the `activity-types` feed: names and role labels flattened to one locale. */
export type ActivityTypeItem = Omit<
  Flattened<ActivityType, "name" | "namePlural" | "sessionsName">,
  "roles"
> & { roles?: { key: string; label: string }[] };

/** A participant of an activity, in the activity's order, with the role it has in it. */
export const activityParticipantSchema = named(
  "ActivityParticipant",
  z.object({
    participantId: field(uuid, {
      kind: "relation",
      ref: "participant",
      label: msg("field.activityParticipant.participantId.label", "Participant"),
    }),
    role: field(slug.optional(), {
      kind: "slug",
      label: msg("field.activityParticipant.role.label", "Role"),
      help: msg(
        "field.activityParticipant.role.help",
        "One of the roles of the activity's type. Leave empty for none.",
      ),
    }),
  }),
);
export type ActivityParticipant = z.infer<typeof activityParticipantSchema>;

/**
 * A film, a show, a talk, a contest. Belongs to the event, so it is reused across editions;
 * `ActivityEntry` places it in one edition.
 *
 * `data` holds the values of its type's fields, checked with `validateCollectionItem` against the
 * type's `jsonSchema` by whoever writes it (it needs the type), and flattened like a custom item's
 * when served. Without a type there is no `data` and no participant has a role. A participant
 * may be listed twice with two roles, never twice with the same one.
 */
export const Activity = defineEntity({
  name: "Activity",
  schemaVersion: 1,
  shape: {
    id: uuid,
    activityTypeId: field(uuid.optional(), {
      kind: "relation",
      ref: "activityType",
      label: msg("field.activity.activityTypeId.label", "Type"),
    }),
    title: titleField(),
    slug: optionalSlugField(),
    description: descriptionField(),
    // A square on its page, in a list and as a schedule row's picture.
    imageId: imageIdField({ width: 1600, height: 1600 }),
    data: field(z.record(z.string(), z.unknown()).optional(), {
      kind: "json",
      label: msg("field.activity.data.label", "Fields"),
      searchable: true,
    }),
    durationMinutes: field(z.int().min(1).optional(), {
      kind: "number",
      label: msg("field.activity.durationMinutes.label", "Length"),
      help: msg("field.activity.durationMinutes.help", "In minutes."),
      min: 1,
    }),
    minimumAge: field(z.int().min(0).max(MINIMUM_AGE_MAX).optional(), {
      kind: "number",
      label: msg("field.activity.minimumAge.label", "Minimum age"),
      help: msg(
        "field.activity.minimumAge.help",
        "Shown as 18+. Leave empty for all ages. A session can set its own.",
      ),
      min: 0,
      max: MINIMUM_AGE_MAX,
    }),
    participants: field(
      z
        .array(activityParticipantSchema)
        .max(ACTIVITY_PARTICIPANTS_MAX)
        .refine(
          (ps) => new Set(ps.map((p) => `${p.participantId} ${p.role ?? ""}`)).size === ps.length,
          { message: "duplicate_participant" },
        )
        .optional(),
      {
        kind: "list",
        itemKind: "object",
        label: msg("field.activity.participants.label", "Participants"),
        searchable: true,
      },
    ),
    links: linksField(),
    tagIds: tagIdsField(),
  },
  refine: [
    { path: "data", check: (a) => a.data === undefined || a.activityTypeId !== undefined },
    {
      path: "participants",
      check: (a) =>
        a.activityTypeId !== undefined || (a.participants ?? []).every((p) => p.role === undefined),
    },
  ],
});
export type Activity = z.infer<typeof Activity.schema>;

/** An activity in an edition, which exists before any session does. */
export const ActivityEntry = defineEntity({
  name: "ActivityEntry",
  schemaVersion: 1,
  shape: {
    id: uuid,
    editionId: uuid,
    activityId: field(uuid, {
      kind: "relation",
      ref: "activity",
      label: msg("field.activityEntry.activityId.label", "Activity"),
      searchable: true,
    }),
    position: positionField(),
    tagIds: tagIdsField(),
    ...publication(),
  },
});
export type ActivityEntry = z.infer<typeof ActivityEntry.schema>;

/**
 * An activity in the `activities` feed of an edition: the activity flattened to one locale (its
 * `data` with `flattenCollectionItem` against its type's schema), with its entry's `position`, and
 * `tagIds` the union of both (the activity's first, then the entry's, without repeats). Served
 * while the entry is public.
 */
export const activityItemSchema = named(
  "ActivityItem",
  Activity.itemSchema.extend({ position: ActivityEntry.schema.shape.position }),
);
export type ActivityItem = Flattened<Activity, "title" | "slug" | "description" | "links"> &
  Pick<ActivityEntry, "position">;

/** Builds a feed item from an activity already flattened to one locale and its entry. */
export function activityItem(
  activity: Omit<ActivityItem, "position">,
  entry: Pick<ActivityEntry, "position" | "tagIds">,
): ActivityItem {
  const tagIds = [...new Set([...(activity.tagIds ?? []), ...(entry.tagIds ?? [])])];
  const { tagIds: _t, ...rest } = activity;
  return { ...rest, ...(tagIds.length ? { tagIds } : {}), position: entry.position };
}
