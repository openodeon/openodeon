/**
 * Forms beyond their resources: the public submit path, the CSV export of a form's
 * submissions, their counts per form and a form's summary, the address of a form's own page and
 * where the form is used (for the admin's Share panel and "Shown on"), what a notification mail
 * holds, and the two cleanups jobs run.
 *
 * Submitting needs no session: the website (for a page's form and the form's own page) and the
 * apps post to the same path. The server owns every check, in this order:
 *
 * 1. the form exists and is public, else 404 `form_not_found` (`find`);
 * 2. the body is at most `FORM_BODY_MAX` bytes, else 413 (the HTTP layer, between `find` and
 *    `submit`);
 * 3. the form is open, else 409 `form_closed`: its `closesAt` has not passed, and it holds fewer
 *    live submissions than its `maxSubmissions`;
 * 4. the rate limits, else 429 `rate_limited` with `retryAfter`: per form and address prefix,
 *    then per form;
 * 5. the proof of work, signed, in its lifetime, solved and not seen before, else 422
 *    `challenge_invalid`;
 * 6. validation of the visible fields, else 422 `invalid_submission` with
 *    `fields: [{ key, code }]`;
 * 7. one transaction stores the row and enqueues the notification. A form with a
 *    `maxSubmissions` or `onePerEmail` takes its posts one at a time there, and the transaction
 *    checks again: 409 `form_closed` when the last place went meanwhile, 422
 *    `invalid_submission` with `code: duplicate` on the first email field whose address a live
 *    submission of the form already holds.
 *
 * Places and "already entered" are counted over the submissions that are not deleted: a deleted
 * one frees its place and its address, and a
 * restore from the trash takes them back or is refused (`formSubmissionHooks`).
 *
 * A visitor's post writes no audit entry: it is not a staff action, and the entry would copy
 * personal data into the log.
 */
import { withOrg, type Db, type Tx } from "@openodeon/db";
import {
  FORM_FIELD_TYPES,
  FORM_SUBMISSION_SOURCES,
  FORM_TRASH_DAYS,
  formEmailKey,
  FormSubmission,
  ianaTimeZone,
  isFormAnswerType,
  isFormDate,
  isFormEmail,
  uuid,
  type FormAnswer,
  type FormField,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { CallerContext } from "../access/context.ts";
import { ServiceError } from "../errors.ts";
import { readPermission } from "../resources/define.ts";
import { resourceDef } from "../resources/defs.ts";
import { heldFormEmails, liveSubmissionCount, lockFormPlaces } from "../resources/forms.ts";
import { pgArray } from "../resources/store.ts";
import { writeCsv } from "../translation/csv.ts";
import { isoSql, trimInstant } from "../time.ts";
import { auditIn, runRead } from "../write/path.ts";
import {
  checkFormChallenge,
  FORM_CHALLENGE_BITS,
  FORM_CHALLENGE_SKEW_MS,
  FORM_CHALLENGE_TTL_MS,
  issueFormChallenge,
  type FormChallenge,
} from "./challenge.ts";
import { createFormRateLimiter, truncateIp, type FormRateLimiter } from "./limits.ts";
import { validateSubmission } from "./validate.ts";
import { publicLookup } from "../organizations/suspension.ts";
import { formLinkUrl, type FormLinkOptions } from "../app-links/address.ts";
import { formUsage, type FormUsage } from "./usage.ts";

/** The largest body of a submission, in bytes. */
export const FORM_BODY_MAX = 64 * 1024;
/** The user agent is kept for spam triage, cut at this many characters. */
export const FORM_USER_AGENT_MAX = 300;

/** The body of `POST /v1/forms/{id}/submissions`. */
export const formSubmitSchema = z
  .object({
    data: z
      .record(z.string(), z.unknown())
      .describe(
        "Values by field key: a string, or for a `multiselect` a list of strings. Text as typed (it is trimmed), `yes` for a ticked checkbox, an option's `value` for a choice, a number with a dot or a comma, a date as `YYYY-MM-DD`. Keys the form does not have, layout elements and fields a `showIf` hides are ignored.",
      ),
    consent: z
      .boolean()
      .optional()
      .describe("True when the visitor ticked the consent box. Required when the form asks."),
    pow: z
      .string()
      .optional()
      .describe("The solved challenge, `{challenge}:{n}` (`GET /forms/{id}/challenge`)."),
    locale: z
      .string()
      .optional()
      .describe(
        "The locale of the page or screen the form was on. Anything but one of the event's locales counts as its default locale.",
      ),
    source: z
      .enum(FORM_SUBMISSION_SOURCES)
      .describe(
        "Where the form was: `web` a page of the website, `link` the form's own page, `app` an app. Stored as declared; it proves nothing.",
      ),
  })
  .meta({ id: "FormSubmit" });
export type FormSubmit = z.infer<typeof formSubmitSchema>;

export const formChallengeSchema = z
  .object({
    challenge: z.string(),
    bits: z
      .int()
      .describe("Leading zero bits sha256(`{challenge}:{n}`) must have for the `n` to send."),
  })
  .meta({ id: "FormChallenge" });

/** A public form as the submit path reads it. */
export interface PublicForm {
  id: string;
  orgId: string;
  eventId: string;
  fields: FormField[];
  consentText: Record<string, string> | undefined;
  /** From this instant on the form is closed. */
  closesAt: string | undefined;
  /** The form is closed once it holds this many live submissions. */
  maxSubmissions: number | undefined;
  /** A post whose email address a live submission already holds is refused. */
  onePerEmail: boolean;
  defaultLocale: string;
  enabledLocales: string[];
}

/** Who sends a submission: what the HTTP layer knows of the visitor. */
export interface FormSender {
  /** The visitor's address, behind the trusted proxies. Only its prefix is used and stored. */
  address: string | null;
  userAgent: string | null;
}

export interface FormsOptions {
  /** The install's auth secret: the challenge's signing key is derived from it. */
  secret: string;
  /** Leading zero bits a challenge asks for (`ODEON_FORMS_POW_BITS`). */
  bits?: number;
  limiter?: FormRateLimiter;
  now?: () => number;
  /** Enqueues the notification of a stored submission, in the transaction that stored it. */
  notify?(tx: Tx, orgId: string, submissionId: string): Promise<void>;
  /** The per-form hourly ceiling tripped (`forms.flood`). */
  onFlood?(formId: string): void;
  /** How the install addresses a form's own page (`link`). Without it the link is null. */
  address?: FormLinkOptions;
}

export interface SubmissionExport {
  /** The form's key, for a file name. */
  formKey: string;
  count: number;
  /** The file as CSV text, in chunks: the header, then pages of rows. */
  chunks: AsyncIterable<string>;
}

/** How many submissions each form of an event holds. */
export const formSubmissionCountsSchema = z
  .object({
    items: z.array(
      z.object({
        formId: z.string(),
        total: z.int().describe("Submissions that are not deleted."),
        open: z.int().describe("Those not marked handled."),
        last7Days: z.int().describe("Those sent in the last 7 days."),
        lastAt: z
          .string()
          .nullable()
          .describe("When the latest was sent: that submission's `createdAt`, digit for digit."),
      }),
    ),
  })
  .meta({ id: "FormSubmissionCounts" });
export type FormSubmissionCounts = z.infer<typeof formSubmissionCountsSchema>;

/** The longest range a summary covers, in days. */
export const FORM_SUMMARY_DAYS_MAX = 366;
/** The range of a summary that names none, in days, ending today. */
export const FORM_SUMMARY_DAYS_DEFAULT = 14;
/** How many of the latest answers of a typed-in field a summary holds. */
export const FORM_SUMMARY_LATEST = 5;

const count = z.int();
export const formSummarySchema = z
  .object({
    from: z.string().describe("The first day of the range (`YYYY-MM-DD`)."),
    to: z.string().describe("The last day of the range (`YYYY-MM-DD`)."),
    timeZone: z.string(),
    total: count.describe("Submissions sent in the range that are not deleted."),
    open: count.describe("Those not marked handled."),
    perDay: z
      .array(z.object({ day: z.string(), count }))
      .describe("Every day of the range in order, those without a submission included."),
    bySource: z.array(z.object({ source: z.enum(FORM_SUBMISSION_SOURCES), count })),
    byLocale: z.array(z.object({ locale: z.string(), count })),
    fields: z
      .array(
        z.object({
          key: z.string(),
          type: z.enum(FORM_FIELD_TYPES),
          answered: count.describe(
            "Submissions with an answer: text that is not empty, a ticked box, at least one choice.",
          ),
          choices: z
            .array(z.object({ value: z.string(), count }))
            .optional()
            .describe(
              "`select`, `multiselect`: how often each option was chosen, in option order.",
            ),
          number: z
            .object({ min: z.number(), max: z.number(), avg: z.number() })
            .optional()
            .describe("`number`: over the answers, absent when there is none."),
          checked: z
            .object({ yes: count, no: count })
            .optional()
            .describe("`checkbox`: ticked and not."),
          latest: z
            .array(z.string())
            .optional()
            .describe(
              "`text`, `textarea`, `email`, `phone`, `date`: the 5 most recent answers, newest first.",
            ),
        }),
      )
      .describe("The form's fields that take an answer, in order."),
  })
  .meta({ id: "FormSummary" });
export type FormSummary = z.infer<typeof formSummarySchema>;

export interface FormsService {
  /** The public form `id`, or 404 `form_not_found`. */
  find(id: string): Promise<PublicForm>;
  /** A challenge for a public form. */
  challenge(id: string): Promise<FormChallenge>;
  /** Steps 3 to 7 above for a form `find` returned. Returns the stored submission's id. */
  submit(form: PublicForm, input: FormSubmit, sender: FormSender): Promise<{ id: string }>;
  /** A form's live submissions as CSV. Needs the submissions' read permission; audited. */
  exportSubmissions(ctx: CallerContext, formId: unknown): Promise<SubmissionExport>;
  /**
   * How many live submissions each live form of `eventId` holds, forms without any included.
   * Needs the submissions' read permission.
   */
  counts(ctx: CallerContext, eventId: unknown): Promise<FormSubmissionCounts>;
  /**
   * What a form's live submissions of a range of days say: totals, a count per day, per source
   * and per locale, and a breakdown per field. `from` and `to` are days in `timeZone` (UTC when
   * absent), both included; absent, `to` is today and `from` 13 days before `to`. Needs the
   * submissions' read permission.
   */
  summary(
    ctx: CallerContext,
    formId: string,
    query?: { from?: string; to?: string; timeZone?: string },
  ): Promise<FormSummary>;
  /**
   * The address of the form's own page to share (`formLinkUrl`), whatever its status: null when
   * the install knows neither a base domain nor a site URL. Needs the forms' read permission.
   */
  link(ctx: CallerContext, formId: string): Promise<{ url: string | null }>;
  /**
   * Where the form is shown or linked from in its event, drafts included (`formUsage`). Titles
   * are in `locale`, else the event's default locale. Needs the forms' read permission.
   */
  listUsage(
    ctx: CallerContext,
    formId: string,
    query?: { locale?: string },
  ): Promise<{ items: FormUsage[] }>;
}

/** A translatable value in `locale`, its prefixes, then the fallbacks in order. */
function pickText(
  map: Record<string, string> | undefined,
  locale: string,
  fallbacks: readonly string[],
): string | undefined {
  if (!map) return undefined;
  const parts = locale.split("-");
  const chain = [...parts.map((_, i) => parts.slice(0, parts.length - i).join("-")), ...fallbacks];
  for (const l of chain) if (map[l]) return map[l];
  return Object.values(map).find(Boolean);
}

/** A stored answer as text: a multiselect's values joined with `; `. A boolean stays one. */
const answerText = (v: FormAnswer): string | boolean => (Array.isArray(v) ? v.join("; ") : v);

const DAY_MS = 86_400_000;
/** A calendar day (`YYYY-MM-DD`, any year from 1 on) as the UTC instant it starts at. */
function dayStart(day: string): number {
  const date = new Date(0);
  date.setUTCFullYear(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8)));
  return date.getTime();
}

/** How many days the range from `from` to `to` holds, both included: 0 or less when it ends first. */
const daySpan = (from: string, to: string) =>
  Math.round((dayStart(to) - dayStart(from)) / DAY_MS) + 1;

/** `YYYY-MM-DD` of each day from `from` to `to`, both included. For a span checked before. */
function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  const end = dayStart(to);
  for (let t = dayStart(from); t <= end; t += DAY_MS) {
    const d = new Date(t);
    const year = String(d.getUTCFullYear()).padStart(4, "0");
    out.push(`${year}-${d.toISOString().slice(5, 10)}`);
  }
  return out;
}

/** A private read is closed to AI agents, like every read of a private resource. */
const staffOnly = (ctx: CallerContext): CallerContext =>
  ctx.source === "mcp" ? { ...ctx, scopes: [] } : ctx;

/**
 * A cell a spreadsheet would run as a formula gets a leading apostrophe: one that starts with
 * `=`, `+`, `-`, `@`, a tab or a carriage return. A plain decimal number (`-5`, `-12.5`) is
 * no formula and stays as it is, so a `number` answer below zero is a number in the sheet. A phone
 * number written with a leading `+` keeps the apostrophe.
 */
const csvCell = (v: string) => (/^[=+\-@\t\r]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v) ? `'${v}` : v);

const EXPORT_PAGE = 500;

export function createFormsService(db: Db, o: FormsOptions): FormsService {
  const now = o.now ?? Date.now;
  const bits = o.bits ?? FORM_CHALLENGE_BITS;
  const limiter = o.limiter ?? createFormRateLimiter(now);
  const submissions = resourceDef("form-submissions");
  const address: FormLinkOptions = o.address ?? { baseDomain: null, siteUrl: null };

  /** The live form `formId` of the caller's organization, or 404 as its GET answers. */
  async function staffForm(tx: Tx, formId: string) {
    const [form] = uuid.safeParse(formId).success
      ? ((
          await tx.execute(sql`
            SELECT event_id, key FROM forms WHERE id = ${formId} AND deleted_at IS NULL`)
        ).rows as { event_id: string; key: string }[])
      : [];
    if (!form) throw new ServiceError("not_found", 404);
    return form;
  }

  async function find(id: string): Promise<PublicForm> {
    if (!uuid.safeParse(id).success) throw new ServiceError("form_not_found", 404);
    const [owner] = await publicLookup<{ org_id: string }>(db, sql`odeon_public_form(${id})`);
    if (!owner) throw new ServiceError("form_not_found", 404);
    return withOrg(db, owner.org_id, async (tx) => {
      const [r] = (
        await tx.execute(sql`
          SELECT f.id, f.event_id, f.fields, f.consent_text, f.max_submissions, f.one_per_email,
            ${isoSql("f.closes_at")} AS closes_at, e.default_locale, e.enabled_locales
          FROM forms f JOIN events e ON e.id = f.event_id AND e.deleted_at IS NULL
          WHERE f.id = ${id} AND f.deleted_at IS NULL AND f.status = 'published'
            AND (f.published_at IS NULL OR f.published_at <= now())`)
      ).rows as {
        id: string;
        event_id: string;
        fields: FormField[];
        consent_text: Record<string, string>;
        closes_at: string | null;
        max_submissions: number | null;
        one_per_email: boolean | null;
        default_locale: string;
        enabled_locales: string[];
      }[];
      if (!r) throw new ServiceError("form_not_found", 404);
      return {
        id: r.id,
        orgId: owner.org_id,
        eventId: r.event_id,
        fields: r.fields,
        consentText: Object.keys(r.consent_text).length ? r.consent_text : undefined,
        closesAt: r.closes_at ?? undefined,
        maxSubmissions: r.max_submissions ?? undefined,
        onePerEmail: r.one_per_email === true,
        defaultLocale: r.default_locale,
        enabledLocales: r.enabled_locales,
      };
    });
  }

  /** Whether `form` holds as many live submissions as it takes. */
  async function isFull(tx: Tx, form: PublicForm): Promise<boolean> {
    if (form.maxSubmissions === undefined) return false;
    return (await liveSubmissionCount(tx, form.id)) >= form.maxSubmissions;
  }

  return {
    find,

    async challenge(id) {
      const form = await find(id);
      return issueFormChallenge(o.secret, form.id, bits, now());
    },

    async submit(form, input, sender) {
      if (
        (form.closesAt !== undefined && Date.parse(form.closesAt) <= now()) ||
        (await withOrg(db, form.orgId, (tx) => isFull(tx, form)))
      ) {
        throw new ServiceError("form_closed", 409);
      }

      const prefix = truncateIp(sender.address);
      const rate = limiter.hit(form.id, prefix);
      if (!rate.ok) {
        if (rate.flood) o.onFlood?.(form.id);
        throw new ServiceError("rate_limited", 429, { retryAfter: rate.retryAfter });
      }

      const checked = await checkFormChallenge(o.secret, form.id, input.pow, now());
      if (!checked) throw new ServiceError("challenge_invalid", 422);
      // Single use: the row stays until the challenge would be refused for its age anyway. The
      // nonce is spent in Postgres because every server process shares it. A set in process
      // memory would let a replay through on another process.
      const expires = new Date(checked.issuedAt + FORM_CHALLENGE_TTL_MS + FORM_CHALLENGE_SKEW_MS);
      const fresh = await withOrg(db, form.orgId, async (tx) => {
        const r = await tx.execute(sql`
          INSERT INTO form_challenges (org_id, nonce, expires_at)
          VALUES (${form.orgId}, ${checked.nonce}, ${expires.toISOString()}::timestamptz)
          ON CONFLICT DO NOTHING RETURNING nonce`);
        return r.rows.length === 1;
      });
      if (!fresh) throw new ServiceError("challenge_invalid", 422);

      const asksConsent = form.consentText !== undefined;
      const result = validateSubmission(form.fields, input.data, {
        consentRequired: asksConsent,
        consent: input.consent === true,
      });
      if (!result.ok) {
        const seen = new Set<string>();
        const fields = result.errors.filter((e) => !seen.has(e.key) && seen.add(e.key));
        throw new ServiceError("invalid_submission", 422, {
          fields: fields.map((e) => ({ key: e.key, code: e.code })),
        });
      }

      const locale =
        input.locale !== undefined && form.enabledLocales.includes(input.locale)
          ? input.locale
          : form.defaultLocale;
      // Each `email` answer as the key two spellings of an address share: what the staff's
      // email filter matches and `onePerEmail` compares. Validation let the address through, so
      // every answered one has a key.
      const emailOf = (f: FormField) => {
        const value = f.type === "email" ? result.data[f.key] : undefined;
        return typeof value === "string" ? formEmailKey(value) : null;
      };
      const emails = [...new Set(form.fields.map(emailOf).filter((e) => e !== null))];
      const consentText = asksConsent
        ? pickText(form.consentText, locale, [form.defaultLocale, ...form.enabledLocales])
        : undefined;
      const userAgent = sender.userAgent?.slice(0, FORM_USER_AGENT_MAX) || null;

      const id = crypto.randomUUID();
      await withOrg(db, form.orgId, async (tx) => {
        if (form.maxSubmissions !== undefined || form.onePerEmail) {
          // One post of the form at a time, so two cannot both take the last place or both be the
          // first of an address.
          await lockFormPlaces(tx, form.id);
          if (await isFull(tx, form)) throw new ServiceError("form_closed", 409);
          if (form.onePerEmail && emails.length) {
            const held = await heldFormEmails(tx, form.id, emails);
            const field = form.fields.find((f) => held.has(emailOf(f) ?? ""));
            if (field) {
              throw new ServiceError("invalid_submission", 422, {
                fields: [{ key: field.key, code: "duplicate" }],
              });
            }
          }
        }
        await tx.execute(sql`
          INSERT INTO form_submissions (id, org_id, event_id, form_id, data, emails, consent,
            consent_text, locale, source, ip_prefix, user_agent, schema_version)
          VALUES (${id}, ${form.orgId}, ${form.eventId}, ${form.id},
            ${JSON.stringify(result.data)}::jsonb, ${pgArray(emails)}::text[],
            ${asksConsent ? true : null}, ${consentText ?? null}, ${locale}, ${input.source},
            ${prefix}, ${userAgent}, ${FormSubmission.schemaVersion})`);
        await o.notify?.(tx, form.orgId, id);
      });
      return { id };
    },

    async exportSubmissions(ctx, formId) {
      const caller = staffOnly(ctx);
      if (typeof formId !== "string" || formId === "") {
        throw new ServiceError("invalid_query", 400, { field: "form" });
      }
      const head = await runRead(
        db,
        caller,
        async (tx) => {
          const [form] = uuid.safeParse(formId).success
            ? ((
                await tx.execute(sql`
                  SELECT key, fields, ${isoSql("clock_timestamp()")} AS until
                  FROM forms WHERE id = ${formId}`)
              ).rows as { key: string; fields: FormField[]; until: string }[])
            : [];
          if (!form) throw new ServiceError("not_found", 404);
          const live = sql`form_id = ${formId} AND deleted_at IS NULL
            AND created_at <= ${form.until}::timestamptz`;
          const [{ n }] = (
            await tx.execute(sql`SELECT count(*)::int AS n FROM form_submissions WHERE ${live}`)
          ).rows as [{ n: number }];
          const keys = (
            await tx.execute(sql`
              SELECT DISTINCT k FROM form_submissions, jsonb_object_keys(data) AS k
              WHERE ${live} ORDER BY k`)
          ).rows.map((r) => r.k as string);
          await auditIn(tx, caller, {
            action: "form_submission.export",
            entityType: submissions.entityType,
            summary: { formId, count: n },
          });
          return { form, count: n, keys };
        },
        readPermission(submissions),
      );

      const own = head.form.fields.filter((f) => isFormAnswerType(f.type)).map((f) => f.key);
      // Fields the form no longer has stay in older rows: they follow as trailing columns.
      const columns = [...own, ...head.keys.filter((k) => !own.includes(k))];
      const header = ["createdAt", "locale", "source", ...columns, "consent", "handledAt"];
      const cell = (v: unknown) =>
        csvCell(
          typeof v === "string"
            ? v
            : typeof v === "boolean"
              ? String(v)
              : Array.isArray(v)
                ? v.join("; ")
                : "",
        );

      async function* chunks(): AsyncIterable<string> {
        yield writeCsv([header.map(csvCell)], { bom: true });
        let after: { at: string; id: string } | null = null;
        for (;;) {
          const rows = await withOrg(
            db,
            caller.orgId,
            async (tx) =>
              (
                await tx.execute(sql`
                  SELECT id, ${isoSql("created_at")} AS created_at, locale, source, data,
                    consent, ${isoSql("handled_at")} AS handled_at
                  FROM form_submissions
                  WHERE form_id = ${formId} AND deleted_at IS NULL
                    AND created_at <= ${head.form.until}::timestamptz
                    ${after ? sql`AND (created_at, id) > (${after.at}::timestamptz, ${after.id}::uuid)` : sql``}
                  ORDER BY created_at, id LIMIT ${EXPORT_PAGE}`)
              ).rows as {
                id: string;
                created_at: string;
                locale: string;
                source: string;
                data: Record<string, unknown>;
                consent: boolean | null;
                handled_at: string | null;
              }[],
          );
          if (!rows.length) return;
          yield writeCsv(
            rows.map((r) => [
              trimInstant(r.created_at),
              cell(r.locale),
              cell(r.source),
              ...columns.map((k) => cell(r.data[k])),
              cell(r.consent),
              r.handled_at ? trimInstant(r.handled_at) : "",
            ]),
          );
          if (rows.length < EXPORT_PAGE) return;
          const last = rows.at(-1)!;
          after = { at: last.created_at, id: last.id };
        }
      }
      return { formKey: head.form.key, count: head.count, chunks: chunks() };
    },

    counts(ctx, eventId) {
      return runRead(
        db,
        staffOnly(ctx),
        async (tx) => {
          if (typeof eventId !== "string" || !uuid.safeParse(eventId).success) {
            throw new ServiceError("invalid_query", 400, { field: "event" });
          }
          const rows = (
            await tx.execute(sql`
              SELECT f.id AS form_id, count(s.id)::int AS total,
                count(s.id) FILTER (WHERE s.handled_at IS NULL)::int AS open,
                count(s.id) FILTER (WHERE s.created_at >= now() - interval '7 days')::int AS last7,
                ${isoSql("max(s.created_at)")} AS last_at
              FROM forms f
              LEFT JOIN form_submissions s ON s.form_id = f.id AND s.deleted_at IS NULL
              WHERE f.event_id = ${eventId} AND f.deleted_at IS NULL
              GROUP BY f.id ORDER BY f.id`)
          ).rows as {
            form_id: string;
            total: number;
            open: number;
            last7: number;
            last_at: string | null;
          }[];
          return {
            items: rows.map((r) => ({
              formId: r.form_id,
              total: r.total,
              open: r.open,
              last7Days: r.last7,
              // As that submission's `createdAt` reads: the six digits, none trimmed.
              lastAt: r.last_at,
            })),
          };
        },
        readPermission(submissions),
      );
    },

    summary(ctx, formId, query = {}) {
      const timeZone = query.timeZone ?? "UTC";
      if (!ianaTimeZone.safeParse(timeZone).success) {
        throw new ServiceError("invalid_query", 400, { field: "timeZone" });
      }
      for (const field of ["from", "to"] as const) {
        if (query[field] !== undefined && !isFormDate(query[field])) {
          throw new ServiceError("invalid_query", 400, { field });
        }
      }
      return runRead(
        db,
        staffOnly(ctx),
        async (tx) => {
          const [form] = uuid.safeParse(formId).success
            ? ((
                await tx.execute(sql`
                  SELECT f.fields, to_char(r.last, 'YYYY-MM-DD') AS to_day,
                    to_char(coalesce(${query.from ?? null}::date,
                      r.last - ${FORM_SUMMARY_DAYS_DEFAULT - 1}::int), 'YYYY-MM-DD') AS from_day
                  FROM forms f, (SELECT coalesce(${query.to ?? null}::date,
                    (now() AT TIME ZONE ${timeZone})::date) AS last) r
                  WHERE f.id = ${formId} AND f.deleted_at IS NULL`)
              ).rows as { fields: FormField[]; from_day: string; to_day: string }[])
            : [];
          if (!form) throw new ServiceError("not_found", 404);
          const { from_day: from, to_day: to } = form;
          // The span is counted before any list of its days is built.
          const span = daySpan(from, to);
          if (span < 1 || span > FORM_SUMMARY_DAYS_MAX) {
            throw new ServiceError("invalid_query", 400, { field: "from" });
          }
          const days = daysBetween(from, to);

          // The form's live submissions sent on the days of the range, in the time zone.
          const local = sql`(s.created_at AT TIME ZONE ${timeZone})`;
          const inRange = sql`s.form_id = ${formId} AND s.deleted_at IS NULL
            AND s.created_at >= (${from}::date::timestamp AT TIME ZONE ${timeZone})
            AND s.created_at < ((${to}::date + 1)::timestamp AT TIME ZONE ${timeZone})`;
          const rows = async <T>(query: ReturnType<typeof sql>) =>
            (await tx.execute(query)).rows as T[];

          const perDay = await rows<{ day: string; n: number; open: number }>(sql`
            SELECT to_char(${local}::date, 'YYYY-MM-DD') AS day, count(*)::int AS n,
              count(*) FILTER (WHERE s.handled_at IS NULL)::int AS open
            FROM form_submissions s WHERE ${inRange} GROUP BY 1`);
          const bySource = await rows<{
            source: FormSummary["bySource"][number]["source"];
            n: number;
          }>(sql`
            SELECT s.source, count(*)::int AS n FROM form_submissions s WHERE ${inRange}
            GROUP BY s.source ORDER BY n DESC, s.source`);
          const byLocale = await rows<{ locale: string; n: number }>(sql`
            SELECT s.locale, count(*)::int AS n FROM form_submissions s WHERE ${inRange}
            GROUP BY s.locale ORDER BY n DESC, s.locale`);

          const fields = form.fields.filter((f) => isFormAnswerType(f.type));
          const keysOf = (...types: FormField["type"][]) =>
            pgArray(fields.filter((f) => types.includes(f.type)).map((f) => f.key));
          // Per field, over what the rows hold under its key. A number is read from text that
          // is one, whatever type the field had when the row was stored.
          const stats = await rows<{
            key: string;
            answered: number;
            yes: number;
            no: number;
            min: string | null;
            max: string | null;
            avg: string | null;
          }>(sql`
            SELECT a.key,
              count(*) FILTER (
                WHERE a.value NOT IN ('""'::jsonb, 'false'::jsonb, '[]'::jsonb, 'null'::jsonb)
              )::int AS answered,
              count(*) FILTER (WHERE a.value = 'true'::jsonb)::int AS yes,
              count(*) FILTER (WHERE a.value = 'false'::jsonb)::int AS no,
              min(n.num)::text AS min, max(n.num)::text AS max, round(avg(n.num), 6)::text AS avg
            FROM form_submissions s
            CROSS JOIN LATERAL jsonb_each(s.data) AS a
            CROSS JOIN LATERAL (
              SELECT CASE
                WHEN jsonb_typeof(a.value) = 'string'
                  AND (a.value #>> '{}') ~ '^-?[0-9]{1,30}(\\.[0-9]{1,30})?$'
                THEN (a.value #>> '{}')::numeric
              END AS num
            ) AS n
            WHERE ${inRange} AND a.key = ANY(${keysOf(...FORM_FIELD_TYPES)}::text[])
            GROUP BY a.key`);
          const choices = await rows<{ key: string; value: string; n: number }>(sql`
            SELECT a.key, c.value, count(*)::int AS n
            FROM form_submissions s
            CROSS JOIN LATERAL jsonb_each(s.data) AS a
            CROSS JOIN LATERAL jsonb_array_elements_text(
              CASE jsonb_typeof(a.value)
                WHEN 'array' THEN a.value
                WHEN 'string' THEN jsonb_build_array(a.value)
                ELSE '[]'::jsonb
              END
            ) AS c(value)
            WHERE ${inRange} AND a.key = ANY(${keysOf("select", "multiselect")}::text[])
            GROUP BY a.key, c.value`);
          const latest = await rows<{ key: string; value: string }>(sql`
            SELECT key, value FROM (
              SELECT a.key, a.value #>> '{}' AS value,
                row_number() OVER (PARTITION BY a.key ORDER BY s.created_at DESC, s.id DESC) AS n
              FROM form_submissions s
              CROSS JOIN LATERAL jsonb_each(s.data) AS a
              WHERE ${inRange} AND jsonb_typeof(a.value) = 'string' AND a.value <> '""'::jsonb
                AND a.key = ANY(${keysOf("text", "textarea", "email", "phone", "date")}::text[])
            ) AS x WHERE n <= ${FORM_SUMMARY_LATEST} ORDER BY key, n`);

          const dayCounts = new Map(perDay.map((d) => [d.day, d.n]));
          return {
            from,
            to,
            timeZone,
            total: perDay.reduce((n, d) => n + d.n, 0),
            open: perDay.reduce((n, d) => n + d.open, 0),
            perDay: days.map((day) => ({ day, count: dayCounts.get(day) ?? 0 })),
            bySource: bySource.map((r) => ({ source: r.source, count: r.n })),
            byLocale: byLocale.map((r) => ({ locale: r.locale, count: r.n })),
            fields: fields.map((f) => {
              const stat = stats.find((r) => r.key === f.key);
              const base = { key: f.key, type: f.type, answered: stat?.answered ?? 0 };
              switch (f.type) {
                case "select":
                case "multiselect":
                  return {
                    ...base,
                    choices: (f.options ?? []).map((o) => ({
                      value: o.value,
                      count: choices.find((c) => c.key === f.key && c.value === o.value)?.n ?? 0,
                    })),
                  };
                case "checkbox":
                  return { ...base, checked: { yes: stat?.yes ?? 0, no: stat?.no ?? 0 } };
                case "number":
                  return stat?.min != null && stat.max != null && stat.avg != null
                    ? {
                        ...base,
                        number: {
                          min: Number(stat.min),
                          max: Number(stat.max),
                          avg: Number(stat.avg),
                        },
                      }
                    : base;
                default:
                  return {
                    ...base,
                    latest: latest.filter((r) => r.key === f.key).map((r) => r.value),
                  };
              }
            }),
          };
        },
        readPermission(submissions),
      );
    },

    link(ctx, formId) {
      return runRead(
        db,
        ctx,
        async (tx) => {
          const form = await staffForm(tx, formId);
          return { url: await formLinkUrl(tx, address, form.event_id, form.key) };
        },
        readPermission(resourceDef("forms")),
      );
    },

    listUsage(ctx, formId, query = {}) {
      return runRead(
        db,
        ctx,
        async (tx) => {
          const form = await staffForm(tx, formId);
          return { items: await formUsage(tx, form.event_id, formId, query.locale) };
        },
        readPermission(resourceDef("forms")),
      );
    },
  };
}

/**
 * What the notification mail of a submission says, in the form's mail locale. It goes to the
 * form's notification addresses only. The visitor gets no mail: sending to an address typed into
 * a public form would make the server a relay for whoever fills it in.
 */
export interface FormNotification {
  submissionId: string;
  formId: string;
  formName: string;
  /** The organization's slug, for the link to the submission in the admin. */
  orgSlug: string;
  to: string[];
  locale: string;
  /** The first email field's value: validation checked it, so it can be a `Reply-To`. */
  replyTo: string | null;
  /**
   * Each answered field's label with what was sent, in field order, a multiselect's values joined
   * with `; `; older keys follow under their key. Layout elements are no lines.
   */
  lines: { label: string; value: string | boolean }[];
}

/**
 * The notification of a submission, read in the job's transaction (withOrg). Null when there is
 * nothing to send: the submission or its form is gone, or the form notifies nobody.
 */
export async function formNotification(
  tx: Tx,
  submissionId: string,
): Promise<FormNotification | null> {
  const [r] = (
    await tx.execute(sql`
      SELECT s.form_id, s.data, f.name, f.fields, st.notify_emails, st.mail_locale,
        e.default_locale, e.enabled_locales, o.slug
      FROM form_submissions s
      JOIN forms f ON f.id = s.form_id
      JOIN form_settings st ON st.form_id = f.id
      JOIN events e ON e.id = f.event_id
      JOIN organizations o ON o.id = s.org_id
      WHERE s.id = ${submissionId} AND s.deleted_at IS NULL AND f.deleted_at IS NULL`)
  ).rows as {
    form_id: string;
    data: Record<string, FormAnswer>;
    name: string;
    fields: FormField[];
    notify_emails: string[];
    mail_locale: string;
    default_locale: string;
    enabled_locales: string[];
    slug: string;
  }[];
  if (!r || !r.notify_emails.length) return null;
  const fallbacks = [r.default_locale, ...r.enabled_locales];
  const fields = r.fields.filter((f) => isFormAnswerType(f.type));
  const known = new Set(fields.map((f) => f.key));
  const lines: FormNotification["lines"] = [];
  let replyTo: string | null = null;
  for (const f of fields) {
    const value = r.data[f.key];
    if (value === undefined) continue;
    lines.push({
      label: pickText(f.label, r.mail_locale, fallbacks) ?? f.key,
      value: answerText(value),
    });
    if (replyTo === null && f.type === "email" && typeof value === "string" && isFormEmail(value)) {
      replyTo = value;
    }
  }
  for (const [key, value] of Object.entries(r.data)) {
    if (!known.has(key)) lines.push({ label: key, value: answerText(value) });
  }
  return {
    submissionId,
    formId: r.form_id,
    formName: r.name,
    orgSlug: r.slug,
    to: r.notify_emails,
    locale: r.mail_locale,
    replyTo,
    lines,
  };
}

/** Deletes the spent challenges of the transaction's organization that have expired. */
export async function deleteExpiredFormChallenges(tx: Tx): Promise<number> {
  const r = await tx.execute(sql`DELETE FROM form_challenges WHERE expires_at < now()`);
  return r.rowCount ?? 0;
}

/**
 * Purges the submissions of the transaction's organization deleted more than `FORM_TRASH_DAYS`
 * ago, whoever deleted them: the rows are removed for good, with what the visitor sent. The
 * audit log never held a submission's values. Returns how many it removed.
 */
export async function purgeDeletedFormSubmissions(tx: Tx): Promise<number> {
  const r = await tx.execute(sql`
    DELETE FROM form_submissions
    WHERE deleted_at < now() - make_interval(days => ${FORM_TRASH_DAYS})`);
  return r.rowCount ?? 0;
}
