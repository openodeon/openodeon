/**
 * The apps' strings the screen's shell and the shared pieces draw, from the `app` catalog: the
 * same ids the shells read. The renderer never translates: the caller passes a `t` over that
 * catalog in the screen's locale, with the event's overrides.
 *
 * Strings of one block live in that block's own file.
 */
import { msg } from "@openodeon/schema";

export const appMessages = {
  filterAll: msg("app.filter.all", "All"),
  filterNoMatch: msg("app.filter.noMatch", "Nothing matches this filter."),
  // Visitor filters (CONTRACT.md "Visitor filters"), shared with both apps.
  filterType: msg("app.filter.type", "Type"),
  filterDay: msg("app.filter.day", "Day"),
  filterPlace: msg("app.filter.place", "Place"),
  filterResults: msg("app.filter.results", "{count, plural, one {# result} other {# results}}"),
  filterShow: msg("app.filter.show", "{count, plural, one {Show # result} other {Show # results}}"),
  filterSelected: msg(
    "app.filter.selected",
    "{count, plural, one {# selected} other {# selected}}",
  ),
  filterClear: msg("app.filter.clear", "Clear"),
  filterClearAll: msg("app.filter.clearAll", "Clear all"),
  filterEmpty: msg("app.filter.empty", "Nothing matches these filters."),
  filterSearch: msg("app.filter.search", "Search"),
  favoriteAdd: msg("app.favorite.add", "Add to favorites"),
  favoriteRemove: msg("app.favorite.remove", "Remove from favorites"),
  scheduleEmpty: msg("app.schedule.empty", "No sessions yet"),
  // A cancelled session, which stays on the schedule struck through.
  sessionCancelled: msg("app.session.cancelled", "Cancelled"),
  // The other states of a session: postponed, sold out, few tickets left (`EventTime.status`).
  sessionPostponed: msg("app.session.postponed", "Postponed"),
  sessionSoldOut: msg("app.tickets.soldOut", "Sold out"),
  sessionFewLeft: msg("app.session.fewLeft", "Few tickets left"),
  // Under a session's title: who or what else is on, and how many times its activity is.
  sessionWithNames: msg("app.session.withNames", "with {names}"),
  sessionTimes: msg("app.session.times", "{count, plural, one {# time} other {# times}}"),
  screenEmpty: msg("app.screen.empty", "Nothing here right now"),
  screenEmptyHint: msg(
    "app.screen.emptyHint",
    "Check back later: this page changes as the event gets closer.",
  ),
} as const;
