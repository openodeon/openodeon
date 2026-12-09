/**
 * The words of a form's editor: the list of elements, an open card, what ends the list, the groups
 * of its settings, the preview.
 */
import { msg } from "@openodeon/i18n";
import type { FormFieldType } from "@openodeon/schema";
import type { Dropped, IssueCode } from "./model.ts";

export const FF = {
  heading: msg("admin.forms.fields.heading", "Fields"),
  add: msg("admin.forms.fields.add", "Add"),
  count: msg("admin.forms.fields.count", "{count} of {max} fields"),
  full: msg("admin.forms.fields.full", "A form holds at most {max} fields."),
  empty: msg(
    "admin.forms.fields.empty",
    "No fields yet. Add the first one: a name, an email address, a message…",
  ),
  none: msg("admin.forms.fields.none", "Add at least one field before saving."),
  untitled: msg("admin.forms.fields.untitled", "Untitled"),
  required: msg("admin.forms.fields.required", "Required"),
  conditional: msg("admin.forms.fields.conditional", "Shown only for some answers"),
  hasIssue: msg("admin.forms.fields.has_issue", "Needs attention"),
  step: msg("admin.forms.fields.step", "Step {n}"),
  addStepTitle: msg("admin.forms.fields.add_step_title", "Add a title"),
  summary: msg(
    "admin.forms.fields.summary",
    "{count, plural, one {# field needs attention before saving.} other {# fields need attention before saving.}}",
  ),
  showFirst: msg("admin.forms.fields.show_first", "Show the first one"),

  question: msg("admin.forms.fields.question", "Question"),
  stepTitle: msg("admin.forms.fields.step_title", "Step title"),
  infoHeading: msg("admin.forms.fields.info_heading", "Heading"),
  help: msg("admin.forms.fields.help", "Help text"),
  helpHint: msg("admin.forms.fields.help_hint", "Shown under the question."),
  stepHelpHint: msg("admin.forms.fields.step_help_hint", "Shown under the step's title."),
  infoText: msg("admin.forms.fields.info_text", "Text"),
  placeholder: msg("admin.forms.fields.placeholder", "Placeholder"),
  placeholderHint: msg(
    "admin.forms.fields.placeholder_hint",
    "An example shown in the empty field.",
  ),
  type: msg("admin.forms.fields.type", "Type"),
  source: msg("admin.forms.fields.source", "{language}: {text}"),
  noSource: msg("admin.forms.fields.no_source", "No text in {language} yet"),
  min: msg("admin.forms.fields.min", "Smallest number"),
  max: msg("admin.forms.fields.max", "Largest number"),
  requiredHelp: msg("admin.forms.fields.required_help", "The form cannot be sent without it."),
  showAs: msg("admin.forms.fields.show_as", "Show as"),
  dropdown: msg("admin.forms.fields.dropdown", "Dropdown"),
  list: msg("admin.forms.fields.list", "List"),

  options: msg("admin.forms.fields.options", "Choices"),
  optionLabel: msg("admin.forms.fields.option_label", "Label of choice {n}"),
  optionValue: msg("admin.forms.fields.option_value", "Stored value of choice {n}"),
  optionValues: msg("admin.forms.fields.option_values", "Stored values"),
  optionValuesHelp: msg(
    "admin.forms.fields.option_values_help",
    "What exports and emails hold for each choice. Made from the label until you type one.",
  ),
  removeOption: msg("admin.forms.fields.remove_option", "Remove choice {n}"),
  moveOptionUp: msg("admin.forms.fields.move_option_up", "Move choice {n} up"),
  moveOptionDown: msg("admin.forms.fields.move_option_down", "Move choice {n} down"),
  addOption: msg("admin.forms.fields.add_option", "Add a choice"),
  optionsFull: msg("admin.forms.fields.options_full", "At most {max} choices."),

  showIf: msg("admin.forms.fields.show_if", "Show only when"),
  always: msg("admin.forms.fields.always", "Always shown"),
  showIfAnswers: msg("admin.forms.fields.show_if_answers", "The answer is"),
  showIfNone: msg(
    "admin.forms.fields.show_if_none",
    "Always shown. To show this only for some answers, put a choice or a checkbox above it.",
  ),
  ticked: msg("admin.forms.fields.ticked", "Ticked"),
  notTicked: msg("admin.forms.fields.not_ticked", "Not ticked"),

  advanced: msg("admin.forms.fields.advanced", "Advanced"),
  key: msg("admin.forms.fields.key", "Name in exports"),
  keyHelp: msg(
    "admin.forms.fields.key_help",
    "Names the answer in exports and emails. Changing it later puts old and new answers in two columns.",
  ),
  duplicate: msg("admin.forms.fields.duplicate", "Duplicate"),
  remove: msg("admin.forms.fields.remove", "Delete"),
  removed: msg("admin.forms.fields.removed", "“{name}” deleted."),
  undo: msg("admin.forms.fields.undo", "Undo"),
  keep: msg("admin.forms.fields.keep", "Keep it"),
  removeTitle: msg("admin.forms.fields.remove_title", "Delete “{name}”?"),
  removeBody: msg(
    "admin.forms.fields.remove_body",
    "{count, plural, one {# other field shows only for some of its answers. That field will always show.} other {# other fields show only for some of its answers. Those fields will always show.}}",
  ),
  typeDropped: msg("admin.forms.fields.type_dropped", "“{name}” changed type and lost: {what}."),
  dropped: {
    options: msg("admin.forms.fields.dropped.options", "its choices"),
    placeholder: msg("admin.forms.fields.dropped.placeholder", "its placeholder"),
    bounds: msg("admin.forms.fields.dropped.bounds", "its smallest and largest number"),
  } satisfies Record<Dropped, unknown>,
  missingSource: msg("admin.forms.fields.missing_source", "A field that is not above this one"),
  removeRule: msg("admin.forms.fields.remove_rule", "Remove the rule"),
  removeAnswers: msg("admin.forms.fields.remove_answers", "Keep only the answers it has"),
  rulesCleared: msg(
    "admin.forms.fields.rules_cleared",
    "{count, plural, one {“{names}” now always shows: what it depended on is no longer above it.} other {These fields now always show, since what they depended on is no longer above them: {names}.}}",
  ),

  issues: {
    label: msg(
      "admin.forms.fields.issue.label",
      "Give it a text in {language} (at most 120 characters).",
    ),
    key: msg(
      "admin.forms.fields.issue.key",
      "The name in exports takes lowercase letters, digits and underscores, starts with a letter, and has at most 40 characters.",
    ),
    duplicate: msg(
      "admin.forms.fields.issue.duplicate",
      "Another field uses this name in exports.",
    ),
    help: msg("admin.forms.fields.issue.help", "The help text has at most 500 characters."),
    placeholder: msg(
      "admin.forms.fields.issue.placeholder",
      "The placeholder has at most 120 characters.",
    ),
    options: msg("admin.forms.fields.issue.options", "Add at least one choice."),
    optionValues: msg(
      "admin.forms.fields.issue.option_values",
      "Each choice needs its own stored value.",
    ),
    optionLabels: msg("admin.forms.fields.issue.option_labels", "Give each choice a label."),
    range: msg(
      "admin.forms.fields.issue.range",
      "The smallest number cannot be above the largest.",
    ),
    condition: msg(
      "admin.forms.fields.issue.condition",
      "Tick at least one answer, or choose “Always shown”.",
    ),
    conditionSource: msg(
      "admin.forms.fields.issue.condition_source",
      "The field this rule reads is no longer above this one, or has no name in exports. Choose another field, or remove the rule.",
    ),
    conditionAnswers: msg(
      "admin.forms.fields.issue.condition_answers",
      "The rule names an answer that field no longer has.",
    ),
  } satisfies Record<IssueCode, unknown>,

  types: {
    text: msg("admin.forms.fields.type.text", "Short text"),
    textarea: msg("admin.forms.fields.type.textarea", "Long text"),
    email: msg("admin.forms.fields.type.email", "Email address"),
    phone: msg("admin.forms.fields.type.phone", "Phone number"),
    number: msg("admin.forms.fields.type.number", "Number"),
    date: msg("admin.forms.fields.type.date", "Date"),
    select: msg("admin.forms.fields.type.select", "One choice"),
    multiselect: msg("admin.forms.fields.type.multiselect", "Several choices"),
    checkbox: msg("admin.forms.fields.type.checkbox", "Checkbox"),
    info: msg("admin.forms.fields.type.info", "Heading and text"),
    step: msg("admin.forms.fields.type.step", "New step"),
  } satisfies Record<FormFieldType, unknown>,

  about: {
    text: msg("admin.forms.fields.about.text", "A name, a town, a few words."),
    textarea: msg("admin.forms.fields.about.textarea", "A message or a longer answer."),
    email: msg("admin.forms.fields.about.email", "Checked, and where you can reply."),
    phone: msg("admin.forms.fields.about.phone", "Opens the phone keypad."),
    number: msg("admin.forms.fields.about.number", "A quantity, with optional limits."),
    date: msg("admin.forms.fields.about.date", "Picked from a calendar."),
    select: msg("admin.forms.fields.about.select", "A dropdown or a list to pick one from."),
    multiselect: msg("admin.forms.fields.about.multiselect", "Any number of the choices."),
    checkbox: msg(
      "admin.forms.fields.about.checkbox",
      "One box to tick, such as agreeing to rules.",
    ),
    info: msg("admin.forms.fields.about.info", "A heading and a paragraph between fields."),
    step: msg("admin.forms.fields.about.step", "What follows goes on a new step."),
  } satisfies Record<FormFieldType, unknown>,

  groupText: msg("admin.forms.fields.group.text", "Text"),
  groupChoices: msg("admin.forms.fields.group.choices", "Choices"),
  groupLayout: msg("admin.forms.fields.group.layout", "Layout"),
};

/** What ends the list of fields, the groups of the Settings tab, and the editor's notices. */
export const FB = {
  liveAtOnce: msg(
    "admin.forms.live_at_once",
    "Published: changes you save here are live at once, wherever the form shows.",
  ),
  draft: msg(
    "admin.forms.draft",
    "Draft: a Form block that shows it renders nothing, and its link answers “not found”, until you publish it.",
  ),
  about: msg("admin.forms.section.about", "About this form"),
  keyWarning: msg(
    "admin.forms.key_warning",
    "The key is part of the form's link: change it and the links and QR codes already shared stop working.",
  ),
  seePreview: msg("admin.forms.see_preview", "See it in the preview"),
  end: msg("admin.forms.build.end", "At the end"),
  send: msg("admin.forms.section.send", "Send button"),
  sendHelp: msg(
    "admin.forms.build.send_help",
    "Leave empty for the standard label, “Send” in the visitor's language.",
  ),
  thanks: msg("admin.forms.build.thanks", "Thank-you message"),
  goesTo: msg("admin.forms.build.goes_to", "Goes to {host}"),
  standard: msg("admin.forms.build.standard", "Standard text"),
  afterHelp: msg("admin.forms.section.after_help", "What the visitor sees once the form is sent."),
  button: msg("admin.forms.section.button", "A button under the message"),
  buttonHelp: msg(
    "admin.forms.section.button_help",
    "Optional. Give both a label and an address, or neither.",
  ),
  buttonLabel: msg("admin.forms.section.button_label", "Label"),
  buttonUrl: msg("admin.forms.section.button_url", "Address"),
  buttonUrlHelp: msg(
    "admin.forms.section.button_url_help",
    "Starts with https://, or a path of your website such as /tickets.",
  ),
  redirect: msg("admin.forms.section.redirect", "Or go to another page instead"),
  redirectHelp: msg(
    "admin.forms.section.redirect_help",
    "An address starting with https://. The visitor goes there and the message is not shown. The apps always show the message.",
  ),
  closing: msg("admin.forms.section.closing", "Closing"),
  closingHelp: msg(
    "admin.forms.section.closing_help",
    "A closed form shows a message in place of its fields.",
  ),
  limit: msg("admin.forms.section.limit", "Submission limit"),
  limitHelp: msg(
    "admin.forms.section.limit_help",
    "The form closes once it holds this many. Deleted submissions do not count.",
  ),
  closedNow: msg(
    "admin.forms.section.closed_now",
    "This form is closed: its closing date has passed.",
  ),
  closedFull: msg(
    "admin.forms.section.closed_full",
    "This form is closed: it has reached its submission limit.",
  ),
  placesLeft: msg(
    "admin.forms.section.places_left",
    "{count, plural, one {# place left of {max}.} other {# places left of {max}.}}",
  ),
  emailMissing: msg(
    "admin.forms.section.email_missing",
    "This needs an email field that is required and always shown. Without one the form cannot be saved.",
  ),
  emailAdd: msg("admin.forms.section.email_add", "Add an email field"),
  emailMake: msg(
    "admin.forms.section.email_make",
    "For this, “{name}” must be required and always shown. Until it is, the form cannot be saved.",
  ),
  emailMakeGo: msg("admin.forms.section.email_make_go", "Make it required and always shown"),
  publishBody: msg(
    "admin.forms.publish_body",
    "It is live at once, wherever it shows: on the website, in the apps and at its own link.",
  ),
  unsavedTab: msg("admin.forms.unsaved_tab", "Unsaved changes"),
  chooseTemplate: msg("admin.forms.template.choose_another", "Choose another template"),
  chooseTemplateTitle: msg("admin.forms.template.choose_another_title", "Choose another template?"),
  chooseTemplateBody: msg(
    "admin.forms.template.choose_another_body",
    "What you changed in this form is lost.",
  ),
  consent: msg("admin.forms.section.consent", "Consent"),
  page: msg("admin.forms.page_texts", "Its own page and the app"),
  pageHelp: msg(
    "admin.forms.page_texts_help",
    "Shown above the fields on the form's own page, the one its link and QR code open. The apps open that page too. A Form block on a page has its own heading.",
  ),
  titleHelp: msg(
    "admin.forms.page_title_help",
    "Without a title, the page shows the event's name.",
  ),
  hintClosing: msg(
    "admin.forms.template.hint.closing",
    "A contest usually ends on a date: set one under Closing.",
  ),
};

/** The preview pane. */
export const FP = {
  region: msg("admin.forms.preview.region", "Preview"),
  frame: msg("admin.forms.preview.frame", "Preview of the form"),
  toggle: msg("admin.forms.preview.toggle", "Preview"),
  close: msg("admin.forms.preview.close", "Close the preview"),
  where: msg("admin.forms.preview.where", "Where"),
  phone: msg("admin.forms.preview.phone", "Phone"),
  web: msg("admin.forms.preview.web", "Web page"),
  block: msg("admin.forms.preview.block", "In a page"),
  state: msg("admin.forms.preview.state", "State"),
  filling: msg("admin.forms.preview.filling", "Filling in"),
  errors: msg("admin.forms.preview.errors", "Errors"),
  sent: msg("admin.forms.preview.sent", "Sent"),
  closed: msg("admin.forms.preview.closed", "Closed"),
  scheme: msg("admin.forms.preview.scheme", "Light or dark"),
  light: msg("admin.forms.preview.light", "Light"),
  dark: msg("admin.forms.preview.dark", "Dark"),
  caption: msg(
    "admin.forms.preview.caption",
    "This is the form as visitors see it. Nothing is sent from here.",
  ),
  enlarge: msg("admin.forms.preview.enlarge", "Enlarge"),
  openForm: msg("admin.forms.preview.open_form", "Open the form"),
  loading: msg("admin.forms.preview.loading", "Loading the preview…"),
  noFields: msg(
    "admin.forms.preview.no_fields",
    "The form has no fields yet. Add one to see it here.",
  ),
  failed: msg("admin.forms.preview.failed", "The preview could not be drawn."),
  retry: msg("admin.forms.preview.retry", "Try again"),
};
