/**
 * The write path. Every write, from the admin, the API, MCP, an import or a job, goes
 * through `runWrite`, which in one transaction scoped to the caller's organization (withOrg):
 *
 * 1. checks the caller holds one of the permissions the operation needs (more checks can follow
 *    inside, through `w.require`);
 * 2. runs the operation, which records what it changed with `w.audit` and its translatable values
 *    with `w.translations`;
 * 3. appends the audit entries (actor, source, client, action, entity, summary, request id).
 *
 * If anything throws, nothing is written: the audit log never records a write that did not happen,
 * and a write never happens without its entry. A write refused for a missing permission leaves one
 * entry of its own, `access.denied`.
 */
import { schema, withOrg, type Db, type Tx } from "@openodeon/db";
import type { CallerContext } from "../access/context.ts";
import { can, requirePermission, type Permission } from "../access/permissions.ts";
import { ServiceError } from "../errors.ts";
import { trackTranslations, type TranslationWrite } from "./translations.ts";

export interface AuditEntry {
  /** `<entity>.<operation>`, e.g. `session.update`. */
  action: string;
  entityType?: string;
  entityId?: string;
  /** Arguments or a diff, cut down (`summarizeValue`, `diffSummary`). Never a whole body or a secret. */
  summary?: Record<string, unknown>;
}

export interface WriteScope {
  readonly tx: Tx;
  readonly ctx: CallerContext;
  can(p: Permission): boolean;
  /** Throws `forbidden` unless the caller has `p`. */
  require(p: Permission): void;
  audit(entry: AuditEntry): void;
  /** Records the translatable values a write produced (translation_state). */
  translations(write: TranslationWrite): Promise<void>;
  /** Runs after the operation, still inside its transaction (enqueueing jobs, touches). */
  defer(fn: (tx: Tx) => Promise<void>): void;
}

/**
 * A write scope of `ctx` over `tx` that keeps its audit entries and deferred work for whoever runs
 * it to finish: the deferred work first, then the entries.
 */
export function collectingScope(
  tx: Tx,
  ctx: CallerContext,
): { scope: WriteScope; entries: AuditEntry[]; deferred: ((tx: Tx) => Promise<void>)[] } {
  const entries: AuditEntry[] = [];
  const deferred: ((tx: Tx) => Promise<void>)[] = [];
  const scope: WriteScope = {
    tx,
    ctx,
    can: (p) => can(ctx, p),
    require: (p) => requirePermission(ctx, p),
    audit: (e) => void entries.push(e),
    translations: (t) => trackTranslations(tx, ctx, t),
    defer: (f) => void deferred.push(f),
  };
  return { scope, entries, deferred };
}

/**
 * Runs `fn` as one audited write. `anyOf` lists the permissions that let the caller start it; an
 * empty list means `fn` checks for itself.
 */
export async function runWrite<T>(
  db: Db,
  ctx: CallerContext,
  anyOf: Permission | readonly Permission[],
  fn: (w: WriteScope) => Promise<T>,
): Promise<T> {
  const perms = typeof anyOf === "string" ? [anyOf] : anyOf;
  return recordingRefusal(db, ctx, () => {
    if (perms.length === 1) requirePermission(ctx, perms[0]!);
    else if (perms.length > 1 && !perms.some((p) => can(ctx, p))) {
      throw new ServiceError("forbidden", 403, { permission: perms[0]! });
    }
    return writeIn(db, ctx, fn);
  });
}

async function writeIn<T>(
  db: Db,
  ctx: CallerContext,
  fn: (w: WriteScope) => Promise<T>,
): Promise<T> {
  return withOrg(db, ctx.orgId, async (tx) => {
    const { scope, entries, deferred } = collectingScope(tx, ctx);
    const out = await fn(scope);
    for (const f of deferred) await f(tx);
    if (entries.length) {
      await tx.insert(schema.auditLog).values(
        entries.map((e) => ({
          orgId: ctx.orgId,
          actorUserId: ctx.userId,
          source: ctx.source,
          clientName: ctx.clientName ?? null,
          action: e.action,
          entityType: e.entityType ?? null,
          entityId: e.entityId ?? null,
          summary: withTool(ctx, e.summary),
          requestId: ctx.requestId ?? null,
        })),
      );
    }
    return out;
  });
}

/**
 * Appends one audit entry in a transaction that is not a `runWrite`: a batch job's step, which
 * runs inside the job's own transaction. `ctx` is the job's caller (`systemCaller`).
 */
export async function auditIn(tx: Tx, ctx: CallerContext, entry: AuditEntry): Promise<void> {
  await tx.insert(schema.auditLog).values({
    orgId: ctx.orgId,
    actorUserId: ctx.userId,
    source: ctx.source,
    clientName: ctx.clientName ?? null,
    action: entry.action,
    entityType: entry.entityType ?? null,
    entityId: entry.entityId ?? null,
    summary: withTool(ctx, entry.summary),
    requestId: ctx.requestId ?? null,
  });
}

/** An entry's summary, naming the MCP tool of the call when there is one. */
function withTool(ctx: CallerContext, summary: Record<string, unknown> = {}) {
  return ctx.tool ? { ...summary, tool: ctx.tool } : summary;
}

/**
 * Runs a read for the caller: `content:read` (or `perm`), through withOrg. Reads are not audited;
 * a refused one is, like a refused write.
 */
export function runRead<T>(
  db: Db,
  ctx: CallerContext,
  fn: (tx: Tx) => Promise<T>,
  perm: Permission = "content:read",
): Promise<T> {
  return recordingRefusal(db, ctx, () => {
    requirePermission(ctx, perm);
    return withOrg(db, ctx.orgId, fn);
  });
}

/**
 * Runs `fn`; when it is refused for a missing permission (`forbidden`, from the first check or a
 * `w.require` inside, whose transaction then rolls back), appends `access.denied` with the
 * permission in a transaction of its own, then rethrows. A failure to record never hides the
 * refusal.
 */
async function recordingRefusal<T>(db: Db, ctx: CallerContext, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ServiceError && err.code === "forbidden") {
      await recordRefusal(db, ctx, err.details.permission);
    }
    throw err;
  }
}

/**
 * Appends `access.denied` with the missing permission, in a transaction of its own: what a refused
 * `runWrite` or `runRead` records, and what the `/v1` gate records when it refuses first. A failure
 * to record is ignored.
 */
export async function recordRefusal(
  db: Db,
  ctx: CallerContext,
  permission: unknown,
): Promise<void> {
  await withOrg(db, ctx.orgId, (tx) =>
    auditIn(tx, ctx, { action: "access.denied", summary: { permission: permission ?? null } }),
  ).catch(() => {});
}
