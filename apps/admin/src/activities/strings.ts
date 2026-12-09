/** The words of the activity screens. */
import { msg } from "@openodeon/i18n";

export const AC = {
  add: msg("admin.activities.add", "Add from the event"),
  addTitle: msg("admin.activities.add_title", "Add to this edition"),
  addHelp: msg(
    "admin.activities.add_help",
    "Activities belong to the event and can be in several editions. Pick one, or create a new one.",
  ),
  added: msg("admin.activities.added", "Added to this edition."),
  create: msg("admin.activities.create", "Create an activity"),
  here: msg("admin.entries.here", "In this edition"),
  emptyHint: msg(
    "admin.activities.empty_hint",
    "Create one with New activity, or add one the event already has. An artist's concert needs none: its session names the artist.",
  ),
  type: msg("admin.activities.column.type", "Type"),
  length: msg("admin.activities.column.length", "Length"),
  sessions: msg("admin.activities.column.sessions", "Sessions"),
  next: msg("admin.activities.column.next", "Next session"),
  minutes: msg("admin.activities.minutes", "{count} min"),
  sessionCount: msg(
    "admin.activities.session_count",
    "{count, plural, =0 {No session} one {# session} other {# sessions}}",
  ),
  tba: msg("admin.activities.tba", "Time to be announced"),
  withOthers: msg(
    "admin.activities.with_others",
    "{count, plural, one {with # other} other {with # others}}",
  ),
  allTypes: msg("admin.activities.filter.all_types", "All types"),
  noType: msg("admin.activities.filter.no_type", "No type"),
  typeFilter: msg("admin.activities.filter.type", "Type"),
  typeCount: msg("admin.activities.filter.type_count", "{name} ({count})"),
  // The activity's editor.
  details: msg("admin.activity.details", "Details"),
  detailsHelp: msg(
    "admin.activity.details_help",
    "The fields of its type. Types and their fields are set in Event settings, Activities.",
  ),
  detailsNoType: msg(
    "admin.activity.details_no_type",
    "Choose a type to give the activity the fields of that type.",
  ),
  detailsNone: msg("admin.activity.details_none", "This type has no fields."),
  participants: msg("admin.activity.participants", "Participants"),
  participantsHelp: msg(
    "admin.activity.participants_help",
    "Who takes part each time, each with a role. Their own page lists the activity and its sessions.",
  ),
  roleOf: msg("admin.activity.role_of", "Role of {name}"),
  noRole: msg("admin.activity.no_role", "No role"),
  addParticipant: msg("admin.activity.add_participant", "Add a participant"),
  onLineup: msg("admin.activity.on_lineup", "On the lineup"),
  notOnLineup: msg("admin.activity.not_on_lineup", "Not on the lineup"),
  rolesNeedType: msg(
    "admin.activity.roles_need_type",
    "Roles come from the activity's type: choose a type to give participants a role.",
  ),
  viewOnSite: msg("admin.activity.view_on_site", "View on the site"),
  // The activity in the edition.
  edition: msg("admin.activity.edition", "In this edition"),
  editionHelp: msg(
    "admin.activity.edition_help",
    "Visitors see the activity once it is published here. A session never publishes it.",
  ),
  notInEdition: msg(
    "admin.activity.not_in_edition",
    "The activity is not in this edition. Add it, or add a session: a session puts it in the edition as a draft.",
  ),
  addToEdition: msg("admin.activity.add_to_edition", "Add to this edition"),
  editEntry: msg("admin.activity.edit_entry", "Order and tags in this edition"),
  saveFirst: msg(
    "admin.activity.save_first",
    "Create the activity first. Then its sessions and its place in the edition show here.",
  ),
  // Its sessions.
  sessionsHelp: msg(
    "admin.activity.sessions_help",
    "Each time it happens in this edition. A session holds what changes from one time to the next: when, where, admission, a label.",
  ),
  sessionsCount: msg(
    "admin.activity.sessions_count",
    "{count, plural, =0 {None yet} one {# in this edition} other {# in this edition}}",
  ),
  noLabel: msg("admin.activity.no_label", "No label"),
  presentedWith: msg("admin.activity.presented_with", "With {names}"),
  addSession: msg("admin.activity.add_session", "Add a session"),
  day: msg("admin.activity.session.day", "Day"),
  starts: msg("admin.activity.session.starts", "Starts"),
  place: msg("admin.activity.session.place", "Place"),
  endsFrom: msg("admin.activity.session.ends_from", "Ends {time}, from the activity's length"),
  addSessionButton: msg("admin.activity.session.add", "Add"),
  sessionAdded: msg("admin.activity.session.added", "Session added as a draft."),
  sessionNeedsDay: msg("admin.activity.session.needs_day", "Choose a day."),
  noPlace: msg("admin.activity.session.no_place", "No place"),
};

/** The words of a session's "What is on". */
export const WO = {
  heading: msg("admin.session.what.heading", "What is on"),
  help: msg(
    "admin.session.what.help",
    "A session has no title, description or picture of its own. It is named after its first activity, else its headliners; a label alone names it when nothing else is on. Combine them as needed.",
  ),
  activities: msg("admin.session.what.activities", "Activities"),
  activitiesHelp: msg(
    "admin.session.what.activities_help",
    "In the order they are on. The first gives the session its title and picture.",
  ),
  participants: msg("admin.session.what.participants", "Participants"),
  participantsHelp: msg(
    "admin.session.what.participants_help",
    "Without an activity, the session is named after its headliners, in this order, and pictured by the first.",
  ),
  labelHelp: msg(
    "admin.session.what.label_help",
    "A few words, shown beside the title wherever this session is listed.",
  ),
  billingOf: msg("admin.session.what.billing_of", "Billing of {name}"),
  addActivity: msg("admin.session.what.add_activity", "Add an activity"),
  addParticipant: msg("admin.activity.add_participant", "Add a participant"),
  nothing: msg(
    "admin.session.what.nothing",
    "Name what is on: an activity, a participant or a label.",
  ),
  preview: msg("admin.session.what.preview", "How it is listed"),
  previewEmpty: msg("admin.session.what.preview_empty", "Nothing named yet"),
  withNames: msg("admin.session.what.with", "with {names}"),
  activity: msg("admin.session.what.kind.activity", "Activity"),
  activityOf: msg("admin.session.what.kind.activity_of", "Activity, {n} of {count}"),
  activityCount: msg(
    "admin.session.what.kind.activities",
    "{count, plural, one {# activity} other {# activities}}",
  ),
  participantCount: msg(
    "admin.session.what.kind.participants",
    "{count, plural, one {# participant} other {# participants}}",
  ),
  labelOnly: msg("admin.session.what.kind.label", "Label only"),
  column: msg("admin.session.what.column", "What is on"),
  duplicate: msg("admin.session.duplicate", "Duplicate"),
  duplicated: msg("admin.session.duplicated", "Copied as a draft. Set its time and place."),
};
