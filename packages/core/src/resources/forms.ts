/**
 * What differs per entity of forms: a form's settings row, the translatable
 * leaves inside `fields` (tracked and translated one by one, as a page's blocks are), the
 * translator's rule for them, the filters of the submissions list, and the places of a form: how
 * its live submissions are counted and what a restore from the trash must leave true.
 */
import type { Tx } from "@openodeon/db";
import {
  canonicalJson,
  Form,
  formEmailKey,
  FORM_SUBMISSION_SOURCES,
  FormSettings,
  translatablePaths,
  utcInstant,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { ServiceError } from "../errors.ts";
import { formLeafInfos, formLeaves, setFormLeaf } from "@openodeon/document";
import type { Doc, ListFilterSpec, ResourceHooks } from "./define.ts";
import { pgArray } from "./store.ts";

/** Where a form's translatable values are: `fields.*.label`, ..., `submitLabel`, ... */
export const FORM_TRANSLATABLE_PATHS = translatablePaths(Form.schema);

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Replaces the `{locale: value}` map at `parts` under `value` by its `source` value, in place. */
function keepSource(value: unknown, parts: readonly string[], source: string | null): void {
  const [part, ...rest] = parts;
  if (part === undefined) return;
  if (part === "*") {
    if (Array.isArray(value)) for (const v of value) keepSource(v, rest, source);
    return;
  }
  if (!isObject(value)) return;
  if (rest.length) return keepSource(value[part], rest, source);
  const map = value[part];
  value[part] = (isObject(map) && source !== null ? map[source] : undefined) ?? null;
}

/** A form without what a translator may write: its translatable values outside `source`. */
function sourceOnly(doc: Doc, source: string | null): Doc {
  const copy = structuredClone(doc);
  for (const path of FORM_TRANSLATABLE_PATHS) keepSource(copy, path.split("."), source);
  return copy;
}

export const formHooks: ResourceHooks = {
  // One translation_state row and one translation unit per leaf: `fields:<key>:label`,
  // `fields:<key>:options:<value>:label`, `submitLabel`, ...
  translations: (doc) => formLeaves(doc),
  leaves: { list: formLeafInfos, set: setFormLeaf },
  // Labels sit inside `fields`, below the top level the generic rule knows.
  onlyTranslations: (prev, doc, owner) =>
    canonicalJson(sourceOnly(prev, owner.sourceLocale)) ===
    canonicalJson(sourceOnly(doc, owner.sourceLocale)),
  // A form's settings are made with it, under its id: mail in the event's default locale, to
  // nobody until someone with `forms:write` names addresses.
  async after({ w, op, owner, doc }) {
    if (op !== "create") return;
    await w.tx.execute(sql`
      INSERT INTO form_settings (id, org_id, event_id, form_id, mail_locale, schema_version)
      VALUES (${doc.id as string}, ${w.ctx.orgId}, ${owner.eventId}, ${doc.id as string},
        ${owner.sourceLocale}, ${FormSettings.schemaVersion})
      ON CONFLICT (id) DO NOTHING`);
  },
};

// An empty array is stored as "not set" and read back absent; these two lists are required.
export const formSettingsHooks: ResourceHooks = {
  read(_row, doc) {
    doc.notifyEmails ??= [];
  },
};

/**
 * Takes the form's lock for the rest of the transaction: whatever takes or gives back a place
 * of a form with `maxSubmissions` or `onePerEmail` (a post, a restore from the trash) does it
 * one at a time, so two cannot both take the last place or both be the first of an address.
 */
export async function lockFormPlaces(tx: Tx, formId: string): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`form:${formId}`}, 0))`);
}

/** How many submissions of the form are not deleted: the places taken of its `maxSubmissions`. */
export async function liveSubmissionCount(tx: Tx, formId: string): Promise<number> {
  const [{ n }] = (
    await tx.execute(sql`
      SELECT count(*)::int AS n FROM form_submissions
      WHERE form_id = ${formId} AND deleted_at IS NULL`)
  ).rows as [{ n: number }];
  return n;
}

/** Those of `emails` (address keys, `formEmailKey`) a submission of the form that is not deleted holds. */
export async function heldFormEmails(
  tx: Tx,
  formId: string,
  emails: readonly string[],
): Promise<Set<string>> {
  if (!emails.length) return new Set();
  const rows = (
    await tx.execute(sql`
      SELECT DISTINCT e AS email FROM form_submissions, unnest(emails) AS e
      WHERE form_id = ${formId} AND deleted_at IS NULL AND emails && ${pgArray(emails)}::text[]`)
  ).rows as { email: string }[];
  return new Set(rows.map((r) => r.email).filter((e) => emails.includes(e)));
}

export const formSubmissionHooks: ResourceHooks = {
  read(_row, doc) {
    doc.emails ??= [];
  },
  // A deleted submission freed its place and its address. Restoring it takes them back, under
  // the lock a post takes, or is refused: 409 `form_full` when the form holds its
  // `maxSubmissions` already, 409 `duplicate` (`field: "emails"`) when a live submission of a
  // `onePerEmail` form holds one of its addresses.
  async check({ w, op, doc }) {
    if (op !== "restore") return;
    const formId = doc.formId as string;
    const [form] = (
      await w.tx.execute(sql`
        SELECT max_submissions, one_per_email FROM forms WHERE id = ${formId}`)
    ).rows as { max_submissions: number | null; one_per_email: boolean | null }[];
    if (!form || (form.max_submissions === null && form.one_per_email !== true)) return;
    await lockFormPlaces(w.tx, formId);
    if (
      form.max_submissions !== null &&
      (await liveSubmissionCount(w.tx, formId)) >= form.max_submissions
    ) {
      throw new ServiceError("form_full", 409);
    }
    const emails = (doc.emails as string[] | undefined) ?? [];
    if (form.one_per_email === true && (await heldFormEmails(w.tx, formId, emails)).size > 0) {
      throw new ServiceError("duplicate", 409, { field: "emails" });
    }
  },
};

const instant = (v: string, where: (at: string) => ReturnType<typeof sql>) => {
  const at = utcInstant.safeParse(v);
  return at.success ? where(at.data) : sql`false`;
};

/** Longest `q` of the submissions list, in characters. */
export const FORM_SEARCH_MAX = 100;

/** `text` as an `ILIKE` pattern that matches it anywhere, its `%`, `_` and `\` taken literally. */
const containsPattern = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;

export const formSubmissionFilters: Record<string, ListFilterSpec> = {
  form: {
    type: "uuid",
    description: "Only submissions of this form (uuid).",
    where: (v) => sql`t.form_id = ${v}`,
  },
  source: {
    type: FORM_SUBMISSION_SOURCES,
    description:
      "Only submissions sent from there, as the poster declared it: `web` a page of the website, `link` the form's own page, `app` an app.",
    where: (v) => sql`t.source = ${v}`,
  },
  handled: {
    type: ["true", "false"],
    description: "Only submissions marked handled (`true`), or only those not yet (`false`).",
    where: (v) => (v === "true" ? sql`t.handled_at IS NOT NULL` : sql`t.handled_at IS NULL`),
  },
  from: {
    type: "text",
    description: "Only submissions sent at or after this time (UTC instant).",
    where: (v) => instant(v, (at) => sql`t.created_at >= ${at}::timestamptz`),
  },
  to: {
    type: "text",
    description: "Only submissions sent before this time (UTC instant).",
    where: (v) => instant(v, (at) => sql`t.created_at < ${at}::timestamptz`),
  },
  email: {
    type: "text",
    description:
      "Only submissions with exactly this address in one of their email fields. Case does not matter. Anything a form takes for an address is found, in any script. Free text is not searched.",
    where: (v) => {
      const email = formEmailKey(v);
      if (email === null) return sql`false`;
      return sql`t.emails @> ARRAY[${email}]::text[]`;
    },
  },
  q: {
    type: "text",
    description:
      "Only submissions with this text in the note or in one of their answers, anywhere in it: a typed answer, a chosen option's value, each value of a `multiselect`. A checkbox's answer is not text and is not searched. Case does not matter. At most 100 characters; empty means no search.",
    where: (v) => {
      if ([...v].length > FORM_SEARCH_MAX) {
        throw new ServiceError("invalid_query", 400, { field: "q" });
      }
      const text = v.trim();
      if (text === "") return sql`true`;
      const pattern = containsPattern(text);
      // An answer's texts: a string as it is, each string of a multiselect's list. A checkbox's
      // boolean is none, so `true` finds what someone wrote and not every ticked box.
      return sql`(t.note ILIKE ${pattern} OR EXISTS (
        SELECT 1 FROM jsonb_each(t.data) AS a
        CROSS JOIN LATERAL jsonb_array_elements(
          CASE jsonb_typeof(a.value)
            WHEN 'array' THEN a.value
            WHEN 'string' THEN jsonb_build_array(a.value)
            ELSE '[]'::jsonb
          END
        ) AS e(value)
        WHERE jsonb_typeof(e.value) = 'string' AND (e.value #>> '{}') ILIKE ${pattern}))`;
    },
  },
  tag: {
    type: "text",
    description: "Only submissions that carry exactly this tag.",
    where: (v) => sql`t.tags @> ARRAY[${v}]::text[]`,
  },
};
