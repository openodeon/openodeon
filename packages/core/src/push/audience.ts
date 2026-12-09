/**
 * Who a notification goes to: the installs of its event that hold a push token and
 * allowed notifications, narrowed by every filter of the audience. One condition serves the
 * audience preview and the fan-out, so the count shown is what the send targets at that moment.
 */
import type { Tx } from "@openodeon/db";
import { pushAudienceSchema, uuid, type PushAudience } from "@openodeon/schema";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { pgArray } from "../resources/store.ts";

/** The condition on `devices d` for an event's audience. */
export function audienceWhere(eventId: string, a: PushAudience): SQL {
  const parts: SQL[] = [
    sql`d.event_id = ${eventId}`,
    sql`d.push_token IS NOT NULL`,
    sql`d.notifications_enabled`,
  ];
  if (a.platforms?.length) parts.push(sql`d.platform = ANY(${pgArray(a.platforms)}::text[])`);
  if (a.locales?.length) {
    parts.push(sql`EXISTS (SELECT 1 FROM unnest(${pgArray(a.locales)}::text[]) AS l(tag)
      WHERE lower(d.locale) = lower(l.tag) OR lower(d.locale) LIKE lower(l.tag) || '-%')`);
  }
  if (a.topics?.length) parts.push(sql`d.topics && ${pgArray(a.topics)}::text[]`);
  if (a.favorited) {
    parts.push(sql`EXISTS (SELECT 1 FROM device_favorites f WHERE f.device_id = d.id
      AND f.kind = ${a.favorited.kind} AND f.ref_id = ${a.favorited.id} AND f.favorite)`);
  }
  return sql.join(parts, sql` AND `);
}

export const audienceQuerySchema = z
  .object({
    event: uuid.describe("The event whose installs to count."),
    audience: pushAudienceSchema,
  })
  .meta({ id: "PushAudienceQuery" });

export const audienceSizeSchema = z
  .object({
    total: z.int().describe("Installs the audience reaches now."),
    platforms: z.object({ ios: z.int(), android: z.int() }),
    locales: z
      .record(z.string(), z.int())
      .describe("Installs by the locale they reported, as they reported it."),
  })
  .meta({ id: "PushAudienceSize" });
export type AudienceSize = z.infer<typeof audienceSizeSchema>;

export async function audienceSize(
  tx: Tx,
  eventId: string,
  audience: PushAudience,
): Promise<AudienceSize> {
  const rows = (
    await tx.execute(sql`
      SELECT d.platform, d.locale, count(*)::int AS n FROM devices d
      WHERE ${audienceWhere(eventId, audience)}
      GROUP BY d.platform, d.locale ORDER BY d.locale, d.platform`)
  ).rows as { platform: "ios" | "android"; locale: string; n: number }[];
  const out: AudienceSize = { total: 0, platforms: { ios: 0, android: 0 }, locales: {} };
  for (const r of rows) {
    out.total += r.n;
    out.platforms[r.platform] += r.n;
    out.locales[r.locale] = (out.locales[r.locale] ?? 0) + r.n;
  }
  return out;
}
