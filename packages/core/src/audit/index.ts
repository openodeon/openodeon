/**
 * An organization's audit log, newest first. Read-only: `audit_log` is
 * append-only for the server, and nothing here writes it.
 *
 * Each entry carries what a view shows without more requests: the actor's current name and email
 * (null for the system, or when the user is gone; `actorId` keeps the stored id), and the entity's
 * current label when it still exists. Labels of translatable names take `locale`, then its prefixes,
 * then the first locale the value holds.
 */
import type { Db, Tx } from "@openodeon/db";
import { localeTag, utcInstant } from "@openodeon/schema";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { CallerContext } from "../access/context.ts";
import { can } from "../access/permissions.ts";
import { ServiceError } from "../errors.ts";
import { readPermission } from "../resources/define.ts";
import { sessionTitles } from "../resources/session-title.ts";
import { resourceDefs } from "../resources/defs.ts";
import { pgArray } from "../resources/store.ts";
import { LIST_LIMIT_DEFAULT, LIST_LIMIT_MAX } from "../resources/schemas.ts";
import { runRead } from "../write/path.ts";

/** Where an entry came from: the caller sources, plus `operator` for the `odeon` CLI. */
export const AUDIT_SOURCES = ["admin", "api", "mcp", "job", "operator"] as const;

export const auditLogQuerySchema = z
  .object({
    entityType: z
      .string()
      .regex(/^[a-z][a-z_]*$/)
      .optional()
      .describe("Only entries about this kind of entity (`session`, `member`, ...)."),
    entityId: z.string().max(200).optional().describe("Only entries about this entity."),
    actor: z.string().max(200).optional().describe("Only entries by this user (id)."),
    source: z.enum(AUDIT_SOURCES).optional(),
    action: z
      .string()
      .regex(/^[a-z][a-z0-9_.]*$/)
      .optional()
      .describe("Only this action (`session.update`)."),
    from: utcInstant.optional().describe("Only entries at or after this time."),
    to: utcInstant.optional().describe("Only entries before this time."),
    locale: localeTag.optional().describe("Locale of entity labels that are translated."),
    cursor: z.string().optional().describe("`nextCursor` of the previous page."),
    limit: z.coerce.number().int().min(1).max(LIST_LIMIT_MAX).optional(),
  })
  .meta({ id: "AuditLogQuery" });
export type AuditLogQuery = z.input<typeof auditLogQuerySchema>;

export const auditLogEntrySchema = z
  .object({
    id: z.uuid(),
    createdAt: z.string().describe("UTC, with microseconds"),
    action: z.string().describe("`<entity>.<operation>`, e.g. `session.update`"),
    source: z.enum(AUDIT_SOURCES),
    clientName: z
      .string()
      .nullable()
      .describe("OAuth client of an MCP or API call; `odeon` for the CLI"),
    requestId: z.string().nullable(),
    actorId: z.string().nullable().describe("The user who acted as stored; null for the system"),
    actor: z
      .object({ id: z.string(), name: z.string(), email: z.string() })
      .nullable()
      .describe("The actor as of now; null for the system or a user who no longer exists"),
    entity: z
      .object({
        type: z.string(),
        id: z.string().nullable(),
        label: z
          .string()
          .nullable()
          .describe("Its name or title now; null when it no longer exists or has none"),
        exists: z.boolean().describe("The entity is still stored, deleted or not"),
        deleted: z.boolean().describe("It is deleted and kept as a tombstone"),
      })
      .nullable(),
    summary: z
      .record(z.string(), z.unknown())
      .describe("What the entry recorded: the changed fields, cut down, or the arguments"),
  })
  .meta({ id: "AuditLogEntry" });
export type AuditLogEntry = z.infer<typeof auditLogEntrySchema>;

export const auditLogPageSchema = z
  .object({
    items: z.array(auditLogEntrySchema),
    nextCursor: z
      .string()
      .nullable()
      .describe("Pass as `cursor` for the next page; null on the last page."),
  })
  .meta({ id: "AuditLogPage" });
export type AuditLogPage = z.infer<typeof auditLogPageSchema>;

/** How to find the label of an entity type, by its id. */
interface LabelSpec {
  /** SELECT list producing `id` (text), `label` (jsonb), `deleted` (boolean). */
  select: string;
  from: string;
  /** The id column, compared with `ANY(ids)`. */
  id: string;
  uuid: boolean;
  /** Extra condition, with `$org` for the organization. */
  where?: string;
}

const LABEL_FIELDS = ["title", "name", "question", "alt"];

function labelSpecs(): Map<string, LabelSpec> {
  const out = new Map<string, LabelSpec>();
  for (const def of resourceDefs) {
    const cols = new Set(def.columns.map((c) => c.column));
    let label = LABEL_FIELDS.find((f) => cols.has(f));
    let from = `${def.tableName} t`;
    if (def.entityType === "event") label = "to_jsonb(t.slug)";
    else if (def.entityType === "lineup_entry") {
      from += " LEFT JOIN participants p ON p.id = t.participant_id";
      label = "p.name";
    } else if (def.entityType === "activity_entry") {
      from += " LEFT JOIN activities p ON p.id = t.activity_id";
      label = "p.title";
    } else if (def.entityType === "place_entry") {
      from += " LEFT JOIN places p ON p.id = t.place_id";
      label = "p.name";
    } else if (def.entityType === "partner_entry") {
      from += " LEFT JOIN partners p ON p.id = t.partner_id";
      label = "p.name";
    } else if (def.entityType === "promo_entry") {
      from += " LEFT JOIN promos p ON p.id = t.promo_id";
      label = "to_jsonb(p.name)";
    } else if (label) label = `t.${label}`;
    out.set(def.entityType, {
      select: `t.id::text AS id, ${label ?? "NULL::jsonb"} AS label, t.deleted_at IS NOT NULL AS deleted`,
      from,
      id: "t.id",
      uuid: true,
    });
  }
  // The site document of an event is not a resource: its title names it.
  out.set("site", {
    select: "t.id::text AS id, t.doc->'title' AS label, false AS deleted",
    from: "sites t",
    id: "t.id",
    uuid: true,
  });
  // The app document of an event: its name names it.
  out.set("app", {
    select: "t.id::text AS id, t.doc->'name' AS label, false AS deleted",
    from: "apps t",
    id: "t.id",
    uuid: true,
  });
  out.set("file", {
    select: "t.id::text AS id, NULL::jsonb AS label, false AS deleted",
    from: "files t",
    id: "t.id",
    uuid: true,
  });
  // Better Auth's tables: no row-level security, so each is narrowed to the organization.
  out.set("organization", {
    select: "t.id, to_jsonb(t.name) AS label, false AS deleted",
    from: "organizations t",
    id: "t.id",
    uuid: false,
    where: "t.id = $org",
  });
  out.set("member", {
    select: "t.id, to_jsonb(COALESCE(NULLIF(u.name, ''), u.email)) AS label, false AS deleted",
    from: "members t JOIN users u ON u.id = t.user_id",
    id: "t.id",
    uuid: false,
    where: "t.organization_id = $org",
  });
  out.set("invitation", {
    select: "t.id, to_jsonb(t.email) AS label, false AS deleted",
    from: "invitations t",
    id: "t.id",
    uuid: false,
    where: "t.organization_id = $org",
  });
  out.set("user", {
    select: "t.id, to_jsonb(COALESCE(NULLIF(t.name, ''), t.email)) AS label, false AS deleted",
    from: "users t",
    id: "t.id",
    uuid: false,
  });
  return out;
}

let specs: Map<string, LabelSpec> | null = null;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A translatable value in one locale: `locale`, its prefixes, then the first locale it holds. */
function pick(value: unknown, locale: string | undefined): string | null {
  if (typeof value === "string") return value || null;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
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
  return null;
}

/**
 * The current labels of entities, keyed `<type>\n<id>`, for those that are still stored: their
 * name or title (a translatable one in `locale`, see above), and whether they are deleted. Also
 * used by the usage of a media item and the import items list.
 */
export async function entityLabels(
  tx: Tx,
  orgId: string,
  refs: { type: string; id: string }[],
  locale: string | undefined,
): Promise<Map<string, { label: string | null; deleted: boolean }>> {
  specs ??= labelSpecs();
  const out = new Map<string, { label: string | null; deleted: boolean }>();
  const byType = new Map<string, Set<string>>();
  for (const r of refs) {
    const spec = specs.get(r.type);
    if (!spec || (spec.uuid && !UUID.test(r.id))) continue;
    let s = byType.get(r.type);
    if (!s) byType.set(r.type, (s = new Set()));
    s.add(r.id);
  }
  for (const [type, ids] of byType) {
    const spec = specs.get(type)!;
    const where: SQL[] = [
      sql`${sql.raw(spec.id)} IN (${sql.join(
        [...ids].map((id) => sql`${id}`),
        sql`, `,
      )})`,
    ];
    if (spec.where) {
      const [a, b] = spec.where.split("$org");
      where.push(sql`${sql.raw(a!)}${orgId}${sql.raw(b!)}`);
    }
    const rows = (
      await tx.execute(
        sql`SELECT ${sql.raw(spec.select)} FROM ${sql.raw(spec.from)} WHERE ${sql.join(where, sql` AND `)}`,
      )
    ).rows as { id: string; label: unknown; deleted: boolean }[];
    // A session has no title of its own: it is derived from what it names.
    const titles =
      type === "session"
        ? await sessionTitles(
            tx,
            rows.map((r) => r.id),
            locale,
          )
        : null;
    for (const r of rows) {
      const label = titles ? titles.get(r.id) || null : pick(r.label, locale);
      out.set(`${type}\n${r.id}`, { label, deleted: r.deleted });
    }
  }
  return out;
}

function encodeCursor(createdAt: string, id: string): string {
  return Buffer.from(JSON.stringify([createdAt, id])).toString("base64url");
}

function decodeCursor(cursor: string): [string, string] {
  try {
    const v = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as unknown;
    if (
      Array.isArray(v) &&
      v.length === 2 &&
      typeof v[0] === "string" &&
      utcInstant.safeParse(v[0]).success &&
      typeof v[1] === "string" &&
      UUID.test(v[1])
    ) {
      return [v[0], v[1]];
    }
  } catch {
    // fall through
  }
  throw new ServiceError("invalid_cursor", 400);
}

interface Row {
  id: string;
  created_at: string;
  action: string;
  source: AuditLogEntry["source"];
  client_name: string | null;
  request_id: string | null;
  actor_user_id: string | null;
  entity_type: string | null;
  entity_id: string | null;
  summary: Record<string, unknown>;
  user_id: string | null;
  user_name: string | null;
  user_email: string | null;
}

/** One page of the caller's organization's audit log, newest first. Needs `audit:read`. */
export async function listAuditLog(
  db: Db,
  ctx: CallerContext,
  query: AuditLogQuery = {},
  /** `hidePrivate`: leave out entries about private resources whatever the caller's role. */
  o: { hidePrivate?: boolean } = {},
): Promise<AuditLogPage> {
  const parsed = auditLogQuerySchema.safeParse(query);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path.map(String).join(".");
    throw new ServiceError("invalid_query", 400, field ? { field } : {});
  }
  const q = parsed.data;
  const limit = q.limit ?? LIST_LIMIT_DEFAULT;
  const where: SQL[] = [sql`a.org_id = ${ctx.orgId}`];
  if (q.entityType !== undefined) where.push(sql`a.entity_type = ${q.entityType}`);
  if (q.entityId !== undefined) where.push(sql`a.entity_id = ${q.entityId}`);
  if (q.actor !== undefined) where.push(sql`a.actor_user_id = ${q.actor}`);
  if (q.source !== undefined) where.push(sql`a.source = ${q.source}`);
  if (q.action !== undefined) where.push(sql`a.action = ${q.action}`);
  if (q.from !== undefined) where.push(sql`a.created_at >= ${q.from}::timestamptz`);
  if (q.to !== undefined) where.push(sql`a.created_at < ${q.to}::timestamptz`);
  if (q.cursor !== undefined) {
    const [at, id] = decodeCursor(q.cursor);
    where.push(sql`(a.created_at, a.id) < (${at}::timestamptz, ${id}::uuid)`);
  }
  // Entries about private resources are for callers who may read those resources.
  const hidden = resourceDefs
    .filter(
      (d) => d.private && (o.hidePrivate || ctx.source === "mcp" || !can(ctx, readPermission(d))),
    )
    .map((d) => d.entityType);
  if (hidden.length) {
    where.push(sql`(a.entity_type IS NULL OR a.entity_type <> ALL(${pgArray(hidden)}::text[]))`);
  }
  return runRead(
    db,
    ctx,
    async (tx) => {
      const rows = (
        await tx.execute(sql`
        SELECT a.id, to_char(a.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
            AS created_at, a.action, a.source, a.client_name, a.request_id, a.actor_user_id,
          a.entity_type, a.entity_id, a.summary, u.id AS user_id, u.name AS user_name,
          u.email AS user_email
        FROM audit_log a LEFT JOIN users u ON u.id = a.actor_user_id
        WHERE ${sql.join(where, sql` AND `)}
        ORDER BY a.created_at DESC, a.id DESC
        LIMIT ${limit + 1}`)
      ).rows as unknown as Row[];
      const page = rows.slice(0, limit);
      const found = await entityLabels(
        tx,
        ctx.orgId,
        page
          .filter((r) => r.entity_type && r.entity_id)
          .map((r) => ({
            type: r.entity_type!,
            id: r.entity_id!,
          })),
        q.locale,
      );
      const last = page.at(-1);
      return {
        items: page.map((r): AuditLogEntry => {
          const l = r.entity_type ? found.get(`${r.entity_type}\n${r.entity_id}`) : undefined;
          return {
            id: r.id,
            createdAt: r.created_at,
            action: r.action,
            source: r.source,
            clientName: r.client_name,
            requestId: r.request_id,
            actorId: r.actor_user_id,
            actor: r.user_id ? { id: r.user_id, name: r.user_name!, email: r.user_email! } : null,
            entity: r.entity_type
              ? {
                  type: r.entity_type,
                  id: r.entity_id,
                  label: l?.label ?? null,
                  exists: l !== undefined,
                  deleted: l?.deleted ?? false,
                }
              : null,
            summary: r.summary,
          };
        }),
        nextCursor: rows.length > limit && last ? encodeCursor(last.created_at, last.id) : null,
      };
    },
    "audit:read",
  );
}
