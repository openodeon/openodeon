/**
 * Loads the schema fixtures (one festival edition in Europe/Paris with every entity of the festival
 * pack) into an organization, keeping their ids. Idempotent: running it again rewrites the same
 * rows and brings back deleted ones. Used by the website, the iOS bundle and the benchmark as a known
 * data set, with the fixture site and the fixture app each published as version 1. It writes rows directly, not through the
 * write path: no audit entries and no translation state.
 *
 * Media rows need a stored file: the seed adds a file record without bytes for each.
 */
import { withOrg, type Db, type Tx } from "@openodeon/db";
import {
  fixtureActivities,
  fixtureActivityEntries,
  fixtureActivityTypes,
  fixtureApp,
  fixtureArticles,
  fixtureCollection,
  fixtureCollectionItems,
  fixtureEdition,
  fixtureEvent,
  fixtureFaqs,
  fixtureLineup,
  fixturePartnerEntries,
  fixturePromoEntries,
  fixturePromos,
  fixturePlaceEntries,
  fixtureMapFeatures,
  fixtureMaps,
  fixtureMedia,
  fixturePages,
  fixtureParticipants,
  fixturePartners,
  fixturePlaces,
  fixtureSessions,
  fixtureSite,
  fixtureTags,
  fixtureCategories,
  isPublic,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import type { Doc } from "./resources/define.ts";
import { resourceDef } from "./resources/defs.ts";
import { insertRow, pgArray, updateRow } from "./resources/store.ts";
import { seedApp } from "./app/seed.ts";
import { bodyHash, buildVersionBody, liveItemOf } from "@openodeon/document";
import { siteDiff } from "@openodeon/document";

export interface SeedResult {
  orgId: string;
  eventId: string;
  eventSlug: string;
  editionId: string;
  /** Sessions the sessions feed serves as upserts. */
  sessions: number;
}

async function put(tx: Tx, name: string, docs: readonly object[], extra: Record<string, unknown>) {
  const def = resourceDef(name);
  for (const d of docs as Doc[]) {
    const exists = (
      await tx.execute(sql`SELECT 1 FROM ${sql.raw(def.tableName)} WHERE id = ${d.id as string}`)
    ).rows.length;
    if (exists) {
      await updateRow(tx, def, d);
      await tx.execute(
        sql`UPDATE ${sql.raw(def.tableName)} SET deleted_at = NULL WHERE id = ${d.id as string} AND deleted_at IS NOT NULL`,
      );
    } else {
      await insertRow(tx, def, d, extra);
    }
  }
}

/**
 * The fixture site document, published as it is: one version holding the fixture pages, live, and
 * `live_item` on its pages, so the `pages` feed and the web pointer serve them. No snapshot is
 * stored: the pointer builds them on first request. Running it again adds a version only when the
 * fixtures changed.
 */
async function seedSite(tx: Tx, orgId: string, eventId: string) {
  await tx.execute(sql`INSERT INTO sites (org_id, event_id, doc, schema_version)
    VALUES (${orgId}, ${eventId}, ${JSON.stringify(fixtureSite)}::jsonb, ${fixtureSite.schemaVersion})
    ON CONFLICT (org_id, event_id) DO UPDATE SET doc = EXCLUDED.doc`);
  const body = buildVersionBody(
    { site: fixtureSite, pages: fixturePages, strings: { site: {} } },
    Date.now(),
  );
  const hash = bodyHash(body);
  const [last] = (
    await tx.execute(sql`SELECT version, content_hash FROM site_versions
      WHERE event_id = ${eventId} ORDER BY version DESC LIMIT 1`)
  ).rows as { version: number; content_hash: string }[];
  let version = last?.version ?? 0;
  if (last?.content_hash !== hash) {
    version += 1;
    const diff = siteDiff(null, body, {
      defaultLocale: fixtureEvent.locales.defaultLocale,
      enabledLocales: fixtureEvent.locales.enabledLocales,
    });
    await tx.execute(sql`INSERT INTO site_versions
        (org_id, event_id, version, body, schema_version, content_hash, diff_summary)
      VALUES (${orgId}, ${eventId}, ${version}, ${JSON.stringify(body)}::jsonb,
        ${body.schemaVersion}, ${hash}, ${JSON.stringify(diff)}::jsonb)`);
  }
  await tx.execute(sql`UPDATE sites SET live_version = ${version} WHERE event_id = ${eventId}`);
  for (const p of body.pages) {
    await tx.execute(
      sql`UPDATE pages SET live_item = ${JSON.stringify(liveItemOf(p))}::jsonb WHERE id = ${p.id}`,
    );
  }
}

export async function seedFixtures(db: Db, orgId: string): Promise<SeedResult> {
  const ev = { ...fixtureEvent, orgId };
  const ed = fixtureEdition;
  const event = { org_id: orgId, event_id: ev.id };
  const edition = { org_id: orgId, edition_id: ed.id, event_id: ev.id };
  await withOrg(db, orgId, async (tx) => {
    await put(tx, "events", [ev], { org_id: orgId });
    await put(tx, "editions", [ed], { org_id: orgId });
    for (const m of fixtureMedia) {
      await tx.execute(sql`
        INSERT INTO files (id, org_id, key, content_type, size, sha256)
        VALUES (${m.fileId}, ${orgId}, ${`${orgId}/fixtures/${m.fileId}`}, ${m.contentType},
          ${m.size}, ${"0".repeat(64)})
        ON CONFLICT (id) DO NOTHING`);
    }
    await put(tx, "media", fixtureMedia, { org_id: orgId });
    await put(tx, "tags", fixtureTags, event);
    await put(tx, "participants", fixtureParticipants, event);
    await put(tx, "lineup-entries", fixtureLineup, edition);
    await put(tx, "places", fixturePlaces, event);
    await put(tx, "place-entries", fixturePlaceEntries, edition);
    await put(tx, "categories", fixtureCategories, event);
    await put(tx, "activity-types", fixtureActivityTypes, event);
    await put(tx, "activities", fixtureActivities, event);
    for (const a of fixtureActivities) {
      await tx.execute(sql`DELETE FROM activity_participants WHERE activity_id = ${a.id}`);
      const list = a.participants ?? [];
      if (list.length) {
        await tx.execute(sql`
          INSERT INTO activity_participants
            (org_id, event_id, activity_id, participant_id, role, position)
          SELECT ${orgId}, ${ev.id}, ${a.id}, p.id, nullif(p.role, ''), p.ord::integer
          FROM unnest(${pgArray(list.map((p) => p.participantId))}::uuid[],
            ${pgArray(list.map((p) => p.role ?? ""))}::text[]) WITH ORDINALITY AS p(id, role, ord)`);
      }
    }
    await put(tx, "activity-entries", fixtureActivityEntries, edition);
    await put(tx, "sessions", fixtureSessions, edition);
    for (const s of fixtureSessions) {
      await tx.execute(sql`DELETE FROM session_activities WHERE session_id = ${s.id}`);
      await tx.execute(sql`DELETE FROM session_participants WHERE session_id = ${s.id}`);
      if (s.activityIds?.length) {
        await tx.execute(sql`
          INSERT INTO session_activities (org_id, event_id, session_id, activity_id, position)
          SELECT ${orgId}, ${ev.id}, ${s.id}, a.id, a.ord::integer
          FROM unnest(${pgArray(s.activityIds)}::uuid[]) WITH ORDINALITY AS a(id, ord)`);
      }
      const list = s.participants ?? [];
      if (list.length) {
        await tx.execute(sql`
          INSERT INTO session_participants
            (org_id, event_id, session_id, participant_id, billing, position)
          SELECT ${orgId}, ${ev.id}, ${s.id}, p.id, p.billing, p.ord::integer
          FROM unnest(${pgArray(list.map((p) => p.participantId))}::uuid[],
            ${pgArray(list.map((p) => p.billing))}::text[]) WITH ORDINALITY AS p(id, billing, ord)`);
      }
    }
    await put(tx, "partners", fixturePartners, event);
    await put(tx, "partner-entries", fixturePartnerEntries, edition);
    await put(tx, "promos", fixturePromos, event);
    await put(tx, "promo-entries", fixturePromoEntries, edition);
    await put(tx, "articles", fixtureArticles, event);
    await put(tx, "faqs", fixtureFaqs, event);
    await put(tx, "pages", fixturePages, event);
    await seedSite(tx, orgId, ev.id);
    await seedApp(tx, { orgId, eventId: ev.id, ...fixtureEvent.locales }, fixtureApp);
    await put(tx, "collections", [fixtureCollection], event);
    await put(tx, "collection-items", fixtureCollectionItems, {
      ...event,
      collection_id: fixtureCollection.id,
    });
    await put(tx, "maps", fixtureMaps, edition);
    // `tiles` is the server's, outside the generic columns.
    for (const m of fixtureMaps) {
      await tx.execute(
        sql`UPDATE maps SET tiles = ${m.tiles ? JSON.stringify(m.tiles) : null}::jsonb WHERE id = ${m.id}`,
      );
    }
    await put(tx, "map-features", fixtureMapFeatures, edition);
  });
  return {
    orgId,
    eventId: ev.id,
    eventSlug: ev.slug,
    editionId: ed.id,
    sessions: fixtureSessions.filter((s) => isPublic(s)).length,
  };
}
