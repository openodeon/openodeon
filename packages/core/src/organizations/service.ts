/**
 * Organization lifecycle for the operator of the install: create, list, read, owners and
 * their invitations, members, suspend and resume. One service for `odeon init`, the `odeon org`
 * commands (which run it inside the install's server image) and the operator API.
 *
 * Organizations, members and invitations are Better Auth's tables. The service writes
 * them as Better Auth would, plus `organizations.suspended_at`, which is ours. An owner the
 * operator names is invited: an `invitations` row with the role `owner`, mailed by the
 * `organizations.invite_mail` job. Whoever has that address signs in with an email code (which
 * creates their account when there is none) and accepts it in the admin. `odeon init` makes the
 * first owner a member at once instead, since no one could send them anything yet.
 *
 * Every change writes an `operator` entry in the organization's audit log, in the same
 * transaction.
 */
import { randomBytes } from "node:crypto";
import { schema, withOrg, type Db, type Tx } from "@openodeon/db";
import { normalizeApiAddress } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import type { z } from "zod";
import { pgConstraint, pgErrorCode, ServiceError } from "../errors.ts";
import { SUPPORT_ROLE } from "../access/permissions.ts";
import { writeLimits } from "../limits/index.ts";
import {
  mcpSetting,
  organizationMcp,
  organizationMcpInputSchema,
  readInstanceMcp,
  type InstanceMcp,
  type OrganizationMcp,
} from "../mcp/organization.ts";
import {
  NO_LICENSE,
  organizationWhiteLabelInputSchema,
  whiteLabelOf,
  type LicenseGate,
  type OrganizationWhiteLabel,
} from "../license/index.ts";
import { readMailIdentity, type MailIdentity } from "./mail.ts";
import { isoSql, trimInstant } from "../time.ts";
import { EXPORT_DAYS } from "./export.ts";
import { MOVED_MONTHS_DEFAULT, recordMovedEvents } from "./moved.ts";
import {
  deleteInputSchema,
  movedToInputSchema,
  OPERATOR_INVITATION_DAYS,
  ORG_SLUG,
  organizationInputSchema,
  organizationListQuerySchema,
  ownerInputSchema,
  SUPPORT_MINUTES_DEFAULT,
  supportInputSchema,
  suspendInputSchema,
  type Organization,
  type OrganizationDeletion,
  type OrganizationExport,
  type OrganizationMember,
  type OrganizationPage,
} from "./schemas.ts";

/** Who acts for the operator. Recorded on every entry (`source: "operator"`). */
export interface OperatorActor {
  /** The instance admin of a session; null for an operator token or the CLI. */
  userId: string | null;
  /** `odeon` for the CLI, `operator-token:<name>` for a token, null for a session. */
  clientName: string | null;
  requestId?: string;
  /** Added to every entry's summary: the CLI's command, operating-system user and release. */
  summary?: Record<string, unknown>;
}

export interface OrganizationServiceDeps {
  db: Db;
  /** Enqueues the mail of an invitation in `tx`, the organization's withOrg. Without it, none. */
  inviteMail?: (tx: Tx, orgId: string, invitationId: string) => Promise<void>;
  /** Enqueues the `organizations.export` job of an export in `tx`. Required to export. */
  exportJob?: (tx: Tx, exportId: string, orgId: string) => Promise<void>;
  /** Enqueues the `organizations.delete` job in `tx`. Required to delete. */
  deleteJob?: (tx: Tx, orgId: string) => Promise<void>;
  /** After a suspension or a resume committed. */
  changed?: (orgId: string, suspended: boolean) => void;
  /** After a deletion or its `moved_to` committed: where moved apps go may have changed. */
  movedChanged?: () => void;
  /**
   * Months a deleted organization's apps are sent to its `moved_to`
   * (`ODEON_MOVED_MONTHS`): at least the apps' support window. Default 24.
   */
  movedMonths?: number;
  /** The install's commercial license (`ODEON_LICENSE`). Default: none. */
  license?: LicenseGate;
}

export interface CreateOptions {
  /**
   * `invite` (the default): the owner gets an invitation. `member`: the owner is a member at once,
   * their account created when there is none (`odeon init`).
   */
  owner?: "invite" | "member";
}

export interface OrganizationService {
  list(query?: unknown): Promise<OrganizationPage>;
  get(id: string): Promise<Organization>;
  /** By id or slug, for the CLI. */
  find(idOrSlug: string): Promise<Organization>;
  create(actor: OperatorActor, input: unknown, options?: CreateOptions): Promise<Organization>;
  addOwner(actor: OperatorActor, id: string, input: unknown): Promise<Organization>;
  members(id: string): Promise<OrganizationMember[]>;
  resendInvitation(actor: OperatorActor, id: string, invitationId: string): Promise<void>;
  suspend(actor: OperatorActor, id: string, input?: unknown): Promise<Organization>;
  resume(actor: OperatorActor, id: string): Promise<Organization>;
  count(): Promise<number>;
  /** Starts an export of the organization's data. */
  createExport(actor: OperatorActor, id: string): Promise<OrganizationExport>;
  getExport(
    id: string,
    exportId: string,
  ): Promise<OrganizationExport & { storageKey: string | null }>;
  /** Deletes the organization: needs a finished, unexpired export of it. */
  requestDeletion(actor: OperatorActor, id: string, input: unknown): Promise<Organization>;
  /** The record of a deletion, which outlives the organization. */
  deletion(id: string): Promise<OrganizationDeletion>;
  /** Sets where a deleted organization's apps are sent, or null for nowhere. */
  setMovedTo(id: string, input: unknown): Promise<OrganizationDeletion>;
  /** The organization's MCP switch and scopes under the install's. */
  mcp(id: string): Promise<OrganizationMcp>;
  /** Sets them: `enabled` and `scopes` given replace, absent stay, null follows the install. */
  setMcp(actor: OperatorActor, id: string, input: unknown): Promise<OrganizationMcp>;
  whiteLabel(id: string): Promise<OrganizationWhiteLabel>;
  /**
   * The operator's white-label switch. Turning it on needs a license that gives `white_label`
   * (`403 license_required`); turning it off never does.
   */
  setWhiteLabel(actor: OperatorActor, id: string, input: unknown): Promise<OrganizationWhiteLabel>;
  /** The name and reply address of its mail, which its owners and admins set. */
  mailIdentity(id: string): Promise<MailIdentity>;
  /** A time-boxed support membership for a staff address. */
  grantSupport(
    actor: OperatorActor,
    id: string,
    input: unknown,
  ): Promise<{ expiresAt: string; slug: string; memberId: string }>;
}

/** `token:<name>`, `user:<id>` or `odeon`: who asked, as export and deletion records keep it. */
export function actorLabel(actor: OperatorActor): string {
  if (actor.clientName?.startsWith("operator-token:")) {
    return `token:${actor.clientName.slice("operator-token:".length)}`;
  }
  if (actor.userId) return `user:${actor.userId}`;
  return actor.clientName ?? "odeon";
}

/** Better Auth's id format: 32 random letters and digits. */
export function newAuthId(): string {
  const abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  // 248 = 4 * 62: drop bytes above it so every character is equally likely.
  let out = "";
  while (out.length < 32) {
    for (const b of randomBytes(48)) if (b < 248 && out.length < 32) out += abc[b % 62];
  }
  return out;
}

/** A slug made from a name: lowercase ASCII letters, digits and dashes. Empty when none is left. */
export function slugify(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63)
    .replace(/-+$/, "");
}

/** Parses with a schema, failing as the HTTP layer does: `invalid_body` with the field. */
function parse<S extends z.ZodType>(s: S, input: unknown): z.infer<S> {
  const r = s.safeParse(input ?? {});
  if (r.success) return r.data;
  const field = r.error.issues[0]?.path.map(String).join(".");
  throw new ServiceError("invalid_body", 400, field ? { field } : {});
}

const IS_OWNER = (role: string) => sql.raw(`'owner' = ANY (string_to_array(${role}, ','))`);

interface OrgRow {
  mcp_enabled: boolean | null;
  mcp_scopes: string[] | null;
  white_label: boolean;
  id: string;
  name: string;
  slug: string;
  deleting_at: string | null;
  suspended_at: string | null;
  suspended_reason: string | null;
  created_at: string;
  owners: { email: string; state: "invited" | "active" }[];
}

const ORG_COLUMNS = sql`o.id, o.name, o.slug, o.suspended_reason, o.mcp_enabled, o.mcp_scopes,
  o.white_label,
  ${isoSql("o.suspended_at")} AS suspended_at, ${isoSql("o.created_at")} AS created_at,
  ${isoSql("o.deleting_at")} AS deleting_at,
  (SELECT coalesce(json_agg(json_build_object('email', x.email, 'state', x.state)
      ORDER BY x.email), '[]')
    FROM (
      SELECT u.email, 'active' AS state FROM members m JOIN users u ON u.id = m.user_id
        WHERE m.organization_id = o.id AND ${IS_OWNER("m.role")}
      UNION
      SELECT i.email, 'invited' FROM invitations i
        WHERE i.organization_id = o.id AND i.status = 'pending' AND ${IS_OWNER("i.role")}
          AND NOT EXISTS (SELECT 1 FROM members m JOIN users u ON u.id = m.user_id
            WHERE m.organization_id = o.id AND lower(u.email) = lower(i.email))
    ) x) AS owners`;

const orgOf = (r: OrgRow, mcp: InstanceMcp, license: LicenseGate): Organization => ({
  id: r.id,
  name: r.name,
  slug: r.slug,
  status: r.deleting_at ? "deleting" : r.suspended_at ? "suspended" : "active",
  suspendedAt: r.suspended_at ? trimInstant(r.suspended_at) : null,
  suspendedReason: r.suspended_at ? r.suspended_reason : null,
  deletingAt: r.deleting_at ? trimInstant(r.deleting_at) : null,
  createdAt: trimInstant(r.created_at),
  owners: r.owners,
  mcp: organizationMcp(mcp, mcpSetting(r.mcp_enabled, r.mcp_scopes)),
  whiteLabel: whiteLabelOf(r.white_label, license),
});

const LIST_DEFAULT = 100;

const encodeCursor = (slug: string) => Buffer.from(slug, "utf8").toString("base64url");
function decodeCursor(cursor: string): string {
  const slug = Buffer.from(cursor, "base64url").toString("utf8");
  if (!ORG_SLUG.test(slug)) throw new ServiceError("invalid_cursor", 400);
  return slug;
}

/** `%`, `_` and `\` matched as themselves in ILIKE. */
const likePattern = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export function createOrganizationService(deps: OrganizationServiceDeps): OrganizationService {
  const { db } = deps;
  const movedMonths = deps.movedMonths ?? MOVED_MONTHS_DEFAULT;
  const license = deps.license ?? NO_LICENSE;

  /**
   * Sets a deletion's `moved_to`; an address set restarts `moved_until` from now. False when the
   * organization was never deleted.
   */
  async function setMoved(tx: Tx, id: string, movedTo: string | null): Promise<boolean> {
    const r = await tx.execute(sql`UPDATE organization_deletions SET moved_to = ${movedTo},
        moved_until = CASE WHEN ${movedTo}::text IS NULL THEN moved_until
          ELSE greatest(moved_until, now() + make_interval(months => ${movedMonths})) END
      WHERE organization_id = ${id}`);
    return (r.rowCount ?? 0) > 0;
  }

  async function read(tx: Db | Tx, id: string): Promise<Organization> {
    const [row] = (
      await tx.execute(sql`SELECT ${ORG_COLUMNS} FROM organizations o WHERE o.id = ${id}`)
    ).rows as unknown as OrgRow[];
    if (!row) throw new ServiceError("organization_not_found", 404);
    return orgOf(row, await readInstanceMcp(tx), license);
  }

  /** Reads the organization and refuses one being deleted (`409 organization_deleting`). */
  async function readLive(tx: Db | Tx, id: string): Promise<Organization> {
    const o = await read(tx, id);
    if (o.status === "deleting") throw new ServiceError("organization_deleting", 409);
    return o;
  }

  /** Appends an `operator` entry to the organization's log, in `tx` (its withOrg). */
  async function audit(
    tx: Tx,
    actor: OperatorActor,
    orgId: string,
    entry: { action: string; entityType: string; entityId: string; summary: object },
  ) {
    await tx.insert(schema.auditLog).values({
      orgId,
      actorUserId: actor.userId,
      source: "operator",
      clientName: actor.clientName,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      summary: { ...entry.summary, ...actor.summary },
      requestId: actor.requestId ?? null,
    });
  }

  /** A pending owner invitation for `email`, mailed. Reuses the open one for the address. */
  async function invite(tx: Tx, actor: OperatorActor, orgId: string, email: string) {
    const [open] = (
      await tx.execute(sql`UPDATE invitations
        SET role = 'owner', expires_at = now() + make_interval(days => ${OPERATOR_INVITATION_DAYS})
        WHERE organization_id = ${orgId} AND lower(email) = ${email} AND status = 'pending'
        RETURNING id`)
    ).rows as { id: string }[];
    const id = open?.id ?? newAuthId();
    if (!open) {
      await tx.execute(sql`INSERT INTO invitations
          (id, organization_id, email, role, status, expires_at, created_at, inviter_id)
        VALUES (${id}, ${orgId}, ${email}, 'owner', 'pending',
          now() + make_interval(days => ${OPERATOR_INVITATION_DAYS}), now(), ${actor.userId})`);
    }
    await audit(tx, actor, orgId, {
      action: open ? "invitation.update" : "invitation.create",
      entityType: "invitation",
      entityId: id,
      summary: { email, role: "owner", status: "pending" },
    });
    await deps.inviteMail?.(tx, orgId, id);
    return id;
  }

  /** The user with this address, created when there is none (as email-code sign-in would). */
  async function userFor(tx: Tx, email: string): Promise<string> {
    const [found] = (await tx.execute(sql`SELECT id FROM users WHERE lower(email) = ${email}`))
      .rows as { id: string }[];
    if (found) return found.id;
    const id = newAuthId();
    await tx.execute(sql`INSERT INTO users (id, name, email, email_verified)
      VALUES (${id}, ${email.split("@")[0]!}, ${email}, false)`);
    return id;
  }

  async function setSuspended(
    actor: OperatorActor,
    id: string,
    suspended: boolean,
    reason: string | null,
  ): Promise<Organization> {
    const changed = await withOrg(db, id, async (tx) => {
      const [before] = (
        await tx.execute(
          sql`SELECT suspended_at IS NOT NULL AS suspended, deleting_at IS NOT NULL AS deleting
            FROM organizations WHERE id = ${id} FOR UPDATE`,
        )
      ).rows as { suspended: boolean; deleting: boolean }[];
      if (!before) throw new ServiceError("organization_not_found", 404);
      if (before.deleting) throw new ServiceError("organization_deleting", 409);
      if (before.suspended === suspended) return false;
      await tx.execute(
        suspended
          ? sql`UPDATE organizations SET suspended_at = now(), suspended_reason = ${reason} WHERE id = ${id}`
          : sql`UPDATE organizations SET suspended_at = NULL, suspended_reason = NULL WHERE id = ${id}`,
      );
      await audit(tx, actor, id, {
        action: suspended ? "organization.suspend" : "organization.resume",
        entityType: "organization",
        entityId: id,
        summary: suspended && reason ? { reason } : {},
      });
      return true;
    });
    if (changed) deps.changed?.(id, suspended);
    return read(db, id);
  }

  return {
    async mcp(id) {
      return (await read(db, id)).mcp;
    },

    async setMcp(actor, id, input) {
      const v = parse(organizationMcpInputSchema, input);
      await withOrg(db, id, async (tx) => {
        const [before] = (
          await tx.execute(sql`SELECT mcp_enabled, mcp_scopes, deleting_at IS NOT NULL AS deleting
            FROM organizations WHERE id = ${id} FOR UPDATE`)
        ).rows as { mcp_enabled: boolean | null; mcp_scopes: string[] | null; deleting: boolean }[];
        if (!before) throw new ServiceError("organization_not_found", 404);
        if (before.deleting) throw new ServiceError("organization_deleting", 409);
        const was = mcpSetting(before.mcp_enabled, before.mcp_scopes);
        const enabled = v.enabled === undefined ? was.enabled : v.enabled;
        const scopes = v.scopes === undefined ? was.scopes : mcpSetting(null, v.scopes).scopes;
        if (enabled === was.enabled && JSON.stringify(scopes) === JSON.stringify(was.scopes)) {
          return;
        }
        await tx.execute(sql`UPDATE organizations SET mcp_enabled = ${enabled},
            mcp_scopes = ${scopes ? `{${scopes.join(",")}}` : null}::text[]
          WHERE id = ${id}`);
        await audit(tx, actor, id, {
          action: "organization.mcp_update",
          entityType: "organization",
          entityId: id,
          summary: { enabled, scopes },
        });
      });
      return (await read(db, id)).mcp;
    },

    async whiteLabel(id) {
      return (await read(db, id)).whiteLabel;
    },

    async setWhiteLabel(actor, id, input) {
      const { enabled } = parse(organizationWhiteLabelInputSchema, input);
      await withOrg(db, id, async (tx) => {
        const [before] = (
          await tx.execute(sql`SELECT white_label, deleting_at IS NOT NULL AS deleting
            FROM organizations WHERE id = ${id} FOR UPDATE`)
        ).rows as { white_label: boolean; deleting: boolean }[];
        if (!before) throw new ServiceError("organization_not_found", 404);
        if (before.deleting) throw new ServiceError("organization_deleting", 409);
        if (enabled === before.white_label) return;
        if (enabled && !license.whiteLabel()) {
          throw new ServiceError("license_required", 403, { feature: "white_label" });
        }
        await tx.execute(sql`UPDATE organizations SET white_label = ${enabled} WHERE id = ${id}`);
        await audit(tx, actor, id, {
          action: "organization.white_label_update",
          entityType: "organization",
          entityId: id,
          summary: { enabled },
        });
      });
      return (await read(db, id)).whiteLabel;
    },

    async mailIdentity(id) {
      await read(db, id);
      return withOrg(db, id, readMailIdentity);
    },

    async list(query) {
      const q = parse(organizationListQuerySchema, query);
      const limit = q.limit ?? LIST_DEFAULT;
      const after = q.cursor ? decodeCursor(q.cursor) : null;
      const term = q.q?.trim() ? likePattern(q.q.trim()) : null;
      const rows = (
        await db.execute(sql`SELECT ${ORG_COLUMNS} FROM organizations o
          WHERE (${after}::text IS NULL OR o.slug > ${after})
            AND (${term}::text IS NULL OR o.name ILIKE ${term} OR o.slug ILIKE ${term}
              OR EXISTS (SELECT 1 FROM members m JOIN users u ON u.id = m.user_id
                WHERE m.organization_id = o.id AND u.email ILIKE ${term})
              OR EXISTS (SELECT 1 FROM invitations i
                WHERE i.organization_id = o.id AND i.status = 'pending' AND i.email ILIKE ${term}))
          ORDER BY o.slug LIMIT ${limit + 1}`)
      ).rows as unknown as OrgRow[];
      const mcp = await readInstanceMcp(db);
      const items = rows.slice(0, limit).map((r) => orgOf(r, mcp, license));
      return {
        items,
        nextCursor: rows.length > limit ? encodeCursor(items.at(-1)!.slug) : null,
      };
    },

    get: (id) => read(db, id),

    async find(idOrSlug) {
      const [row] = (
        await db.execute(
          sql`SELECT id FROM organizations WHERE id = ${idOrSlug} OR slug = ${idOrSlug} LIMIT 1`,
        )
      ).rows as { id: string }[];
      if (!row) throw new ServiceError("organization_not_found", 404);
      return read(db, row.id);
    },

    async create(actor, input, options = {}) {
      const i = parse(organizationInputSchema, input);
      const slug = i.slug ?? slugify(i.name);
      if (!ORG_SLUG.test(slug)) throw new ServiceError("invalid_body", 400, { field: "slug" });
      const email = i.ownerEmail.toLowerCase();
      const id = newAuthId();
      try {
        await withOrg(db, id, async (tx) => {
          const taken = await tx.execute(sql`SELECT 1 FROM organizations WHERE slug = ${slug}`);
          if (taken.rows.length > 0) throw new ServiceError("slug_taken", 409, { field: "slug" });
          await tx.execute(sql`INSERT INTO organizations (id, name, slug, created_at)
            VALUES (${id}, ${i.name}, ${slug}, now())`);
          await audit(tx, actor, id, {
            action: "organization.create",
            entityType: "organization",
            entityId: id,
            summary: { name: i.name, slug, ownerEmail: email },
          });
          if (options.owner === "member") {
            const userId = await userFor(tx, email);
            const memberId = newAuthId();
            await tx.execute(sql`INSERT INTO members (id, organization_id, user_id, role, created_at)
              VALUES (${memberId}, ${id}, ${userId}, 'owner', now())`);
            await audit(tx, actor, id, {
              action: "member.create",
              entityType: "member",
              entityId: memberId,
              summary: { userId, changes: { role: { to: "owner" } } },
            });
          } else {
            await invite(tx, actor, id, email);
          }
          // Null in a new organization's limits has no override to remove: leave it out.
          const limits = Object.fromEntries(
            Object.entries(i.limits ?? {}).filter(([, v]) => v !== null),
          );
          await writeLimits(tx, actor, id, limits);
        });
      } catch (err) {
        if (pgErrorCode(err) === "23505" && pgConstraint(err) === "organizations_slug_key") {
          throw new ServiceError("slug_taken", 409, { field: "slug" });
        }
        throw err;
      }
      return read(db, id);
    },

    async addOwner(actor, id, input) {
      const email = parse(ownerInputSchema, input).email.toLowerCase();
      await withOrg(db, id, async (tx) => {
        await readLive(tx, id);
        const [member] = (
          await tx.execute(sql`SELECT m.id, m.user_id, m.role FROM members m
            JOIN users u ON u.id = m.user_id
            WHERE m.organization_id = ${id} AND lower(u.email) = ${email}`)
        ).rows as { id: string; user_id: string; role: string }[];
        if (!member) {
          await invite(tx, actor, id, email);
          return;
        }
        if (member.role.split(",").includes("owner")) {
          throw new ServiceError("already_owner", 409, { field: "email" });
        }
        // Support access is time-boxed and never becomes a membership of its own.
        if (member.role === SUPPORT_ROLE) {
          throw new ServiceError("support_member", 409, { field: "email" });
        }
        await tx.execute(sql`UPDATE members SET role = 'owner' WHERE id = ${member.id}`);
        await audit(tx, actor, id, {
          action: "member.update",
          entityType: "member",
          entityId: member.id,
          summary: {
            userId: member.user_id,
            changes: { role: { from: member.role, to: "owner" } },
          },
        });
      });
      return read(db, id);
    },

    async members(id) {
      return withOrg(db, id, async (tx) => {
        await read(tx, id);
        const rows = (
          await tx.execute(sql`
            SELECT u.email, u.name, m.role, 'active' AS state, NULL AS invitation_id,
              NULL AS expires_at, ${isoSql("m.support_expires_at")} AS support_expires_at,
              (SELECT ${isoSql("max(a.created_at)")} FROM audit_log a
                WHERE a.org_id = ${id} AND a.actor_user_id = u.id
                  AND a.action = 'auth.sign_in') AS last_sign_in_at
            FROM members m JOIN users u ON u.id = m.user_id WHERE m.organization_id = ${id}
            UNION ALL
            SELECT i.email, u.name, coalesce(i.role, 'member'), 'invited', i.id,
              ${isoSql("i.expires_at")}, NULL, NULL
            FROM invitations i LEFT JOIN users u ON lower(u.email) = lower(i.email)
            WHERE i.organization_id = ${id} AND i.status = 'pending'
              AND NOT EXISTS (SELECT 1 FROM members m2 JOIN users u2 ON u2.id = m2.user_id
                WHERE m2.organization_id = ${id} AND lower(u2.email) = lower(i.email))
            ORDER BY state, email`)
        ).rows as {
          email: string;
          name: string | null;
          role: string;
          state: "invited" | "active";
          invitation_id: string | null;
          expires_at: string | null;
          support_expires_at: string | null;
          last_sign_in_at: string | null;
        }[];
        return rows.map((r) => ({
          email: r.email,
          name: r.name,
          role: r.role,
          state: r.state,
          lastSignInAt: r.last_sign_in_at ? trimInstant(r.last_sign_in_at) : null,
          invitationId: r.invitation_id,
          expiresAt: r.expires_at ? trimInstant(r.expires_at) : null,
          supportExpiresAt: r.support_expires_at ? trimInstant(r.support_expires_at) : null,
        }));
      });
    },

    async resendInvitation(actor, id, invitationId) {
      await withOrg(db, id, async (tx) => {
        await readLive(tx, id);
        const [row] = (
          await tx.execute(sql`UPDATE invitations
            SET expires_at = now() + make_interval(days => ${OPERATOR_INVITATION_DAYS})
            WHERE id = ${invitationId} AND organization_id = ${id} AND status = 'pending'
            RETURNING email, role`)
        ).rows as { email: string; role: string | null }[];
        if (!row) throw new ServiceError("invitation_not_found", 404);
        await audit(tx, actor, id, {
          action: "invitation.resend",
          entityType: "invitation",
          entityId: invitationId,
          summary: { email: row.email, role: row.role, status: "pending" },
        });
        await deps.inviteMail?.(tx, id, invitationId);
      });
    },

    suspend(actor, id, input) {
      const reason = parse(suspendInputSchema, input).reason || null;
      return setSuspended(actor, id, true, reason);
    },

    resume: (actor, id) => setSuspended(actor, id, false, null),

    async count() {
      const [row] = (await db.execute(sql`SELECT count(*)::int AS n FROM organizations`)).rows as {
        n: number;
      }[];
      return row?.n ?? 0;
    },

    async createExport(actor, id) {
      if (!deps.exportJob) throw new Error("createExport: no export job");
      const exportId = await withOrg(db, id, async (tx) => {
        await readLive(tx, id);
        const [row] = (
          await tx.execute(sql`INSERT INTO organization_exports
              (organization_id, requested_by, expires_at)
            VALUES (${id}, ${actorLabel(actor)}, now() + make_interval(days => ${EXPORT_DAYS}))
            RETURNING id`)
        ).rows as { id: string }[];
        await audit(tx, actor, id, {
          action: "organization.export",
          entityType: "organization",
          entityId: id,
          summary: { exportId: row!.id },
        });
        await deps.exportJob!(tx, row!.id, id);
        return row!.id;
      });
      const { storageKey: _k, ...e } = await readExport(db, id, exportId);
      return e;
    },

    getExport: (id, exportId) => readExport(db, id, exportId),

    async requestDeletion(actor, id, input) {
      if (!deps.deleteJob) throw new Error("requestDeletion: no delete job");
      const i = parse(deleteInputSchema, input);
      const movedTo = i.movedTo === undefined ? null : normalizeApiAddress(i.movedTo);
      await withOrg(db, id, async (tx) => {
        const [o] = (
          await tx.execute(sql`SELECT slug, name, deleting_at IS NOT NULL AS deleting
            FROM organizations WHERE id = ${id} FOR UPDATE`)
        ).rows as { slug: string; name: string; deleting: boolean }[];
        if (!o) throw new ServiceError("organization_not_found", 404);
        if (i.confirmSlug !== o.slug) {
          throw new ServiceError("confirm_slug_mismatch", 400, { field: "confirmSlug" });
        }
        if (o.deleting) {
          // Already being deleted: enqueue the job again, so a deletion stopped by a crash resumes.
          if (i.movedTo !== undefined) await setMoved(tx, id, normalizeApiAddress(i.movedTo));
          await deps.deleteJob!(tx, id);
          return;
        }
        const [e] = (
          await tx.execute(sql`SELECT status, expires_at > now() AS live FROM organization_exports
            WHERE id = ${i.exportId}::uuid AND organization_id = ${id}`)
        ).rows as { status: string; live: boolean }[];
        if (!e) throw new ServiceError("export_not_found", 409, { field: "exportId" });
        if (e.status !== "done") {
          throw new ServiceError("export_not_done", 409, { field: "exportId", status: e.status });
        }
        // An expired export does not count: its archive is gone.
        if (!e.live) throw new ServiceError("export_expired", 409, { field: "exportId" });
        const members = (
          await tx.execute(sql`SELECT DISTINCT user_id FROM members WHERE organization_id = ${id}`)
        ).rows as { user_id: string }[];
        await tx.execute(sql`UPDATE organizations SET deleting_at = now(),
            suspended_at = coalesce(suspended_at, now()) WHERE id = ${id}`);
        await tx.execute(sql`INSERT INTO organization_deletions
            (organization_id, slug, name, export_id, requested_by, member_user_ids, moved_to,
              moved_until)
          VALUES (${id}, ${o.slug}, ${o.name}, ${i.exportId}::uuid, ${actorLabel(actor)},
            ${`{${members.map((m) => `"${m.user_id}"`).join(",")}}`}::text[], ${movedTo},
            now() + make_interval(months => ${movedMonths}))`);
        // Its events, before their rows go: the apps of each are sent to `moved_to`.
        await recordMovedEvents(tx, id);
        // Nobody can sign in to it from now on: the memberships go at once, the rest with the job.
        await tx.execute(sql`DELETE FROM members WHERE organization_id = ${id}`);
        await tx.execute(sql`DELETE FROM invitations WHERE organization_id = ${id}`);
        await tx.execute(sql`UPDATE auth_sessions SET active_organization_id = NULL
          WHERE active_organization_id = ${id}`);
        await audit(tx, actor, id, {
          action: "organization.delete",
          entityType: "organization",
          entityId: id,
          summary: { exportId: i.exportId, slug: o.slug, movedTo },
        });
        await deps.deleteJob!(tx, id);
      });
      deps.changed?.(id, true);
      deps.movedChanged?.();
      return read(db, id);
    },

    async setMovedTo(id, input) {
      const i = parse(movedToInputSchema, input);
      const to = i.movedTo === null ? null : normalizeApiAddress(i.movedTo);
      const found = await db.transaction(async (tx) => setMoved(tx, id, to));
      if (!found) throw new ServiceError("deletion_not_found", 404);
      deps.movedChanged?.();
      return this.deletion(id);
    },

    async deletion(id) {
      const [row] = (
        await db.execute(sql`SELECT organization_id, slug, name, export_id::text AS export_id,
            requested_by, ${isoSql("requested_at")} AS requested_at, status, step,
            rows_deleted::float8 AS rows_deleted, files_deleted, users_deleted,
            ${isoSql("finished_at")} AS finished_at, moved_to,
            ${isoSql("moved_until")} AS moved_until,
            (SELECT count(*)::int FROM moved_events m
              WHERE m.organization_id = organization_deletions.organization_id) AS events
          FROM organization_deletions WHERE organization_id = ${id}`)
      ).rows as {
        organization_id: string;
        slug: string;
        name: string;
        export_id: string;
        requested_by: string;
        requested_at: string;
        status: "running" | "done";
        step: OrganizationDeletion["step"];
        rows_deleted: number;
        files_deleted: number;
        users_deleted: number;
        finished_at: string | null;
        moved_to: string | null;
        moved_until: string;
        events: number;
      }[];
      if (!row) throw new ServiceError("deletion_not_found", 404);
      return {
        organizationId: row.organization_id,
        slug: row.slug,
        name: row.name,
        exportId: row.export_id,
        requestedBy: row.requested_by,
        requestedAt: trimInstant(row.requested_at),
        status: row.status,
        step: row.step,
        rowsDeleted: row.rows_deleted,
        filesDeleted: row.files_deleted,
        usersDeleted: row.users_deleted,
        finishedAt: row.finished_at ? trimInstant(row.finished_at) : null,
        movedTo: row.moved_to,
        movedUntil: trimInstant(row.moved_until),
        events: row.events,
      };
    },

    async grantSupport(actor, id, input) {
      const i = parse(supportInputSchema, input);
      const email = i.email.toLowerCase();
      const minutes = i.minutes ?? SUPPORT_MINUTES_DEFAULT;
      return withOrg(db, id, async (tx) => {
        const o = await readLive(tx, id);
        const userId = await userFor(tx, email);
        const [existing] = (
          await tx.execute(sql`SELECT id, role FROM members
            WHERE organization_id = ${id} AND user_id = ${userId} FOR UPDATE`)
        ).rows as { id: string; role: string }[];
        if (existing && existing.role !== SUPPORT_ROLE) {
          throw new ServiceError("already_member", 409, { field: "email" });
        }
        const memberId = existing?.id ?? newAuthId();
        const [row] = (
          existing
            ? await tx.execute(sql`UPDATE members
                SET support_expires_at = now() + make_interval(mins => ${minutes})
                WHERE id = ${memberId} RETURNING ${isoSql("support_expires_at")} AS expires_at`)
            : await tx.execute(sql`INSERT INTO members
                  (id, organization_id, user_id, role, created_at, support_expires_at)
                VALUES (${memberId}, ${id}, ${userId}, ${SUPPORT_ROLE}, now(),
                  now() + make_interval(mins => ${minutes}))
                RETURNING ${isoSql("support_expires_at")} AS expires_at`)
        ).rows as { expires_at: string }[];
        const expiresAt = trimInstant(row!.expires_at);
        await audit(tx, actor, id, {
          action: "support_access.grant",
          entityType: "member",
          entityId: memberId,
          summary: { email, userId, minutes, expiresAt, renewed: Boolean(existing) },
        });
        return { expiresAt, slug: o.slug, memberId };
      });
    },
  };
}

async function readExport(
  db: Db,
  orgId: string,
  exportId: string,
): Promise<OrganizationExport & { storageKey: string | null }> {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuid.test(exportId)) throw new ServiceError("export_not_found", 404);
  const [row] = (
    await db.execute(sql`SELECT id::text AS id, organization_id, status, done, total,
        bytes::float8 AS bytes, sha256, storage_key, error, requested_by,
        ${isoSql("created_at")} AS created_at, ${isoSql("started_at")} AS started_at,
        ${isoSql("finished_at")} AS finished_at, ${isoSql("expires_at")} AS expires_at
      FROM organization_exports WHERE id = ${exportId}::uuid AND organization_id = ${orgId}`)
  ).rows as {
    id: string;
    organization_id: string;
    status: OrganizationExport["status"];
    done: number;
    total: number | null;
    bytes: number | null;
    sha256: string | null;
    storage_key: string | null;
    error: string | null;
    requested_by: string;
    created_at: string;
    started_at: string | null;
    finished_at: string | null;
    expires_at: string;
  }[];
  if (!row) throw new ServiceError("export_not_found", 404);
  return {
    id: row.id,
    organizationId: row.organization_id,
    status: row.status,
    progress: { done: row.done, total: row.total },
    bytes: row.bytes,
    sha256: row.sha256,
    error: row.error,
    requestedBy: row.requested_by,
    createdAt: trimInstant(row.created_at),
    startedAt: row.started_at ? trimInstant(row.started_at) : null,
    finishedAt: row.finished_at ? trimInstant(row.finished_at) : null,
    expiresAt: trimInstant(row.expires_at),
    downloadUrl: null,
    storageKey: row.storage_key,
  };
}

/** What the invitation mail says, or null once the invitation is no longer open. */
export interface InvitationMail {
  email: string;
  organizationName: string;
  role: string;
  expiresAt: string;
  /** The invitee's admin language when they have an account and chose one. */
  locale: string | null;
}

export async function invitationMail(tx: Tx, invitationId: string): Promise<InvitationMail | null> {
  const [row] = (
    await tx.execute(sql`SELECT i.email, o.name AS organization_name, coalesce(i.role, 'member') AS role,
        ${isoSql("i.expires_at")} AS expires_at, u.admin_locale AS locale
      FROM invitations i JOIN organizations o ON o.id = i.organization_id
        LEFT JOIN users u ON lower(u.email) = lower(i.email)
      WHERE i.id = ${invitationId} AND i.status = 'pending' AND i.expires_at > now()`)
  ).rows as {
    email: string;
    organization_name: string;
    role: string;
    expires_at: string;
    locale: string | null;
  }[];
  if (!row) return null;
  return {
    email: row.email,
    organizationName: row.organization_name,
    role: row.role,
    expiresAt: trimInstant(row.expires_at),
    locale: row.locale,
  };
}
