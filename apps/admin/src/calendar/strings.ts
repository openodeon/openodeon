/** The calendar's words. Those that say "session" have a venue's "show" in `i18n/venue.tsx`. */
import { msg } from "@openodeon/i18n";

export const CAL = {
  view: msg("admin.calendar.view", "View"),
  list: msg("admin.calendar.view.list", "List"),
  calendar: msg("admin.calendar.view.calendar", "Calendar"),
  scale: msg("admin.calendar.scale", "Period"),
  month: msg("admin.calendar.scale.month", "Month"),
  week: msg("admin.calendar.scale.week", "Week"),
  previousMonth: msg("admin.calendar.previous_month", "Previous month"),
  nextMonth: msg("admin.calendar.next_month", "Next month"),
  previousWeek: msg("admin.calendar.previous_week", "Previous week"),
  nextWeek: msg("admin.calendar.next_week", "Next week"),
  today: msg("admin.calendar.today", "Today"),
  place: msg("admin.calendar.filter.place", "Place"),
  allPlaces: msg("admin.calendar.filter.all_places", "All places"),
  category: msg("admin.calendar.filter.category", "Category"),
  allCategories: msg("admin.calendar.filter.all_categories", "All categories"),
  more: msg("admin.calendar.more", "{count, plural, one {# more} other {# more}}"),
  fewer: msg("admin.calendar.fewer", "Show fewer"),
  moreOn: msg(
    "admin.calendar.more_on",
    "{count, plural, one {# more session on {day}} other {# more sessions on {day}}}",
  ),
  allDay: msg("admin.calendar.all_day", "No time yet"),
  doors: msg("admin.calendar.doors", "Doors {time}"),
  soldOut: msg("enum.SessionAvailability.soldOut", "Sold out"),
  clash: msg("admin.calendar.clash", "Overlaps {names} at the same place"),
  clashes: msg(
    "admin.calendar.clashes",
    "{count, plural, one {# overlap at the same place} other {# overlaps at the same place}}",
  ),
  clashesHelp: msg(
    "admin.calendar.clashes_help",
    "These sessions share a place at overlapping times. Cancelled and postponed sessions are left out.",
  ),
  clashRow: msg("admin.calendar.clash_row", "{first} and {second}, {place}, {when}"),
  readOnly: msg(
    "admin.calendar.read_only",
    "You can look at the calendar. Moving and adding sessions needs the right to edit content.",
  ),
  dragHelp: msg(
    "admin.calendar.drag_help",
    "Drag a session to move it, or click an empty day or time to add one. A session's own page changes its times from the keyboard.",
  ),
  moved: msg("admin.calendar.moved", "Moved “{name}” to {when}."),
  undo: msg("admin.calendar.undo", "Undo"),
  undone: msg("admin.calendar.undone", "Moved back."),
  moveFailed: msg("admin.calendar.move_failed", "“{name}” was not moved: {reason}"),
  loading: msg("admin.ui.loading", "Loading…"),
  retry: msg("admin.page.retry", "Try again"),
  season: msg("admin.calendar.season", "Season {name}"),
};
