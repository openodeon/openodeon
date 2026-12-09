/**
 * Audit entries for what Better Auth changes: sign-ins, organizations, members and
 * invitations. Better Auth is not forked: its documented `hooks.before` and `hooks.after` see every
 * endpoint call. The before hook notes the caller and the state an entry needs as "from" (the
 * organization before an update, a member's role before a change); the after hook appends the entry
 * once the endpoint succeeded.
 *
 * Better Auth writes in its own statements, so an entry is appended after the change committed, not
 * in the same transaction as for content writes. A failure to append is logged and does not fail
 * the request, which has already happened.
 */
import { auditIn, diffSummary, summarizeValue, type AuditEntry } from "@openodeon/core";
import { createDb, withOrg } from "@openodeon/db";
import { CLIENT_HEADER, parseClientHeader } from "@openodeon/schema";
import { createAuthMiddleware, getSessionFromCtx, isAPIError } from "better-auth/api";
import type pg from "pg";
import type { Logger } from "./log.ts";

type Ctx = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];
type Json = Record<string, any>;

interface Noted {
  actor: string | null;
  activeOrg: string | null;
  prev: Json | null;
}

const SIGN_IN = ["/sign-in/email-otp"];
const ORG = [
  "/organization/create",
  "/organization/update",
  "/organization/add-member",
  "/organization/remove-member",
  "/organization/update-member-role",
  "/organization/leave",
  "/organization/invite-member",
  "/organization/accept-invitation",
  "/organization/reject-invitation",
  "/organization/cancel-invitation",
];
const AUDITED = new Set([...SIGN_IN, ...ORG]);

/** One entry to append, in `orgId`. */
interface Pending extends AuditEntry {
  orgId: string;
  actor: string | null;
}

export function authAuditHooks(pool: pg.Pool, log?: Logger) {
  const db = createDb(pool);
  // Keyed by the request: the same object reaches both hooks of one call.
  const noted = new WeakMap<object, Noted>();
  const keyOf = (ctx: Ctx): object | undefined => ctx.request ?? ctx.headers ?? undefined;

  const previous = async (path: string, body: Json, activeOrg: string | null) => {
    if (path === "/organization/update") {
      const id = body.organizationId ?? activeOrg;
      if (!id) return null;
      const r = await pool.query(
        "SELECT name, slug, logo, metadata FROM organizations WHERE id = $1",
        [id],
      );
      return r.rows[0] ?? null;
    }
    if (path === "/organization/update-member-role" && typeof body.memberId === "string") {
      const r = await pool.query("SELECT role FROM members WHERE id = $1", [body.memberId]);
      return r.rows[0] ?? null;
    }
    return null;
  };

  const append = async (ctx: Ctx, entries: Pending[]) => {
    const client = parseClientHeader(ctx.headers?.get(CLIENT_HEADER) ?? undefined);
    const requestId = ctx.headers?.get("x-request-id") ?? undefined;
    for (const e of entries) {
      const { orgId, actor, ...entry } = e;
      await withOrg(db, orgId, (tx) =>
        auditIn(
          tx,
          {
            orgId,
            userId: actor,
            role: "",
            source: client.platform === "admin" ? "admin" : "api",
            requestId: requestId?.slice(0, 200),
          },
          entry,
        ),
      );
    }
  };

  return {
    before: createAuthMiddleware(async (ctx) => {
      if (!AUDITED.has(ctx.path) || SIGN_IN.includes(ctx.path)) return;
      const key = keyOf(ctx);
      if (!key) return;
      const session = await getSessionFromCtx(ctx).catch(() => null);
      const activeOrg = session?.session.activeOrganizationId ?? null;
      noted.set(key, {
        actor: session?.user.id ?? null,
        activeOrg,
        prev: await previous(ctx.path, (ctx.body ?? {}) as Json, activeOrg),
      });
    }),
    after: createAuthMiddleware(async (ctx) => {
      if (!AUDITED.has(ctx.path)) return;
      const out = ctx.context.returned as unknown;
      if (!out || isAPIError(out) || out instanceof Response) return;
      const key = keyOf(ctx);
      const n = (key && noted.get(key)) || { actor: null, activeOrg: null, prev: null };
      try {
        const entries = await entriesOf(ctx, out as Json, n);
        await append(ctx, entries);
      } catch (err) {
        log?.error("audit.auth_failed", { path: ctx.path, error: String(err) });
      }
    }),
  };

  async function entriesOf(ctx: Ctx, out: Json, n: Noted): Promise<Pending[]> {
    const actor = n.actor;
    switch (ctx.path) {
      case "/sign-in/email-otp": {
        // Sign-in belongs to no organization: one entry in each the user is a member of.
        const user = (ctx.context.newSession?.user ?? out.user) as Json | undefined;
        if (!user?.id) return [];
        const r = await pool.query<{ organization_id: string }>(
          "SELECT DISTINCT organization_id FROM members WHERE user_id = $1",
          [user.id],
        );
        return r.rows.map((m) => ({
          orgId: m.organization_id,
          actor: user.id,
          action: "auth.sign_in",
          entityType: "user",
          entityId: user.id,
          summary: { method: "email_otp" },
        }));
      }
      case "/organization/create":
        return [
          {
            orgId: out.id,
            actor: actor ?? out.members?.[0]?.userId ?? null,
            action: "organization.create",
            entityType: "organization",
            entityId: out.id,
            summary: { changes: diffSummary(null, { name: out.name, slug: out.slug }) },
          },
        ];
      case "/organization/update": {
        const after = { name: out.name, slug: out.slug, logo: out.logo, metadata: out.metadata };
        return [
          {
            orgId: out.id,
            actor,
            action: "organization.update",
            entityType: "organization",
            entityId: out.id,
            summary: { changes: diffSummary(clean(n.prev), clean(after)) },
          },
        ];
      }
      case "/organization/add-member":
        return [memberEntry("member.create", out, actor, { role: { to: out.role } })];
      case "/organization/remove-member":
        return [
          memberEntry("member.delete", out.member, actor, { role: { from: out.member?.role } }),
        ];
      case "/organization/leave":
        return [memberEntry("member.leave", out, actor, { role: { from: out.role } })];
      case "/organization/update-member-role":
        return [
          memberEntry("member.update", out, actor, {
            role: { ...(n.prev?.role ? { from: n.prev.role } : {}), to: out.role },
          }),
        ];
      case "/organization/invite-member":
        return [invitationEntry("invitation.create", out, actor)];
      case "/organization/cancel-invitation":
        return [invitationEntry("invitation.cancel", out, actor)];
      case "/organization/reject-invitation":
        return [invitationEntry("invitation.reject", out.invitation, actor)];
      case "/organization/accept-invitation":
        return [
          invitationEntry("invitation.accept", out.invitation, actor),
          memberEntry("member.create", out.member, actor, { role: { to: out.member?.role } }),
        ];
      default:
        return [];
    }
  }
}

function memberEntry(action: string, m: Json, actor: string | null, changes: Json): Pending {
  return {
    orgId: m.organizationId,
    actor,
    action,
    entityType: "member",
    entityId: m.id,
    summary: { userId: m.userId, changes },
  };
}

function invitationEntry(action: string, i: Json, actor: string | null): Pending {
  return {
    orgId: i.organizationId,
    actor,
    action,
    entityType: "invitation",
    entityId: i.id,
    summary: { email: summarizeValue(i.email), role: i.role, status: i.status },
  };
}

/** Drops null and undefined fields, so a field set for the first time has no `from`. */
function clean(o: Json | null): Json | null {
  if (!o) return null;
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined));
}
