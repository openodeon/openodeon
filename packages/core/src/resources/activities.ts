/**
 * Activities: what is on, once, however many sessions name it.
 *
 * - An activity type's `jsonSchema` is the custom collection subset without `x-odeon-role`
 *   (checked by the entity schema). Its `x-odeon-order` is completed on every write, as a
 *   collection's is. A type a live activity names cannot be deleted (`409 in_use`).
 * - An activity's `data` is checked against its type's schema (`400 invalid_data`, with `path`
 *   and `issue` as for a custom item) and its references against live items of the event; each
 *   participant's `role` against the type's role keys (`422 role_not_found` on `participants`).
 *   `participants` lives in `activity_participants`. A slug is made from the title when a write
 *   gives none.
 * - Writing an activity entry adds lineup entries, at the end, for the activity's participants
 *   that have none in its edition, with the entry's publication state; so does writing an
 *   activity's participants, in every edition it has a live entry in. An entry that exists is
 *   left as it is.
 * - Translatable text below the top level is tracked and translated as fields named by a path:
 *   an activity type's role labels (`roles:<key>:label`) and the `x-odeon-translatable`
 *   properties of an activity's `data` by its type's schema (`data:<property>`), beside the
 *   top-level translatable fields. A translator may change them outside the source locale.
 */
import type { Tx } from "@openodeon/db";
import {
  canonicalJson,
  collectionPropertyOrder,
  ORDER_KEYWORD,
  type ActivityParticipant,
  type ActivityRole,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { ServiceError } from "../errors.ts";
import type { TranslatableValues } from "../write/translations.ts";
import { checkData, checkDataRefs, translatableProps } from "./collections.ts";
import type { Doc, ResourceHooks, TranslationsAt } from "./define.ts";
import { addMissingEntries, changed, checkParticipants, fillSlug, LINEUP } from "./festival.ts";
import { pgArray } from "./store.ts";

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const NO_FIELDS = { type: "object", properties: {}, additionalProperties: false };

type TextMap = Record<string, unknown>;
const DATA = "data:";
const ROLE = /^roles:([^:]+):label$/;
const rolesOf = (d: Doc) => (d.roles as ActivityRole[] | undefined) ?? [];

/** The top-level translatable fields of a document. */
function topLevel(def: TranslationsAt["def"], doc: Doc): TranslatableValues {
  return Object.fromEntries(
    def.translatable.map((f) => [f, isObject(doc[f]) ? (doc[f] as TextMap) : undefined]),
  );
}

/** An activity type's translatable values: its fields, and its roles' labels by key. */
export function activityTypeTexts(def: TranslationsAt["def"], doc: Doc): TranslatableValues {
  const out = topLevel(def, doc);
  for (const r of rolesOf(doc)) out[`roles:${r.key}:label`] = r.label as TextMap;
  return out;
}

/**
 * An activity's translatable values: its fields, and the `x-odeon-translatable` properties of its
 * `data` by its type's schema (`schema`).
 */
export function activityTexts(
  def: TranslationsAt["def"],
  doc: Doc,
  schema: unknown,
): TranslatableValues {
  const out = topLevel(def, doc);
  const data = isObject(doc.data) ? doc.data : {};
  for (const p of translatableProps(schema)) {
    out[`${DATA}${p}`] = isObject(data[p]) ? data[p] : undefined;
  }
  return out;
}

/**
 * Sets the whole value (every locale, or none with `undefined`) of a translatable field of an
 * activity or an activity type, its path included, in place. False for a role that is not there.
 */
export function setActivityText(doc: Doc, field: string, map: TextMap | undefined): boolean {
  const role = ROLE.exec(field);
  if (role) {
    const r = rolesOf(doc).find((x) => x.key === role[1]);
    if (!r) return false;
    (r as { label: unknown }).label = map ?? {};
    return true;
  }
  if (field.startsWith(DATA)) {
    const data = (isObject(doc.data) ? doc.data : (doc.data = {})) as Json;
    if (map === undefined) delete data[field.slice(DATA.length)];
    else data[field.slice(DATA.length)] = map;
    return true;
  }
  if (map === undefined) delete doc[field];
  else doc[field] = map;
  return true;
}

/** Whether `prev` and `doc` differ only outside `source` in the values `texts` lists. */
function onlyOutside(
  prev: Doc,
  doc: Doc,
  texts: (d: Doc) => TranslatableValues,
  source: string | null,
): boolean {
  if (source === null) return false;
  const sourceOnly = (d: Doc) => {
    const copy = structuredClone(d);
    for (const [field, map] of Object.entries(texts(d))) {
      const v = map?.[source];
      setActivityText(copy, field, v === undefined ? undefined : { [source]: v });
    }
    return canonicalJson(copy);
  };
  return sourceOnly(prev) === sourceOnly(doc);
}

export const activityTypeHooks: ResourceHooks = {
  translations: (doc, _owner, { def }) => activityTypeTexts(def, doc),
  onlyTranslations: (prev, doc, owner, { def }) =>
    onlyOutside(prev, doc, (d) => activityTypeTexts(def, d), owner.sourceLocale),
  async check({ w, op, doc }) {
    if (op === "delete") {
      const r = await w.tx.execute(sql`SELECT 1 FROM activities
        WHERE activity_type_id = ${doc.id as string} AND deleted_at IS NULL LIMIT 1`);
      if (r.rows.length) throw new ServiceError("in_use", 409);
      return;
    }
    // The document is written after this hook: complete the property order in place.
    if (isObject(doc.jsonSchema) && ORDER_KEYWORD in doc.jsonSchema) {
      doc.jsonSchema = {
        ...doc.jsonSchema,
        [ORDER_KEYWORD]: collectionPropertyOrder(doc.jsonSchema),
      };
    }
  },
};

/** An activity type's schema and role keys, or null when it has none of them. */
async function typeOf(
  tx: Tx,
  id: unknown,
): Promise<{ jsonSchema: Json | null; roles: string[] } | null> {
  if (typeof id !== "string") return null;
  const [r] = (
    await tx.execute(sql`SELECT json_schema, roles FROM activity_types
      WHERE id = ${id} AND deleted_at IS NULL`)
  ).rows as { json_schema: Json | null; roles: { key: string }[] | null }[];
  return r ? { jsonSchema: r.json_schema, roles: (r.roles ?? []).map((x) => x.key) } : null;
}

const participantsOf = (d: Doc | null) =>
  (d?.participants as ActivityParticipant[] | undefined) ?? [];

/** The editions an activity has a live entry in, with the entry's publication state. */
async function liveEntries(tx: Tx, activityId: string): Promise<Doc[]> {
  const rows = (
    await tx.execute(sql`SELECT id, edition_id, status,
        to_char(published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS published_at
      FROM activity_entries WHERE activity_id = ${activityId} AND deleted_at IS NULL`)
  ).rows as { id: string; edition_id: string; status: string; published_at: string | null }[];
  return rows.map((r) => ({
    id: r.id,
    editionId: r.edition_id,
    status: r.status,
    ...(r.published_at ? { publishedAt: r.published_at } : {}),
  }));
}

export const activityHooks: ResourceHooks = {
  prepare: fillSlug("activity"),
  async translations(doc, _owner, { tx, def }) {
    return activityTexts(def, doc, (await typeOf(tx, doc.activityTypeId))?.jsonSchema);
  },
  async onlyTranslations(prev, doc, owner, { tx, def }) {
    if (changed(prev.activityTypeId, doc.activityTypeId)) return false;
    const schema = (await typeOf(tx, doc.activityTypeId))?.jsonSchema;
    return onlyOutside(prev, doc, (d) => activityTexts(def, d, schema), owner.sourceLocale);
  },
  async check({ w, op, owner, doc, prev }) {
    if (op === "delete") return;
    const typeChanged = changed(prev?.activityTypeId, doc.activityTypeId);
    const dataChanged = typeChanged || changed(prev?.data, doc.data);
    const listChanged = typeChanged || changed(prev?.participants, doc.participants);
    if (!dataChanged && !listChanged) return;
    // The type itself is a reference, checked before this hook.
    const type = await typeOf(w.tx, doc.activityTypeId);
    if (dataChanged && doc.data !== undefined) {
      // A type without fields takes none.
      checkData(type?.jsonSchema ?? NO_FIELDS, doc.data);
      await checkDataRefs(w.tx, owner, type?.jsonSchema, doc.data);
    }
    if (listChanged) {
      const roles = new Set(type?.roles ?? []);
      if (participantsOf(doc).some((p) => p.role !== undefined && !roles.has(p.role))) {
        throw new ServiceError("role_not_found", 422, { field: "participants" });
      }
      await checkParticipants(w.tx, owner, doc.participants, prev?.participants, "participants");
    }
  },
  searchRelation: (_field, ids) =>
    sql`t.id IN (SELECT ap.activity_id FROM activity_participants ap WHERE ap.participant_id IN (${ids}))`,
  async readMany(tx, docs) {
    const rows = (
      await tx.execute(sql`
        SELECT activity_id, participant_id, role FROM activity_participants
        WHERE activity_id = ANY(${pgArray(docs.map((d) => d.id as string))}::uuid[])
        ORDER BY activity_id, position`)
    ).rows as { activity_id: string; participant_id: string; role: string | null }[];
    const by = new Map<string, ActivityParticipant[]>();
    for (const r of rows) {
      by.set(r.activity_id, [
        ...(by.get(r.activity_id) ?? []),
        { participantId: r.participant_id, ...(r.role ? { role: r.role } : {}) },
      ]);
    }
    for (const d of docs) {
      const list = by.get(d.id as string);
      if (list?.length) d.participants = list;
    }
  },
  async after({ w, op, owner, doc, prev }) {
    if (op === "delete" || op === "restore") return;
    if (!changed(prev?.participants, doc.participants)) return;
    const id = doc.id as string;
    const list = participantsOf(doc);
    await w.tx.execute(sql`DELETE FROM activity_participants WHERE activity_id = ${id}`);
    if (list.length) {
      await w.tx.execute(sql`
        INSERT INTO activity_participants
          (org_id, event_id, activity_id, participant_id, role, position)
        SELECT ${w.ctx.orgId}, ${owner.eventId}, ${id}, p.id, nullif(p.role, ''), p.ord::integer
        FROM unnest(${pgArray(list.map((p) => p.participantId))}::uuid[],
          ${pgArray(list.map((p) => p.role ?? ""))}::text[]) WITH ORDINALITY AS p(id, role, ord)`);
    }
    // What an activity names is in every edition it is in.
    const ids = list.map((p) => p.participantId);
    for (const entry of await liveEntries(w.tx, id)) {
      await addMissingEntries(
        w,
        { eventId: owner.eventId!, editionId: entry.editionId as string },
        LINEUP,
        ids,
        entry,
        { activity_entry: entry.id as string },
      );
    }
  },
};

export const activityEntryHooks: ResourceHooks = {
  async after({ w, op, owner, doc }) {
    if (op === "delete" || op === "restore") return;
    const ids = (
      (
        await w.tx.execute(sql`SELECT participant_id FROM activity_participants
          WHERE activity_id = ${doc.activityId as string} ORDER BY position`)
      ).rows as { participant_id: string }[]
    ).map((r) => r.participant_id);
    await addMissingEntries(
      w,
      { eventId: owner.eventId!, editionId: owner.editionId! },
      LINEUP,
      ids,
      doc,
      { activity_entry: doc.id as string },
    );
  },
};
