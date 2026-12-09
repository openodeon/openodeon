/**
 * What the submissions screens share: their words, how an answer and a source are worded, and a
 * day of the edition's time zone as an instant. The counts per form are in counts.ts.
 */
import { msg } from "@openodeon/i18n";
import { FormSubmission } from "@openodeon/schema";
import { pickText, useEventCtx } from "../../content/context.tsx";
import { describeEntity } from "../../forms/describe.ts";
import { fromZonedInput } from "../../forms/time.ts";
import { useLabel } from "../../forms/widget.ts";
import { useFormat } from "../../i18n/format.ts";
import { useT } from "../../i18n/i18n.tsx";
import type { Submission, SubmissionField } from "./submissions-model.ts";

export const SUB = {
  readOnly: msg(
    "admin.forms.submissions.read_only",
    "Your role can read submissions but not mark, delete or restore them.",
  ),
  export: msg("admin.forms.submissions.export", "Download CSV"),
  exporting: msg("admin.forms.submissions.exporting", "Preparing…"),
  exportHelp: msg(
    "admin.forms.submissions.export_help",
    "Every submission of the form that is not deleted, whatever the period.",
  ),
  yes: msg("admin.forms.submissions.yes", "Yes"),
  no: msg("admin.forms.submissions.no", "No"),
  older: msg("admin.forms.submissions.older", "{key} (no longer in the form)"),
  open: msg("admin.forms.submissions.open", "To handle"),
  done: msg("admin.forms.submissions.done", "Handled"),
  all: msg("admin.forms.submissions.all", "All"),
  language: msg("admin.forms.submissions.language", "Language"),

  // The summary.
  period: msg("admin.forms.summary.period", "Period"),
  last14: msg("admin.forms.summary.last14", "Last 14 days"),
  received: msg("admin.forms.summary.received", "Submissions"),
  openHelp: msg("admin.forms.summary.open_help", "Of those sent in this period."),
  perDay: msg("admin.forms.summary.per_day", "Submissions per day"),
  questions: msg("admin.forms.summary.questions", "Answers by question"),
  noQuestions: msg(
    "admin.forms.summary.no_questions",
    "The form has no question that takes an answer.",
  ),
  answered: msg("admin.forms.summary.answered", "{answered} of {total} answered"),
  noAnswer: msg("admin.forms.summary.no_answer", "No answer in this period."),
  lowest: msg("admin.forms.summary.lowest", "Lowest"),
  average: msg("admin.forms.summary.average", "Average"),
  highest: msg("admin.forms.summary.highest", "Highest"),
  latest: msg("admin.forms.summary.latest", "Latest answers"),
  readAll: msg("admin.forms.summary.read_all", "Read all in the Inbox"),
  contact: msg("admin.forms.summary.contact", "Contact details"),
  sources: msg("admin.forms.summary.sources", "Where they were sent from"),
  languages: msg("admin.forms.summary.languages", "Languages"),
  summaryEmpty: msg("admin.forms.summary.empty", "No submissions in this period."),
  summaryEmptyHelp: msg(
    "admin.forms.summary.empty_help",
    "Choose a longer period, or read every submission in the Inbox.",
  ),
  openInbox: msg("admin.forms.summary.open_inbox", "Open the Inbox"),
  // The way from a form's results to its submissions in the inbox. The number is shown before
  // the first one, in a mark of its own.
  toHandleInInbox: msg(
    "admin.forms.results.to_handle",
    "{count, plural, one {to handle in the Inbox} other {to handle in the Inbox}}",
  ),
  seeInInbox: msg("admin.forms.results.see_inbox", "See this form's submissions in the Inbox"),
  share: msg("admin.forms.summary.share", "{count} ({share})"),

  // The inbox: the list and its filters.
  show: msg("admin.forms.submissions.show", "Show"),
  search: msg("admin.forms.submissions.search", "Search the answers and the notes"),
  searchPlaceholder: msg("admin.forms.submissions.search_placeholder", "Search"),
  filters: msg("admin.forms.submissions.filters", "Filters"),
  clearFilters: msg("admin.forms.submissions.clear_filters", "Clear the filters"),
  anywhere: msg("admin.forms.submissions.anywhere", "Anywhere"),
  from: msg("admin.forms.submissions.from", "Sent since"),
  to: msg("admin.forms.submissions.to", "Sent until"),
  email: msg("admin.forms.submissions.email", "Email address"),
  emailHelp: msg(
    "admin.forms.submissions.email_help",
    "The email address filter matches the exact address someone gave: use it to find everything you hold about them.",
  ),
  tag: msg("admin.forms.submissions.tag", "Tag"),
  sort: msg("admin.forms.submissions.sort", "Order"),
  newest: msg("admin.forms.submissions.newest", "Newest first"),
  oldest: msg("admin.forms.submissions.oldest", "Oldest first"),
  trash: msg("admin.forms.submissions.trash", "Deleted"),
  list: msg("admin.forms.submissions.list", "Submissions"),
  keys: msg(
    "admin.forms.submissions.keys",
    "In the list, J and K or the arrow keys move between submissions and Enter opens one.",
  ),
  shown: msg(
    "admin.forms.submissions.shown",
    "{count, plural, one {# submission shown} other {# submissions shown}}",
  ),
  selected: msg(
    "admin.forms.submissions.selected",
    "{count, plural, one {# selected} other {# selected}}",
  ),
  selectAll: msg("admin.forms.submissions.select_all", "Select every submission shown"),
  select: msg("admin.forms.submissions.select", "Select: {name}"),
  empty: msg("admin.forms.submissions.empty", "No submissions yet."),
  emptyFiltered: msg("admin.forms.submissions.empty_filtered", "No submission matches."),
  loadMore: msg("admin.list.load_more", "Load more"),
  title: msg("admin.forms.submissions.title", "Submission of {when}"),

  allHandled: msg("admin.forms.submissions.all_handled", "All handled."),
  seeHandled: msg("admin.forms.submissions.see_handled", "See the handled ones"),

  // Every form's submissions together (inbox.tsx).
  inboxTitle: msg("admin.forms.inbox.title", "Inbox"),
  forbidden: msg("admin.forms.inbox.forbidden", "Your role cannot read submissions."),
  noForms: msg("admin.forms.inbox.no_forms", "No forms yet."),
  noFormsHelp: msg(
    "admin.forms.inbox.no_forms_help",
    "What visitors send through a form arrives here.",
  ),
  newForm: msg("admin.forms.inbox.new_form", "New form"),
  form: msg("admin.forms.inbox.form", "Form"),
  allForms: msg("admin.forms.inbox.all_forms", "All forms"),
  formWaiting: msg("admin.forms.inbox.form_waiting", "{name} ({count} to handle)"),
  formOf: msg("admin.forms.inbox.form_of", "Form: {name}"),
  formDeleted: msg("admin.forms.inbox.form_deleted", "Form deleted"),

  // Actions on one submission and on several.
  markHandled: msg("admin.forms.submissions.mark_handled", "Mark as handled"),
  markOpen: msg("admin.forms.submissions.mark_open", "Mark as not handled"),
  delete: msg("admin.forms.submissions.delete", "Delete"),
  deleteTitle: msg("admin.forms.submissions.delete_title", "Delete this submission?"),
  deleteBody: msg(
    "admin.forms.submissions.delete_body",
    "It goes to the trash, where it can be restored for {days} days, then it is purged for good.",
  ),
  deleted: msg("admin.forms.submissions.deleted", "Submission deleted."),
  viewDeleted: msg("admin.forms.submissions.view_deleted", "View deleted"),
  restoreFull: msg(
    "admin.forms.submissions.restore_full",
    "This submission cannot be restored: the form already holds as many submissions as its limit allows. Delete another one or raise the limit, then restore it.",
  ),
  restoreDuplicate: msg(
    "admin.forms.submissions.restore_duplicate",
    "This submission cannot be restored: the form takes one submission per email address, and another submission holds this one's address. Delete that one first.",
  ),
  datesReversed: msg(
    "admin.forms.submissions.dates_reversed",
    "“Sent since” is after “Sent until”: no submission can match.",
  ),
  restore: msg("admin.forms.submissions.restore", "Restore"),
  restored: msg("admin.forms.submissions.restored", "Submission restored."),
  purgeOf: msg("admin.forms.submissions.purge_of", "Delete the submission of {when} forever?"),
  cancel: msg("admin.forms.submissions.cancel", "Cancel"),
  bulkDeleteTitle: msg(
    "admin.forms.submissions.bulk_delete_title",
    "{count, plural, one {Delete # submission?} other {Delete # submissions?}}",
  ),
  bulkDeleteBody: msg(
    "admin.forms.submissions.bulk_delete_body",
    "{count, plural, one {It goes to the trash, where it can be restored for {days} days, then it is purged for good.} other {They go to the trash, where they can be restored for {days} days, then they are purged for good.}}",
  ),
  bulkWorking: msg("admin.forms.submissions.bulk_working", "{done} of {total}…"),
  bulkHandled: msg(
    "admin.forms.submissions.bulk_handled",
    "{count, plural, one {# submission marked as handled.} other {# submissions marked as handled.}}",
  ),
  bulkOpened: msg(
    "admin.forms.submissions.bulk_opened",
    "{count, plural, one {# submission marked as not handled.} other {# submissions marked as not handled.}}",
  ),
  bulkDeleted: msg(
    "admin.forms.submissions.bulk_deleted",
    "{count, plural, one {# submission deleted.} other {# submissions deleted.}}",
  ),
  bulkFailed: msg(
    "admin.forms.submissions.bulk_failed",
    "{failed, plural, one {# submission of {total} could not be changed.} other {# submissions of {total} could not be changed.}}",
  ),
  bulkFailedHelp: msg(
    "admin.forms.submissions.bulk_failed_help",
    "It worked for the others. Those that failed stay selected: someone may have changed them meanwhile, so try again.",
  ),
  bulkFailedAll: msg(
    "admin.forms.submissions.bulk_failed_all",
    "They stay selected: someone may have changed them meanwhile, so try again.",
  ),

  // One submission.
  choose: msg("admin.forms.submissions.choose", "Choose a submission to read it."),
  gone: msg("admin.forms.submissions.gone", "This submission no longer exists."),
  previous: msg("admin.forms.submissions.previous", "Previous submission"),
  next: msg("admin.forms.submissions.next", "Next submission"),
  close: msg("admin.forms.submissions.close", "Close"),
  answers: msg("admin.forms.submissions.answers", "Answers"),
  noAnswers: msg("admin.forms.submissions.no_answers", "This submission holds no answer."),
  unanswered: msg("admin.forms.submissions.unanswered", "Not answered"),
  reply: msg("admin.forms.submissions.reply", "Reply by email"),
  allFrom: msg("admin.forms.submissions.all_from", "Everything from this address"),
  tags: msg("admin.forms.submissions.tags", "Tags"),
  noTags: msg("admin.forms.submissions.no_tags", "No tags."),
  newTag: msg("admin.forms.submissions.new_tag", "New tag"),
  addTag: msg("admin.forms.submissions.add_tag", "Add the tag"),
  addKnownTag: msg("admin.forms.submissions.add_known_tag", "Add the tag {tag}"),
  removeTag: msg("admin.forms.submissions.remove_tag", "Remove the tag {tag}"),
  tagLong: msg("admin.forms.submissions.tag_long", "A tag has at most {max} characters."),
  tagDuplicate: msg("admin.forms.submissions.tag_duplicate", "This tag is on it already."),
  tagsFull: msg("admin.forms.submissions.tags_full", "A submission has at most {max} tags."),
  note: msg("admin.forms.submissions.note", "Team note"),
  noteHelp: msg(
    "admin.forms.submissions.note_help",
    "Only your team reads the note and the tags. The person who sent this never sees them.",
  ),
  noNote: msg("admin.forms.submissions.no_note", "No note."),
  saveNote: msg("admin.forms.submissions.save_note", "Save the note"),
  noteSaving: msg("admin.forms.submissions.note_saving", "Saving…"),
  noteSaved: msg("admin.forms.submissions.note_saved", "Saved."),
  noteFailed: msg("admin.forms.submissions.note_failed", "The note was not saved."),
  changed: msg(
    "admin.forms.submissions.changed",
    "Someone changed this submission meanwhile. It was loaded again: check it, then make your change again.",
  ),
  details: msg("admin.forms.submissions.details", "Details"),
  sent: msg("admin.forms.submissions.sent", "Sent"),
  emails: msg("admin.forms.submissions.emails", "Email addresses"),
  consent: msg("admin.forms.submissions.consent", "Consent"),
  consentGiven: msg("admin.forms.submissions.consent_given", "Given, to this text:"),
  network: msg("admin.forms.submissions.network", "Network"),
  browser: msg("admin.forms.submissions.browser", "Browser"),
  handledAt: msg("admin.forms.submissions.handled_at", "Handled on {when}"),
};

export type Source = Submission["source"];

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A day in the edition's time zone as the instant it starts; `end` for the next day's start. */
export function dayStart(day: string, timeZone: string, end = false): string | undefined {
  if (!DAY.test(day)) return undefined;
  let d = day;
  if (end) {
    const next = new Date(`${day}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    d = next.toISOString().slice(0, 10);
  }
  return fromZonedInput(`${d}T00:00`, timeZone) ?? undefined;
}

/**
 * An answer in words: text as it is, yes or no, a day as a date, a choice by its label (a value the form no longer
 * offers as it was stored). `parts` gives the choices of a field that takes several one by one.
 */
export function useAnswer() {
  const t = useT();
  const f = useFormat();
  const ctx = useEventCtx();
  const parts = (field: SubmissionField | undefined, value: unknown): string[] => {
    if (value === undefined || value === null || value === "") return [];
    if (typeof value === "boolean") return [value ? t(SUB.yes) : t(SUB.no)];
    const choice = (v: unknown) => {
      const o = field?.options?.find((x) => x.value === v);
      return (o && pickText(o.label, ctx.locales)) ?? String(v);
    };
    if (Array.isArray(value)) return value.map(choice);
    if (field?.type === "select") return [choice(value)];
    if (field?.type === "date" && typeof value === "string" && DAY.test(value))
      return [f.date(value)];
    return [String(value)];
  };
  return {
    parts,
    text: (field: SubmissionField | undefined, value: unknown) => parts(field, value).join(", "),
    label: (field: SubmissionField) => pickText(field.label, ctx.locales) ?? field.key,
    /** A choice of a field by its stored value. */
    option: (field: SubmissionField | undefined, value: string) => parts(field, [value])[0]!,
  };
}

/** The schema's `source` field: its label and the words of each place a submission comes from. */
export const SOURCE_FIELD = describeEntity(FormSubmission.schema).find((x) => x.name === "source")!;

/** Where a submission was sent from, as the schema words it. */
export function useSourceLabel() {
  const label = useLabel();
  return (source: Source | undefined) => {
    const o = SOURCE_FIELD.options?.find((x) => x.value === source);
    return o ? label(o.label) : (source ?? "");
  };
}
