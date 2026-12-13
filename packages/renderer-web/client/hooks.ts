/**
 * Every selector, attribute, class, storage key and event name the runtime uses, in one place.
 * This is the renderer's DOM contract: the table in the package README has a row for each hook,
 * and `client/README.md` says what the runtime does with it.
 */

/** Marks an element the runtime added. The preview morph never removes it. */
export const RUNTIME_ATTR = "data-odeon-runtime";

/** Fired on the document after the DOM changed under the runtime (the preview morph). */
export const ENHANCE_EVENT = "odeon:enhance";

// The shell.
export const JS_CLASS = "js";
export const NAV_OPEN_CLASS = "nav-open";
export const OPEN_CLASS = "is-open";
export const HEADER_HEIGHT = "--header-h";
export const LOCALE_ATTR = "data-odeon-locale";
export const HEADER = '[data-odeon-region="header"]';
export const MENU_BUTTON = "button[data-odeon-menu]";
export const SUBMENU_BUTTON = "button[data-odeon-submenu]";
/** Set by the runtime on what it made inert while the menu is open. */
export const INERT_ATTR = "data-odeon-inert";

/** The logo of the site a web link leads to. */
export const LINK_LOGO = "img.link-logo";

export const LANGUAGES = "details[data-odeon-languages]";
export const LANGUAGE_LINK = "a[data-odeon-locale]";
export const ALTERNATES = "script#odeon-alternates";
export const LANGUAGE_BANNER = "[data-odeon-language-banner]";
export const LANGUAGE_TEXT = "[data-odeon-language-text]";
export const LANGUAGE_BANNER_LINK = "a[data-odeon-language-link]";
export const LANGUAGE_DISMISS = "button[data-odeon-language-dismiss]";

export const TIME_END_ATTR = "data-odeon-time-end";

export const BACK = "a[data-odeon-back]";
export const BACK_LABEL = "[data-odeon-back-label]";

// The countdown block.
export const COUNTDOWN_ATTR = "data-odeon-countdown";
export const COUNTDOWN = `[${COUNTDOWN_ATTR}]`;
export const COUNTDOWN_CLOCK = "[data-odeon-countdown-clock]";
export const COUNTDOWN_UNIT_ATTR = "data-odeon-countdown-unit";
export const COUNTDOWN_VALUE = "[data-odeon-countdown-value]";
export const COUNTDOWN_LABEL = "[data-odeon-countdown-label]";
/** On a value: the digits it has at least (`2` writes `06`). */
export const COUNTDOWN_PAD_ATTR = "data-odeon-countdown-pad";
/** On a unit: `hide` leaves the unit out while it is at zero. */
export const COUNTDOWN_ZERO_ATTR = "data-odeon-countdown-zero";

// The image block's carousel.
export const CAROUSEL = "[data-odeon-carousel]";
export const CAROUSEL_TRACK = "[data-odeon-carousel-track]";
export const CAROUSEL_PREVIOUS = "button[data-odeon-carousel-previous]";
export const CAROUSEL_NEXT = "button[data-odeon-carousel-next]";

// The image block's pictures, full screen.
export const PICTURE_LINK = "a[data-odeon-picture]";
export const VIEWER = "dialog[data-odeon-viewer]";
export const VIEWER_TRACK = "[data-odeon-viewer-track]";
/** On the position line: its text, with `{index}` and `{count}`. */
export const VIEWER_POSITION_ATTR = "data-odeon-viewer-position";
export const VIEWER_PREVIOUS = "button[data-odeon-viewer-previous]";
export const VIEWER_NEXT = "button[data-odeon-viewer-next]";

// The form block.
export const FORM_ATTR = "data-odeon-form";
export const FORM = `form[${FORM_ATTR}]`;
export const FORM_CHALLENGE_ATTR = "data-odeon-form-challenge";
export const FORM_ERROR = "[data-odeon-form-error]";
/** On the summary that lists fields: the sentence it says once the runtime dropped every line. */
export const FORM_ERROR_TEXT_ATTR = "data-odeon-form-error-text";
/**
 * On a form whose answers the visitor changed, or got back after a post that failed. An app's
 * sheet asks before it closes over `document.querySelector("[data-odeon-form-dirty]") !== null`.
 */
export const FORM_DIRTY_ATTR = "data-odeon-form-dirty";
export const FORM_SENT_ATTR = "data-odeon-form-sent";
export const FORM_SENT = `[${FORM_SENT_ATTR}]`;
export const FORM_CLOSED_ATTR = "data-odeon-form-closed";
export const FORM_CLOSED = `[${FORM_CLOSED_ATTR}]`;
export const FORM_BUSY_TEXT_ATTR = "data-odeon-busy-text";
export const FORM_POW_FIELD = "_pow";
/** On the form: the message of each error code, as JSON. A form that has it is checked here. */
export const FORM_MESSAGES_ATTR = "data-odeon-form-messages";
/** On an element's wrapper: its key, its type and what the rules read of it. */
export const FORM_FIELD_ATTR = "data-odeon-field";
export const FORM_FIELD = `[${FORM_FIELD_ATTR}]`;
export const FORM_FIELD_TYPE_ATTR = "data-odeon-field-type";
export const FORM_REQUIRED_ATTR = "data-odeon-required";
export const FORM_MIN_ATTR = "data-odeon-min";
export const FORM_MAX_ATTR = "data-odeon-max";
export const FORM_RANGE_TEXT_ATTR = "data-odeon-range-text";
export const FORM_SHOW_IF_ATTR = "data-odeon-show-if";
export const FORM_SHOW_IN_ATTR = "data-odeon-show-in";
/** A step of the form. Its value is `open` on the one a preview opens first. */
export const FORM_STEP_ATTR = "data-odeon-form-step";
export const FORM_STEP = `[${FORM_STEP_ATTR}]`;
/** Set by the runtime on a form it shows one step at a time. */
export const FORM_STEPPED_ATTR = "data-odeon-form-stepped";
export const FORM_PROGRESS = "[data-odeon-form-progress]";
/** On the progress line: its text, with `{step}` and `{total}`. */
export const FORM_PROGRESS_TEXT_ATTR = "data-odeon-form-progress-text";
export const FORM_PROGRESS_BAR = "[data-odeon-form-progress-bar]";
/** Set by the runtime on each segment it adds to the bar: `done`, `current` or `todo`. */
export const FORM_PROGRESS_STEP_ATTR = "data-odeon-form-progress-step";
export const FORM_BACK = "button[data-odeon-form-back]";
export const FORM_CONTINUE = "button[data-odeon-form-continue]";
/** The class of a field's error message, which the runtime adds as the server writes it. */
export const FORM_FIELD_ERROR_CLASS = "form-field-error";
/** Under a form's parked values: the step the visitor was on. No field's name starts with `_`. */
export const FORM_STEP_KEY = "_step";

// Visitor filters of the lineup, the schedule and the activities.
export const FILTERED = "[data-odeon-filtered]";
/** A block's search box, filters and status line. */
export const FILTERS = "[data-odeon-filters]";
/** On a block's filters whose options are never dimmed (a timetable's: a pick holds across days). */
export const FILTER_UNDIMMED = "[data-odeon-filter-undimmed]";
/** On a filter (its chips or its `<details>`): its parameter. */
export const FILTER_ATTR = "data-odeon-filter";
export const FILTER_VALUE_ATTR = "data-odeon-filter-value";
export const FILTER_OPTION = `[${FILTER_ATTR}] a[${FILTER_VALUE_ATTR}]`;
/** A filter of the bar: a `<details>` whose `<summary>` is its control. */
export const FILTER_MENU = `details[${FILTER_ATTR}]`;
export const FILTER_NAME_ON_MENU_ATTR = "data-odeon-filter-name";
/** Set by the runtime on a menu whose panel would leave the screen: it opens to the other side. */
export const FILTER_END_ATTR = "data-odeon-filter-end";
export const FILTER_LABEL = "[data-odeon-filter-label]";
export const FILTER_BADGE = "[data-odeon-filter-badge]";
export const FILTER_OPTION_TEXT = "[data-odeon-filter-text]";
export const FILTER_COUNT = "[data-odeon-filter-count]";
export const FILTER_CLEAR = "a[data-odeon-filter-clear]";
export const FILTER_CLEAR_ALL = "a[data-odeon-filter-clear-all]";
export const FILTER_FIND = "[data-odeon-filter-find]";
export const FILTER_FOOT = "[data-odeon-filter-foot]";
export const FILTER_SHOW = "button[data-odeon-filter-show]";
export const FILTER_STATUS = "[data-odeon-filter-status]";
export const FILTER_RESULTS = "[data-odeon-filter-results]";
/** Where the open panel is a bottom sheet (the stylesheet's breakpoint). */
export const FILTER_SHEET_MEDIA = "(max-width: 40rem)";
/** A parameter the server renders by (the timetable's day): its filter options are followed. */
export const SERVER_PARAM_ATTR = "data-odeon-param";
export const FILTER_SEARCH = "[data-odeon-filter-search]";
export const FILTER_ITEM = "[data-odeon-item]";
export const FILTER_TAGS_ATTR = "data-odeon-tags";
export const FILTER_DAYS_ATTR = "data-odeon-days";
export const FILTER_TYPES_ATTR = "data-odeon-types";
export const FILTER_PLACES_ATTR = "data-odeon-places";
export const FILTER_NAME_ATTR = "data-odeon-name";
export const FILTER_GROUP = "[data-odeon-filter-group]";
export const FILTER_EMPTY = "[data-odeon-filter-empty]";
/** A promo through a filtered list: only the first stays while a pick leaves an item out. */
export const PROMO = "[data-odeon-promo]";

// The quick view of a detail page.
export const QUICK_LINK = "a[data-odeon-quick]";
export const QUICK_DIALOG = "dialog[data-odeon-quick-dialog]";
export const QUICK_BODY = "[data-odeon-quick-body]";
export const QUICK_OPEN = "a[data-odeon-quick-open]";
export const DETAIL = "[data-odeon-detail]";

// What is on now in a schedule.
export const SESSION = "[data-session-id]";
export const NOW_ATTR = "data-odeon-now";
// A cancelled session, never on now.
export const CANCELLED_ATTR = "data-cancelled";
export const AXIS_ATTR = "data-odeon-axis";
export const AXIS_MINUTES_ATTR = "data-odeon-axis-minutes";
export const NOW_LINE_CLASS = "schedule-now";

// The tickets block's shop.
export const SHOP_ATTR = "data-odeon-shop";
export const SHOP_FRAME = `[${SHOP_ATTR}] iframe`;

// The hero's video.
export const VIDEO = "video[data-odeon-video]";
export const VIDEO_TOGGLE = "button[data-odeon-video-toggle]";
/** Set by the runtime on the hero while its video plays. */
export const PLAYING_ATTR = "data-odeon-playing";

// The map: the runtime imports `map.{hash}.js` when a frame comes near the viewport.
export const MAP = "[data-odeon-map]";
export const MAP_MODULE_ATTR = "data-odeon-map-module";
export const MAP_CONFIG = "script[data-odeon-map-config]";
export const MAP_FEATURE_ATTR = "data-odeon-map-feature";
export const MAP_SHOW = "button[data-odeon-map-show]";
/** Set by the map module on the list row of the selected feature. */
export const MAP_SELECTED_ATTR = "data-odeon-map-selected";

// Trackers and consent: read by `trackers.{hash}.js`, not by the runtime.
export const TRACKERS = "script#odeon-trackers";
export const CONSENT = "[data-odeon-consent]";
export const CONSENT_CHOICES = "[data-odeon-consent-choices]";
export const CONSENT_CATEGORY_ATTR = "data-odeon-consent-category";
export const CONSENT_ACTION_ATTR = "data-odeon-consent-action";
export const CONSENT_OPEN = "button[data-odeon-consent-open]";

// Insights: read by `insights.{hash}.js`, not by the runtime.
export const INSIGHTS = "script#odeon-insights";
/** On the element that holds a partner's logo or links: the partner's id. */
export const PARTNER_ATTR = "data-odeon-partner";
/** On a promo: its id, and the slot it shows in. */
export const PROMO_ATTR = "data-odeon-promo";
export const PROMO_SLOT_ATTR = "data-odeon-promo-slot";
/** Where the module posts its hits: the site's own origin. */
export const HIT_PATH = "/_/hit";

// Storage keys.
export const LANGUAGE_KEY = "odeon.language";
export const PAGE_KEY = "odeon.page";
export const FORM_KEY_PREFIX = "odeon.form.";
export const CONSENT_KEY = "odeon.consent";

/**
 * State the runtime changes on rendered elements. The preview morph carries it from the live
 * element to its replacement, so an edit does not close the menu. What `enhance` writes again on
 * every run (the banner, the countdown, the carousel's buttons) is
 * not here.
 */
export const RUNTIME_STATE = {
  root: { classes: [JS_CLASS, NAV_OPEN_CLASS], properties: [HEADER_HEIGHT] },
  attributes: [
    "aria-expanded",
    "open",
    "inert",
    INERT_ATTR,
    PLAYING_ATTR,
    MAP_SELECTED_ATTR,
    FILTER_END_ATTR,
  ],
  classes: [OPEN_CLASS],
};

// The quantity steppers of the `tickets` block's `sale` style (`stepper.ts`).
export const STEPPER = "input[data-odeon-stepper]";
export const STEP_ATTR = "data-odeon-step";
export const STEP_BUTTON = `button[${STEP_ATTR}]`;
export const STEPPER_STATUS = "[data-odeon-stepper-status]";
/** The `sale` style's form, naming its event: its quantities follow the stored basket. */
export const SALE_ATTR = "data-odeon-sale";
export const SALE = `form[${SALE_ATTR}]`;

// The link to the checkout while the buyer has a basket or a held order (`basket-link.ts`).
export const BASKET = "[data-odeon-basket]";
export const BASKET_ATTR = "data-odeon-basket";
export const BASKET_LINK = "a.basket-link";
export const BASKET_HELD_ATTR = "data-odeon-basket-held";
