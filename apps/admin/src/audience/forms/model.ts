/**
 * The elements of a form as the builder edits them, and every change it makes to their list:
 * adding, changing a type, duplicating, removing, reordering, and keeping each "show only when"
 * rule pointing at an earlier element that can still answer it. Nothing here draws: the cards
 * (fields.tsx, field-card.tsx) call these and store what they return.
 *
 * What the server would refuse is found with the schema itself (`formFieldSchema`), so a rule
 * added there shows on the card without a second copy here. Only what the schema checks over the
 * whole list (unique keys, where a condition points) and the label in the default language are
 * read directly.
 */
import {
  FORM_CHECKBOX_ANSWERS,
  FORM_CHOICE_TYPES,
  FORM_CONDITION_TYPES,
  FORM_PLACEHOLDER_TYPES,
  formFieldSchema,
  hasAlwaysAskedEmail,
  isFormAnswerType,
  type FormFieldType,
  type FormSelectDisplay,
} from "@openodeon/schema";

export type Labels = Record<string, string>;

export interface FormOption {
  value: string;
  label: Labels;
}

export interface FormElement {
  key: string;
  type: FormFieldType;
  label: Labels;
  help?: Labels;
  placeholder?: Labels;
  required?: boolean;
  options?: FormOption[];
  display?: FormSelectDisplay;
  min?: number;
  max?: number;
  showIf?: { field: string; in: string[] };
}

const oneOf = (types: readonly string[], type: string) => types.includes(type);
export const isChoice = (type: FormFieldType) => oneOf(FORM_CHOICE_TYPES, type);
export const takesPlaceholder = (type: FormFieldType) => oneOf(FORM_PLACEHOLDER_TYPES, type);
export const isCondition = (type: FormFieldType) => oneOf(FORM_CONDITION_TYPES, type);

/** What a checkbox answers a condition with. */
export const CHECKBOX_VALUES = FORM_CHECKBOX_ANSWERS;

/** The element without the properties `patch` holds as undefined, the others set. */
export function withProps(el: FormElement, patch: Partial<FormElement>): FormElement {
  const out = { ...el, ...patch } as Record<string, unknown>;
  for (const [k, v] of Object.entries(patch)) if (v === undefined) delete out[k];
  return out as unknown as FormElement;
}

/** `Favourite day` → `favourite_day`: a key from a label, not taken by another element. */
export function keyFrom(text: string, taken: readonly string[], fallback = "field"): string {
  const base =
    text
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^[^a-z]+|_+$/g, "")
      .slice(0, 40) || fallback;
  let key = base;
  for (let n = 2; taken.includes(key); n++) key = `${base.slice(0, 36)}_${n}`;
  return key;
}

const texts = (map: Labels | undefined): Labels | undefined => {
  const kept = Object.entries(map ?? {}).filter(([, v]) => v.trim() !== "");
  return kept.length ? Object.fromEntries(kept) : undefined;
};

/**
 * The element with only what its type takes: `options` on the choice types, `display` on a
 * `select`, a placeholder on the typed-in types, bounds on a `number`, `required` on what takes an
 * answer. Empty texts and `required: false` are left out, as the schema stores them.
 */
export function normalize(el: FormElement): FormElement {
  const out: FormElement = { key: el.key, type: el.type, label: texts(el.label) ?? {} };
  const help = texts(el.help);
  if (help) out.help = help;
  const placeholder = takesPlaceholder(el.type) ? texts(el.placeholder) : undefined;
  if (placeholder) out.placeholder = placeholder;
  if (el.required && isFormAnswerType(el.type)) out.required = true;
  if (isChoice(el.type)) out.options = el.options ?? [];
  if (el.type === "select" && el.display === "radio") out.display = "radio";
  if (el.type === "number") {
    if (typeof el.min === "number" && Number.isFinite(el.min)) out.min = el.min;
    if (typeof el.max === "number" && Number.isFinite(el.max)) out.max = el.max;
  }
  if (el.showIf) out.showIf = el.showIf;
  return out;
}

/** A new element of `type`, with a key no other element holds. */
export function newElement(type: FormFieldType, fields: readonly FormElement[]): FormElement {
  const key = keyFrom(
    "",
    fields.map((f) => f.key),
    type === "step" ? "step" : type === "info" ? "text" : "field",
  );
  return normalize({
    key,
    type,
    label: {},
    ...(isChoice(type) ? { options: [{ value: "option_1", label: {} }] } : {}),
  });
}

/** The values a condition on `source` can name: its options' values, or a checkbox's yes and no. */
export function conditionValues(source: FormElement): string[] {
  if (source.type === "checkbox") return [...CHECKBOX_VALUES];
  return (source.options ?? []).map((o) => o.value);
}

/** The elements before `index` whose answer a condition can read. */
export function conditionSources(fields: readonly FormElement[], index: number): FormElement[] {
  return fields.slice(0, index).filter((f) => isCondition(f.type) && f.key !== "");
}

/** The indexes of the elements whose rule reads the answer of `key`. */
export function dependentsOf(fields: readonly FormElement[], key: string): number[] {
  return fields.flatMap((f, i) => (f.showIf?.field === key ? [i] : []));
}

/**
 * The list with every rule that no longer holds taken away: one whose element is gone, comes
 * later, or is of a type with no known answers, and one none of whose values exists any more. A
 * rule that keeps some of its values keeps those. `cleared` holds the keys of the elements that
 * lost their rule, for the notice.
 */
export function repairConditions(fields: readonly FormElement[]): {
  fields: FormElement[];
  cleared: string[];
} {
  const cleared: string[] = [];
  const earlier = new Map<string, FormElement>();
  const next = fields.map((f) => {
    let out = f;
    if (f.showIf) {
      const source = earlier.get(f.showIf.field);
      const allowed = source && isCondition(source.type) ? conditionValues(source) : [];
      const values = f.showIf.in.filter((v) => allowed.includes(v));
      if (!values.length) {
        const { showIf: _gone, ...rest } = f;
        out = rest;
        cleared.push(f.key);
      } else if (values.length !== f.showIf.in.length) {
        out = { ...f, showIf: { field: f.showIf.field, in: values } };
      }
    }
    earlier.set(f.key, out);
    return out;
  });
  return {
    fields: cleared.length || next.some((f, i) => f !== fields[i]) ? next : [...fields],
    cleared,
  };
}

/** What a type change can take from an element, as the builder words it. */
export type Dropped = "options" | "placeholder" | "bounds";

/**
 * The element at `index` as another type: what the new type takes is kept, the rest goes, a choice
 * type gets a first choice, and rules that read its answer are repaired. `dropped` names what the
 * element held and the new type does not take.
 */
export function changeType(
  fields: readonly FormElement[],
  index: number,
  type: FormFieldType,
): { fields: FormElement[]; cleared: string[]; dropped: Dropped[] } {
  const current = fields[index]!;
  const options = isChoice(type)
    ? current.options?.length
      ? current.options
      : [{ value: "option_1", label: {} }]
    : undefined;
  const { options: _old, ...rest } = current;
  const changed = normalize({ ...rest, type, ...(options ? { options } : {}) });
  const dropped: Dropped[] = [];
  if (current.options?.length && !changed.options) dropped.push("options");
  if (texts(current.placeholder) && !changed.placeholder) dropped.push("placeholder");
  if (
    (current.min !== undefined || current.max !== undefined) &&
    changed.min === undefined &&
    changed.max === undefined
  )
    dropped.push("bounds");
  return { ...repairConditions(fields.map((f, i) => (i === index ? changed : f))), dropped };
}

/** A copy of the element at `index`, right after it, under a key of its own. */
export function duplicate(fields: readonly FormElement[], index: number): FormElement[] {
  const source = fields[index]!;
  const key = keyFrom(
    source.key,
    fields.map((f) => f.key),
  );
  const copy: FormElement = { ...structuredClone(source), key };
  return [...fields.slice(0, index + 1), copy, ...fields.slice(index + 1)];
}

/** The list without the element at `index`, the rules that read it taken away. */
export function removeAt(
  fields: readonly FormElement[],
  index: number,
): { fields: FormElement[]; cleared: string[] } {
  return repairConditions(fields.filter((_, i) => i !== index));
}

/**
 * Who reads whom, by the rows' ids: for each element with a rule, the id of the element the rule
 * reads. A rule whose key names exactly one earlier element reads that one; one whose key names
 * none or several (a key being typed) keeps the element it read before, while that one is still
 * in the list. `ids` are the rows' ids, in the order of `fields`.
 */
export function trackSources(
  fields: readonly FormElement[],
  ids: readonly string[],
  known: ReadonlyMap<string, string> = new Map(),
): Map<string, string> {
  const out = new Map<string, string>();
  fields.forEach((f, i) => {
    if (!f.showIf) return;
    const named = f.showIf.field
      ? fields.slice(0, i).flatMap((x, j) => (x.key === f.showIf!.field ? [ids[j]!] : []))
      : [];
    const before = known.get(ids[i]!);
    if (named.length === 1) out.set(ids[i]!, named[0]!);
    else if (before !== undefined && ids.includes(before)) out.set(ids[i]!, before);
  });
  return out;
}

/**
 * The element's key changed: the rules that read it follow, so typing a key never orphans a rule.
 * `readers` are the indexes of the elements whose rule reads it; without them, those whose rule
 * names its key as it was.
 */
export function renameKey(
  fields: readonly FormElement[],
  index: number,
  key: string,
  readers?: readonly number[],
): FormElement[] {
  const old = fields[index]!.key;
  const follows = (f: FormElement, i: number) =>
    readers ? readers.includes(i) : old !== "" && i > index && f.showIf?.field === old;
  return fields.map((f, i) => {
    if (i === index) return { ...f, key };
    if (f.showIf && follows(f, i)) return { ...f, showIf: { ...f.showIf, field: key } };
    return f;
  });
}

const distinct = (values: readonly string[]) => new Set(values).size === values.length;

/**
 * The choices of the element at `index` changed. `edited` is the position of the one choice whose
 * text or stored value was typed in: a rule that named its value follows it. Without `edited` the
 * choices were added, removed or put in another order, which renames nothing: a rule keeps the
 * values it names, and loses those of a removed choice.
 */
export function setOptions(
  fields: readonly FormElement[],
  index: number,
  options: FormOption[],
  edited?: number,
): { fields: FormElement[]; cleared: string[] } {
  const current = fields[index]!;
  const before = current.options ?? [];
  const from = edited === undefined ? undefined : before[edited]?.value;
  const to = edited === undefined ? undefined : options[edited]?.value;
  // The same choice under another value: only when neither value is another choice's.
  const renamed =
    before.length === options.length &&
    from !== undefined &&
    to !== undefined &&
    from !== to &&
    before.filter((o) => o.value === from).length === 1 &&
    options.filter((o) => o.value === to).length === 1;
  const next = fields.map((f, i) => {
    if (i === index) return { ...f, options };
    if (renamed && f.showIf?.field === current.key && f.showIf.in.includes(from)) {
      return {
        ...f,
        showIf: { field: current.key, in: f.showIf.in.map((v) => (v === from ? to : v)) },
      };
    }
    return f;
  });
  // While a value is being typed it may be empty or another choice's for a moment: the rules wait.
  const values = options.map((o) => o.value);
  return values.includes("") || !distinct(values)
    ? { fields: next, cleared: [] }
    : repairConditions(next);
}

/**
 * What one change of the builder took, to put back into the list as it is now: an element that
 * was deleted (`put`, before the row `before` or at the end), properties of rows (`props`, a
 * property held as undefined is taken away), the order the rows were in (`order`). Rows are named
 * by their ids; one that is gone since is left out.
 */
export interface Undo {
  put?: { id: string; element: FormElement; before: string | null };
  props?: Record<string, Partial<FormElement>>;
  order?: readonly string[];
}

/** The properties of `before` that `after` lost or holds differently, to put back. */
export function changedProps(before: FormElement, after: FormElement): Partial<FormElement> {
  const out: Record<string, unknown> = {};
  const a = before as unknown as Record<string, unknown>;
  const b = after as unknown as Record<string, unknown>;
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) out[k] = a[k];
  }
  return out as Partial<FormElement>;
}

/**
 * The list as it is now with one earlier change taken back, and nothing else: what was done since
 * stays. A rule put back that no longer holds in today's list is left out.
 */
export function undoChange(
  fields: readonly FormElement[],
  ids: readonly string[],
  undo: Undo,
): { fields: FormElement[]; ids: string[] } {
  let rows = fields.map((el, i) => ({ id: ids[i]!, el }));
  if (undo.put && !ids.includes(undo.put.id)) {
    const at = undo.put.before === null ? -1 : rows.findIndex((r) => r.id === undo.put!.before);
    rows.splice(at < 0 ? rows.length : at, 0, { id: undo.put.id, el: undo.put.element });
  }
  if (undo.order) {
    // The rows that were there go back to the order they had, in the places they hold together.
    const rank = new Map(undo.order.map((id, i) => [id, i]));
    const known = rows.filter((r) => rank.has(r.id));
    const sorted = [...known].sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
    let n = 0;
    rows = rows.map((r) => (rank.has(r.id) ? sorted[n++]! : r));
  }
  const props = undo.props ?? {};
  rows = rows.map((r) => (props[r.id] ? { id: r.id, el: withProps(r.el, props[r.id]!) } : r));
  return { fields: repairConditions(rows.map((r) => r.el)).fields, ids: rows.map((r) => r.id) };
}

export type IssueCode =
  | "label"
  | "key"
  | "duplicate"
  | "help"
  | "placeholder"
  | "options"
  | "optionValues"
  | "optionLabels"
  | "range"
  | "condition"
  | "conditionSource"
  | "conditionAnswers";

/** What the server would refuse of each element, by index. An element without a problem has no entry. */
export function issuesOf(
  fields: readonly FormElement[],
  defaultLocale: string,
): Record<number, IssueCode[]> {
  const out: Record<number, IssueCode[]> = {};
  const seen = new Set<string>();
  const earlier = new Map<string, FormElement>();
  fields.forEach((f, i) => {
    const codes = new Set<IssueCode>();
    // The label visitors read first is the default language's.
    if (!(f.label[defaultLocale] ?? "").trim()) codes.add("label");
    const parsed = formFieldSchema.safeParse(f);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const [head, at, part] = issue.path;
        if (head === "key") codes.add("key");
        else if (head === "label") codes.add("label");
        else if (head === "help") codes.add("help");
        else if (head === "placeholder") codes.add("placeholder");
        else if (head === "min" || head === "max") codes.add("range");
        else if (head === "showIf") codes.add("condition");
        else if (head === "options") {
          if (at === undefined) codes.add(f.options?.length ? "optionValues" : "options");
          else codes.add(part === "label" ? "optionLabels" : "optionValues");
        }
      }
    }
    if (seen.has(f.key)) codes.add("duplicate");
    seen.add(f.key);
    if (f.showIf) {
      const source = earlier.get(f.showIf.field);
      if (source === undefined || !isCondition(source.type)) codes.add("conditionSource");
      else if (f.showIf.in.some((v) => !conditionValues(source).includes(v)))
        codes.add("conditionAnswers");
    }
    earlier.set(f.key, f);
    // One sentence per subject: an empty list of choices says it all.
    if (codes.has("options")) codes.delete("optionValues");
    if (codes.has("conditionSource")) codes.delete("condition");
    if (codes.has("key")) codes.delete("duplicate");
    if (codes.size) out[i] = [...codes];
  });
  return out;
}

/** The step each element is in, from 1, and whether the form has steps at all. */
export function stepsOf(fields: readonly FormElement[]): { stepped: boolean; step: number[] } {
  const stepped = fields.some((f) => f.type === "step");
  // Elements before the first `step` element are a first step without a title.
  let n = fields[0]?.type === "step" ? 0 : 1;
  const step = fields.map((f) => (f.type === "step" ? ++n : n));
  return { stepped, step };
}

/** How many labels of the list have a text in the default language and none in `locale`. */
export function missingTexts(
  fields: readonly FormElement[],
  locale: string,
  defaultLocale: string,
): number {
  if (locale === defaultLocale) return 0;
  const missing = (m: Labels | undefined) => (m?.[defaultLocale] && !m[locale] ? 1 : 0);
  return fields.reduce(
    (n, f) =>
      n +
      missing(f.label) +
      missing(f.help) +
      missing(f.placeholder) +
      (f.options ?? []).reduce((k, o) => k + missing(o.label), 0),
    0,
  );
}

/**
 * The errors the preview shows in its "Errors" state: `required` on every required element that
 * shows without a condition, and `email` on the email fields.
 */
export function sampleErrors(
  fields: readonly FormElement[],
): { key: string; code: "required" | "email" }[] {
  const out: { key: string; code: "required" | "email" }[] = [];
  let stepShown = true;
  for (const f of fields) {
    if (f.type === "step") {
      stepShown = !f.showIf;
      continue;
    }
    if (!stepShown || f.showIf || !isFormAnswerType(f.type)) continue;
    if (f.type === "email") out.push({ key: f.key, code: "email" });
    else if (f.required) out.push({ key: f.key, code: "required" });
  }
  return out;
}

/** The step of each element shows always: it has no rule, or the element is before every step. */
function alwaysShownSteps(fields: readonly FormElement[]): boolean[] {
  let shows = true;
  return fields.map((f) => {
    if (f.type === "step") shows = f.showIf === undefined;
    return shows;
  });
}

/**
 * What "one submission per email address" misses in `fields`, and what would give it: nothing
 * (`ok`), an email field of an always-shown step to make required and always shown (`make`, its
 * index), or a new email field (`add`, where it goes: the end of the first step that always shows).
 */
export function onePerEmailNeeds(
  fields: readonly FormElement[],
): { kind: "ok" } | { kind: "make"; index: number } | { kind: "add"; at: number } {
  if (hasAlwaysAskedEmail(fields)) return { kind: "ok" };
  const shown = alwaysShownSteps(fields);
  const index = fields.findIndex((f, i) => f.type === "email" && shown[i]);
  if (index >= 0) return { kind: "make", index };
  const first = shown.indexOf(true);
  if (first < 0) return { kind: "add", at: 0 };
  // After the step's own element, up to the next step.
  let at = fields[first]!.type === "step" ? first + 1 : first;
  while (at < fields.length && fields[at]!.type !== "step") at++;
  return { kind: "add", at };
}
