/**
 * What a session is called where it is not served from a feed: the admin's lists, the audit log,
 * insights, a push notification. The title is `presentSession`'s (`@openodeon/schema`), the one
 * every client derives: the session's first activity's title, else its headliners' names, else
 * its label. Here it reads what the session names whatever its public state, in one
 * locale: the locale, its prefixes, then the first locale a value holds.
 */
import type { Tx } from "@openodeon/db";
import { presentSession, type SessionBilling } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { pgArray } from "./store.ts";

/** A translatable value in `locale`, its prefixes, then the first locale (by tag) it holds. */
export function pickText(value: unknown, locale: string | undefined): string {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  const v = value as Record<string, unknown>;
  const parts = locale ? locale.split("-") : [];
  for (let n = parts.length; n > 0; n--) {
    const s = v[parts.slice(0, n).join("-")];
    if (typeof s === "string" && s) return s;
  }
  for (const k of Object.keys(v).sort()) {
    const s = v[k];
    if (typeof s === "string" && s) return s;
  }
  return "";
}

/**
 * The derived title of each session of `ids` that is stored (deleted ones included), in `locale`;
 * an empty string for one that names nothing live and has no label.
 */
export async function sessionTitles(
  tx: Tx,
  ids: readonly string[],
  locale: string | undefined,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!ids.length) return out;
  const list = pgArray([...new Set(ids)]);
  const sessions = (
    await tx.execute(sql`SELECT id, label FROM sessions WHERE id = ANY(${list}::uuid[])`)
  ).rows as { id: string; label: unknown }[];
  const activities = (
    await tx.execute(sql`
      SELECT sa.session_id, a.title FROM session_activities sa
      JOIN activities a ON a.id = sa.activity_id
      WHERE sa.session_id = ANY(${list}::uuid[]) AND a.deleted_at IS NULL
      ORDER BY sa.session_id, sa.position, sa.activity_id`)
  ).rows as { session_id: string; title: unknown }[];
  const participants = (
    await tx.execute(sql`
      SELECT sp.session_id, p.name, sp.billing FROM session_participants sp
      JOIN participants p ON p.id = sp.participant_id
      WHERE sp.session_id = ANY(${list}::uuid[]) AND p.deleted_at IS NULL
      ORDER BY sp.session_id, sp.position, sp.participant_id`)
  ).rows as { session_id: string; name: unknown; billing: SessionBilling }[];
  const tag = locale ?? "en";
  for (const s of sessions) {
    const { title } = presentSession(
      {
        label: pickText(s.label, locale) || undefined,
        activities: activities
          .filter((a) => a.session_id === s.id)
          .map((a) => ({ title: pickText(a.title, locale) })),
        participants: participants
          .filter((p) => p.session_id === s.id)
          .map((p) => ({ name: pickText(p.name, locale), billing: p.billing })),
      },
      tag,
    );
    out.set(s.id, title);
  }
  return out;
}
