/**
 * The words of a venue. A venue (a perpetual event) has one edition without dates and calls its
 * sessions shows: under its routes, `VenueWords` makes the translator read these messages in place
 * of the ones they are keyed by, so every screen speaks of shows and of the event, never of an
 * edition.
 * Labels only: identifiers and API fields keep their names.
 */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import { useMemo, type ReactNode } from "react";
import { I18nOverride, useI18n, type T } from "./i18n.tsx";

/** By the id of the message a venue reads otherwise. */
const VENUE: Readonly<Record<string, MessageDescriptor>> = {
  "admin.resource.sessions.many": msg("admin.venue.resource.sessions.many", "Shows"),
  "admin.resource.sessions.one": msg("admin.venue.resource.sessions.one", "Show"),
  "admin.resource.sessions.new": msg("admin.venue.resource.sessions.new", "New show"),
  "enum.QuerySource.sessions": msg("admin.venue.enum.QuerySource.sessions", "Shows"),
  "field.schedule.query.label": msg("admin.venue.field.schedule.query.label", "Shows"),
  "enum.LinkTargetEntity.session": msg("admin.venue.enum.LinkTargetEntity.session", "Show"),
  "admin.collections.target.session": msg("admin.venue.collections.target.session", "A show"),
  "enum.PromoSlot.session": msg("admin.venue.enum.PromoSlot.session", "On a show, in the app"),
  "admin.promos.placements.sessions": msg(
    "admin.venue.promos.placements.sessions",
    "Leave empty to show it on every show.",
  ),
  "field.promoPlacement.targetIds.help": msg(
    "admin.venue.field.promoPlacement.targetIds.help",
    "Leave empty to show it on every participant, show or place.",
  ),
  "admin.app.notifications.audience.favorited.session": msg(
    "admin.venue.app.notifications.audience.favorited.session",
    "Who favorited a show",
  ),
  "admin.content.filter.announced_all": msg(
    "admin.venue.content.filter.announced_all",
    "All shows",
  ),
  "admin.form.rule.session_day": msg(
    "admin.venue.form.rule.session_day",
    "A show with a start time has no separate day.",
  ),
  "field.session.day.help": msg(
    "admin.venue.field.session.day.help",
    "For a show whose day is known but not its time. Leave empty when it has a start time.",
  ),
  "admin.form.rule.session_postponed": msg(
    "admin.venue.form.rule.session_postponed",
    "A show is either cancelled or postponed, not both.",
  ),
  "field.session.postponedAt.help": msg(
    "admin.venue.field.session.postponedAt.help",
    "Set when the show is postponed. It stays in the programme, marked as postponed, and favorites get no reminder for it.",
  ),
  "admin.session.tickets_help": msg(
    "admin.venue.session.tickets_help",
    "Shown with the show. The ticket button leads to its first Tickets link.",
  ),
  "field.session.cancelledAt.help": msg(
    "admin.venue.field.session.cancelledAt.help",
    "Set when the show is cancelled. It stays in the programme, marked as cancelled, and favorites get no reminder for it.",
  ),
  "field.edition.dayStartsAt.help": msg(
    "admin.venue.field.edition.dayStartsAt.help",
    "Shows that start before this local time belong to the previous day, so a 02:00 set stays on the night it is part of.",
  ),
  "field.edition.timeZone.help": msg(
    "admin.venue.field.edition.timeZone.help",
    "Days and local times of the event follow this time zone.",
  ),
  "field.dataQueryFilter.day.help": msg(
    "admin.venue.field.dataQueryFilter.day.help",
    "A day in the event's time zone.",
  ),
  "field.map.mapId.help": msg(
    "admin.venue.field.map.mapId.help",
    "Leave empty for the event's first published map.",
  ),
  "admin.app.notifications.timing.zone": msg(
    "admin.venue.app.notifications.timing.zone",
    "In the event's time zone, {zone}.",
  ),
  "admin.status.schedule.body": msg(
    "admin.venue.status.schedule.body",
    "It is published automatically at this time, in the event's time zone ({zone}).",
  ),
  "admin.content.unannounced_help": msg(
    "admin.venue.content.unannounced_help",
    "Published, but visitors do not see these on it: they are not published in the event's lineup or places.",
  ),
  "admin.entries.tab": msg("admin.venue.entries.tab", "Listed"),
  "admin.entries.here": msg("admin.venue.entries.here", "Listed already"),
  "admin.entries.edit_entry": msg("admin.venue.entries.edit_entry", "Edit how {name} is listed"),
  "admin.error.already_in_edition": msg(
    "admin.venue.error.already_in_edition",
    "This is listed already.",
  ),
  "admin.form.relation.other_editions": msg(
    "admin.venue.form.relation.other_editions",
    "Not listed yet",
  ),
  "admin.lineup.add_help": msg(
    "admin.venue.lineup.add_help",
    "Pick a participant of the event, or create one when it is not there yet.",
  ),
  "admin.place_entries.add_title": msg("admin.venue.place_entries.add_title", "Add a place"),
  "admin.place_entries.added": msg("admin.venue.place_entries.added", "Added."),
  "admin.place_entries.empty": msg("admin.venue.place_entries.empty", "No place yet."),
  "admin.partner_entries.add_title": msg("admin.venue.partner_entries.add_title", "Add a partner"),
  "admin.partner_entries.added": msg("admin.venue.partner_entries.added", "Added."),
  "admin.partner_entries.empty": msg("admin.venue.partner_entries.empty", "No partner yet."),
  "admin.resource.place_entries.one": msg("admin.venue.resource.place_entries.one", "Listed place"),
  "admin.resource.partner_entries.one": msg(
    "admin.venue.resource.partner_entries.one",
    "Listed partner",
  ),
  "admin.promos.column.edition": msg("admin.venue.promos.column.edition", "Runs"),
  "admin.promos.add_here": msg("admin.venue.promos.add_here", "Run it"),
  "admin.promos.add_here_of": msg("admin.venue.promos.add_here_of", "Run {name}"),
  "admin.promos.add_title": msg("admin.venue.promos.add_title", "Run a banner"),
  "admin.promos.added": msg("admin.venue.promos.added", "Running."),
  "admin.promos.editor.added": msg("admin.venue.promos.editor.added", "Running."),
  "admin.promos.empty": msg(
    "admin.venue.promos.empty",
    "No banner runs yet. Add one with Add a banner: pick a banner of the event or create one, with its image, its link and where it shows.",
  ),
  "admin.promos.editor.edition_help": msg(
    "admin.venue.promos.editor.edition_help",
    "Where and when the banner shows.",
  ),
  "admin.promos.editor.remove": msg("admin.venue.promos.editor.remove", "Stop running it"),
  "admin.promos.editor.removed": msg("admin.venue.promos.editor.removed", "Stopped."),
  "admin.promos.editor.remove_body": msg(
    "admin.venue.promos.editor.remove_body",
    "It stops showing on the website and in the app. The banner stays in the event with its image and link, and can run again.",
  ),
  "admin.promos.editor.live_at_once": msg(
    "admin.venue.promos.editor.live_at_once",
    "This banner is published: changes you save here are live at once, without publishing the website or the app.",
  ),
  "admin.map.empty": msg(
    "admin.venue.map.empty",
    "No map yet. A new map opens on the event's places that have coordinates.",
  ),
  "admin.map.start.help": msg(
    "admin.venue.map.start.help",
    "No place of the event has coordinates yet. Paste coordinates as maps apps copy them, latitude first.",
  ),
  "admin.map.library.empty": msg(
    "admin.venue.map.library.empty",
    "Nothing to add yet. Places of the event, and items of the collections chosen above, show here.",
  ),
  "admin.site.editor.block.lineup": msg(
    "admin.venue.site.editor.block.lineup",
    "The artists and speakers of the programme.",
  ),
  "admin.site.editor.block.map": msg(
    "admin.venue.site.editor.block.map",
    "One of the event's maps, with its shapes and its places.",
  ),
  "admin.site.editor.block.schedule": msg(
    "admin.venue.site.editor.block.schedule",
    "Shows by day or by place, as a list or a timetable.",
  ),
  "admin.site.editor.block.countdown": msg(
    "admin.venue.site.editor.block.countdown",
    "The time left until a date.",
  ),
  "admin.shell.edition": msg("admin.venue.shell.edition", "Venue"),
  "admin.shell.switch_event": msg("admin.venue.shell.switch_event", "Switch event"),
  "admin.shell.command.placeholder": msg(
    "admin.venue.shell.command.placeholder",
    "Search screens and events",
  ),
  "admin.nav.edition_settings": msg("admin.venue.nav.edition_settings", "Event settings"),
  "admin.edition.day_starts": msg("admin.venue.edition.day_starts", "Days start at {time}"),
  "admin.calendar.more_on": msg(
    "admin.venue.calendar.more_on",
    "{count, plural, one {# more show on {day}} other {# more shows on {day}}}",
  ),
  "admin.calendar.clashes_help": msg(
    "admin.venue.calendar.clashes_help",
    "These shows share a place at overlapping times. Cancelled and postponed shows are left out.",
  ),
  "admin.calendar.read_only": msg(
    "admin.venue.calendar.read_only",
    "You can look at the calendar. Moving and adding shows needs the right to edit content.",
  ),
  "admin.calendar.drag_help": msg(
    "admin.venue.calendar.drag_help",
    "Drag a show to move it, or click an empty day or time to add one. A show's own page changes its times from the keyboard.",
  ),
  "admin.session.timing.overlaps": msg(
    "admin.venue.session.timing.overlaps",
    "This show overlaps {names} at the same place. It can still be saved.",
  ),
  "admin.list.bulk.schedule.body": msg(
    "admin.venue.list.bulk.schedule.body",
    "{count, plural, one {It is published automatically at this time, in the event's time zone ({zone}).} other {They are published automatically at this time, in the event's time zone ({zone}).}}",
  ),
};

/** `t` reading a venue's words where it has its own. */
function venueT(t: T): T {
  return (m, values) => t((typeof m !== "string" && VENUE[m.id]) || m, values);
}

/** Its children read a venue's words when `venue` is set. */
export function VenueWords({ venue, children }: { venue: boolean; children: ReactNode }) {
  const parent = useI18n();
  const value = useMemo(() => (venue ? { ...parent, t: venueT(parent.t) } : null), [venue, parent]);
  return value ? <I18nOverride value={value}>{children}</I18nOverride> : children;
}
