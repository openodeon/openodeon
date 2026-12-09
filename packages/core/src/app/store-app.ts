/**
 * Storing the app document and the app controls: what the app service and a
 * translation unit's write share once the new value is validated and the caller's right to make
 * the change is checked. Every write records the translation state of the leaves it changes, the
 * document's under entity type `app` and the maintenance message's under `app_controls`, both with
 * the app row's id. The document is refused while the event's `app` product is off; the controls
 * are not, since they are the emergency levers of a live app.
 */
import type { Tx } from "@openodeon/db";
import { App, defaultAppControls, fieldMeta, type AppControls } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import type { z } from "zod";
import { pgErrorCode, ServiceError } from "../errors.ts";
import { APP_DRAFT_COLLECTION, LAYOUT_COLLECTION } from "../live/index.ts";
import type { Owner } from "../resources/define.ts";
import { addedRefs, checkSiteRefs } from "../resources/pages.ts";
import { assertProduct } from "../products/index.ts";
import { isoSql } from "../time.ts";
import type { WriteScope } from "../write/path.ts";
import { diffSummary } from "../write/summary.ts";
import { appRefs } from "@openodeon/document";
import { appLeaves, controlsLeaves } from "@openodeon/document";

export interface AppRow {
  id: string;
  doc: Record<string, unknown>;
  live_version: number | null;
  controls: unknown;
  updated_at: string;
  created_at: string;
  controls_updated_at: string;
}

export async function appRow(tx: Tx, eventId: string, lock = false): Promise<AppRow | null> {
  const [row] = (
    await tx.execute(sql`SELECT id, doc, live_version, controls,
        ${isoSql("updated_at")} AS updated_at, ${isoSql("created_at")} AS created_at,
        ${isoSql("controls_updated_at")} AS controls_updated_at
      FROM apps WHERE event_id = ${eventId} ${sql.raw(lock ? "FOR UPDATE" : "")}`)
  ).rows as unknown as AppRow[];
  return row ?? null;
}

export async function notifyLayout(tx: Tx, eventId: string): Promise<void> {
  await tx.execute(sql`SELECT pg_notify('odeon_feed', json_build_object(
    'scope', 'event', 'id', ${eventId}::text, 'collection', ${LAYOUT_COLLECTION}::text,
    'xid', pg_current_xact_id()::text)::text)`);
}

/** The draft changed: previews of it compile it again. */
export async function notifyDraft(tx: Tx, eventId: string): Promise<void> {
  await tx.execute(sql`SELECT pg_notify('odeon_feed', json_build_object(
    'scope', 'event', 'id', ${eventId}::text, 'collection', ${APP_DRAFT_COLLECTION}::text,
    'xid', pg_current_xact_id()::text)::text)`);
}

/**
 * Inserts the event's row with this document and the default controls, and returns it. Every leaf
 * of the document is tracked from nothing: the texts the default document took from the `app`
 * catalog become translations of its default locale's, current until that one changes.
 */
export async function insertRow(
  w: WriteScope,
  eventId: string,
  owner: Owner,
  doc: App,
): Promise<AppRow> {
  await w.tx
    .execute(
      sql`INSERT INTO apps (org_id, event_id, doc, schema_version, controls)
        VALUES (${w.ctx.orgId}, ${eventId}, ${JSON.stringify(doc)}::jsonb, ${App.schemaVersion},
          ${JSON.stringify(defaultAppControls())}::jsonb)`,
    )
    .catch((err: unknown) => {
      // Two first writes at once: the other one made the row.
      if (pgErrorCode(err) === "23505") throw new ServiceError("conflict", 409);
      throw err;
    });
  const row = (await appRow(w.tx, eventId, true))!;
  await w.translations({
    entityType: "app",
    entityId: row.id,
    eventId,
    sourceLocale: owner.sourceLocale,
    before: null,
    after: appLeaves(doc),
  });
  return row;
}

export interface StoreAppInput {
  eventId: string;
  owner: Owner;
  /** The event's row, null before the first write. */
  row: AppRow | null;
  /** The draft before the write: the stored document, else the default one. */
  prev: App;
  doc: App;
}

/** The document's media fields that take only some content types (`accept`), with those types. */
const ACCEPTING = Object.entries(App.schema.shape as unknown as Record<string, z.ZodType>).flatMap(
  ([name, schema]) => {
    const accept = fieldMeta(schema)?.accept;
    return accept ? [{ name, accept }] : [];
  },
);

/**
 * Refuses a media field newly given an item of a type it does not take (`422 unsupported_type`):
 * the launch image is a PNG file, the one type a build embeds and both apps draw.
 */
async function checkAccepted(tx: Tx, prev: App | null, doc: App): Promise<void> {
  for (const { name, accept } of ACCEPTING) {
    const id = (doc as Record<string, unknown>)[name];
    if (typeof id !== "string" || id === (prev as Record<string, unknown> | null)?.[name]) continue;
    const [media] = (
      await tx.execute(sql`
        SELECT f.content_type FROM media m
        JOIN files f ON f.org_id = m.org_id AND f.id = m.file_id
        WHERE m.id = ${id} AND m.deleted_at IS NULL`)
    ).rows as { content_type: string }[];
    if (media && !accept.includes(media.content_type)) {
      throw new ServiceError("unsupported_type", 422, { field: name });
    }
  }
}

/**
 * Writes `doc` as the event's app draft, audited as `app.update`, and notifies the draft's
 * previews; returns the row as stored.
 */
export async function storeApp(w: WriteScope, a: StoreAppInput): Promise<AppRow> {
  const { row, prev, doc, owner } = a;
  await assertProduct(w.tx, a.eventId, "app");
  await checkSiteRefs(w.tx, owner, addedRefs(row ? appRefs(prev) : [], appRefs(doc)), (r) => {
    const [, field, ...rest] = r.path.split("/");
    return {
      field: field!,
      ...(rest.length ? { path: `/${rest.join("/")}` } : {}),
    };
  });
  await checkAccepted(w.tx, row ? prev : null, doc);
  let stored: AppRow;
  if (row) {
    await w.tx.execute(sql`UPDATE apps SET doc = ${JSON.stringify(doc)}::jsonb,
        schema_version = ${App.schemaVersion},
        updated_at = greatest(clock_timestamp(), updated_at + interval '1 microsecond')
      WHERE id = ${row.id}`);
    await w.translations({
      entityType: "app",
      entityId: row.id,
      eventId: a.eventId,
      sourceLocale: owner.sourceLocale,
      before: appLeaves(prev),
      after: appLeaves(doc),
    });
    stored = (await appRow(w.tx, a.eventId))!;
  } else {
    stored = await insertRow(w, a.eventId, owner, doc);
  }
  await notifyDraft(w.tx, a.eventId);
  w.audit({
    action: "app.update",
    entityType: "app",
    entityId: stored.id,
    summary: { eventId: a.eventId, changes: diffSummary(prev, doc) },
  });
  return stored;
}

export interface StoreControlsInput {
  eventId: string;
  owner: Owner;
  row: AppRow | null;
  prev: AppControls;
  controls: AppControls;
  /** The draft to store with the row when it is the first write: the default document. */
  defaultDoc: () => App;
}

/**
 * Writes the controls, which apply at once: `layout` is notified, and the write is audited as
 * `app.controls`. Returns the row as stored.
 */
export async function storeControls(w: WriteScope, a: StoreControlsInput): Promise<AppRow> {
  const row = a.row ?? (await insertRow(w, a.eventId, a.owner, a.defaultDoc()));
  await w.tx.execute(sql`UPDATE apps SET controls = ${JSON.stringify(a.controls)}::jsonb,
      controls_updated_at = greatest(clock_timestamp(),
        controls_updated_at + interval '1 microsecond')
    WHERE id = ${row.id}`);
  await w.translations({
    entityType: "app_controls",
    entityId: row.id,
    eventId: a.eventId,
    sourceLocale: a.owner.sourceLocale,
    before: controlsLeaves(a.prev),
    after: controlsLeaves(a.controls),
  });
  await notifyLayout(w.tx, a.eventId);
  w.audit({
    action: "app.controls",
    entityType: "app",
    entityId: row.id,
    summary: { eventId: a.eventId, changes: diffSummary(a.prev, a.controls) },
  });
  return (await appRow(w.tx, a.eventId))!;
}
