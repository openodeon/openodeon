/**
 * What differs per entity of the festival pack: what a session names (its activities and
 * participants), the entries that put them and its place in its edition, cycles and media files.
 * The touches that keep sessions served with what they name are triggers (baseline migration).
 */
import type { Tx } from "@openodeon/db";
import {
  ActivityEntry,
  canonicalEqual,
  isUuidShaped,
  LineupEntry,
  PlaceEntry,
} from "@openodeon/schema";
import { sql, type SQL } from "drizzle-orm";
import { ServiceError } from "../errors.ts";
import { slugify } from "../import/convert.ts";
import { assertEventRoom } from "../limits/index.ts";
import { MEDIA_TYPES } from "../media/types.ts";
import { mediaVariantsPrefix } from "../media/urls.ts";
import type { Doc, HookArgs, ListFilterSpec, Owner, ResourceHooks, Row } from "./define.ts";
import { checkIds } from "./owner.ts";
import { checkLocalesAgainstSlugs } from "./pages.ts";
import { checkPromoImageAlt, checkPromoImageDelete } from "./promos.ts";
import { pgArray } from "./store.ts";
import { refreshLater } from "../tickets/derive.ts";

export const changed = (a: unknown, b: unknown) => !canonicalEqual(a, b);

/** Throws 422 `cycle` when following `column` up from `start` reaches `self`. */
export async function checkCycle(
  tx: Tx,
  table: "participants" | "places",
  column: "member_of_id" | "parent_id",
  self: string,
  start: string | undefined,
  field: string,
): Promise<void> {
  if (!start) return;
  const t = sql.raw(table);
  const c = sql.raw(column);
  const r = await tx.execute(sql`
    WITH RECURSIVE up(id, next, depth) AS (
      SELECT id, ${c}, 1 FROM ${t} WHERE id = ${start}
      UNION ALL
      SELECT x.id, x.${c}, up.depth + 1 FROM ${t} x JOIN up ON x.id = up.next WHERE up.depth < 10000
    ) SELECT 1 FROM up WHERE id = ${self} LIMIT 1`);
  if (r.rows.length) throw new ServiceError("cycle", 422, { field });
}

/** The longest slug the server makes from a name; a longer one can still be written. */
const SLUG_MAX = 80;

/** Where a slug must be unique: an event's participants, its activities or its places. */
export interface SlugScope {
  entityType: "participant" | "activity" | "place";
  eventId: string;
}

/**
 * A slug no live item of the type holds in its event and locale: `base`, else `base-2`, `base-3`
 * and so on. Writers making one for the same scope and locale take turns, so two of them never
 * pick the same; the slugs table still has the last word.
 */
async function freeSlug(tx: Tx, scope: SlugScope, locale: string, base: string): Promise<string> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`slug:${scope.eventId}:${scope.entityType}:${locale}`}, 0))`,
  );
  const taken = new Set(
    (
      (
        await tx.execute(sql`
          SELECT slug FROM slugs WHERE event_id = ${scope.eventId}
            AND entity_type = ${scope.entityType}
            AND locale = ${locale} AND (slug = ${base} OR slug LIKE ${`${base}-%`})`)
      ).rows as { slug: string }[]
    ).map((r) => r.slug),
  );
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

/**
 * The slug of a participant, activity or place that has none, in the event's default locale: made
 * from its name (an activity's title) in that locale, else from its name in the first other locale
 * that gives one, else the entity type (a name in a script `slugify` has no letters for).
 */
export async function slugFromName(
  tx: Tx,
  scope: SlugScope,
  locale: string,
  name: unknown,
): Promise<Record<string, string>> {
  const names = (name ?? {}) as Record<string, string>;
  const candidates = [
    names[locale],
    ...Object.keys(names)
      .sort()
      .map((l) => names[l]),
  ];
  const base =
    candidates
      .map((n) =>
        slugify(n ?? "")
          .slice(0, SLUG_MAX)
          .replace(/-+$/, ""),
      )
      .find(Boolean) ?? scope.entityType;
  return { [locale]: await freeSlug(tx, scope, locale, base) };
}

export const fillSlug =
  (entityType: SlugScope["entityType"]): ResourceHooks["prepare"] =>
  async ({ w, owner, doc }) => {
    if (Object.keys((doc.slug as object | undefined) ?? {}).length) return;
    if (!owner.eventId || !owner.sourceLocale) return;
    doc.slug = await slugFromName(
      w.tx,
      { entityType, eventId: owner.eventId },
      owner.sourceLocale,
      entityType === "activity" ? doc.title : doc.name,
    );
  };

export const participantHooks: ResourceHooks = {
  prepare: fillSlug("participant"),
  async check({ w, doc, prev }) {
    if (changed(prev?.memberOfId, doc.memberOfId)) {
      await checkCycle(
        w.tx,
        "participants",
        "member_of_id",
        doc.id as string,
        doc.memberOfId as string | undefined,
        "memberOfId",
      );
    }
  },
};

export const placeHooks: ResourceHooks = {
  prepare: fillSlug("place"),
  async check({ w, doc, prev }) {
    if (changed(prev?.parentId, doc.parentId)) {
      await checkCycle(
        w.tx,
        "places",
        "parent_id",
        doc.id as string,
        doc.parentId as string | undefined,
        "parentId",
      );
    }
  },
};

export const mediaHooks: ResourceHooks = {
  // The file goes with the last media item made from it (the same bytes uploaded twice are one
  // file), unless an import was read from it. Its bytes are removed once that is committed, and so
  // are the variants rendered of the item, which are kept under its own id.
  async purged({ w, doc, host, afterCommit }) {
    const variants = host?.deleteFiles;
    if (variants) {
      const prefix = `${mediaVariantsPrefix(w.ctx.orgId)}${doc.id as string}/`;
      afterCommit(() => variants(prefix));
    }
    const gone = (
      await w.tx.execute(sql`DELETE FROM files f WHERE f.id = ${doc.fileId as string}
        AND NOT EXISTS (SELECT 1 FROM media m WHERE m.file_id = f.id)
        AND NOT EXISTS (SELECT 1 FROM imports i WHERE i.file_id = f.id)
        RETURNING f.key`)
    ).rows as { key: string }[];
    const remove = host?.deleteFile;
    if (remove) for (const f of gone) afterCommit(() => remove(f.key));
  },
  // An item's ThumbHash is its file's, whatever the write says.
  async prepare({ w, doc }) {
    const [file] = (
      await w.tx.execute(sql`SELECT thumbhash FROM files WHERE id::text = ${String(doc.fileId)}`)
    ).rows as { thumbhash: string | null }[];
    if (file?.thumbhash) doc.thumbhash = file.thumbhash;
    else delete doc.thumbhash;
  },
  async after({ w, op, doc, host }) {
    if (op === "create") host?.mediaAdded?.(w.ctx.orgId, doc.id as string);
  },
  async check({ w, op, doc, prev }) {
    // A promo's image (promos.ts).
    if (op === "delete") return checkPromoImageDelete(w.tx, doc.id as string);
    if (prev && changed(prev.alt, doc.alt))
      await checkPromoImageAlt(w.tx, doc.id as string, doc.alt);
    if (prev && !changed(prev.fileId, doc.fileId)) return;
    const r = await w.tx.execute(
      sql`SELECT content_type, size::float8 AS size, width, height
          FROM files WHERE id = ${doc.fileId as string}`,
    );
    const file = r.rows[0] as
      | { content_type: string; size: number; width: number | null; height: number | null }
      | undefined;
    if (!file) throw new ServiceError("reference_not_found", 422, { field: "fileId" });
    // A media item describes its file: its type and its size. A file of a library type is one
    // the server sniffed and inspected when it stored it; the host guarantees it.
    if (!MEDIA_TYPES.includes(file.content_type)) {
      throw new ServiceError("unsupported_type", 422, { field: "fileId" });
    }
    if (file.content_type !== doc.contentType) {
      throw new ServiceError("file_mismatch", 422, { field: "contentType" });
    }
    if (file.size !== doc.size) throw new ServiceError("file_mismatch", 422, { field: "size" });
    // An image's size in pixels is the one read from its bytes, which variants are cut from.
    if (file.width !== null && file.height !== null) {
      if (doc.width !== file.width) {
        throw new ServiceError("file_mismatch", 422, { field: "width" });
      }
      if (doc.height !== file.height) {
        throw new ServiceError("file_mismatch", 422, { field: "height" });
      }
    }
  },
};

/** The most ids one read of the media list names. */
export const MEDIA_IDS_MAX = 100;

export const mediaFilters: Record<string, ListFilterSpec> = {
  ids: {
    type: "text",
    description: `Only these media items: up to ${MEDIA_IDS_MAX} ids (uuid) separated by commas. An id that names no live item of the organization is left out of the answer. With more ids than \`limit\`, the rest comes in the next pages.`,
    where: (v) => {
      const ids = v.split(",");
      if (ids.length > MEDIA_IDS_MAX || !ids.every(isUuidShaped)) {
        throw new ServiceError("invalid_query", 400, { field: "ids" });
      }
      return sql`t.id = ANY(${pgArray(ids)}::uuid[])`;
    },
  },
  usedInEvent: {
    type: "uuid",
    description:
      "Only media used in this event (uuid): what its items, those of its editions, its custom items, its site and its app refer to, as the usage of an item (`GET /v1/media/{id}/usage`) names them with this `eventId`. The library itself belongs to the organization.",
    // Imported here: the references are read from the resource definitions, which import this file.
    whereIn: async (tx, eventId) => {
      const { eventMediaQuery } = await import("../media/references.ts");
      return sql`t.id::text IN (${await eventMediaQuery(tx, eventId)})`;
    },
  },
};

/** A list filter's date (`YYYY-MM-DD`); any other value is `400 invalid_query` on the filter. */
function listDate(name: string, v: string): string {
  const d = new Date(`${v}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(v) ||
    Number.isNaN(d.getTime()) ||
    !d.toISOString().startsWith(v)
  ) {
    throw new ServiceError("invalid_query", 400, { field: name });
  }
  return v;
}

/** The instant festival day `day` of the session's edition starts. */
const dayStartOf = (day: string | SQL) =>
  sql`(SELECT odeon_day_start(${day}::date, ed.time_zone, ed.day_starts_at)
    FROM editions ed WHERE ed.id = t.edition_id)`;

/**
 * The sessions whose festival day is on or after `from` and on or before `to` (either may be
 * absent), the rule of a query's `from` and `to`: a timed session by its start in its edition's
 * days, an untimed one by its `day`. A session with neither matches no bound.
 */
function sessionDays(from: string | undefined, to: string | undefined): SQL {
  const timed: SQL[] = [];
  const untimed: SQL[] = [];
  if (from !== undefined) {
    timed.push(sql`t.starts_at >= ${dayStartOf(from)}`);
    untimed.push(sql`t.day >= ${from}::date`);
  }
  if (to !== undefined) {
    timed.push(sql`t.starts_at < ${dayStartOf(sql`(${to}::date + 1)`)}`);
    untimed.push(sql`t.day <= ${to}::date`);
  }
  return sql`CASE WHEN t.starts_at IS NOT NULL THEN ${sql.join(timed, sql` AND `)}
    ELSE coalesce(${sql.join(untimed, sql` AND `)}, false) END`;
}

/**
 * The sessions list's own filters: a window of festival days (`from`, `to`, `season`), whether a
 * session is over (`when`), how far it is scheduled (`timing`), where and in which category it is
 * (`place`, `category`), and which activity it names (`activity`).
 */
export const sessionFilters: Record<string, ListFilterSpec> = {
  activity: {
    type: "uuid",
    description:
      "Only sessions that name this activity (uuid) in `activityIds`, wherever it is in the list.",
    where: (v) =>
      sql`t.id IN (SELECT sa.session_id FROM session_activities sa WHERE sa.activity_id = ${v})`,
  },
  place: {
    type: "uuid",
    description: "Only sessions at this place (uuid).",
    where: (v) => sql`t.place_id = ${v}`,
  },
  category: {
    type: "uuid",
    description: "Only sessions of this category (uuid).",
    where: (v) => sql`t.category_id = ${v}`,
  },
  from: {
    type: "text",
    description:
      "Only sessions whose festival day is on or after this date (`YYYY-MM-DD`), in their edition's time zone and day start: a timed session by its start, an untimed one by its `day`. A session with neither is left out.",
    where: (v) => sessionDays(listDate("from", v), undefined),
  },
  to: {
    type: "text",
    description:
      "Only sessions whose festival day is on or before this date (`YYYY-MM-DD`), the rule of `from`.",
    where: (v) => sessionDays(undefined, listDate("to", v)),
  },
  season: {
    type: "uuid",
    description:
      "Only sessions whose festival day is within this season (uuid), from its first to its last day, the rule of `from` and `to`. A season that does not exist or is deleted matches nothing.",
    whereIn: async (tx, id) => {
      const [season] = (
        await tx.execute(sql`SELECT starts_on::text AS starts_on, ends_on::text AS ends_on
          FROM seasons WHERE id = ${id} AND deleted_at IS NULL`)
      ).rows as { starts_on: string; ends_on: string }[];
      return season ? sessionDays(season.starts_on, season.ends_on) : sql`false`;
    },
  },
  when: {
    type: ["upcoming", "past"],
    description:
      "`past`: sessions that have ended, or started when they have no end, as a query's `when: past` has it. `upcoming`: every other session, those without a time included, so that a session still to be scheduled is listed.",
    where: (v) =>
      v === "past"
        ? sql`(t.starts_at IS NOT NULL AND coalesce(t.ends_at, t.starts_at) <= now())`
        : sql`(t.starts_at IS NULL OR coalesce(t.ends_at, t.starts_at) > now())`,
  },
  timing: {
    type: ["timed", "day", "none"],
    description:
      "`timed`: sessions with a start time. `day`: sessions with a day and no time. `none`: sessions with neither, not scheduled yet.",
    where: (v) =>
      v === "timed"
        ? sql`t.starts_at IS NOT NULL`
        : v === "day"
          ? sql`(t.starts_at IS NULL AND t.day IS NOT NULL)`
          : sql`(t.starts_at IS NULL AND t.day IS NULL)`,
  },
};

/**
 * Whether the event of `owner` has a live edition other than `id`. Locks the event's row first, so
 * two writes making a venue's edition take turns.
 */
async function hasOtherEdition(tx: Tx, eventId: string, id: string): Promise<boolean> {
  await tx.execute(sql`SELECT 1 FROM events WHERE id = ${eventId} FOR UPDATE`);
  const r = await tx.execute(sql`SELECT 1 FROM editions
    WHERE event_id = ${eventId} AND deleted_at IS NULL AND id <> ${id} LIMIT 1`);
  return r.rows.length > 0;
}

/**
 * The dates of an edition follow its event: a perpetual event's (a venue's) has neither, a dated
 * event's has both (the schema already wants both or neither, the last not before the first). A
 * venue has exactly one edition: a second is refused, and so is deleting it.
 *
 * An edition the website shows something of cannot be deleted: a block of the live version whose
 * query names it (`DataQuery.edition`) would go empty, and its items' pages with it. The block is
 * removed or pointed elsewhere, and the site published, first.
 */
export const editionHooks: ResourceHooks = {
  async check({ w, op, doc, owner }) {
    const venue = owner.perpetual === true;
    if (op === "create" || op === "update") {
      const dated = doc.startsOn !== undefined;
      if (venue && dated) throw new ServiceError("venue_edition_dates", 422, { field: "startsOn" });
      if (!venue && !dated) {
        throw new ServiceError("edition_dates_required", 422, { field: "startsOn" });
      }
    }
    if (venue && (op === "create" || op === "restore")) {
      if (await hasOtherEdition(w.tx, owner.eventId!, doc.id as string)) {
        throw new ServiceError("venue_edition_exists", 409);
      }
    }
    if (op !== "delete") return;
    if (venue) throw new ServiceError("venue_edition_required", 409);
    const id = doc.id as string;
    const named = await w.tx.execute(sql`
      SELECT 1 FROM sites s
      JOIN site_versions v ON v.event_id = s.event_id AND v.version = s.live_version
      JOIN editions ed ON ed.event_id = s.event_id
      WHERE ed.id = ${id} AND jsonb_path_exists(
        v.body, '$.pages[*].blocks.** ? (@.edition == $id)', jsonb_build_object('id', ${id}::text))
      LIMIT 1`);
    if (named.rows.length) throw new ServiceError("edition_in_use", 409);
  },
  async after({ w, op, doc, prev }) {
    // The end of a pass's or day ticket's sale follows the edition's last day and its clock
    // (`passSaleUntil`): their feed items are served again.
    if (
      op === "update" &&
      (doc.endsOn !== prev?.endsOn ||
        doc.timeZone !== prev?.timeZone ||
        doc.dayStartsAt !== prev?.dayStartsAt)
    ) {
      await w.tx.execute(sql`UPDATE ticket_types SET seq = seq
        WHERE edition_id = ${doc.id as string} AND scope <> 'session' AND deleted_at IS NULL`);
    }
  },
};

/**
 * A venue's one edition is made with it, from the create's `edition` (its time zone and when its
 * days start), named like the event. A dated event makes its editions afterwards, so its create
 * takes no `edition`.
 */
export const eventHooks: ResourceHooks = {
  select: sql`t.default_locale AS _default_locale, to_jsonb(t.enabled_locales) AS _enabled_locales,
    odeon_current_edition(t.id) AS _resolved_edition_id, odeon_event_products(t.id) AS _products`,
  async check({ w, op, doc, prev, input }) {
    if (op === "create" && (doc.perpetual === true) !== (input?.edition !== undefined)) {
      throw new ServiceError("invalid_body", 400, { field: "edition" });
    }
    // Every way an event comes to be (the API, MCP, a bulk upsert, a restore) passes here.
    if (op === "create" || op === "restore") return assertEventRoom(w.tx, w.ctx.orgId);
    if (op !== "update") return;
    const locales = (d: Doc | null) =>
      (d?.locales as { enabledLocales?: string[] } | undefined)?.enabledLocales ?? [];
    await checkLocalesAgainstSlugs(w.tx, doc.id as string, locales(prev), locales(doc));
  },
  async after({ op, doc, input, createOther }) {
    if (op !== "create" || doc.perpetual !== true) return;
    await createOther!("editions", {
      ...(input!.edition as Doc),
      eventId: doc.id,
      name: doc.name,
    });
  },
  read(row: Row, doc: Doc) {
    doc.locales = { defaultLocale: row._default_locale, enabledLocales: row._enabled_locales };
    if (row._resolved_edition_id) doc.resolvedEditionId = row._resolved_edition_id;
    doc.products = row._products;
  },
  columns(doc: Doc) {
    const l = doc.locales as { defaultLocale: string; enabledLocales: string[] };
    return {
      default_locale: sql`${l.defaultLocale}::text`,
      enabled_locales: sql`${pgArray(l.enabledLocales)}::text[]`,
    };
  },
};

/** What puts an item of the event in an edition: its entries, and the items they name. */
export interface EntrySpec {
  entries: "lineup_entries" | "activity_entries" | "place_entries";
  column: "participant_id" | "activity_id" | "place_id";
  items: "participants" | "activities" | "places";
  entityType: "lineup_entry" | "activity_entry" | "place_entry";
  field: "participantId" | "activityId" | "placeId";
  entity: typeof LineupEntry | typeof ActivityEntry | typeof PlaceEntry;
}

export const LINEUP: EntrySpec = {
  entries: "lineup_entries",
  column: "participant_id",
  items: "participants",
  entityType: "lineup_entry",
  field: "participantId",
  entity: LineupEntry,
};
const ACTIVITIES: EntrySpec = {
  entries: "activity_entries",
  column: "activity_id",
  items: "activities",
  entityType: "activity_entry",
  field: "activityId",
  entity: ActivityEntry,
};
const PLACES: EntrySpec = {
  entries: "place_entries",
  column: "place_id",
  items: "places",
  entityType: "place_entry",
  field: "placeId",
  entity: PlaceEntry,
};

/**
 * Adds, at the end of the edition's list, an entry for each of `ids` that has none there: what a
 * session (or an activity entry) names is in its edition. The entry takes the publication state
 * of `from`, the session or the activity entry, so a draft session announces nobody and a
 * published one shows who plays and where. `via` names `from` in the audit log.
 */
export async function addMissingEntries(
  w: HookArgs["w"],
  where: { eventId: string; editionId: string },
  spec: EntrySpec,
  ids: string[],
  from: Doc,
  via: Record<string, string>,
): Promise<void> {
  if (!ids.length) return;
  const entries = sql.raw(spec.entries);
  const column = sql.raw(spec.column);
  const missing = (
    await w.tx.execute(sql`
      SELECT p.id
      FROM unnest(${pgArray([...new Set(ids)])}::uuid[]) WITH ORDINALITY AS x(id, ord)
      JOIN ${sql.raw(spec.items)} p ON p.id = x.id
      WHERE NOT EXISTS (
        SELECT 1 FROM ${entries} le WHERE le.edition_id = ${where.editionId}
          AND le.${column} = p.id AND le.deleted_at IS NULL)
      ORDER BY x.ord`)
  ).rows as { id: string }[];
  if (!missing.length) return;
  const [{ n }] = (
    await w.tx.execute(sql`
      SELECT coalesce(max(position), 0) AS n FROM ${entries}
      WHERE edition_id = ${where.editionId} AND deleted_at IS NULL`)
  ).rows as [{ n: number }];
  let position = Number(n);
  for (const p of missing) {
    const entry = spec.entity.schema.parse({
      id: crypto.randomUUID(),
      editionId: where.editionId,
      [spec.field]: p.id,
      position: ++position,
      status: from.status,
      ...(from.publishedAt ? { publishedAt: from.publishedAt } : {}),
      schemaVersion: spec.entity.schemaVersion,
    });
    if (entry.status === "published") w.require("content:publish");
    await w.tx.execute(sql`
      INSERT INTO ${entries} (id, org_id, event_id, edition_id, ${column}, position,
        status, published_at, schema_version)
      VALUES (${entry.id}, ${w.ctx.orgId}, ${where.eventId}, ${where.editionId}, ${p.id},
        ${entry.position}, ${entry.status}, ${entry.publishedAt ?? null}::timestamptz,
        ${entry.schemaVersion})`);
    w.audit({
      action: `${spec.entityType}.create`,
      entityType: spec.entityType,
      entityId: entry.id,
      summary: { via, [spec.field]: p.id, position: entry.position },
    });
  }
}

/** Throws 422 `reference_not_found` on `field` unless every id is a live participant of the event. */
export async function checkParticipants(
  tx: Tx,
  owner: Owner,
  list: unknown,
  prev: unknown,
  field: string,
): Promise<void> {
  const ids = (l: unknown) =>
    ((l as { participantId: string }[] | undefined) ?? []).map((p) => p.participantId);
  const before = new Set(ids(prev));
  await checkIds(
    tx,
    owner,
    "participant",
    ids(list).filter((id) => !before.has(id)),
    field,
  );
}

/**
 * Sessions. What is on is `activityIds` (in `session_activities`), `participants` with their
 * billing (in `session_participants`) and `label`; the entity wants one of them at least. A
 * session has no slug: its title is derived when it is served (`sessionItem`). Naming an activity
 * or a participant with no entry in the session's edition adds one at the end of the edition's
 * list, with the session's publication state. Naming a place that is not in the edition puts it
 * there the same way. An entry that exists is left as it is: a session published later does not
 * announce what it names.
 */
/** What a session's derived ticket sales read of it (`tickets/derive.ts`). */
const SALE_FIELDS = ["startsAt", "endsAt", "cancelledAt"] as const;

export const sessionHooks: ResourceHooks = {
  // Its short id is the server's (odeon_assign_short_id).
  select: sql`t.short_id::float8 AS _short_id`,
  read(row, doc) {
    if (row._short_id !== null && row._short_id !== undefined) doc.shortId = row._short_id;
  },
  async check({ w, op, owner, doc, prev }) {
    if (op === "delete") return;
    await checkParticipants(w.tx, owner, doc.participants, prev?.participants, "participants");
  },
  // A deleted session keeps its lists, for a restore.
  async purge({ w, doc }) {
    await w.tx.execute(
      sql`DELETE FROM session_participants WHERE session_id = ${doc.id as string}`,
    );
    await w.tx.execute(sql`DELETE FROM session_activities WHERE session_id = ${doc.id as string}`);
  },
  searchRelation: (field, ids) =>
    field === "activityIds"
      ? sql`t.id IN (SELECT sa.session_id FROM session_activities sa WHERE sa.activity_id IN (${ids}))`
      : sql`t.id IN (SELECT sp.session_id FROM session_participants sp WHERE sp.participant_id IN (${ids}))`,
  // A session's tags, for the list's `tag`: its own, and those its activities and participants
  // carry in its edition (their own and their entry's), as its feed item does.
  tagFilter: (id) => {
    const tag = sql`ARRAY[${id}]::uuid[]`;
    return sql`(t.tag_ids @> ${tag} OR EXISTS (
      SELECT 1 FROM session_activities sa JOIN activities a ON a.id = sa.activity_id
      LEFT JOIN activity_entries ae ON ae.activity_id = a.id AND ae.edition_id = t.edition_id
        AND ae.deleted_at IS NULL
      WHERE sa.session_id = t.id AND (a.tag_ids @> ${tag} OR ae.tag_ids @> ${tag}))
    OR EXISTS (
      SELECT 1 FROM session_participants sp JOIN participants p ON p.id = sp.participant_id
      LEFT JOIN lineup_entries le ON le.participant_id = p.id AND le.edition_id = t.edition_id
        AND le.deleted_at IS NULL
      WHERE sp.session_id = t.id AND (p.tag_ids @> ${tag} OR le.tag_ids @> ${tag})))`;
  },
  async readMany(tx, docs) {
    const ids = pgArray(docs.map((d) => d.id as string));
    const acts = (
      await tx.execute(sql`
        SELECT session_id, activity_id FROM session_activities
        WHERE session_id = ANY(${ids}::uuid[])
        ORDER BY session_id, position, activity_id`)
    ).rows as { session_id: string; activity_id: string }[];
    const parts = (
      await tx.execute(sql`
        SELECT session_id, participant_id, billing FROM session_participants
        WHERE session_id = ANY(${ids}::uuid[])
        ORDER BY session_id, position, participant_id`)
    ).rows as { session_id: string; participant_id: string; billing: string }[];
    const activityIds = new Map<string, string[]>();
    for (const r of acts) {
      activityIds.set(r.session_id, [...(activityIds.get(r.session_id) ?? []), r.activity_id]);
    }
    const participants = new Map<string, { participantId: string; billing: string }[]>();
    for (const r of parts) {
      participants.set(r.session_id, [
        ...(participants.get(r.session_id) ?? []),
        { participantId: r.participant_id, billing: r.billing },
      ]);
    }
    for (const d of docs) {
      const a = activityIds.get(d.id as string);
      if (a?.length) d.activityIds = a;
      const p = participants.get(d.id as string);
      if (p?.length) d.participants = p;
    }
  },
  async after({ w, op, owner, doc, prev }) {
    if (op !== "create" && SALE_FIELDS.some((f) => changed(prev?.[f], doc[f]))) {
      refreshLater(w, { sessions: [doc.id as string] });
    }
    if (op === "delete" || op === "restore") return;
    const sessionId = doc.id as string;
    const where = { eventId: owner.eventId!, editionId: owner.editionId! };
    const via = { session: sessionId };
    if (doc.placeId && changed(prev?.placeId, doc.placeId)) {
      await addMissingEntries(w, where, PLACES, [doc.placeId as string], doc, via);
    }
    if (changed(prev?.activityIds, doc.activityIds)) {
      const ids = (doc.activityIds as string[] | undefined) ?? [];
      await w.tx.execute(sql`DELETE FROM session_activities WHERE session_id = ${sessionId}`);
      if (ids.length) {
        await w.tx.execute(sql`
          INSERT INTO session_activities (org_id, event_id, session_id, activity_id, position)
          SELECT ${w.ctx.orgId}, ${owner.eventId}, ${sessionId}, a.id, a.ord::integer
          FROM unnest(${pgArray(ids)}::uuid[]) WITH ORDINALITY AS a(id, ord)`);
      }
      await addMissingEntries(w, where, ACTIVITIES, ids, doc, via);
    }
    if (changed(prev?.participants, doc.participants)) {
      const list =
        (doc.participants as { participantId: string; billing: string }[] | undefined) ?? [];
      await w.tx.execute(sql`DELETE FROM session_participants WHERE session_id = ${sessionId}`);
      if (list.length) {
        await w.tx.execute(sql`
          INSERT INTO session_participants
            (org_id, event_id, session_id, participant_id, billing, position)
          SELECT ${w.ctx.orgId}, ${owner.eventId}, ${sessionId}, p.id, p.billing, p.ord::integer
          FROM unnest(${pgArray(list.map((p) => p.participantId))}::uuid[],
            ${pgArray(list.map((p) => p.billing))}::text[]) WITH ORDINALITY AS p(id, billing, ord)`);
      }
      await addMissingEntries(
        w,
        where,
        LINEUP,
        list.map((p) => p.participantId),
        doc,
        via,
      );
    }
  },
};
