/**
 * Interface strings of the web renderer, in the `site` catalog. The renderer never translates: the
 * caller passes a `t` function (the site uses `createI18n("site", locale, overrides)`), so this
 * package, which also runs in the browser, carries no catalog.
 *
 * Strings of one block live in that block's own file, as `site.block.<name>.*`.
 */
import { msg } from "@openodeon/schema";

export const messages = {
  // The schedule block's lane and row of a session without a place.
  scheduleNoPlace: msg("site.schedule.noPlace", "Place to be announced"),
  // A session without a time, in the schedule block and on a detail page's "On the schedule".
  scheduleTimeTba: msg("site.block.schedule.timeTba", "Time to be announced"),
  // A cancelled session, in the schedule block and on a detail page's "On the schedule".
  sessionCancelled: msg("site.session.cancelled", "Cancelled"),
  // The other states of a session, wherever it is shown.
  sessionPostponed: msg("site.session.postponed", "Postponed"),
  sessionSoldOut: msg("site.session.soldOut", "Sold out"),
  sessionFewLeft: msg("site.session.fewLeft", "Few tickets left"),
  // A session's ticket button, without a label of its own.
  sessionTickets: msg("site.session.tickets", "Tickets"),
  // A session's price of 0.
  sessionFree: msg("site.session.free", "Free"),

  // After a session's title in a row: the names its title leaves out, and how many times its
  // first activity is on in the edition.
  sessionWithNames: msg("site.session.withNames", "with {names}"),
  sessionTimes: msg("site.session.times", "{count, plural, one {# time} other {# times}}"),
  // A session on an activity's page: its minimum age, what it is presented with (its other
  // activities) and who is on with it. "With" also heads an activity's participants who have no
  // role of its type.
  sessionMinimumAge: msg("site.session.minimumAge", "{age}+"),
  sessionPresentedWith: msg("site.session.presentedWith", "Presented with"),
  sessionWith: msg("site.session.with", "With"),

  // The 404 page.
  notFoundTitle: msg("site.error.notFound.title", "Page not found"),
  notFoundBody: msg("site.error.notFound.body", "There is no page at this address."),
  notFoundHome: msg("site.error.notFound.home", "Back to the home page"),

  // Chrome.
  navSkip: msg("site.nav.skip", "Skip to content"),
  navMain: msg("site.nav.main", "Main menu"),
  navMenu: msg("site.nav.menu", "Menu"),
  navFooter: msg("site.nav.footer", "Footer links"),
  attribution: msg("site.attribution", "Built with openodeon"),
  navLanguages: msg("site.nav.languages", "Language"),
  previewNote: msg(
    "site.preview.note",
    "Preview: this is the draft of the site, not what visitors see.",
  ),

  // The language banner. Each locale's text is embedded in the page in that locale.
  languageBannerText: msg("site.language.banner.text", "This page is available in {language}."),
  languageBannerSwitch: msg("site.language.banner.switch", "View in {language}"),
  languageBannerDismiss: msg("site.language.banner.dismiss", "Dismiss"),

  // Detail pages.
  detailSchedule: msg("site.detail.schedule", "On the schedule"),
  detailMembers: msg("site.detail.members", "Members"),
  detailMemberOf: msg("site.detail.memberOf", "Part of {name}"),
  detailLinks: msg("site.detail.links", "Links"),
  detailMap: msg("site.detail.map", "Open in maps"),
  detailFloorPlan: msg("site.detail.floorPlan", "Floor plan"),
  detailInside: msg("site.detail.inside", "Inside {name}"),
  // A participant's activities, when the event names them nothing of its own.
  detailActivities: msg("site.detail.activities", "Activities"),
  // An activity's facts.
  activityLength: msg("site.activity.length", "Length"),
  activityMinutes: msg("site.activity.minutes", "{minutes} min"),
  sessionAge: msg("site.session.age", "Age"),
  linkWebsite: msg("site.link.website", "Website"),
  linkTickets: msg("site.link.tickets", "Tickets"),
  linkSocial: msg("site.link.social", "Social media"),
  linkVideo: msg("site.link.video", "Video"),
  linkMusic: msg("site.link.music", "Music"),
  linkOther: msg("site.link.other", "Link"),

  // Visitor filters of the lineup, the schedule and the activities: the names of the filters that
  // are not a tag kind's, the count of what is kept, a control's picks, the options' panel.
  filterType: msg("site.filter.type", "Type"),
  filterDay: msg("site.filter.day", "Day"),
  filterPlace: msg("site.filter.place", "Place"),
  filterResults: msg("site.filter.results", "{count, plural, one {# result} other {# results}}"),
  filterShow: msg(
    "site.filter.show",
    "{count, plural, one {Show # result} other {Show # results}}",
  ),
  filterSelected: msg(
    "site.filter.selected",
    "{count, plural, one {# selected} other {# selected}}",
  ),
  filterClear: msg("site.filter.clear", "Clear"),
  filterClearAll: msg("site.filter.clearAll", "Clear all"),
  filterEmpty: msg("site.filter.empty", "Nothing matches these filters."),
  filterSearch: msg("site.filter.search", "Search"),

  // The quick view of a participant.
  quickLabel: msg("site.quick.label", "Preview"),
  quickOpen: msg("site.quick.open", "Open the full page"),
  quickClose: msg("site.quick.close", "Close"),

  // The consent banner.
  consentTitle: msg("site.consent.title", "Your privacy"),
  consentTextAnalytics: msg(
    "site.consent.text.analytics",
    "With your agreement, we measure how this site is used, with cookies.",
  ),
  consentTextMarketing: msg(
    "site.consent.text.marketing",
    "With your agreement, we use cookies to measure our advertising and show it to the right people.",
  ),
  consentTextBoth: msg(
    "site.consent.text.both",
    "With your agreement, we use cookies to measure how this site is used and to measure our advertising.",
  ),
  consentAccept: msg("site.consent.accept", "Accept"),
  consentRefuse: msg("site.consent.refuse", "Refuse"),
  consentChoose: msg("site.consent.choose", "Choose"),
  consentSave: msg("site.consent.save", "Save my choice"),
  consentAnalytics: msg("site.consent.analytics", "Audience measurement"),
  consentAnalyticsHint: msg(
    "site.consent.analytics.hint",
    "Counts visits and shows how the site is used.",
  ),
  consentMarketing: msg("site.consent.marketing", "Advertising"),
  consentMarketingHint: msg(
    "site.consent.marketing.hint",
    "Lets advertising platforms measure campaigns and recognize you elsewhere.",
  ),
  consentOpen: msg("site.consent.open", "Privacy choices"),

  // Paged lists.
  pagerPrevious: msg("site.pager.previous", "Previous"),
  pagerNext: msg("site.pager.next", "Next"),
  pagerStatus: msg("site.pager.status", "Page {page} of {pages}"),

  // Blocks: placeholders the editor's preview shows where a page would frame another site.
  framePlaceholder: msg("site.frame.placeholder", "Content from {host}"),
} as const;
