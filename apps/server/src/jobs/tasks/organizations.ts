/**
 * The organization lifecycle's jobs.
 *
 * `organizations.invite_mail`: mails an invitation the operator made, in the invitee's
 * admin language when they have an account and chose one. Enqueued in the transaction that makes
 * or resends the invitation, and retried when SMTP fails. Without SMTP nothing is sent and the job
 * logs `organizations.invite_mail_skipped` with ids, never the address: the invitee signs in with
 * an email code and finds the invitation in the admin anyway.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  deleteExpiredMovedEvents,
  endExpiredSupport,
  exportStorageKey,
  invitationMail,
  readMailIdentity,
  runDeletion,
  ServiceError,
  writeOrganizationExport,
  type InvitationMail,
  type MailIdentity,
  type TransferFiles,
} from "@openodeon/core";
import type { Db, Tx } from "@openodeon/db";
import { createI18n, msg } from "@openodeon/i18n";
import { sql } from "drizzle-orm";
import type pg from "pg";
import { z } from "zod";
import type { MailMessage } from "../../mail.ts";
import { esc } from "../../html.ts";
import { button, mailHtml, p, quiet } from "../../mail-layout.ts";
import type { Storage } from "../../storage/index.ts";
import type { Jobs } from "../registry.ts";
import { defineTask } from "../task.ts";

const M = {
  subject: msg("admin.invitation.mail.subject", "You are invited to {organization}"),
  intro: msg(
    "admin.invitation.mail.intro",
    "You are invited to manage {organization} in openodeon, as {role}.",
  ),
  how: msg(
    "admin.invitation.mail.signIn",
    "Sign in with this email address to accept. You get a sign-in code by email; no password is needed.",
  ),
  accept: msg("admin.invitation.mail.accept", "Sign in to accept"),
  expires: msg("admin.invitation.mail.expires", "The invitation is open until {date}."),
};

/** The day an invitation closes, as the mail's language writes a date. */
function closingDay(iso: string, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(
      new Date(iso),
    );
  } catch {
    return iso.slice(0, 10);
  }
}

/**
 * The invitation, as plain text and as HTML under openodeon's mark, sent under the organization's
 * name and reply address when it set them. Header values lose their line breaks.
 */
export function invitationMessage(
  i: InvitationMail,
  baseUrl: string,
  identity: MailIdentity = { fromName: null, replyTo: null },
): MailMessage {
  const locale = i.locale ?? "en";
  const { t } = createI18n("admin", locale);
  const organization = i.organizationName.replace(/\s+/g, " ");
  const url = `${baseUrl.replace(/\/+$/, "")}/admin/`;
  const subject = t(M.subject, { organization });
  const intro = t(M.intro, { organization, role: i.role });
  const expires = t(M.expires, { date: closingDay(i.expiresAt, locale) });
  return {
    to: [i.email],
    subject,
    text: [intro, "", t(M.how), url, "", expires, ""].join("\n"),
    ...mailHtml({
      locale,
      subject,
      head: "openodeon",
      body: [p(intro), p(t(M.how)), button(t(M.accept), url), quiet(esc(expires))],
    }),
    ...(identity.fromName ? { fromName: identity.fromName } : {}),
    ...(identity.replyTo ? { replyTo: identity.replyTo } : {}),
  };
}

export const inviteMailTask = defineTask({
  name: "organizations.invite_mail",
  scope: "org",
  payload: z.object({ invitationId: z.string().min(1).max(64) }),
  maxAttempts: 10,
  async run(payload, ctx) {
    const found = await ctx.withOrg(async (tx) => {
      const mail = await invitationMail(tx, payload.invitationId);
      return mail ? { mail, identity: await readMailIdentity(tx) } : null;
    });
    if (!found) return;
    const { mailer, baseUrl } = ctx.deps;
    if (!mailer.configured) {
      ctx.log.info("organizations.invite_mail_skipped", {
        orgId: ctx.orgId,
        invitationId: payload.invitationId,
      });
      return;
    }
    await mailer.send(invitationMessage(found.mail, baseUrl, found.identity));
  },
});

/** Storage as exports and deletions read and write it. */
function transferFiles(s: Storage): TransferFiles {
  return {
    list: (prefix) => s.list(prefix),
    get: (key) => s.get(key),
    putFile: (key, path, type, sha256) => s.putFile(key, path, type, sha256),
    delete: (key) => s.delete(key),
  };
}

const poolOf = (db: Db) => (db as unknown as { $client: pg.Pool }).$client;

/**
 * `organizations.export`: writes the archive of one export and stores it through the file
 * driver under `exports/<organization>/<export>.tar`. An instance job, so it runs while the
 * organization is suspended. A failure the export reports by code (`export_catalog_uncovered`,
 * `export_foreign_file`, `organization_deleting`) ends it `failed` at once; any other failure is
 * retried from the start, and the last one ends it `failed` with `internal`.
 */
export const exportTask = defineTask({
  name: "organizations.export",
  lane: "bulk",
  scope: "instance",
  payload: z.object({ exportId: z.uuid() }),
  maxAttempts: 3,
  async run(payload, ctx) {
    const { db } = ctx;
    const [row] = (
      await db.execute(sql`UPDATE organization_exports
        SET status = 'running', started_at = now(), done = 0, total = NULL, error = NULL
        WHERE id = ${payload.exportId} AND status IN ('queued', 'running')
        RETURNING organization_id`)
    ).rows as { organization_id: string }[];
    if (!row) return;
    const orgId = row.organization_id;
    const files = transferFiles(ctx.deps.storage);
    const work = await mkdtemp(join(tmpdir(), "odeon-export-"));
    let last = 0;
    try {
      const out = await writeOrganizationExport({
        pool: poolOf(db),
        files,
        orgId,
        exportId: payload.exportId,
        release: process.env.ODEON_RELEASE || null,
        workDir: work,
        signal: ctx.signal,
        progress: async ({ done, total }) => {
          if (done !== total && Date.now() - last < 1000) return;
          last = Date.now();
          await db.execute(sql`UPDATE organization_exports SET done = ${done}, total = ${total}
            WHERE id = ${payload.exportId}`);
        },
      });
      const key = exportStorageKey(orgId, payload.exportId);
      await files.putFile(key, out.path, "application/x-tar", out.sha256);
      await db.execute(sql`UPDATE organization_exports SET status = 'done', finished_at = now(),
          bytes = ${out.size}, sha256 = ${out.sha256}, storage_key = ${key}
        WHERE id = ${payload.exportId}`);
      ctx.log.info("organizations.exported", {
        orgId,
        exportId: payload.exportId,
        bytes: out.size,
      });
    } catch (err) {
      const final = err instanceof ServiceError || ctx.job.attempts >= ctx.job.maxAttempts;
      const code = err instanceof ServiceError ? err.code : "internal";
      await db.execute(sql`UPDATE organization_exports
        SET status = ${final ? "failed" : "queued"}, error = ${final ? code : null},
          finished_at = ${final ? sql`now()` : null}
        WHERE id = ${payload.exportId}`);
      ctx.log.error("organizations.export_failed", {
        orgId,
        exportId: payload.exportId,
        code,
        error: err instanceof ServiceError ? undefined : String(err),
      });
      if (!final) throw err;
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  },
});

/**
 * `organizations.delete`: removes a deleted organization's rows, files and identity in
 * steps it records, so a retry after a crash resumes where it stopped (`runDeletion`).
 */
export const deleteTask = defineTask({
  name: "organizations.delete",
  lane: "bulk",
  scope: "instance",
  payload: z.object({ orgId: z.string().min(1).max(64) }),
  maxAttempts: 25,
  async run(payload, ctx) {
    const ran = await runDeletion(
      { db: ctx.db, files: transferFiles(ctx.deps.storage), signal: ctx.signal },
      payload.orgId,
    );
    if (ran) ctx.log.info("organizations.deleted", { orgId: payload.orgId });
  },
});

/**
 * `organizations.moved_cleanup`: forgets the events of deleted organizations whose
 * `moved_until` passed, daily. Their apps then get what any unknown event gets.
 */
export const movedCleanupTask = defineTask({
  name: "organizations.moved_cleanup",
  lane: "bulk",
  scope: "instance",
  payload: z.object({}),
  cron: "41 4 * * *",
  async run(_payload, ctx) {
    const n = await deleteExpiredMovedEvents(ctx.db);
    if (n > 0) ctx.log.info("organizations.moved_forgotten", { count: n });
  },
});

/** `organizations.exports_cleanup`: removes export archives past their expiry, hourly. */
export const exportsCleanupTask = defineTask({
  name: "organizations.exports_cleanup",
  lane: "bulk",
  scope: "instance",
  payload: z.object({}),
  cron: "23 * * * *",
  async run(_payload, ctx) {
    const due = (
      await ctx.db.execute(sql`SELECT id::text AS id, storage_key FROM organization_exports
        WHERE status IN ('done', 'failed') AND expires_at <= now() ORDER BY expires_at LIMIT 1000`)
    ).rows as { id: string; storage_key: string | null }[];
    const files = transferFiles(ctx.deps.storage);
    for (const e of due) {
      if (e.storage_key) await files.delete(e.storage_key);
      await ctx.db.execute(sql`UPDATE organization_exports SET status = 'expired'
        WHERE id = ${e.id}::uuid`);
    }
    if (due.length > 0) ctx.log.info("organizations.exports_expired", { count: due.length });
  },
});

/** `organizations.support_expire`: ends support access memberships past their end, every 5 minutes. */
export const supportExpireTask = defineTask({
  name: "organizations.support_expire",
  scope: "instance",
  payload: z.object({}),
  cron: "*/5 * * * *",
  async run(_payload, ctx) {
    const n = await endExpiredSupport(ctx.db);
    if (n > 0) ctx.log.info("organizations.support_ended", { count: n });
  },
});

/** The organization service's job hooks on `jobs`: invitation mail, exports and deletions. */
export function organizationJobs(jobs: Jobs) {
  return {
    inviteMail: async (tx: Tx, orgId: string, invitationId: string) => {
      await jobs.enqueue(inviteMailTask, { invitationId }, { orgId, tx });
    },
    exportJob: async (tx: Tx, exportId: string, orgId: string) => {
      await jobs.enqueue(exportTask, { exportId }, { tx, forOrg: orgId });
    },
    deleteJob: async (tx: Tx, orgId: string) => {
      await jobs.enqueue(
        deleteTask,
        { orgId },
        { tx, forOrg: orgId, jobKey: `organizations.delete:${orgId}` },
      );
    },
  };
}
