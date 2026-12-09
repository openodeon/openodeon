/**
 * The forms a new form can start from, as data: a name, what the chooser says about it, and the
 * form itself. `buildTemplate` writes one in a language: every text is a message of the admin's
 * catalog, resolved in the event's default language (English where the admin has no catalog for
 * it), and is the organizer's content from then on. Keys and stored values are the same in every
 * language, so exports read alike.
 */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import type { FormFieldType, FormSelectDisplay } from "@openodeon/schema";
import type { T } from "../../i18n/i18n.tsx";
import type { FormElement } from "./model.ts";

interface TemplateOption {
  value: string;
  label: MessageDescriptor;
}

interface TemplateField {
  key: string;
  type: FormFieldType;
  label: MessageDescriptor;
  help?: MessageDescriptor;
  placeholder?: MessageDescriptor;
  required?: true;
  options?: TemplateOption[];
  display?: FormSelectDisplay;
  min?: number;
  max?: number;
  showIf?: { field: string; in: string[] };
}

export const TEMPLATE_IDS = [
  "contact",
  "volunteers",
  "contest",
  "survey",
  "newsletter",
  "lost-and-found",
  "blank",
] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];

export interface FormTemplate {
  id: TemplateId;
  /** In the chooser: its name, a sentence, and what it holds. */
  name: MessageDescriptor;
  summary: MessageDescriptor;
  contains: MessageDescriptor[];
  /** The form's key, which its address ends with. Absent: made from the name typed. */
  key?: string;
  fields: TemplateField[];
  submitLabel?: MessageDescriptor;
  successMessage?: MessageDescriptor;
  consentText?: MessageDescriptor;
  closedMessage?: MessageDescriptor;
  onePerEmail?: true;
  /** The form usually closes on a date: the builder says so until one is set. */
  closes?: true;
}

const C = {
  name: msg("admin.forms.template.field.name", "Your name"),
  firstName: msg("admin.forms.template.field.first_name", "First name"),
  lastName: msg("admin.forms.template.field.last_name", "Last name"),
  email: msg("admin.forms.template.field.email", "Email address"),
  phone: msg("admin.forms.template.field.phone", "Phone number"),
  message: msg("admin.forms.template.field.message", "Your message"),
  yes: msg("admin.forms.template.option.yes", "Yes"),
  no: msg("admin.forms.template.option.no", "No"),
  other: msg("admin.forms.template.option.other", "Something else"),
  send: msg("admin.forms.template.submit.send", "Send"),
};

export const TEMPLATES: readonly FormTemplate[] = [
  {
    id: "contact",
    name: msg("admin.forms.template.contact.name", "Contact"),
    summary: msg(
      "admin.forms.template.contact.summary",
      "Questions from visitors, sorted by subject.",
    ),
    contains: [
      msg("admin.forms.template.contact.contains.1", "Name and email address"),
      msg("admin.forms.template.contact.contains.2", "A subject to pick from a list"),
      msg("admin.forms.template.contact.contains.3", "A message"),
    ],
    key: "contact",
    fields: [
      { key: "name", type: "text", label: C.name, required: true },
      {
        key: "email",
        type: "email",
        label: C.email,
        help: msg("admin.forms.template.contact.email_help", "We answer at this address."),
        required: true,
      },
      {
        key: "subject",
        type: "select",
        label: msg("admin.forms.template.contact.subject", "What is it about?"),
        required: true,
        options: [
          { value: "general", label: msg("admin.forms.template.contact.general", "A question") },
          { value: "tickets", label: msg("admin.forms.template.contact.tickets", "Tickets") },
          {
            value: "accessibility",
            label: msg("admin.forms.template.contact.accessibility", "Accessibility"),
          },
          { value: "press", label: msg("admin.forms.template.contact.press", "Press") },
          {
            value: "partnership",
            label: msg("admin.forms.template.contact.partnership", "Partnership"),
          },
          { value: "other", label: C.other },
        ],
      },
      { key: "message", type: "textarea", label: C.message, required: true },
    ],
    submitLabel: C.send,
    successMessage: msg(
      "admin.forms.template.contact.success",
      "**Thank you.** We read every message and answer as soon as we can.",
    ),
  },
  {
    id: "volunteers",
    name: msg("admin.forms.template.volunteers.name", "Volunteer sign-up"),
    summary: msg(
      "admin.forms.template.volunteers.summary",
      "People who want to help, in three short steps.",
    ),
    contains: [
      msg("admin.forms.template.volunteers.contains.1", "Who they are and how to reach them"),
      msg("admin.forms.template.volunteers.contains.2", "When they are free and which team"),
      msg(
        "admin.forms.template.volunteers.contains.3",
        "A question shown only to those with experience",
      ),
    ],
    key: "volunteers",
    fields: [
      { key: "first_name", type: "text", label: C.firstName, required: true },
      { key: "last_name", type: "text", label: C.lastName, required: true },
      { key: "email", type: "email", label: C.email, required: true },
      { key: "phone", type: "phone", label: C.phone },
      {
        key: "availability",
        type: "step",
        label: msg("admin.forms.template.volunteers.step_availability", "When and where"),
      },
      {
        key: "days",
        type: "multiselect",
        label: msg("admin.forms.template.volunteers.days", "When can you help?"),
        required: true,
        options: [
          {
            value: "before",
            label: msg("admin.forms.template.volunteers.before", "Setting up, before the event"),
          },
          {
            value: "during",
            label: msg("admin.forms.template.volunteers.during", "During the event"),
          },
          {
            value: "after",
            label: msg("admin.forms.template.volunteers.after", "Taking down, after the event"),
          },
        ],
      },
      {
        key: "team",
        type: "select",
        display: "radio",
        label: msg("admin.forms.template.volunteers.team", "Which team would you like to join?"),
        options: [
          {
            value: "welcome",
            label: msg("admin.forms.template.volunteers.welcome", "Welcome and information"),
          },
          { value: "bar", label: msg("admin.forms.template.volunteers.bar", "Bar and food") },
          {
            value: "stage",
            label: msg("admin.forms.template.volunteers.stage", "Stage and technical"),
          },
          {
            value: "any",
            label: msg("admin.forms.template.volunteers.any", "Wherever help is needed"),
          },
        ],
      },
      {
        key: "about",
        type: "step",
        label: msg("admin.forms.template.volunteers.step_about", "About you"),
      },
      {
        key: "experience",
        type: "select",
        display: "radio",
        label: msg(
          "admin.forms.template.volunteers.experience",
          "Have you volunteered at an event before?",
        ),
        required: true,
        options: [
          { value: "yes", label: C.yes },
          { value: "no", label: C.no },
        ],
      },
      {
        key: "experience_details",
        type: "textarea",
        label: msg(
          "admin.forms.template.volunteers.experience_details",
          "Where, and what did you do?",
        ),
        showIf: { field: "experience", in: ["yes"] },
      },
      {
        key: "adult",
        type: "checkbox",
        label: msg("admin.forms.template.volunteers.adult", "I will be 18 or older at the event"),
        required: true,
      },
    ],
    submitLabel: msg("admin.forms.template.volunteers.submit", "Sign up"),
    successMessage: msg(
      "admin.forms.template.volunteers.success",
      "**Thank you for offering your help.** We will write to you before the event with the next steps.",
    ),
  },
  {
    id: "contest",
    name: msg("admin.forms.template.contest.name", "Contest entry"),
    summary: msg(
      "admin.forms.template.contest.summary",
      "One entry per person, until a date you set.",
    ),
    contains: [
      msg("admin.forms.template.contest.contains.1", "Name, email address and an answer"),
      msg("admin.forms.template.contest.contains.2", "The rules to accept"),
      msg("admin.forms.template.contest.contains.3", "One entry per email address"),
    ],
    key: "contest",
    fields: [
      { key: "name", type: "text", label: C.name, required: true },
      {
        key: "email",
        type: "email",
        label: C.email,
        help: msg(
          "admin.forms.template.contest.email_help",
          "We write to the winners at this address.",
        ),
        required: true,
      },
      {
        key: "answer",
        type: "text",
        label: msg("admin.forms.template.contest.answer", "Your answer"),
        required: true,
      },
      {
        key: "rules",
        type: "checkbox",
        label: msg("admin.forms.template.contest.rules", "I accept the rules of the contest"),
        required: true,
      },
    ],
    submitLabel: msg("admin.forms.template.contest.submit", "Take part"),
    successMessage: msg(
      "admin.forms.template.contest.success",
      "**You are in.** Good luck! We write to the winners by email.",
    ),
    closedMessage: msg(
      "admin.forms.template.contest.closed",
      "This contest is over. Thank you to everyone who took part.",
    ),
    onePerEmail: true,
    closes: true,
  },
  {
    id: "survey",
    name: msg("admin.forms.template.survey.name", "Survey"),
    summary: msg("admin.forms.template.survey.summary", "What visitors thought, in a minute."),
    contains: [
      msg("admin.forms.template.survey.contains.1", "An overall rating"),
      msg("admin.forms.template.survey.contains.2", "What they liked, several answers allowed"),
      msg("admin.forms.template.survey.contains.3", "Room for a comment, no name asked"),
    ],
    key: "survey",
    fields: [
      {
        key: "intro",
        type: "info",
        label: msg("admin.forms.template.survey.intro", "How was it?"),
        help: msg(
          "admin.forms.template.survey.intro_help",
          "Four questions, one minute. Your answers help us do better next time.",
        ),
      },
      {
        key: "rating",
        type: "select",
        display: "radio",
        label: msg("admin.forms.template.survey.rating", "Overall, how was your visit?"),
        required: true,
        options: [
          { value: "excellent", label: msg("admin.forms.template.survey.excellent", "Excellent") },
          { value: "good", label: msg("admin.forms.template.survey.good", "Good") },
          { value: "fair", label: msg("admin.forms.template.survey.fair", "Fair") },
          { value: "poor", label: msg("admin.forms.template.survey.poor", "Disappointing") },
        ],
      },
      {
        key: "liked",
        type: "multiselect",
        label: msg("admin.forms.template.survey.liked", "What did you like most?"),
        options: [
          { value: "program", label: msg("admin.forms.template.survey.program", "The program") },
          {
            value: "atmosphere",
            label: msg("admin.forms.template.survey.atmosphere", "The atmosphere"),
          },
          { value: "food", label: msg("admin.forms.template.survey.food", "Food and drinks") },
          { value: "site", label: msg("admin.forms.template.survey.site", "The site") },
          {
            value: "organization",
            label: msg("admin.forms.template.survey.organization", "The organization"),
          },
        ],
      },
      {
        key: "improve",
        type: "textarea",
        label: msg("admin.forms.template.survey.improve", "What should we improve?"),
      },
      {
        key: "return",
        type: "select",
        display: "radio",
        label: msg("admin.forms.template.survey.return", "Will you come back?"),
        options: [
          { value: "yes", label: C.yes },
          { value: "maybe", label: msg("admin.forms.template.survey.maybe", "Maybe") },
          { value: "no", label: C.no },
        ],
      },
    ],
    submitLabel: C.send,
    successMessage: msg(
      "admin.forms.template.survey.success",
      "**Thank you for your answers.** They help us prepare the next one.",
    ),
  },
  {
    id: "newsletter",
    name: msg("admin.forms.template.newsletter.name", "Newsletter sign-up"),
    summary: msg(
      "admin.forms.template.newsletter.summary",
      "An email address and the agreement to write to it.",
    ),
    contains: [
      msg("admin.forms.template.newsletter.contains.1", "Email address and first name"),
      msg("admin.forms.template.newsletter.contains.2", "A consent box, kept with each sign-up"),
      msg("admin.forms.template.newsletter.contains.3", "One sign-up per email address"),
    ],
    key: "newsletter",
    fields: [
      { key: "email", type: "email", label: C.email, required: true },
      { key: "first_name", type: "text", label: C.firstName },
    ],
    submitLabel: msg("admin.forms.template.newsletter.submit", "Subscribe"),
    successMessage: msg(
      "admin.forms.template.newsletter.success",
      "**You are subscribed.** See you soon in your inbox.",
    ),
    consentText: msg(
      "admin.forms.template.newsletter.consent",
      "I agree to receive news from the organizers by email. I can unsubscribe at any time.",
    ),
    onePerEmail: true,
  },
  {
    id: "lost-and-found",
    name: msg("admin.forms.template.lost.name", "Lost and found"),
    summary: msg(
      "admin.forms.template.lost.summary",
      "Something lost or found, described well enough to match.",
    ),
    contains: [
      msg("admin.forms.template.lost.contains.1", "Lost or found, what, where and when"),
      msg("admin.forms.template.lost.contains.2", "Where a found item is now, asked only then"),
      msg("admin.forms.template.lost.contains.3", "How to reach the person"),
    ],
    key: "lost-and-found",
    fields: [
      {
        key: "kind",
        type: "select",
        display: "radio",
        label: msg("admin.forms.template.lost.kind", "Did you lose or find something?"),
        required: true,
        options: [
          { value: "lost", label: msg("admin.forms.template.lost.lost", "I lost something") },
          { value: "found", label: msg("admin.forms.template.lost.found", "I found something") },
        ],
      },
      {
        key: "item",
        type: "text",
        label: msg("admin.forms.template.lost.item", "What is it?"),
        placeholder: msg(
          "admin.forms.template.lost.item_placeholder",
          "A black backpack, a phone, keys…",
        ),
        required: true,
      },
      {
        key: "description",
        type: "textarea",
        label: msg("admin.forms.template.lost.description", "Describe it"),
        help: msg(
          "admin.forms.template.lost.description_help",
          "Colour, brand, what is inside: anything that tells it apart.",
        ),
      },
      { key: "place", type: "text", label: msg("admin.forms.template.lost.place", "Where?") },
      { key: "day", type: "date", label: msg("admin.forms.template.lost.day", "Which day?") },
      {
        key: "kept_at",
        type: "text",
        label: msg("admin.forms.template.lost.kept_at", "Where is the item now?"),
        showIf: { field: "kind", in: ["found"] },
      },
      { key: "name", type: "text", label: C.name, required: true },
      { key: "email", type: "email", label: C.email, required: true },
      { key: "phone", type: "phone", label: C.phone },
    ],
    submitLabel: C.send,
    successMessage: msg(
      "admin.forms.template.lost.success",
      "**Thank you.** We will write to you as soon as there is a match.",
    ),
  },
  {
    id: "blank",
    name: msg("admin.forms.template.blank.name", "Blank"),
    summary: msg("admin.forms.template.blank.summary", "An empty form to build yourself."),
    contains: [],
    fields: [],
  },
];

/**
 * The form of a template, written in `locale` with `t`, that locale's translator: the values a
 * new form's editor starts from.
 */
export function buildTemplate(
  template: FormTemplate,
  t: T,
  locale: string,
): Record<string, unknown> {
  const text = (m: MessageDescriptor) => ({ [locale]: t(m) });
  const fields: FormElement[] = template.fields.map((f) => ({
    key: f.key,
    type: f.type,
    label: text(f.label),
    ...(f.help ? { help: text(f.help) } : {}),
    ...(f.placeholder ? { placeholder: text(f.placeholder) } : {}),
    ...(f.required ? { required: true } : {}),
    ...(f.options
      ? { options: f.options.map((o) => ({ value: o.value, label: text(o.label) })) }
      : {}),
    ...(f.display ? { display: f.display } : {}),
    ...(f.min !== undefined ? { min: f.min } : {}),
    ...(f.max !== undefined ? { max: f.max } : {}),
    ...(f.showIf ? { showIf: { field: f.showIf.field, in: [...f.showIf.in] } } : {}),
  }));
  return {
    ...(template.id === "blank" ? {} : { name: t(template.name) }),
    ...(template.key ? { key: template.key } : {}),
    ...(fields.length ? { fields } : {}),
    ...(template.submitLabel ? { submitLabel: text(template.submitLabel) } : {}),
    ...(template.successMessage ? { successMessage: text(template.successMessage) } : {}),
    ...(template.consentText ? { consentText: text(template.consentText) } : {}),
    ...(template.closedMessage ? { closedMessage: text(template.closedMessage) } : {}),
    ...(template.onePerEmail ? { onePerEmail: true } : {}),
  };
}
