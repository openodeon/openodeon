/**
 * Forms: a public half and a private half. A form belongs to neither product: it shows in a page
 * of the website, on a screen of the app, and on its own page, `/form/{key}`.
 *
 * - `Form` is content of an event: its field definitions and texts are translatable, it is
 *   drafted and published like an article, and its public definition is served in the `forms`
 *   feed, which the apps bundle. The `form` block and a `form` link name a form by id.
 * - `FormSettings` (one per form) and `FormSubmission` are private: never in a feed, a
 *   snapshot, the contract's JSON Schema or generated app code, because notification addresses and
 *   what visitors send must not leave the organization.
 *
 * Validation of a submission against a form lives in `@openodeon/core`.
 */
import { z } from "zod";
import { emailAddress, publication, slug, utcInstant, uuid } from "./common.ts";
import { defineEntity } from "./entity.ts";
import { field, named } from "./fields.ts";
import { isFormEmail } from "./form-rules.ts";
import { msg } from "./i18n.ts";
import { localeTag, translatable } from "./locale.ts";

export const FORM_FIELD_TYPES = [
  "text",
  "email",
  "textarea",
  "checkbox",
  "select",
  "multiselect",
  "phone",
  "number",
  "date",
  "info",
  "step",
] as const;
export type FormFieldType = (typeof FORM_FIELD_TYPES)[number];

/**
 * The two elements of the list that take no answer: `info` is a heading with an optional
 * paragraph (its `help`), `step` starts a new step and its label is the step's title.
 */
export const FORM_LAYOUT_TYPES = ["info", "step"] as const satisfies readonly FormFieldType[];
/** The types whose answer is one or several of `options`. */
export const FORM_CHOICE_TYPES = [
  "select",
  "multiselect",
] as const satisfies readonly FormFieldType[];
/** The types a `placeholder` shows in. */
export const FORM_PLACEHOLDER_TYPES = [
  "text",
  "email",
  "textarea",
  "phone",
  "number",
] as const satisfies readonly FormFieldType[];
/** The types a `showIf` can read: their answer is one of a few known values. */
export const FORM_CONDITION_TYPES = [
  "select",
  "multiselect",
  "checkbox",
] as const satisfies readonly FormFieldType[];

/** What a `showIf` reads of a `checkbox`: `yes` when ticked, `no` when not. */
export const FORM_CHECKBOX_ANSWERS = ["yes", "no"] as const;

/** How a `select` is drawn: a dropdown (the default) or a list of radio buttons. */
export const FORM_SELECT_DISPLAYS = ["dropdown", "radio"] as const;
export type FormSelectDisplay = (typeof FORM_SELECT_DISPLAYS)[number];

/** Whether `type` takes an answer: every type but the layout elements. */
export function isFormAnswerType(type: FormFieldType): boolean {
  return !(FORM_LAYOUT_TYPES as readonly string[]).includes(type);
}

/**
 * Field keys are HTML input names and CSV-friendly identifiers. Nothing starts with `_`, which
 * marks the handler's own inputs.
 */
export const FORM_FIELD_KEY = /^[a-z][a-z0-9_]*$/;
export const FORM_FIELDS_MAX = 40;
export const FORM_OPTIONS_MAX = 50;
export const FORM_NOTIFY_EMAILS_MAX = 10;
/** Longest `submitLabel`, `consentText`, `closedMessage` and a field's `help`, in characters. */
export const FORM_TEXT_MAX = 500;
/** Longest `intro` and `successMessage`, in characters. */
export const FORM_INTRO_MAX = 2000;
/** Longest note staff write on a submission, in characters. */
export const FORM_NOTE_MAX = 2000;
/** Most tags on a submission, and the longest of them in characters. */
export const FORM_TAGS_MAX = 10;
export const FORM_TAG_MAX = 40;
/** Days a deleted submission stays in the trash, restorable, before it is purged. */
export const FORM_TRASH_DAYS = 30;
const LABEL_MAX = 120;

/**
 * Where a submission was sent from, as the poster declares it: `web` a form inside a page of the
 * website, `link` the form's own page, `app` an app.
 */
export const FORM_SUBMISSION_SOURCES = ["web", "link", "app"] as const;
export type FormSubmissionSource = (typeof FORM_SUBMISSION_SOURCES)[number];

/**
 * The form of an address two spellings of it share, which `emails` holds and the `onePerEmail`
 * check and the `email` filter compare: trimmed, composed (NFC) and lowercased. Null when `value`
 * is no address (`isFormEmail`).
 */
export function formEmailKey(value: string): string | null {
  const key = value.trim().normalize("NFC").toLowerCase();
  return isFormEmail(key) ? key : null;
}

const label = () => translatable(z.string().min(1).max(LABEL_MAX));
const unique = (values: string[]) => new Set(values).size === values.length;
const oneOf = (types: readonly string[], type: string) => types.includes(type);

export const formFieldOptionSchema = named(
  "FormFieldOption",
  z.object({
    value: field(z.string().min(1).max(LABEL_MAX), {
      kind: "text",
      label: msg("field.formFieldOption.value.label", "Value"),
    }),
    label: field(label(), {
      kind: "text",
      label: msg("field.formFieldOption.label.label", "Label"),
    }),
  }),
  "FormFieldOptionItem",
);

/**
 * When an element shows: the answer of `field`, an earlier `select`, `multiselect` or `checkbox`
 * of the list, is one of `in`. A checkbox answers `yes` when ticked and `no` when not.
 */
export const formFieldShowIfSchema = named(
  "FormFieldShowIf",
  z.object({
    field: field(z.string().max(40).regex(FORM_FIELD_KEY), {
      kind: "text",
      label: msg("field.formFieldShowIf.field.label", "Field"),
    }),
    in: field(
      z.array(z.string().min(1).max(LABEL_MAX)).min(1).max(FORM_OPTIONS_MAX).refine(unique),
      {
        kind: "list",
        itemKind: "text",
        label: msg("field.formFieldShowIf.in.label", "Answers"),
      },
    ),
  }),
);
export type FormFieldShowIf = z.infer<typeof formFieldShowIfSchema>;

/**
 * One element of a form's list: a field that takes an answer, or a layout element (`info`,
 * `step`). What a type does not use is refused on it: `options` are on `select` and `multiselect`
 * exactly, `display` on `select`, `min` and `max` on `number`, `placeholder` on the typed-in
 * types, and `required` on no layout element.
 */
export const formFieldSchema = named(
  "FormField",
  z
    .object({
      key: field(z.string().max(40).regex(FORM_FIELD_KEY), {
        kind: "text",
        label: msg("field.formField.key.label", "Key"),
        help: msg(
          "field.formField.key.help",
          "Lowercase letters, digits and underscores, starting with a letter.",
        ),
      }),
      type: field(named("FormFieldType", z.enum(FORM_FIELD_TYPES)), {
        kind: "enum",
        label: msg("field.formField.type.label", "Type"),
        options: [
          { value: "text", label: msg("enum.FormFieldType.text", "Text") },
          { value: "email", label: msg("enum.FormFieldType.email", "Email") },
          { value: "textarea", label: msg("enum.FormFieldType.textarea", "Long text") },
          { value: "checkbox", label: msg("enum.FormFieldType.checkbox", "Checkbox") },
          { value: "select", label: msg("enum.FormFieldType.select", "Choice") },
          {
            value: "multiselect",
            label: msg("enum.FormFieldType.multiselect", "Several choices"),
          },
          { value: "phone", label: msg("enum.FormFieldType.phone", "Phone number") },
          { value: "number", label: msg("enum.FormFieldType.number", "Number") },
          { value: "date", label: msg("enum.FormFieldType.date", "Date") },
          { value: "info", label: msg("enum.FormFieldType.info", "Heading and text") },
          { value: "step", label: msg("enum.FormFieldType.step", "New step") },
        ],
      }),
      label: field(label(), { kind: "text", label: msg("field.formField.label.label", "Label") }),
      help: field(translatable(z.string().min(1).max(FORM_TEXT_MAX)).optional(), {
        kind: "text",
        label: msg("field.formField.help.label", "Help text"),
        help: msg(
          "field.formField.help.help",
          "Shown under the label. On a heading it is the paragraph.",
        ),
      }),
      placeholder: field(translatable(z.string().min(1).max(LABEL_MAX)).optional(), {
        kind: "text",
        label: msg("field.formField.placeholder.label", "Placeholder"),
      }),
      required: field(z.boolean().optional(), {
        kind: "boolean",
        label: msg("field.formField.required.label", "Required"),
      }),
      options: field(
        z
          .array(formFieldOptionSchema)
          .min(1)
          .max(FORM_OPTIONS_MAX)
          .refine((options) => unique(options.map((o) => o.value)))
          .optional(),
        {
          kind: "list",
          itemKind: "object",
          label: msg("field.formField.options.label", "Choices"),
        },
      ),
      display: field(named("FormSelectDisplay", z.enum(FORM_SELECT_DISPLAYS)).optional(), {
        kind: "enum",
        label: msg("field.formField.display.label", "Shown as"),
        options: [
          { value: "dropdown", label: msg("enum.FormSelectDisplay.dropdown", "A dropdown") },
          { value: "radio", label: msg("enum.FormSelectDisplay.radio", "A list of choices") },
        ],
      }),
      min: field(z.number().optional(), {
        kind: "number",
        label: msg("field.formField.min.label", "Smallest number"),
      }),
      max: field(z.number().optional(), {
        kind: "number",
        label: msg("field.formField.max.label", "Largest number"),
      }),
      showIf: field(formFieldShowIfSchema.optional(), {
        kind: "object",
        label: msg("field.formField.showIf.label", "Show only when"),
      }),
    })
    // These read whether a translatable value is there, never the value, so the flattened shape
    // keeps them.
    .refine((f) => oneOf(FORM_CHOICE_TYPES, f.type) === (f.options !== undefined), {
      path: ["options"],
    })
    .refine((f) => f.display === undefined || f.type === "select", { path: ["display"] })
    .refine((f) => f.placeholder === undefined || oneOf(FORM_PLACEHOLDER_TYPES, f.type), {
      path: ["placeholder"],
    })
    .refine((f) => f.required === undefined || isFormAnswerType(f.type), { path: ["required"] })
    .refine((f) => f.min === undefined || f.type === "number", { path: ["min"] })
    .refine((f) => f.max === undefined || f.type === "number", { path: ["max"] })
    .refine((f) => f.min === undefined || f.max === undefined || f.min <= f.max, {
      path: ["max"],
    }),
  "FormFieldItem",
);
export type FormField = z.infer<typeof formFieldSchema>;

/**
 * Whether every `showIf` of `fields` names an earlier field whose answer a condition can read,
 * and lists only answers that field can give: values of its `options`, or `yes` and `no` for a
 * `checkbox`.
 */
function conditionsOk(
  fields: readonly {
    key: string;
    type: string;
    options?: readonly { value: string }[] | undefined;
    showIf?: { field: string; in: readonly string[] } | undefined;
  }[],
) {
  const earlier = new Map<string, { type: string; answers: readonly string[] }>();
  for (const f of fields) {
    if (f.showIf) {
      const named = earlier.get(f.showIf.field);
      if (!named || !oneOf(FORM_CONDITION_TYPES, named.type)) return false;
      if (!f.showIf.in.every((v) => named.answers.includes(v))) return false;
    }
    earlier.set(f.key, {
      type: f.type,
      answers:
        f.type === "checkbox" ? FORM_CHECKBOX_ANSWERS : (f.options ?? []).map((o) => o.value),
    });
  }
  return true;
}

/**
 * The elements of a form, in order: at most `FORM_FIELDS_MAX`, keys unique, and a `showIf` names
 * a `select`, `multiselect` or `checkbox` before it in the list, with answers that field has.
 */
export const formFieldsSchema = z
  .array(formFieldSchema)
  .max(FORM_FIELDS_MAX)
  .refine((fields) => unique(fields.map((f) => f.key)))
  .refine(conditionsOk);

/**
 * Whether `fields` hold an `email` field every post answers: required, and never hidden, so
 * neither it nor the step it is in has a `showIf`. `onePerEmail` needs one.
 */
export function hasAlwaysAskedEmail(
  fields: readonly { type: string; required?: boolean | undefined; showIf?: unknown }[],
): boolean {
  let stepShows = true;
  for (const f of fields) {
    if (f.type === "step") stepShows = f.showIf === undefined;
    else if (f.type === "email" && f.required === true && f.showIf === undefined && stepShows) {
      return true;
    }
  }
  return false;
}

/** An absolute `https://` address. */
const httpsUrl = z
  .string()
  .max(2000)
  .refine((v) => {
    if (!/^https:\/\/[^\s]+$/.test(v)) return false;
    try {
      return new URL(v).protocol === "https:";
    } catch {
      return false;
    }
  });
/** An absolute `https://` address, or a path of the website: `/tickets`. Never `//host`. */
const httpsUrlOrPath = z
  .string()
  .max(2000)
  .refine((v) => httpsUrl.safeParse(v).success || /^\/(?!\/)[^\s\\]*$/.test(v));

const formText = () => translatable(z.string().min(1).max(FORM_TEXT_MAX)).optional();

export const Form = defineEntity({
  name: "Form",
  schemaVersion: 1,
  shape: {
    id: uuid,
    key: field(slug, {
      kind: "slug",
      label: msg("field.form.key.label", "Key"),
      help: msg("field.form.key.help", "Used in addresses and anchors. Unique in the event."),
      searchable: true,
    }),
    name: field(z.string().trim().min(1).max(LABEL_MAX), {
      kind: "text",
      label: msg("field.form.name.label", "Name"),
      help: msg("field.form.name.help", "For your team. Visitors do not see it."),
      searchable: true,
    }),
    title: field(translatable(z.string().trim().min(1).max(LABEL_MAX)).optional(), {
      kind: "text",
      label: msg("field.form.title.label", "Title"),
      help: msg(
        "field.form.title.help",
        "Shown on the form's own page, which the apps open too. Without it, the page shows the event's name.",
      ),
    }),
    intro: field(translatable(z.string().min(1).max(FORM_INTRO_MAX)).optional(), {
      kind: "markdown",
      label: msg("field.form.intro.label", "Introduction"),
      help: msg(
        "field.form.intro.help",
        "Shown above the fields on the form's own page, which the apps open too.",
      ),
    }),
    fields: field(formFieldsSchema, {
      kind: "formFields",
      label: msg("field.form.fields.label", "Fields"),
    }),
    submitLabel: field(formText(), {
      kind: "text",
      label: msg("field.form.submitLabel.label", "Button label"),
    }),
    successMessage: field(translatable(z.string().min(1).max(FORM_INTRO_MAX)).optional(), {
      kind: "markdown",
      label: msg("field.form.successMessage.label", "Message after sending"),
    }),
    successButtonLabel: field(translatable(z.string().min(1).max(LABEL_MAX)).optional(), {
      kind: "text",
      label: msg("field.form.successButtonLabel.label", "Button after sending"),
      help: msg(
        "field.form.successButtonLabel.help",
        "A button under the message, with the address it opens.",
      ),
    }),
    successButtonUrl: field(httpsUrlOrPath.optional(), {
      kind: "text",
      label: msg("field.form.successButtonUrl.label", "Address of the button"),
      help: msg(
        "field.form.successButtonUrl.help",
        "A web address starting with https://, or a path of your website such as /tickets.",
      ),
    }),
    redirectUrl: field(httpsUrl.optional(), {
      kind: "text",
      label: msg("field.form.redirectUrl.label", "Go to another page after sending"),
      help: msg(
        "field.form.redirectUrl.help",
        "A web address starting with https://. The visitor goes there instead of seeing the message.",
      ),
    }),
    closesAt: field(utcInstant.optional(), {
      kind: "datetime",
      label: msg("field.form.closesAt.label", "Closes on"),
      help: msg("field.form.closesAt.help", "From then on the form takes no more answers."),
    }),
    maxSubmissions: field(z.int().min(1).optional(), {
      kind: "number",
      label: msg("field.form.maxSubmissions.label", "Most submissions"),
      help: msg(
        "field.form.maxSubmissions.help",
        "The form closes once it holds this many. A deleted submission frees its place.",
      ),
      min: 1,
    }),
    onePerEmail: field(z.boolean().optional(), {
      kind: "boolean",
      label: msg("field.form.onePerEmail.label", "One submission per email address"),
      help: msg(
        "field.form.onePerEmail.help",
        "An answer whose email address is already in a submission of this form is refused. A deleted submission frees its address. The form needs a required email field that always shows.",
      ),
    }),
    closedMessage: field(formText(), {
      kind: "text",
      label: msg("field.form.closedMessage.label", "Message when closed"),
      help: msg("field.form.closedMessage.help", "Shown in place of the fields."),
    }),
    consentText: field(formText(), {
      kind: "markdown",
      label: msg("field.form.consentText.label", "Consent text"),
      help: msg(
        "field.form.consentText.help",
        "Shown with a required checkbox. It can link to your privacy notice. Leave empty for no checkbox.",
      ),
    }),
    ...publication(),
  },
  refine: [
    // The button's label and its address go together.
    {
      path: "successButtonUrl",
      check: (f) => (f.successButtonLabel === undefined) === (f.successButtonUrl === undefined),
    },
    // One submission per address needs an address in every submission.
    { path: "onePerEmail", check: (f) => f.onePerEmail !== true || hasAlwaysAskedEmail(f.fields) },
  ],
});
export type Form = z.infer<typeof Form.schema>;

/** Private settings of a form: who is told about a submission, and in which language. */
export const FormSettings = defineEntity({
  name: "FormSettings",
  schemaVersion: 1,
  shape: {
    id: uuid,
    formId: field(uuid, { kind: "id", label: msg("field.formSettings.formId.label", "Form") }),
    notifyEmails: field(z.array(emailAddress).max(FORM_NOTIFY_EMAILS_MAX), {
      kind: "list",
      itemKind: "text",
      label: msg("field.formSettings.notifyEmails.label", "Notify"),
      help: msg(
        "field.formSettings.notifyEmails.help",
        "Addresses that get an email for each submission.",
      ),
    }),
    mailLocale: field(localeTag, {
      kind: "locale",
      label: msg("field.formSettings.mailLocale.label", "Language of the email"),
    }),
  },
});
export type FormSettings = z.infer<typeof FormSettings.schema>;

/** What a field's answer is stored as: text, a checkbox's boolean, or a multiselect's values. */
export type FormAnswer = string | boolean | string[];

const answers = (m: Record<string, unknown>) =>
  Object.values(m).every(
    (v) =>
      typeof v === "string" ||
      typeof v === "boolean" ||
      (Array.isArray(v) && v.every((x) => typeof x === "string")),
  );

/**
 * What a visitor sent. Written by the public submit endpoint, never by staff, who only set
 * `handledAt`, `note` and `tags`. `consent` is absent when the form asked for none. `source` is
 * what the poster declared: it informs and proves nothing.
 */
export const FormSubmission = defineEntity({
  name: "FormSubmission",
  schemaVersion: 1,
  shape: {
    id: uuid,
    formId: field(uuid, { kind: "id", label: msg("field.formSubmission.formId.label", "Form") }),
    // `{ key: string, boolean or list of strings }`, in field order: the visible fields only.
    data: field(z.record(z.string(), z.unknown()).refine(answers), {
      kind: "json",
      readOnly: true,
      label: msg("field.formSubmission.data.label", "Answers"),
    }),
    // The addresses of the `email` answers, each as its `formEmailKey`, without repeats.
    emails: field(z.array(z.string().refine((v) => formEmailKey(v) === v)), {
      kind: "list",
      itemKind: "text",
      readOnly: true,
      label: msg("field.formSubmission.emails.label", "Email addresses"),
    }),
    consent: field(z.boolean().optional(), {
      kind: "boolean",
      readOnly: true,
      label: msg("field.formSubmission.consent.label", "Consent given"),
    }),
    consentText: field(z.string().optional(), {
      kind: "text",
      readOnly: true,
      label: msg("field.formSubmission.consentText.label", "Consent text"),
    }),
    locale: field(localeTag, {
      kind: "locale",
      readOnly: true,
      label: msg("field.formSubmission.locale.label", "Language"),
    }),
    source: field(named("FormSubmissionSource", z.enum(FORM_SUBMISSION_SOURCES)), {
      kind: "enum",
      readOnly: true,
      label: msg("field.formSubmission.source.label", "Sent from"),
      options: [
        { value: "web", label: msg("enum.FormSubmissionSource.web", "A page of the website") },
        { value: "link", label: msg("enum.FormSubmissionSource.link", "The form's own page") },
        { value: "app", label: msg("enum.FormSubmissionSource.app", "The app") },
      ],
    }),
    ipPrefix: field(z.string().optional(), {
      kind: "text",
      readOnly: true,
      label: msg("field.formSubmission.ipPrefix.label", "Network"),
    }),
    userAgent: field(z.string().max(300).optional(), {
      kind: "text",
      readOnly: true,
      label: msg("field.formSubmission.userAgent.label", "Browser"),
    }),
    handledAt: field(utcInstant.optional(), {
      kind: "datetime",
      label: msg("field.formSubmission.handledAt.label", "Handled"),
    }),
    note: field(z.string().trim().min(1).max(FORM_NOTE_MAX).optional(), {
      kind: "text",
      label: msg("field.formSubmission.note.label", "Note"),
      help: msg("field.formSubmission.note.help", "For your team. The visitor does not see it."),
    }),
    tags: field(
      z
        .array(z.string().trim().min(1).max(FORM_TAG_MAX))
        .max(FORM_TAGS_MAX)
        .refine(unique)
        .optional(),
      {
        kind: "list",
        itemKind: "text",
        label: msg("field.formSubmission.tags.label", "Tags"),
      },
    ),
  },
});
export type FormSubmission = z.infer<typeof FormSubmission.schema>;

/** The private entities of forms: never in `entities`, feeds or the contract's JSON Schema. */
export const formPrivateEntities = [FormSettings, FormSubmission] as const;
