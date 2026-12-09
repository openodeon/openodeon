/**
 * `form@1`: a published form of the event, by id, on a card (`card`) or bare
 * (`inline`). A form that is not in the `forms` feed (a draft, a deleted one) renders nothing.
 *
 * The form posts to the site, `{preview base}/_/forms/{id}`, which answers with a redirect back
 * to `_next` (this page without a stale outcome). The page then shows what the query says:
 *
 * - `sent={key}`: the form's success message (markdown) in place of the form, with the form's
 *   button under it when it has one. A form with a `redirectUrl` shows a sentence and a link to
 *   that address instead of the button, and the page's head sends the visitor there at once
 *   (`formRedirect`, a `<meta http-equiv="refresh">`): the post itself always comes back to the
 *   page, since the site's `form-action 'self'` lets no form post leave the origin.
 * - `error={key}`: the form again, under a summary that says what went wrong. `reason` is
 *   `verify` (the proof of work), `rate` (too many posts) or `server`; `closed` (the form takes
 *   no more answers) shows the closed notice in place of the fields. Otherwise `fields` names
 *   the fields the server refused, as `key:code` pairs: each is linked from the summary, and its
 *   control carries `aria-invalid` and `aria-describedby`.
 *
 * A form whose `closesAt` has passed at the render's `now` shows its `closedMessage` (else a
 * built-in sentence) in place of the fields, under the heading and the intro. One that closes
 * later tells the caller when (`ctx.changesAt`), so no cached copy outlives that instant.
 *
 * The elements of the form. A field is its label (with the required mark), its help text, its
 * control and its error, in that order. A `select` shown as `radio` is a `fieldset` of radio
 * cards, a `multiselect` a `fieldset` of pill-shaped toggles over checkboxes that share the
 * field's name, an `info` a heading and a paragraph. With `step` elements the fields are grouped
 * by step, every step in the document one after the other with its title: the client runtime
 * shows one at a time, with the progress line, Back and Continue. It also applies each `showIf`
 * and checks the answers before a post, with the rules of `form-rules.ts` of `@openodeon/schema` and the messages
 * this block writes into the markup (`data-odeon-form-messages`).
 *
 * The outcome belongs to the form whose key the parameter holds, so a page with two forms shows
 * it on the right one. Nothing a visitor typed is ever in the URL: the client runtime parks the
 * values in `sessionStorage` on submit and puts them back when the page returns with an error.
 *
 * Sending needs JavaScript, for the proof of work that stands in for a captcha: the runtime
 * fetches a challenge (`data-odeon-form-challenge`), solves it and fills `_pow`. A `<noscript>`
 * note says so. Everything else (labels, required marks, the outcome) is plain HTML. The hidden
 * controls are the handler's: `_next` (where to come back to), `_pow`, `_hp` (the honeypot),
 * `_locale` (the page's locale), `_source` (`web` here, `link` or `app` on the form's own page)
 * and, with a consent text, the `_consent` box.
 *
 * Ids. The section is `#form-{key}`, the summary `#form-{key}-error` (what the redirect's
 * fragment names, so the browser lands on it) and a control `#form-{key}-{field}`; a group of
 * radio buttons or toggles is `#form-{key}-{field}` and its inputs `#form-{key}-{field}-{n}`. When
 * a page shows the same form twice, only the first takes these ids and the others add their
 * block id.
 */
import {
  decodeFieldErrors,
  FORM_ANSWER_MAX,
  FORM_CONSENT_KEY,
  FORM_EMAIL_MAX,
  FORM_ERROR_CODES,
  FORM_NUMBER_MAX,
  FORM_PHONE_MAX,
  formBlock,
  msg,
  type FormErrorCode,
} from "@openodeon/schema";
import type { Child } from "hono/jsx";
import { isDark } from "../app/tokens.ts";
import { DESIGN_COLORS } from "../design/manifest.ts";
import { flatBlocks, visibleBlocks } from "../query.ts";
import type { FormItem, RenderContext } from "../types.ts";
import { href, httpsUrl, sameOriginPath } from "../url.ts";
import { defineBlockRenderer } from "./contract.ts";
import { formCss } from "./form.css.ts";
import { BlockHeading, cx, markdownToHtml, selfHref } from "./helpers.tsx";

const messages = {
  send: msg("site.block.form.send", "Send"),
  sending: msg("site.block.form.sending", "Sending…"),
  success: msg("site.block.form.success", "Thank you. Your message has been sent."),
  requiredNote: msg("site.block.form.requiredNote", "Fields marked * are required."),
  choose: msg("site.block.form.choose", "Choose…"),
  noscript: msg("site.block.form.noscript", "Sending this form needs JavaScript."),
  error: msg(
    "site.block.form.error.generic",
    "The form could not be sent. Please check your answers and try again.",
  ),
  errorFields: msg("site.block.form.error.fields", "Please correct the following:"),
  errorVerify: msg(
    "site.block.form.error.verify",
    "We could not verify your submission. Please send the form again.",
  ),
  errorRate: msg(
    "site.block.form.error.rate",
    "Too many submissions. Please wait a few minutes and try again.",
  ),
  errorServer: msg(
    "site.block.form.error.server",
    "Something went wrong on our side. Please try again later.",
  ),
  fieldRequired: msg("site.block.form.field.required", "This field is required."),
  fieldEmail: msg("site.block.form.field.email", "Enter a valid email address."),
  fieldOption: msg("site.block.form.field.option", "Choose one of the options."),
  fieldTooLong: msg("site.block.form.field.tooLong", "This text is too long."),
  fieldConsent: msg("site.block.form.field.consent", "Your agreement is needed to send this form."),
  fieldPhone: msg("site.block.form.field.phone", "Enter a valid phone number."),
  fieldNumber: msg("site.block.form.field.number", "Enter a number."),
  fieldRange: msg("site.block.form.field.range", "This number is outside the allowed range."),
  fieldRangeBetween: msg(
    "site.block.form.field.rangeBetween",
    "Enter a number between {min} and {max}.",
  ),
  fieldRangeMin: msg("site.block.form.field.rangeMin", "Enter a number of {min} or more."),
  fieldRangeMax: msg("site.block.form.field.rangeMax", "Enter a number of {max} or less."),
  fieldDate: msg("site.block.form.field.date", "Enter a valid date."),
  fieldDuplicate: msg(
    "site.block.form.field.duplicate",
    "This email address has already been used for this form.",
  ),
  errorClosed: msg("site.block.form.error.closed", "This form is closed."),
  back: msg("site.block.form.back", "Back"),
  continue: msg("site.block.form.continue", "Continue"),
  step: msg("site.block.form.step", "Step {step} of {total}"),
  required: msg("site.block.form.required", "required"),
  forwarding: msg("site.block.form.forwarding", "You are being taken to the next page."),
};

/** The longest answer a control takes, by the rules of its type. A date's picker needs none. */
const MAX_LENGTH: Partial<Record<Field["type"], number>> = {
  text: FORM_ANSWER_MAX,
  textarea: FORM_ANSWER_MAX,
  email: FORM_EMAIL_MAX,
  phone: FORM_PHONE_MAX,
  number: FORM_NUMBER_MAX,
};

export const FIELD_MESSAGES = {
  required: messages.fieldRequired,
  email: messages.fieldEmail,
  option: messages.fieldOption,
  too_long: messages.fieldTooLong,
  consent: messages.fieldConsent,
  phone: messages.fieldPhone,
  number: messages.fieldNumber,
  range: messages.fieldRange,
  date: messages.fieldDate,
  duplicate: messages.fieldDuplicate,
} as const;

const REASON_MESSAGES = {
  verify: messages.errorVerify,
  rate: messages.errorRate,
  server: messages.errorServer,
} as const;

/**
 * The browser's autofill token for a field, from its type or its key. Keys are the organizer's
 * own: the common ones map, the rest get none, which is better than a wrong guess.
 */
export function autocompleteFor(key: string, type: string): string | undefined {
  if (type === "email") return "email";
  if (type === "phone") return "tel";
  const k = key.toLowerCase();
  if (k === "name" || k === "full_name" || k === "fullname") return "name";
  if (k === "first_name" || k === "firstname" || k === "given_name") return "given-name";
  if (k === "last_name" || k === "lastname" || k === "surname" || k === "family_name")
    return "family-name";
  if (k === "phone" || k === "tel" || k === "telephone" || k === "mobile") return "tel";
  if (k === "company" || k === "organisation" || k === "organization") return "organization";
  if (k === "postcode" || k === "zip" || k === "postal_code") return "postal-code";
  return undefined;
}

/** A field the server refused: its ids, its label and why, in the page's language. */
interface FieldError {
  key: string;
  /** The field's id: its error is `{id}-error`. */
  id: string;
  /** The control the summary links to: the field's own, or the first of a group. */
  target: string;
  label: string;
  message: string;
}

type Field = FormItem["fields"][number];

/** A `select` drawn as radio cards, or a `multiselect`: a group of inputs under one name. */
const isGroup = (field: Field) =>
  field.type === "multiselect" || (field.type === "select" && field.display === "radio");

/**
 * Whether this block is the first on the page, at this moment, to show its form. A block that is
 * not on the page (rendered on its own) counts as the first.
 */
function isFirst(ctx: RenderContext, blockId: string, formId: string): boolean {
  const same = flatBlocks(visibleBlocks(ctx.page?.blocks ?? [], ctx.moment)).filter(
    (b) => b.type.startsWith("form@") && b.props.formId === formId,
  );
  return same[0]?.id === blockId || !same.some((b) => b.id === blockId);
}

/**
 * The consent text as inline HTML for a `<label>`: markdown limited to inline links, so
 * its paragraphs are unwrapped and joined by line breaks.
 */
function consentHtml(ctx: RenderContext, text: string): string {
  return markdownToHtml(ctx, text)
    .trim()
    .replace(/<\/p>\s*<p>/g, "<br/>")
    .replace(/^<p>|<\/p>$/g, "");
}

/**
 * Where a page that shows the sent state of one of its forms sends the visitor on: the
 * `redirectUrl` of the first form block on the page whose key `sent` names, when it is an
 * `https://` address. The address is the form's own and nothing of the request's. Null in a
 * preview, which stays on the message.
 */
export function formRedirect(ctx: RenderContext): string | null {
  const sent = ctx.query.get("sent");
  if (!sent || ctx.preview) return null;
  for (const block of flatBlocks(visibleBlocks(ctx.page?.blocks ?? [], ctx.moment))) {
    if (!block.type.startsWith("form@")) continue;
    const form = ctx.data.get("forms", String(block.props.formId));
    if (form?.key === sent) return httpsUrl(form.redirectUrl);
  }
  return null;
}

/** What a number outside its field's bounds is told: the bounds. */
function rangeText(ctx: RenderContext, field: Pick<Field, "min" | "max">): string {
  const { min, max } = field;
  if (min !== undefined && max !== undefined)
    return ctx.t(messages.fieldRangeBetween, { min, max });
  if (min !== undefined) return ctx.t(messages.fieldRangeMin, { min });
  if (max !== undefined) return ctx.t(messages.fieldRangeMax, { max });
  return ctx.t(messages.fieldRange);
}

type HeadingTag = "h2" | "h3" | "h4";
const HEADING_TAGS = ["h2", "h3", "h4"] as const;

/**
 * The mark of a required answer: a star for the eye. `said` is the word a screen reader gets
 * with the label where the control cannot say it itself: a checkbox, whose `required` browsers
 * do not expose, and a group of checkboxes, which has none.
 */
function Required({ said }: { said?: string | undefined }) {
  return (
    <>
      <span class="form-required" aria-hidden="true">
        {" *"}
      </span>
      {said ? <span class="visually-hidden"> ({said})</span> : null}
    </>
  );
}

function ErrorText({ error }: { error: FieldError | undefined }) {
  return error ? (
    <p class="form-field-error" id={`${error.id}-error`}>
      {error.message}
    </p>
  ) : null;
}

function Help({ id, field }: { id: string; field: Field }) {
  return field.help ? (
    <p class="form-help" id={`${id}-help`}>
      {field.help}
    </p>
  ) : null;
}

/** What describes a control or a group: its help text, then its error, by id. */
const describedBy = (id: string, field: Pick<Field, "help">, error: FieldError | undefined) => {
  const ids = [field.help ? `${id}-help` : "", error ? `${id}-error` : ""].filter(Boolean);
  return ids.length ? { "aria-describedby": ids.join(" ") } : {};
};

const invalid = (error: FieldError | undefined) => (error ? { "aria-invalid": "true" } : {});

/**
 * What the client runtime reads of an element, on its wrapper: its key and type, whether an
 * answer is required, its bounds with their message, and the condition it shows under.
 */
function hooks(ctx: RenderContext, field: Field) {
  return {
    "data-odeon-field": field.key,
    "data-odeon-field-type": field.type,
    "data-odeon-required": field.required ? "" : undefined,
    "data-odeon-min": field.min,
    "data-odeon-max": field.max,
    "data-odeon-range-text":
      field.min !== undefined || field.max !== undefined ? rangeText(ctx, field) : undefined,
    "data-odeon-show-if": field.showIf?.field,
    "data-odeon-show-in": field.showIf ? JSON.stringify(field.showIf.in) : undefined,
  };
}

export function FieldView({
  ctx,
  id,
  field,
  error,
  infoTag: InfoTag,
}: {
  ctx: RenderContext;
  id: string;
  field: Field;
  error: FieldError | undefined;
  /** The heading an `info` takes: under a step's title when the form has steps. */
  infoTag: HeadingTag;
}) {
  const attrs = hooks(ctx, field);
  if (field.type === "info") {
    return (
      <div class="form-info" id={id} {...attrs}>
        <InfoTag class="form-info-title">{field.label}</InfoTag>
        {field.help ? <p class="form-info-text">{field.help}</p> : null}
      </div>
    );
  }
  const said =
    field.type === "checkbox" || field.type === "multiselect"
      ? ctx.t(messages.required)
      : undefined;
  const label = (
    <>
      {field.label}
      {field.required ? <Required said={said} /> : null}
    </>
  );
  if (isGroup(field)) {
    // One name, an input per option: radio cards for one choice, toggles for several.
    const radio = field.type === "select";
    return (
      <fieldset
        class="form-field form-group"
        id={id}
        role={radio ? "radiogroup" : undefined}
        aria-required={radio && field.required ? "true" : undefined}
        {...describedBy(id, field, error)}
        {...attrs}
      >
        <legend>{label}</legend>
        <Help id={id} field={field} />
        <div class={radio ? "form-choices" : "form-pills"}>
          {(field.options ?? []).map((option, i) => (
            <div class={radio ? "form-choice" : "form-pill"}>
              <input
                type={radio ? "radio" : "checkbox"}
                id={`${id}-${i}`}
                name={field.key}
                value={option.value}
                required={radio ? field.required : undefined}
                {...invalid(error)}
              />
              <label for={`${id}-${i}`}>{option.label}</label>
            </div>
          ))}
        </div>
        <ErrorText error={error} />
      </fieldset>
    );
  }
  const common = {
    id,
    name: field.key,
    required: field.required,
    ...invalid(error),
    ...describedBy(id, field, error),
  };
  if (field.type === "checkbox") {
    // The box first and its text beside it.
    return (
      <div class="form-field form-check" {...attrs}>
        <input type="checkbox" value="yes" {...common} />
        <label for={id}>{label}</label>
        <Help id={id} field={field} />
        <ErrorText error={error} />
      </div>
    );
  }
  return (
    <div class="form-field" {...attrs}>
      <label for={id}>{label}</label>
      <Help id={id} field={field} />
      {field.type === "textarea" ? (
        <textarea
          rows={5}
          maxlength={MAX_LENGTH.textarea}
          placeholder={field.placeholder}
          {...common}
        />
      ) : field.type === "select" ? (
        <span class="form-select">
          <select {...common}>
            {/* Empty first, so an optional choice can stay open and a required one must be made. */}
            <option value="">{ctx.t(messages.choose)}</option>
            {(field.options ?? []).map((option) => (
              <option value={option.value}>{option.label}</option>
            ))}
          </select>
        </span>
      ) : (
        <input
          type={
            field.type === "email"
              ? "email"
              : field.type === "phone"
                ? "tel"
                : field.type === "date"
                  ? "date"
                  : "text"
          }
          // A number is typed as text: a `number` input empties itself on anything it cannot
          // read, so the server could not say what was wrong, and it refuses a decimal comma in
          // half the locales. The decimal keypad comes from `inputmode`.
          inputmode={
            field.type === "number" ? "decimal" : field.type === "phone" ? "tel" : undefined
          }
          maxlength={MAX_LENGTH[field.type]}
          placeholder={field.placeholder}
          autocomplete={autocompleteFor(field.key, field.type)}
          {...common}
        />
      )}
      <ErrorText error={error} />
    </div>
  );
}

/** A step of the form: the `step` element that starts it (none for the first, untitled one) and what it holds. */
interface Step {
  head?: Field;
  fields: Field[];
}

/** The elements of a form by step, or null for a form without a `step` element. */
function stepsOf(fields: readonly Field[]): Step[] | null {
  if (!fields.some((f) => f.type === "step")) return null;
  const steps: Step[] = [];
  for (const field of fields) {
    if (field.type === "step") steps.push({ head: field, fields: [] });
    else if (steps.length) steps.at(-1)!.fields.push(field);
    else steps.push({ fields: [field] });
  }
  return steps;
}

/** Where a submission came from, as the form's `_source` control declares it to the site. */
export type FormSource = "web" | "link" | "app";

export interface FormViewProps {
  ctx: RenderContext;
  form: FormItem;
  /** The section's id, which the outcome's fragment names: `form-{key}`, or with a block id. */
  anchor: string;
  variant: string;
  /** What heads the form: a block's `<h2>`, or the form page's title. */
  heading: Child;
  /**
   * The level of that heading: 1 on the form's own page, 2 in a page. A step's title is one
   * below it, and an `info` one below the step's title, or below the heading without steps.
   */
  level: 1 | 2;
  intro: Child;
  /** Where the form posts: `{base}/_/forms/{id}`. */
  action: string;
  /** Where the site sends the visitor afterwards: the page itself, without an old outcome. */
  next: string;
  /** `web` for a form inside a page; `link`, or `app` in an app's web view, on the form's own page. */
  source: FormSource;
  /**
   * Whether a path of the website can be linked to: the success button of a form whose
   * `successButtonUrl` is a path shows only then. False on the form's own page of an event
   * without a published site.
   */
  sitePaths: boolean;
  /**
   * Whether the sent state of a form with a `redirectUrl` names that address: the sentence and
   * the link under the success message. The page that holds the form then sends the visitor on
   * from its head (`formRedirect`). False in an app's web view, which stays on the message.
   */
  forwards: boolean;
  /** The key of an element whose step the runtime opens first (the admin's preview). */
  open?: string | undefined;
}

/**
 * The form with its outcome: the success message, the closed notice, or the error summary over
 * the fields. A `form` block and the form's own page both draw it.
 */
export function FormView({
  ctx,
  form,
  anchor,
  variant,
  heading,
  level,
  intro,
  action,
  next,
  source,
  sitePaths,
  forwards,
  open,
}: FormViewProps) {
  const { t } = ctx;
  const fieldId = (key: string) => `${anchor}-${key.replace(/^_/, "")}`;
  const sent = ctx.query.get("sent") === form.key;
  const failed = !sent && ctx.query.get("error") === form.key;
  const reason = failed ? (ctx.query.get("reason") ?? "") : "";

  // Closed from `closesAt` on. Before it, the caller learns when the page changes.
  const closesAt = form.closesAt ? Date.parse(form.closesAt) : Number.NaN;
  if (closesAt > ctx.now.getTime()) ctx.changesAt?.(closesAt);
  const refused = reason === "closed";
  const closed = !sent && (refused || closesAt <= ctx.now.getTime());

  const codes =
    failed && !Object.hasOwn(REASON_MESSAGES, reason)
      ? decodeFieldErrors(
          ctx.query.get("fields"),
          form.fields.map((f) => f.key),
        )
      : new Map<string, FormErrorCode>();
  // In the form's order, the consent box last, whatever order the URL names them in.
  const errors: FieldError[] = [...form.fields, { key: FORM_CONSENT_KEY, label: "" }].flatMap(
    (field) => {
      const code = codes.get(field.key);
      if (!code) return [];
      const id = fieldId(field.key);
      return [
        {
          key: field.key,
          id,
          target: "type" in field && isGroup(field) ? `${id}-0` : id,
          label: field.label,
          message:
            code === "range" && "type" in field ? rangeText(ctx, field) : t(FIELD_MESSAGES[code]),
        },
      ];
    },
  );
  const errorOf = (key: string) => errors.find((e) => e.key === key);
  const note = Object.hasOwn(REASON_MESSAGES, reason)
    ? t(REASON_MESSAGES[reason as keyof typeof REASON_MESSAGES])
    : errors.length > 0
      ? t(messages.errorFields)
      : t(messages.error);

  const consent = form.consentText ? consentHtml(ctx, form.consentText) : "";
  const consentId = fieldId(FORM_CONSENT_KEY);
  const steps = stepsOf(form.fields);
  const field = (f: Field) => (
    <FieldView
      ctx={ctx}
      id={fieldId(f.key)}
      field={f}
      error={errorOf(f.key)}
      infoTag={HEADING_TAGS[level + (steps ? 0 : -1)]!}
    />
  );
  const StepTag = HEADING_TAGS[level - 1]!;
  // The button under the success message: an `https://` address as it is, a path of the website
  // under the locale's prefix and the preview's base. Any other address is no button: the form
  // may be a draft no schema has checked.
  const buttonUrl = (form.successButtonLabel && form.successButtonUrl) || "";
  const buttonHref =
    sameOriginPath(buttonUrl) !== null
      ? sitePaths
        ? href(ctx, buttonUrl)
        : null
      : httpsUrl(buttonUrl);
  const onward = forwards ? httpsUrl(form.redirectUrl) : null;
  // Native controls (the date picker, a dropdown's list) follow the theme's ground.
  const dark = isDark(ctx.snapshot.theme?.colors.background ?? DESIGN_COLORS.background);
  return (
    <section class={cx("band form", `form-${variant}`, dark && "form-dark")} id={anchor}>
      <div class="wrap">
        <div class="form-box">
          {heading}
          {intro}
          {sent ? (
            // The message is markdown; without one, the built-in sentence.
            <div class="form-success" role="status" tabindex={-1} data-odeon-form-sent={form.id}>
              <div
                class="md"
                dangerouslySetInnerHTML={{
                  __html: markdownToHtml(ctx, form.successMessage || t(messages.success)),
                }}
              />
              {onward ? (
                // The page's head sends the visitor on; the link is for a browser that does not.
                <p class="form-success-action form-forward" data-odeon-form-forward="">
                  <span>{t(messages.forwarding)}</span>
                  <a class="cta" href={onward}>
                    {t(messages.continue)}
                  </a>
                </p>
              ) : buttonHref ? (
                <p class="form-success-action">
                  <a class="cta" href={buttonHref}>
                    {form.successButtonLabel}
                  </a>
                </p>
              ) : null}
            </div>
          ) : closed ? (
            // After a refused post the redirect's fragment names the notice, as it does the
            // error summary, and the runtime drops what the visitor typed.
            <div
              class="form-closed"
              data-odeon-form-closed={form.id}
              {...(refused
                ? {
                    id: `${anchor}-error`,
                    role: "alert",
                    tabindex: -1,
                    "data-odeon-form-error": "",
                  }
                : {})}
            >
              <p>{form.closedMessage || t(messages.errorClosed)}</p>
            </div>
          ) : (
            <>
              {failed ? (
                // The redirect's fragment names it, so the browser lands on it and a screen
                // reader reads it first. `tabindex` lets the runtime focus it as well.
                <div
                  class="form-error"
                  id={`${anchor}-error`}
                  role="alert"
                  tabindex={-1}
                  data-odeon-form-error=""
                  // What the summary says once the runtime has dropped every field it lists.
                  data-odeon-form-error-text={errors.length > 0 ? t(messages.error) : undefined}
                >
                  <p>{note}</p>
                  {errors.length > 0 ? (
                    <ul>
                      {errors.map((e) => (
                        <li>
                          <a href={`#${e.target}`}>
                            {e.label ? `${e.label}: ${e.message}` : e.message}
                          </a>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}
              <form
                class="form-fields"
                method="post"
                action={action}
                data-odeon-form={form.id}
                data-odeon-form-challenge={`${action}/challenge`}
                // What the runtime says of an answer it refuses before the post: the server's
                // own messages, by code.
                data-odeon-form-messages={JSON.stringify(
                  Object.fromEntries(
                    FORM_ERROR_CODES.filter((code) => code !== "duplicate").map((code) => [
                      code,
                      t(FIELD_MESSAGES[code]),
                    ]),
                  ),
                )}
              >
                <noscript>
                  <p class="form-noscript">{t(messages.noscript)}</p>
                </noscript>
                {form.fields.some((f) => f.required) || consent ? (
                  <p class="form-required-note">{t(messages.requiredNote)}</p>
                ) : null}
                {steps ? (
                  <>
                    {/* Shown and written by the runtime, which shows one step at a time. */}
                    <div class="form-progress" data-odeon-form-progress="" hidden>
                      <p
                        class="form-progress-text"
                        id={`${anchor}-progress`}
                        tabindex={-1}
                        data-odeon-form-progress-text={t(messages.step, {
                          step: "{step}",
                          total: "{total}",
                        })}
                      />
                      <div
                        class="form-progress-bar"
                        data-odeon-form-progress-bar=""
                        aria-hidden="true"
                      />
                    </div>
                    {steps.map(({ head, fields }) => {
                      const id = head ? fieldId(head.key) : undefined;
                      const opens =
                        open !== undefined &&
                        (head?.key === open || fields.some((f) => f.key === open));
                      return (
                        <div
                          class="form-step"
                          id={id}
                          role={head ? "group" : undefined}
                          aria-labelledby={head ? `${id}-title` : undefined}
                          data-odeon-form-step={opens ? "open" : ""}
                          {...(head ? hooks(ctx, head) : {})}
                        >
                          {head ? (
                            <StepTag
                              class="form-step-title"
                              id={`${id}-title`}
                              tabindex={-1}
                              aria-describedby={`${anchor}-progress`}
                            >
                              {head.label}
                            </StepTag>
                          ) : null}
                          {head?.help ? <p class="form-help">{head.help}</p> : null}
                          {fields.map(field)}
                        </div>
                      );
                    })}
                  </>
                ) : (
                  form.fields.map(field)
                )}
                {consent ? (
                  <div
                    class="form-field form-check form-consent"
                    data-odeon-field={FORM_CONSENT_KEY}
                    data-odeon-field-type="consent"
                  >
                    <input
                      type="checkbox"
                      id={consentId}
                      name={FORM_CONSENT_KEY}
                      value="yes"
                      required
                      {...invalid(errorOf(FORM_CONSENT_KEY))}
                      {...describedBy(consentId, {}, errorOf(FORM_CONSENT_KEY))}
                    />
                    <label for={consentId}>
                      <span dangerouslySetInnerHTML={{ __html: consent }} />
                      <Required said={t(messages.required)} />
                    </label>
                    <ErrorText error={errorOf(FORM_CONSENT_KEY)} />
                  </div>
                ) : null}
                {/* The honeypot: people neither see nor reach it, and the site drops a post that fills it. */}
                <div class="form-hp" aria-hidden="true">
                  <input type="text" name="_hp" tabindex={-1} autocomplete="off" />
                </div>
                <input type="hidden" name="_next" value={next} />
                {/* The solved challenge. The runtime fills it before the post goes out. */}
                <input type="hidden" name="_pow" value="" />
                {/* The page's locale: the site's handler forwards it with the submission. */}
                <input type="hidden" name="_locale" value={ctx.locale} />
                {/* Which page posted: the site passes it on as the submission's `source`. */}
                <input type="hidden" name="_source" value={source} />
                <div class="form-actions">
                  {steps ? (
                    <>
                      {/* The runtime shows them, and the submit button on the last step only. */}
                      <button
                        class="cta cta-secondary"
                        type="button"
                        data-odeon-form-back=""
                        hidden
                      >
                        {t(messages.back)}
                      </button>
                      <button class="cta" type="button" data-odeon-form-continue="" hidden>
                        {t(messages.continue)}
                      </button>
                    </>
                  ) : null}
                  {/* The runtime shows the busy text while the post is on its way. */}
                  <button class="cta" type="submit" data-odeon-busy-text={t(messages.sending)}>
                    {form.submitLabel || t(messages.send)}
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

export default defineBlockRenderer({
  definition: formBlock,
  css: formCss,
  reads: ["forms"],
  render: ({ ctx, block, props, variant }) => {
    const form = ctx.data.get("forms", props.formId);
    if (!form) return null;
    // Host-level paths are not under a locale prefix. A preview posts under its own base.
    const action = `${ctx.preview?.base ?? ""}/_/forms/${form.id}`;
    return (
      <FormView
        ctx={ctx}
        form={form}
        anchor={
          isFirst(ctx, block.id, form.id) ? `form-${form.key}` : `form-${form.key}-${block.id}`
        }
        variant={variant}
        heading={<BlockHeading text={props.heading} />}
        level={2}
        intro={props.intro ? <p class="lede">{props.intro}</p> : null}
        action={action}
        next={selfHref(ctx, {})}
        source="web"
        sitePaths
        forwards
      />
    );
  },
});
