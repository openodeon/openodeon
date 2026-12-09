/**
 * Edits a custom collection's JSON Schema (the subset `validateCollectionSchema` accepts), or an
 * activity type's fields (the same subset without roles, `validateActivityTypeSchema`), as a list
 * of fields: name, label, type, required, translatable, reference target and what the field is on a
 * card (its role, collections only), with the JSON itself one tab away. Besides the plain types, a
 * field can be a choice of several values (an array of an enum's strings) or credits (roles, each
 * with names: `creditsSchema`). A role is offered only on a field whose type
 * takes it, and only while no other field holds it. What the builder does not know (nested objects,
 * lists of objects) stays editable in the JSON tab and is kept as it is. The schema's problems are
 * listed above the fields, by field, in words.
 */
import { msg } from "@openodeon/i18n";
import {
  COLLECTION_ROLES,
  collectionPropertyOrder,
  CREDITS_KEYWORD,
  creditsSchema,
  isRefTarget,
  JSON_SCHEMA_DIALECT,
  ORDER_KEYWORD,
  REF_KEYWORD,
  REF_TARGETS,
  ROLE_KEYWORD,
  TRANSLATABLE_KEYWORD,
  validateActivityTypeSchema,
  validateCollectionSchema,
  type CollectionIssue,
  type CollectionRole,
} from "@openodeon/schema";
import {
  Alert,
  Button,
  Checkbox,
  Field,
  Input,
  Select,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from "@openodeon/ui";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useEffect, useEffectEvent, useId, useMemo, useState } from "react";
import { useT } from "../i18n/i18n.tsx";

export const B = {
  fields: msg("admin.collections.builder.fields", "Fields"),
  json: msg("admin.collections.builder.json", "JSON Schema"),
  add: msg("admin.collections.builder.add", "Add a field"),
  none: msg("admin.collections.builder.none", "No field yet. Add the first one."),
  name: msg("admin.collections.builder.name", "Property name"),
  nameHelp: msg(
    "admin.collections.builder.name_help",
    "Letters, digits and _, starting with a letter. Used in the feeds.",
  ),
  title: msg("admin.collections.builder.title", "Label"),
  type: msg("admin.collections.builder.type", "Type"),
  required: msg("admin.collections.builder.required", "Required"),
  translatable: msg("admin.collections.builder.translatable", "Translatable"),
  translatableHelp: msg("admin.collections.builder.translatable_help", "One text per language."),
  creditsHelp: msg(
    "admin.collections.builder.credits_help",
    "People named in text, with a role each, such as a film's crew. Guests with a page of their own are participants instead.",
  ),
  reference: msg("admin.collections.builder.reference", "Points to"),
  options: msg("admin.collections.builder.options", "Choices (one per line)"),
  maxLength: msg("admin.collections.builder.max_length", "Maximum length"),
  minimum: msg("admin.collections.builder.minimum", "Minimum"),
  maximum: msg("admin.collections.builder.maximum", "Maximum"),
  remove: msg("admin.collections.builder.remove", "Remove the field {name}"),
  moveUp: msg("admin.collections.builder.move_up", "Move {name} up"),
  moveDown: msg("admin.collections.builder.move_down", "Move {name} down"),
  fieldN: msg("admin.collections.builder.field_n", "Field {n}"),
  advanced: msg(
    "admin.collections.builder.advanced",
    "This field uses JSON Schema the builder does not edit. Change it in the JSON tab.",
  ),
  jsonInvalid: msg("admin.collections.builder.json_invalid", "This is not valid JSON."),
  jsonHelp: msg(
    "admin.collections.builder.json_help",
    "A JSON Schema 2020-12 object, limited to the supported subset. x-odeon-translatable marks a translatable text, x-odeon-ref a reference.",
  ),
  issues: msg("admin.collections.builder.issues", "The schema is outside the supported subset:"),
  issue: msg("admin.collections.builder.issue", "{path}: {code}"),
  fieldIssue: msg("admin.collections.builder.field_issue", "{name}: {problem}"),
  problems: {
    duplicate_role: msg(
      "admin.collections.builder.problem.duplicate_role",
      "another field is already shown this way. Each way is for one field.",
    ),
    role_mismatch: msg(
      "admin.collections.builder.problem.role_mismatch",
      "a picture must point to a media item, and a link must be a web address.",
    ),
    conflicting_keywords: msg(
      "admin.collections.builder.problem.conflicting_keywords",
      "a name, a line under it or a description must be a text, not a choice, a date, an address or a reference.",
    ),
    unsupported_role: msg(
      "admin.collections.builder.problem.unsupported_role",
      "this way of showing a field is not one the website and the apps know.",
    ),
  },
  role: msg("admin.collections.builder.role", "On the item's card"),
  roles: {
    none: msg("admin.collections.role.none", "One of the item's values"),
    title: msg("admin.collections.role.title", "Its name"),
    subtitle: msg("admin.collections.role.subtitle", "The line under its name"),
    text: msg("admin.collections.role.text", "Its description"),
    image: msg("admin.collections.role.image", "Its picture"),
    link: msg("admin.collections.role.link", "Its link"),
  },
  types: {
    text: msg("admin.collections.type.text", "Text"),
    longtext: msg("admin.collections.type.longtext", "Long text"),
    date: msg("admin.collections.type.date", "Date"),
    datetime: msg("admin.collections.type.datetime", "Date and time"),
    uri: msg("admin.collections.type.uri", "Web address"),
    choice: msg("admin.collections.type.choice", "Choice"),
    choices: msg("admin.collections.type.choices", "Several choices"),
    credits: msg("admin.collections.type.credits", "Credits (roles and names)"),
    reference: msg("admin.collections.type.reference", "Reference"),
    references: msg("admin.collections.type.references", "List of references"),
    texts: msg("admin.collections.type.texts", "List of texts"),
    integer: msg("admin.collections.type.integer", "Whole number"),
    number: msg("admin.collections.type.number", "Number"),
    boolean: msg("admin.collections.type.boolean", "Yes or no"),
    advanced: msg("admin.collections.type.advanced", "Other (JSON)"),
  },
  targets: {
    participant: msg("admin.collections.target.participant", "A participant"),
    place: msg("admin.collections.target.place", "A place"),
    session: msg("admin.collections.target.session", "A session"),
    activity: msg("admin.collections.target.activity", "An activity"),
    media: msg("admin.collections.target.media", "A media item"),
    collection: msg("admin.collections.target.collection", "An item of “{name}”"),
  },
};

type Json = Record<string, unknown>;
type Kind = keyof typeof B.types;

export interface PropDraft {
  name: string;
  title: string;
  kind: Kind;
  required: boolean;
  translatable: boolean;
  ref: string;
  options: string;
  maxLength: string;
  minimum: string;
  maximum: string;
  /** What the field is on a card (`x-odeon-role`), or `""` for a value among the others. */
  role: CollectionRole | "";
  /** Keywords the builder does not manage (description, minLength...), kept as they are. */
  extra: Json;
  /** The original node, for kinds the builder cannot edit. */
  raw?: Json;
}

const MANAGED = new Set([
  "type",
  "title",
  "format",
  "enum",
  "maxLength",
  "minimum",
  "maximum",
  "items",
  "uniqueItems",
  CREDITS_KEYWORD,
  TRANSLATABLE_KEYWORD,
  REF_KEYWORD,
  ROLE_KEYWORD,
]);

/**
 * The roles a field of this type can take: a name, a line under it or a description
 * on a text, a picture on a reference to a media item, a link on a web address.
 */
function rolesFor(d: Pick<PropDraft, "kind" | "ref">): CollectionRole[] {
  switch (d.kind) {
    case "text":
    case "longtext":
      return ["title", "subtitle", "text"];
    case "uri":
      return ["link"];
    case "reference":
      return d.ref === "media" ? ["image"] : [];
    default:
      return [];
  }
}

function kindOf(node: Json): Kind {
  switch (node.type) {
    case "string":
      if (node[TRANSLATABLE_KEYWORD] === true)
        return typeof node.maxLength === "number" && node.maxLength <= 200 ? "text" : "longtext";
      if (typeof node[REF_KEYWORD] === "string") return "reference";
      if (Array.isArray(node.enum)) return "choice";
      if (node.format === "date") return "date";
      if (node.format === "date-time") return "datetime";
      if (node.format === "uri") return "uri";
      return "text";
    case "integer":
      return "integer";
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    case "array": {
      const items = (node.items ?? {}) as Json;
      if (node[CREDITS_KEYWORD] === true) return "credits";
      if (items.type === "string" && Array.isArray(items.enum)) return "choices";
      if (items.type === "string" && typeof items[REF_KEYWORD] === "string") return "references";
      if (items.type === "string" && Object.keys(items).every((k) => k === "type")) return "texts";
      return "advanced";
    }
    default:
      return "advanced";
  }
}

export function draftsOf(schema: Json | undefined): PropDraft[] {
  const props = (schema?.properties ?? {}) as Record<string, Json>;
  const required = new Set((schema?.required ?? []) as string[]);
  return collectionPropertyOrder(schema).map((name) => {
    const node = props[name]!;
    const kind = kindOf(node);
    const extra: Json = {};
    for (const [k, v] of Object.entries(node)) if (!MANAGED.has(k)) extra[k] = v;
    const items = (node.items ?? {}) as Json;
    return {
      name,
      title: typeof node.title === "string" ? node.title : "",
      kind,
      required: required.has(name),
      translatable: node[TRANSLATABLE_KEYWORD] === true,
      ref: String(node[REF_KEYWORD] ?? items[REF_KEYWORD] ?? "participant"),
      options: Array.isArray(node.enum)
        ? (node.enum as string[]).join("\n")
        : Array.isArray(items.enum)
          ? (items.enum as string[]).join("\n")
          : "",
      maxLength: typeof node.maxLength === "number" ? String(node.maxLength) : "",
      minimum: typeof node.minimum === "number" ? String(node.minimum) : "",
      maximum: typeof node.maximum === "number" ? String(node.maximum) : "",
      role: (COLLECTION_ROLES as readonly unknown[]).includes(node[ROLE_KEYWORD])
        ? (node[ROLE_KEYWORD] as CollectionRole)
        : "",
      extra,
      ...(kind === "advanced" ? { raw: node } : {}),
    };
  });
}

/** The choices of a choice field, one per line, each once; one empty choice when none is typed. */
function optionsOf(d: PropDraft): string[] {
  const options = [
    ...new Set(
      d.options
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
  return options.length ? options : [""];
}

const num = (s: string) => (s.trim() === "" || !Number.isFinite(Number(s)) ? undefined : Number(s));

function nodeOf(d: PropDraft): Json {
  if (d.kind === "advanced" && d.raw) return d.raw;
  const base: Json = {
    ...d.extra,
    ...(d.title ? { title: d.title } : {}),
    // A role the type does not take is dropped, as the type changes.
    ...(d.role && rolesFor(d).includes(d.role) ? { [ROLE_KEYWORD]: d.role } : {}),
  };
  const maxLength = num(d.maxLength);
  switch (d.kind) {
    case "text":
    case "longtext":
      if (d.translatable) {
        return {
          ...base,
          type: "string",
          [TRANSLATABLE_KEYWORD]: true,
          ...(maxLength !== undefined
            ? { maxLength }
            : d.kind === "text"
              ? { maxLength: 200 }
              : {}),
        };
      }
      return { ...base, type: "string", ...(maxLength !== undefined ? { maxLength } : {}) };
    case "date":
      return { ...base, type: "string", format: "date" };
    case "datetime":
      return { ...base, type: "string", format: "date-time" };
    case "uri":
      return { ...base, type: "string", format: "uri" };
    case "choice":
      return { ...base, type: "string", enum: optionsOf(d) };
    case "choices":
      return {
        ...base,
        type: "array",
        items: { type: "string", enum: optionsOf(d) },
        uniqueItems: true,
      };
    case "credits":
      return { ...base, ...creditsSchema(undefined, d.translatable) };
    case "reference":
      return { ...base, type: "string", [REF_KEYWORD]: d.ref };
    case "references":
      return { ...base, type: "array", items: { type: "string", [REF_KEYWORD]: d.ref } };
    case "texts":
      return { ...base, type: "array", items: { type: "string" } };
    case "integer":
    case "number": {
      const minimum = num(d.minimum);
      const maximum = num(d.maximum);
      return {
        ...base,
        type: d.kind,
        ...(minimum !== undefined ? { minimum } : {}),
        ...(maximum !== undefined ? { maximum } : {}),
      };
    }
    case "boolean":
      return { ...base, type: "boolean" };
    default:
      return { ...base, type: "string" };
  }
}

/** The JSON Schema of a list of field drafts: an object with `additionalProperties: false`. */
export function schemaOf(drafts: PropDraft[], previous?: Json): Json {
  const properties: Record<string, Json> = {};
  for (const d of drafts) if (d.name) properties[d.name] = nodeOf(d);
  const required = drafts.filter((d) => d.required && d.name).map((d) => d.name);
  const { properties: _p, required: _r, [ORDER_KEYWORD]: _o, ...rest } = previous ?? {};
  // The fields' order, kept by `x-odeon-order` (jsonb does not keep key order).
  const order = [...new Set(drafts.filter((d) => d.name).map((d) => d.name))];
  return {
    $schema: JSON_SCHEMA_DIALECT,
    ...rest,
    type: "object",
    properties,
    ...(required.length ? { required } : {}),
    ...(order.length ? { [ORDER_KEYWORD]: order } : {}),
    additionalProperties: false,
  };
}

/**
 * A problem with a field's role, in words: the field's label (else its name) and what
 * is wrong. Null for any other issue, which is shown as its path and code.
 */
function roleIssue(
  issue: CollectionIssue,
  schema: Json | undefined,
): {
  field: string;
  problem: (typeof B.problems)[keyof typeof B.problems];
} | null {
  const problem = B.problems[issue.code as keyof typeof B.problems];
  const m = /^\/properties\/([^/]+)\/x-odeon-role$/.exec(issue.path);
  if (!problem || !m) return null;
  const name = m[1]!.replace(/~1/g, "/").replace(/~0/g, "~");
  const node = ((schema?.properties ?? {}) as Record<string, Json>)[name];
  const title = typeof node?.title === "string" && node.title ? node.title : name;
  return { field: title, problem };
}

export function SchemaBuilder({
  value,
  onChange,
  disabled,
  otherCollections,
  activityType = false,
}: {
  value: Json | undefined;
  onChange: (schema: Json) => void;
  disabled: boolean;
  /** Other collections of the event, as reference targets: key and display name. */
  otherCollections: { key: string; name: string }[];
  /** An activity type's fields: no field is shown on a card (an activity has its own title). */
  activityType?: boolean;
}) {
  const t = useT();
  const [tab, setTab] = useState("fields");
  const [drafts, setDrafts] = useState<PropDraft[]>(() => draftsOf(value));
  const [text, setText] = useState(() => JSON.stringify(value ?? schemaOf([]), null, 2));
  const [jsonError, setJsonError] = useState(false);
  const hintId = useId();
  // Reload when a different schema comes in (another version of the collection).
  const incoming = JSON.stringify(value ?? null);
  const onIncoming = useEffectEvent(() => {
    const current = JSON.stringify(schemaOf(drafts, value));
    if (incoming !== current) {
      setDrafts(draftsOf(value));
      setText(JSON.stringify(value ?? schemaOf([]), null, 2));
    }
  });
  useEffect(() => onIncoming(), [incoming]);
  const issues: CollectionIssue[] = useMemo(() => {
    const check = activityType ? validateActivityTypeSchema : validateCollectionSchema;
    const r = check(value ?? schemaOf([]));
    return r.ok ? [] : r.issues;
  }, [value, activityType]);

  const update = (next: PropDraft[]) => {
    setDrafts(next);
    const schema = schemaOf(next, value);
    setText(JSON.stringify(schema, null, 2));
    onChange(schema);
  };
  const set = (i: number, patch: Partial<PropDraft>) =>
    update(drafts.map((d, k) => (k === i ? { ...d, ...patch } : d)));
  const move = (i: number, j: number) => {
    const next = [...drafts];
    [next[i], next[j]] = [next[j]!, next[i]!];
    update(next);
  };
  const targets = [
    ...REF_TARGETS.map((r) => ({ value: r, label: t(B.targets[r]) })),
    ...otherCollections.map((c) => ({
      value: `collection:${c.key}`,
      label: t(B.targets.collection, { name: c.name }),
    })),
  ];

  return (
    <div className="flex flex-col gap-3">
      {issues.length ? (
        <Alert tone="danger" title={t(B.issues)}>
          <ul className="list-disc ps-5">
            {issues.slice(0, 10).map((i) => {
              const role = roleIssue(i, value);
              return role ? (
                <li key={`${i.path}:${i.code}`}>
                  {t(B.fieldIssue, {
                    name: role.field,
                    problem: t(role.problem),
                  })}
                </li>
              ) : (
                <li key={`${i.path}:${i.code}`} className="font-mono text-xs">
                  {t(B.issue, { path: i.path || "/", code: i.code })}
                </li>
              );
            })}
          </ul>
        </Alert>
      ) : null}
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="fields">{t(B.fields)}</TabsTrigger>
          <TabsTrigger value="json">{t(B.json)}</TabsTrigger>
        </TabsList>
        <TabsContent value="fields" className="flex flex-col gap-3">
          {drafts.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t(B.none)}</p>
          ) : null}
          <ol className="flex flex-col gap-3">
            {drafts.map((d, i) => {
              const label = d.name || t(B.fieldN, { n: i + 1 });
              const isText = d.kind === "text" || d.kind === "longtext";
              // The roles of its type that no other field holds; none for an activity type.
              const roles = (activityType ? [] : rolesFor(d)).filter(
                (r) =>
                  r === d.role ||
                  !drafts.some((o, k) => k !== i && o.role === r && rolesFor(o).includes(r)),
              );
              const nameHint = !/^[A-Za-z]/.test(d.name);
              return (
                <li
                  key={i}
                  className="flex flex-wrap items-start gap-x-2 gap-y-3 rounded-md border bg-surface p-3"
                  aria-label={label}
                >
                  {/* What every field has, on one line: name, label, type. */}
                  <div className="order-1 grid min-w-0 basis-full gap-3 sm:flex-1 sm:basis-0 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_11rem]">
                    <Field label={t(B.name)}>
                      <Input
                        value={d.name}
                        disabled={disabled}
                        className="font-mono"
                        autoCapitalize="off"
                        autoComplete="off"
                        spellCheck={false}
                        aria-describedby={nameHint ? `${hintId}-${i}` : undefined}
                        onChange={(e) =>
                          set(i, { name: e.target.value.replace(/[^A-Za-z0-9_]/g, "") })
                        }
                      />
                      {/* Under the control, and only until the name is valid: the three controls
                          of the line stay level, and named fields are not told the rule again. */}
                      {nameHint ? (
                        <p id={`${hintId}-${i}`} className="text-xs text-muted-foreground">
                          {t(B.nameHelp)}
                        </p>
                      ) : null}
                    </Field>
                    <Field label={t(B.title)}>
                      <Input
                        value={d.title}
                        disabled={disabled}
                        autoComplete="off"
                        onChange={(e) => set(i, { title: e.target.value })}
                      />
                    </Field>
                    <Field label={t(B.type)}>
                      <Select
                        value={d.kind}
                        disabled={disabled || d.kind === "advanced"}
                        onChange={(e) => {
                          const kind = e.target.value as Kind;
                          set(i, {
                            kind,
                            translatable:
                              kind === "text" || kind === "longtext" || kind === "credits"
                                ? d.translatable
                                : false,
                            role: rolesFor({ kind, ref: d.ref }).includes(d.role as CollectionRole)
                              ? d.role
                              : "",
                          });
                        }}
                      >
                        {(Object.keys(B.types) as Kind[])
                          .filter((k) => k !== "advanced" || d.kind === "advanced")
                          .map((k) => (
                            <option key={k} value={k}>
                              {t(B.types[k])}
                            </option>
                          ))}
                      </Select>
                    </Field>
                  </div>
                  {/* What qualifies it: the toggles at the same place in every row, then what the
                      type asks for. */}
                  <div className="order-2 flex min-w-0 basis-full flex-wrap items-end gap-x-5 gap-y-3 sm:order-3">
                    <label className="flex h-9 items-center gap-2 text-sm">
                      <Checkbox
                        checked={d.required}
                        disabled={disabled}
                        onChange={(e) => set(i, { required: e.target.checked })}
                      />
                      {t(B.required)}
                    </label>
                    {isText || d.kind === "credits" ? (
                      <label
                        className="flex h-9 items-center gap-2 text-sm"
                        title={t(B.translatableHelp)}
                      >
                        <Checkbox
                          checked={d.translatable}
                          disabled={disabled}
                          onChange={(e) => set(i, { translatable: e.target.checked })}
                        />
                        {t(B.translatable)}
                      </label>
                    ) : null}
                    {d.kind === "reference" || d.kind === "references" ? (
                      <Field label={t(B.reference)} className="w-full sm:w-auto sm:min-w-44">
                        <Select
                          value={d.ref}
                          disabled={disabled}
                          onChange={(e) => {
                            const ref = e.target.value;
                            const keep = rolesFor({
                              kind: d.kind,
                              ref,
                            }).includes(d.role as CollectionRole);
                            set(i, { ref, ...(keep ? {} : { role: "" }) });
                          }}
                        >
                          {targets.map((x) => (
                            <option key={x.value} value={x.value}>
                              {x.label}
                            </option>
                          ))}
                          {!isRefTarget(d.ref) || !targets.some((x) => x.value === d.ref) ? (
                            <option value={d.ref}>{d.ref}</option>
                          ) : null}
                        </Select>
                      </Field>
                    ) : null}
                    {roles.length ? (
                      <Field label={t(B.role)} className="w-full sm:w-auto sm:min-w-52">
                        <Select
                          value={roles.includes(d.role as CollectionRole) ? d.role : ""}
                          disabled={disabled}
                          onChange={(e) =>
                            set(i, {
                              role: e.target.value as CollectionRole | "",
                            })
                          }
                        >
                          <option value="">{t(B.roles.none)}</option>
                          {roles.map((r) => (
                            <option key={r} value={r}>
                              {t(B.roles[r])}
                            </option>
                          ))}
                        </Select>
                      </Field>
                    ) : null}
                    {isText ? (
                      <Field label={t(B.maxLength)}>
                        <Input
                          type="number"
                          inputMode="numeric"
                          min={1}
                          value={d.maxLength}
                          disabled={disabled}
                          onChange={(e) => set(i, { maxLength: e.target.value })}
                          className="w-28"
                        />
                      </Field>
                    ) : null}
                    {d.kind === "integer" || d.kind === "number" ? (
                      <>
                        <Field label={t(B.minimum)}>
                          <Input
                            type="number"
                            inputMode={d.kind === "integer" ? "numeric" : "decimal"}
                            value={d.minimum}
                            disabled={disabled}
                            onChange={(e) => set(i, { minimum: e.target.value })}
                            className="w-28"
                          />
                        </Field>
                        <Field label={t(B.maximum)}>
                          <Input
                            type="number"
                            inputMode={d.kind === "integer" ? "numeric" : "decimal"}
                            value={d.maximum}
                            disabled={disabled}
                            onChange={(e) => set(i, { maximum: e.target.value })}
                            className="w-28"
                          />
                        </Field>
                      </>
                    ) : null}
                    {d.kind === "credits" ? (
                      <p className="basis-full text-xs text-muted-foreground">{t(B.creditsHelp)}</p>
                    ) : null}
                    {d.kind === "choice" || d.kind === "choices" ? (
                      <Field label={t(B.options)} className="basis-full">
                        <Textarea
                          rows={3}
                          value={d.options}
                          disabled={disabled}
                          className="max-w-md"
                          onChange={(e) => set(i, { options: e.target.value })}
                        />
                      </Field>
                    ) : null}
                    {d.kind === "advanced" ? (
                      <p className="basis-full text-xs text-muted-foreground">{t(B.advanced)}</p>
                    ) : null}
                  </div>
                  {/* The row's actions: at the end of the first line, level with its controls;
                      under the fields on a phone. */}
                  <div className="order-3 ms-auto flex shrink-0 gap-1 sm:order-2 sm:mt-6.5">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      disabled={disabled || i === 0}
                      onClick={() => move(i, i - 1)}
                      aria-label={t(B.moveUp, { name: label })}
                    >
                      <ArrowUp aria-hidden="true" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      disabled={disabled || i === drafts.length - 1}
                      onClick={() => move(i, i + 1)}
                      aria-label={t(B.moveDown, { name: label })}
                    >
                      <ArrowDown aria-hidden="true" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="text-destructive"
                      disabled={disabled}
                      onClick={() => update(drafts.filter((_, k) => k !== i))}
                      aria-label={t(B.remove, { name: label })}
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  </div>
                </li>
              );
            })}
          </ol>
          <Button
            variant="outline"
            className="self-start"
            disabled={disabled}
            onClick={() =>
              update([
                ...drafts,
                {
                  name: "",
                  title: "",
                  kind: "text",
                  required: false,
                  translatable: false,
                  ref: "participant",
                  options: "",
                  maxLength: "",
                  minimum: "",
                  maximum: "",
                  role: "",
                  extra: {},
                },
              ])
            }
          >
            <Plus aria-hidden="true" />
            {t(B.add)}
          </Button>
        </TabsContent>
        <TabsContent value="json">
          <Field
            label={t(B.json)}
            help={t(B.jsonHelp)}
            error={jsonError ? t(B.jsonInvalid) : undefined}
          >
            <Textarea
              rows={18}
              spellCheck={false}
              className="font-mono text-xs"
              disabled={disabled}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                try {
                  const parsed = JSON.parse(e.target.value) as Json;
                  setJsonError(false);
                  setDrafts(draftsOf(parsed));
                  onChange(parsed);
                } catch {
                  setJsonError(true);
                }
              }}
            />
          </Field>
        </TabsContent>
      </Tabs>
    </div>
  );
}
