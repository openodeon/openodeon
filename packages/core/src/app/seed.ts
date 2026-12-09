/**
 * Seeding an app: writes an event's app document and publishes it as it is, directly and
 * not through the write path (no audit entry), as the fixture and demo seeds do with their sites.
 * Running it again adds a version only when the document changed.
 */
import type { Tx } from "@openodeon/db";
import { App, defaultAppControls, type App as AppDoc } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { bodyHash } from "@openodeon/document";
import { appDiff, buildAppVersionBody } from "@openodeon/document";

export async function seedApp(
  tx: Tx,
  at: { orgId: string; eventId: string; defaultLocale: string; enabledLocales: string[] },
  doc: AppDoc,
): Promise<number> {
  const app = App.schema.parse(doc);
  await tx.execute(sql`INSERT INTO apps (org_id, event_id, doc, schema_version, controls)
    VALUES (${at.orgId}, ${at.eventId}, ${JSON.stringify(app)}::jsonb, ${App.schemaVersion},
      ${JSON.stringify(defaultAppControls())}::jsonb)
    ON CONFLICT (org_id, event_id) DO UPDATE SET doc = EXCLUDED.doc`);
  const body = buildAppVersionBody(app, {});
  const hash = bodyHash(body);
  const [last] = (
    await tx.execute(sql`SELECT version, content_hash FROM app_versions
      WHERE event_id = ${at.eventId} ORDER BY version DESC LIMIT 1`)
  ).rows as { version: number; content_hash: string }[];
  let version = last?.version ?? 0;
  if (last?.content_hash !== hash) {
    version += 1;
    const diff = appDiff(null, body, at);
    await tx.execute(sql`INSERT INTO app_versions
        (org_id, event_id, version, body, schema_version, content_hash, diff_summary)
      VALUES (${at.orgId}, ${at.eventId}, ${version}, ${JSON.stringify(body)}::jsonb,
        ${body.schemaVersion}, ${hash}, ${JSON.stringify(diff)}::jsonb)`);
  }
  await tx.execute(sql`UPDATE apps SET live_version = ${version} WHERE event_id = ${at.eventId}`);
  return version;
}
