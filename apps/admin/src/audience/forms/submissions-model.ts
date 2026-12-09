/**
 * What the submissions screens work out without the server: the fields that take an answer, the
 * line a submission is listed under, the rules of a tag, and many calls a few at a time.
 */
import { FORM_TAG_MAX, FORM_TAGS_MAX, isFormAnswerType, type FormField } from "@openodeon/schema";
import type { FormSubmissionResource } from "@openodeon/sdk";

export type Submission = FormSubmissionResource;
/** A field as the screens read it: what the form's definition holds of it. */
export type SubmissionField = Pick<FormField, "key" | "type" | "label" | "options">;

/** The form's fields that take an answer, in order: a heading or a step holds none. */
export function answerFields(fields: unknown): SubmissionField[] {
  if (!Array.isArray(fields)) return [];
  return (fields as SubmissionField[]).filter((f) => isFormAnswerType(f.type));
}

/** The keys a submission holds that the form no longer has, in the order it holds them. */
export function olderKeys(fields: readonly SubmissionField[], s: Submission): string[] {
  const known = new Set(fields.map((f) => f.key));
  return Object.keys(s.data).filter((k) => !known.has(k));
}

/** The words a key is made of that say it holds a person's name, in the admin's languages. */
const NAME_WORDS = new Set([
  "name",
  "fullname",
  "firstname",
  "lastname",
  "surname",
  "nom",
  "prenom",
  "nombre",
  "apellido",
  "apellidos",
  "nome",
  "cognome",
  "sobrenome",
  "apelido",
  "naam",
  "voornaam",
  "achternaam",
  "vorname",
  "nachname",
]);

const looksLikeName = (key: string) => key.split("_").some((part) => NAME_WORDS.has(part));

/** What a row's second line leaves out: how to reach the person, and a ticked box. */
const CONTACT_TYPES = new Set(["email", "phone", "checkbox"]);

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/**
 * The two lines a submission is listed under. The title is who sent it: the short text fields
 * whose key reads as a name (a first and a last name together), else the first email address,
 * else the first answer. The snippet is the longest free text, else the other answers in a row (not the
 * addresses and numbers to reach the person).
 * `answer` words a value as the screens show it. An empty title means the submission has nothing
 * to name it by.
 */
export function listLines(
  fields: readonly SubmissionField[],
  s: Submission,
  answer: (field: SubmissionField | undefined, value: unknown) => string,
): { title: string; snippet: string } {
  const used = new Set<string>();
  const names = fields.filter(
    (f) => f.type === "text" && looksLikeName(f.key) && text(s.data[f.key]),
  );
  let title = "";
  if (names.length) {
    const taken = names.slice(0, 2);
    for (const f of taken) used.add(f.key);
    title = taken.map((f) => text(s.data[f.key])).join(" ");
  } else if (s.emails[0]) {
    title = s.emails[0];
    for (const f of fields) if (text(s.data[f.key]) === title) used.add(f.key);
  } else {
    const keys = [...fields.map((f) => f.key), ...olderKeys(fields, s)];
    for (const key of keys) {
      const said = answer(
        fields.find((f) => f.key === key),
        s.data[key],
      );
      if (!said) continue;
      used.add(key);
      title = said;
      break;
    }
  }
  const free = fields
    .filter((f) => (f.type === "textarea" || f.type === "text") && !used.has(f.key))
    .map((f) => text(s.data[f.key]))
    .reduce((longest, v) => (v.length > longest.length ? v : longest), "");
  const snippet =
    free ||
    fields
      .filter((f) => !used.has(f.key) && !CONTACT_TYPES.has(f.type))
      .map((f) => answer(f, s.data[f.key]))
      .filter(Boolean)
      .slice(0, 4)
      .join(" · ");
  return { title: oneLine(title), snippet: oneLine(snippet) };
}

/** A text on one line, cut where a row would no longer show it. */
function oneLine(value: string): string {
  const flat = value.replace(/\s+/g, " ").trim();
  return [...flat].length > 200 ? `${[...flat].slice(0, 200).join("")}…` : flat;
}

export type TagProblem = "long" | "duplicate" | "full";

/** Why a tag cannot be added to these, or null when it can (an empty one is just not added). */
export function tagProblem(tag: string, tags: readonly string[]): TagProblem | null {
  if (tags.length >= FORM_TAGS_MAX) return "full";
  if ([...tag].length > FORM_TAG_MAX) return "long";
  if (tags.includes(tag)) return "duplicate";
  return null;
}

/** The tags of these submissions, the most used first, then by name. */
export function knownTags(rows: readonly Submission[]): string[] {
  const count = new Map<string, number>();
  for (const r of rows) for (const tag of r.tags ?? []) count.set(tag, (count.get(tag) ?? 0) + 1);
  return [...count.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([tag]) => tag);
}

/**
 * Runs `run` on every item, `limit` at a time, and says which it could not do. One that fails
 * does not stop the others.
 */
export async function runEach<T>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<unknown>,
  onProgress?: (settled: number) => void,
): Promise<{ done: T[]; failed: T[] }> {
  const done: T[] = [];
  const failed: T[] = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++]!;
      try {
        await run(item);
        done.push(item);
      } catch {
        failed.push(item);
      }
      onProgress?.(done.length + failed.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return { done, failed };
}
