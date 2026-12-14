/**
 * Jobs of website forms.
 *
 * - `forms.notify`: mails a submission to the form's notification addresses, in the form's mail
 *   locale: one line per answer, the values of a multiselect joined with `; `, the further lines
 *   of a `textarea` indented. Enqueued in the transaction that stores the submission and retried
 *   when SMTP fails.
 *   Without SMTP nothing is sent and the job logs `forms.notify_skipped` with ids, never values.
 * - `forms.cleanup_challenges`, hourly: deletes the spent proof-of-work nonces that have expired.
 * - `forms.purge_deleted`, daily: purges the submissions staff deleted that have been in the
 *   trash for `FORM_TRASH_DAYS`: their rows are removed for good.
 *
 * The worker starts the two scheduled jobs by itself (`cron`). They work on every organization,
 * each in its own transaction through withOrg.
 */
import {
  deleteExpiredFormChallenges,
  formNotification,
  purgeDeletedFormSubmissions,
  readMailIdentity,
  type FormNotification,
  type MailIdentity,
} from "@openodeon/core";
import { schema, withOrg, type Db } from "@openodeon/db";
import { createI18n, msg } from "@openodeon/i18n";
import { z } from "zod";
import type { MailMessage } from "../../mail.ts";
import { esc } from "../../html.ts";
import { button, mailHtml, p } from "../../mail-layout.ts";
import { defineTask } from "../task.ts";

const M = {
  subject: msg("admin.forms.mail.subject", "New submission: {form}"),
  intro: msg("admin.forms.mail.intro", "Someone sent the form “{form}” on your website."),
  yes: msg("admin.forms.mail.yes", "Yes"),
  no: msg("admin.forms.mail.no", "No"),
  open: msg("admin.forms.mail.open", "Open it in openodeon: {url}"),
  openButton: msg("admin.mail.open", "Open in openodeon"),
};

const LINE_BREAK = /\r\n|[\n\v\f\r\u0085\u2028\u2029]/;
/** What the further lines of an answer start with in the mail. */
const MAIL_ANSWER_INDENT = "    ";

/**
 * An answer as the mail shows it after its label: its first line, then every further line
 * indented. A line of the mail's own starts at the margin (a label, the link to the admin), so
 * nothing a visitor typed can pass for one.
 */
function answerLines(value: string): string {
  const [first = "", ...rest] = value.split(LINE_BREAK);
  return [first, ...rest.map((line) => (line.trim() ? `${MAIL_ANSWER_INDENT}${line}` : ""))].join(
    "\n",
  );
}

/**
 * An answer in the HTML: its label in bold on a line of its own, then what the visitor typed with
 * its line breaks, set in from the margin. Both are escaped, so nothing typed is markup, and only
 * the mail's own lines start at the margin there too.
 */
const answerHtml = (label: string, value: string) =>
  `<p style="margin:0 0 4px;font-size:14px;font-weight:600">${esc(label)}</p>\n<p style="margin:0 0 16px;padding-left:12px">${esc(value).split(LINE_BREAK).join("<br>")}</p>`;

/**
 * The notification, as plain text and as HTML under openodeon's mark, in its locale and under the
 * organization's name. Replies go to the form's reply address (the visitor's) when it has one,
 * else to the organization's. Header values and labels lose their line breaks; an answer keeps
 * its own, indented (`answerLines`, `answerHtml`).
 */
export function notificationMail(
  n: FormNotification,
  baseUrl: string,
  identity: MailIdentity = { fromName: null, replyTo: null },
): MailMessage {
  const { t } = createI18n("admin", n.locale);
  const form = n.formName.replace(/\s+/g, " ");
  const url = `${baseUrl.replace(/\/+$/, "")}/admin/o/${n.orgSlug}/go/form_submission/${n.submissionId}`;
  const subject = t(M.subject, { form });
  const answers = n.lines.map((l) => ({
    label: l.label.replace(/\s+/g, " "),
    value: typeof l.value === "boolean" ? t(l.value ? M.yes : M.no) : l.value,
  }));
  return {
    to: n.to,
    subject,
    text: [
      t(M.intro, { form }),
      "",
      ...answers.map((a) => `${a.label}: ${answerLines(a.value)}`),
      "",
      t(M.open, { url }),
      "",
    ].join("\n"),
    ...mailHtml({
      locale: n.locale,
      subject,
      head: "openodeon",
      body: [
        p(t(M.intro, { form })),
        ...answers.map((a) => answerHtml(a.label, a.value)),
        `<div style="margin:24px 0 0">${button(t(M.openButton), url)}</div>`,
      ],
    }),
    ...(identity.fromName ? { fromName: identity.fromName } : {}),
    ...((n.replyTo ?? identity.replyTo) ? { replyTo: (n.replyTo ?? identity.replyTo)! } : {}),
  };
}

export const formsNotifyTask = defineTask({
  name: "forms.notify",
  scope: "org",
  payload: z.object({ submissionId: z.uuid() }),
  maxAttempts: 10,
  async run(payload, ctx) {
    const found = await ctx.withOrg(async (tx) => {
      const notification = await formNotification(tx, payload.submissionId);
      return notification ? { n: notification, identity: await readMailIdentity(tx) } : null;
    });
    if (!found) return;
    const { n } = found;
    const { mailer, baseUrl } = ctx.deps;
    if (!mailer.configured) {
      ctx.log.info("forms.notify_skipped", { formId: n.formId, submissionId: n.submissionId });
      return;
    }
    await mailer.send(notificationMail(n, baseUrl, found.identity));
  },
});

/** Runs `fn` for every organization, each in its own transaction. Returns the sum. */
async function everyOrg(
  db: Db,
  fn: (tx: Parameters<Parameters<typeof withOrg>[2]>[0], orgId: string) => Promise<number>,
): Promise<number> {
  const orgs = await db.select({ id: schema.organizations.id }).from(schema.organizations);
  let n = 0;
  for (const { id } of orgs) n += await withOrg(db, id, (tx) => fn(tx, id));
  return n;
}

export const formsCleanupTask = defineTask({
  name: "forms.cleanup_challenges",
  lane: "bulk",
  scope: "instance",
  payload: z.object({}),
  cron: "0 * * * *",
  maxAttempts: 1,
  async run(_payload, ctx) {
    const deleted = await everyOrg(ctx.db, (tx) => deleteExpiredFormChallenges(tx));
    if (deleted) ctx.log.info("forms.challenges_cleaned", { deleted });
  },
});

export const formsPurgeTask = defineTask({
  name: "forms.purge_deleted",
  lane: "bulk",
  scope: "instance",
  payload: z.object({}),
  cron: "20 3 * * *",
  maxAttempts: 1,
  async run(_payload, ctx) {
    const purged = await everyOrg(ctx.db, (tx) => purgeDeletedFormSubmissions(tx));
    if (purged) ctx.log.info("forms.deleted_purged", { purged });
  },
});
