/**
 * Owners and references. A write first resolves the item's owner (event, edition or custom
 * collection, live and in the caller's organization through RLS), which also gives the event's
 * default locale for translation tracking. References are then checked against live rows of the
 * right scope. The core makes these checks because Postgres cannot check array elements, and
 * foreign keys cannot tell a soft-deleted row from a live one).
 */
import type { Tx } from "@openodeon/db";
import { uuid } from "@openodeon/schema";
import { sql, type SQL } from "drizzle-orm";
import { ServiceError } from "../errors.ts";
import type { Doc, Owner, ParentKind, RefSpec, ResourceDef, Row } from "./define.ts";
import { pgArray } from "./store.ts";

type EventRow = {
  event_id: string;
  perpetual: boolean;
  default_locale: string;
  enabled_locales: string[];
};

const emptyOwner = (orgId: string): Owner => ({
  orgId,
  eventId: null,
  perpetual: null,
  editionId: null,
  collectionId: null,
  sourceLocale: null,
  enabledLocales: [],
  collectionSchema: null,
  collectionKey: null,
});

async function one<T>(tx: Tx, q: SQL): Promise<T | undefined> {
  return (await tx.execute(q)).rows[0] as T | undefined;
}

/** The live event a call names, or `404 event_not_found`. */
export async function eventOf(tx: Tx, orgId: string, eventId: string): Promise<Owner> {
  try {
    return await resolveParent(tx, orgId, "event", eventId);
  } catch (err) {
    if (err instanceof ServiceError) throw new ServiceError("event_not_found", 404);
    throw err;
  }
}

/**
 * The live owner named by a parent id, or a 422 `<kind>_not_found` with the input `field` that
 * names it: the owner's own code, otherwise the same rule as any reference (`checkIds`).
 */
export async function resolveParent(
  tx: Tx,
  orgId: string,
  kind: ParentKind,
  id: unknown,
  opts: { includeDeleted?: boolean; field?: string } = {},
): Promise<Owner> {
  const missing = new ServiceError(
    `${kind}_not_found`,
    422,
    opts.field ? { field: opts.field } : {},
  );
  if (typeof id !== "string" || !uuid.safeParse(id).success) throw missing;
  const live = (alias: string) =>
    opts.includeDeleted ? sql`` : sql.raw(`AND ${alias}.deleted_at IS NULL`);
  const owner = emptyOwner(orgId);
  if (kind === "event") {
    const r = await one<EventRow>(
      tx,
      sql`SELECT e.id AS event_id, e.perpetual, e.default_locale, e.enabled_locales FROM events e
        WHERE e.id = ${id} ${live("e")}`,
    );
    if (!r) throw missing;
    return { ...owner, eventId: r.event_id, ...locales(r) };
  }
  if (kind === "edition") {
    const r = await one<EventRow>(
      tx,
      sql`SELECT ed.event_id, e.perpetual, e.default_locale, e.enabled_locales
        FROM editions ed JOIN events e ON e.id = ed.event_id
        WHERE ed.id = ${id} ${live("ed")} ${live("e")}`,
    );
    if (!r) throw missing;
    return { ...owner, eventId: r.event_id, editionId: id, ...locales(r) };
  }
  const r = await one<EventRow & { key: string; json_schema: Record<string, unknown> }>(
    tx,
    sql`SELECT c.event_id, c.key, c.json_schema, e.perpetual, e.default_locale, e.enabled_locales
      FROM collections c JOIN events e ON e.id = c.event_id
      WHERE c.id = ${id} ${live("c")} ${live("e")}`,
  );
  if (!r) throw missing;
  return {
    ...owner,
    eventId: r.event_id,
    collectionId: id,
    collectionSchema: r.json_schema,
    collectionKey: r.key,
    ...locales(r),
  };
}

const locales = (r: EventRow) => ({
  perpetual: r.perpetual,
  sourceLocale: r.default_locale,
  enabledLocales: r.enabled_locales,
});

/** The owner of a stored row (deleted owners included: a tombstone keeps its owner). */
export async function ownerOfRow(tx: Tx, def: ResourceDef, row: Row, doc: Doc): Promise<Owner> {
  const orgId = row._org_id as string;
  if (def.name === "events") {
    const l = doc.locales as { defaultLocale: string; enabledLocales: string[] };
    return {
      ...emptyOwner(orgId),
      eventId: doc.id as string,
      perpetual: doc.perpetual as boolean,
      sourceLocale: l.defaultLocale,
      enabledLocales: l.enabledLocales,
    };
  }
  if (def.scope === "organization") return emptyOwner(orgId);
  const kind: ParentKind = row._collection_id
    ? "collection"
    : row._edition_id
      ? "edition"
      : "event";
  const id = row._collection_id ?? row._edition_id ?? row._event_id;
  const owner = await resolveParent(tx, orgId, kind, id, { includeDeleted: true });
  // Articles, FAQs and custom items name an edition as a field, not as their owner.
  if (kind !== "edition" && row._edition_id) owner.editionId = row._edition_id as string;
  return owner;
}

const list = (v: unknown): string[] =>
  v === undefined || v === null ? [] : Array.isArray(v) ? (v as string[]) : [v as string];

/** The ids a reference field holds: of every locale for a translatable one. */
const idsOf = (r: RefSpec, v: unknown): string[] =>
  r.translatable
    ? v && typeof v === "object"
      ? Object.values(v as Record<string, unknown>).flatMap(list)
      : []
    : list(v);

/** SQL selecting the live ids of `target` among `ids` that `owner` may reference. */
function liveIds(target: string, ids: string[], owner: Owner): SQL {
  const any = sql`id = ANY(${pgArray(ids)}::uuid[])`;
  const inEvent = sql`event_id = ${owner.eventId}`;
  const inEdition = owner.editionId
    ? sql`edition_id = ${owner.editionId}`
    : sql`edition_id IN (SELECT id FROM editions WHERE event_id = ${owner.eventId})`;
  const live = sql`deleted_at IS NULL`;
  switch (target) {
    case "edition":
      return sql`SELECT id FROM editions WHERE ${any} AND ${inEvent} AND ${live}`;
    case "participant":
      return sql`SELECT id FROM participants WHERE ${any} AND ${inEvent} AND ${live}`;
    case "activity":
      return sql`SELECT id FROM activities WHERE ${any} AND ${inEvent} AND ${live}`;
    case "activityType":
      return sql`SELECT id FROM activity_types WHERE ${any} AND ${inEvent} AND ${live}`;
    case "tag":
      return sql`SELECT id FROM tags WHERE ${any} AND ${inEvent} AND ${live}`;
    case "collection":
      return sql`SELECT id FROM collections WHERE ${any} AND ${inEvent} AND ${live}`;
    case "place":
      return sql`SELECT id FROM places WHERE ${any} AND ${inEvent} AND ${live}`;
    case "partner":
      return sql`SELECT id FROM partners WHERE ${any} AND ${inEvent} AND ${live}`;
    case "promo":
      return sql`SELECT id FROM promos WHERE ${any} AND ${inEvent} AND ${live}`;
    case "category":
      return sql`SELECT id FROM categories WHERE ${any} AND ${inEvent} AND ${live}`;
    case "session":
      return sql`SELECT id FROM sessions WHERE ${any} AND ${inEdition} AND ${live}`;
    case "map":
      return sql`SELECT id FROM maps WHERE ${any} AND ${inEdition} AND ${live}`;
    case "ticketType":
      return sql`SELECT id FROM ticket_types WHERE ${any} AND ${inEdition} AND ${live}`;
    case "priceList":
      return sql`SELECT id FROM price_lists WHERE ${any} AND ${inEdition} AND ${live}`;
    case "allocation":
      return sql`SELECT id FROM allocations WHERE ${any} AND ${inEdition} AND ${live}`;
    // The organization's: row-level security keeps it to the caller's.
    case "paymentAccount":
      return sql`SELECT id FROM payment_accounts WHERE ${any} AND ${live}`;
    case "media":
      return sql`SELECT id FROM media WHERE ${any} AND ${live}`;
    default: {
      // collection:<key>: a live item of that collection of the same event.
      const key = target.slice("collection:".length);
      return sql`SELECT ci.id FROM collection_items ci JOIN collections c ON c.id = ci.collection_id
        WHERE ci.id = ANY(${pgArray(ids)}::uuid[]) AND c.event_id = ${owner.eventId}
          AND c.key = ${key} AND ci.deleted_at IS NULL`;
    }
  }
}

/** Throws 422 `reference_not_found` (with `field`) unless every id names a live target. */
export async function checkIds(
  tx: Tx,
  owner: Owner,
  target: string,
  ids: string[],
  field: string,
): Promise<void> {
  const wanted = [...new Set(ids)];
  if (!wanted.length) return;
  if (!wanted.every((id) => uuid.safeParse(id).success)) {
    throw new ServiceError("reference_not_found", 422, { field });
  }
  const found = new Set(
    ((await tx.execute(liveIds(target, wanted, owner))).rows as { id: string }[]).map((r) => r.id),
  );
  if (wanted.some((id) => !found.has(id))) {
    throw new ServiceError("reference_not_found", 422, { field });
  }
}

/** Checks the references a write adds (those already there were checked when they were written). */
export async function checkRefs(
  tx: Tx,
  def: ResourceDef,
  owner: Owner,
  doc: Doc,
  prev: Doc | null,
): Promise<void> {
  for (const r of def.refs) {
    const before = new Set(idsOf(r, prev?.[r.field]));
    const added = idsOf(r, doc[r.field]).filter((id) => !before.has(id));
    await checkIds(tx, owner, r.target, added, r.field);
  }
}
