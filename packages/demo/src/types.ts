/**
 * How a demo data set is written down: short, with names (`ref`) instead of ids and festival days
 * (`day: 0`, `start: "21:30"`) instead of instants. `build.ts` turns it into the management API's
 * create bodies for a given first day.
 *
 * All content is made up: no real artist, film, speaker, team or company. A picture can be a
 * photograph, credited, of people who are not the made-up ones it stands for (`Dataset.pictures`).
 */
import type { ThemeFont } from "@openodeon/schema";
import type { Colors } from "./app.ts";
import type { Art } from "./art.ts";

/** A translatable value: `{ en: "...", fr: "..." }`, or a string for the default locale alone. */
export type T = string | Record<string, string>;

export interface DLink {
  kind: "website" | "tickets" | "social" | "video" | "music" | "other";
  url: string;
  label?: string;
}

export type Status = "draft" | "published";

export interface DTag {
  ref: string;
  kind: string;
  name: T;
}

export interface DCategory {
  ref: string;
  name: T;
  color?: string;
}

export interface DPlace {
  ref: string;
  kind: "venue" | "stage" | "room" | "pitch" | "poi";
  parent?: string;
  name: T;
  description?: T;
  /** Latitude and longitude. */
  at?: [number, number];
  tags?: string[];
  /** Of its entry in the edition: a place has no publication state of its own. */
  status?: Status;
}

/**
 * A photograph published on Unsplash under its licence, credited to its photographer: its file
 * at images.unsplash.com and its page at unsplash.com/photos. The package holds it as a file
 * (`src/pictures.ts`).
 */
export interface DPicture {
  photo: string;
  page: string;
  /** The photographer. */
  by: string;
}

/**
 * Footage published on Pexels under its licence: its file at videos.pexels.com and its page at
 * pexels.com/video. The package holds it as a file, without sound and made to loop
 * (`src/pictures.ts`).
 */
/**
 * A font file of the package, with its licence's text beside it: `file` and `licence` are names
 * in `assets/<event slug>/`, `source` where the file came from.
 */
export interface DFontFile {
  name: string;
  file: string;
  licence: string;
  source: string;
}

export interface DVideo {
  file: string;
  page: string;
}

export interface DParticipant {
  ref: string;
  kind: "person" | "group";
  name: T;
  sortName?: string;
  memberOf?: string;
  bio?: T;
  tags?: string[];
  links?: DLink[];
  details?: Record<string, { label: string; value: string }[]>;
  /** Of its lineup entry: a participant has no publication state of its own. */
  status?: Status;
  /** Billing rank on the lineup: 1 for headliners. */
  rank?: number;
  /** False keeps the participant off the lineup (a band member, a player). */
  lineup?: false;
  /** False leaves the participant without an image. */
  image?: false;
}

/**
 * A kind of activity of the event ("Talk", "Show"): what one and several are called, what its
 * sessions are called, its fields (a JSON Schema) and the roles of its participants.
 */
export interface DActivityType {
  ref: string;
  name: T;
  namePlural: T;
  sessionsName?: T;
  jsonSchema?: Record<string, unknown>;
  roles?: { key: string; label: T }[];
}

/**
 * What is on: a talk, a show, a workshop, with everything descriptive about it, once, however
 * many sessions name it. It has its own page on the website.
 */
export interface DActivity {
  ref: string;
  /** Its activity type's ref. */
  type?: string;
  title: T;
  slug?: T;
  description?: T;
  /** Its type's field values. */
  data?: Record<string, unknown>;
  minutes?: number;
  minimumAge?: number;
  /** Participants by ref, each with a role of its type or none. */
  participants?: { ref: string; role?: string }[];
  tags?: string[];
  links?: DLink[];
  /** Of its entry in the edition: an activity has no publication state of its own. */
  status?: Status;
}

/**
 * One occurrence. What is on is its `activities`, its `participants` (billed `headliner`) and
 * `support` acts, or its `label`, at least one of them: a session has no title of its own.
 */
export interface DSession {
  /** Needed only when something refers to the session. */
  ref?: string;
  /** Activities by ref, in the order they are on. */
  activities?: string[];
  /** Participants billed `headliner`, by ref: the session is named after them. */
  participants?: string[];
  /** Participants billed `support`, by ref: an opening act, a guest. */
  support?: string[];
  /** A short text of its own: "Doors open", "Lunch". */
  label?: T;
  /** Festival day, from 0. Absent with `start` absent: neither day nor time is known. */
  day?: number;
  /** Local time `HH:MM`. Hours from 24 are after midnight of the same festival day. */
  start?: string;
  minutes?: number;
  place?: string;
  category?: string;
  /** What applies to this occurrence only. */
  tags?: string[];
  status?: Status;
  /** Published this many days from now: scheduled. */
  publishInDays?: number;
  /** Cancelled: it stays on the schedule, marked as cancelled (`cancelledAt`). */
  cancelled?: boolean;
  /** Postponed: it stays on the schedule, marked as postponed (`postponedAt`). */
  postponed?: boolean;
  /** Local time the doors open, by the rule of `start`. */
  doors?: string;
  /** One price, or the lowest and the highest; `[0]` is free. In the data set's `currency`. */
  price?: [number] | [number, number];
  availability?: "onSale" | "comingSoon" | "fewLeft" | "soldOut";
  /** With `comingSoon`: ticket sales open this many days from now, at 10:00. */
  onSaleInDays?: number;
  minimumAge?: number;
  /** A `tickets` link to the made-up box office, by the session's ref or its activity's. */
  tickets?: boolean;
}

/**
 * A made-up brand of a partner: its logo and its promo are made of it.
 */
export interface DBrand {
  /** The brand's colour: the mark's `currentColor`. */
  color: string;
  /** The mark, as SVG shapes in a square of 100. */
  mark: string;
  /** How the name is set. */
  type: "sans" | "serif" | "caps" | "italic" | "light" | "round";
  /** The name as the logo writes it, and a smaller line under it. Absent: the partner's name. */
  wordmark?: [string] | [string, string];
  /** The background of its promo, a pale colour. Absent: a warm white. */
  tint?: string;
  /** What its promo says under the name. Absent: that it is a partner of the festival. */
  line?: T;
}

export interface DPartner {
  ref: string;
  name: string;
  tier?: string;
  url?: string;
  /** Of its entry in the edition: a partner has no publication state of its own. */
  status?: Status;
}

export interface DFaq {
  question: T;
  answer: T;
  tag?: string;
  status?: Status;
}

export interface DArticle {
  slug: T;
  title: T;
  body: T;
  pinned?: boolean;
  tags?: string[];
  /** Published this many days ago. Negative: scheduled that many days ahead. */
  daysAgo: number;
  status?: Status;
  /** False ties the article to the event rather than the current edition. */
  edition?: false;
}

export interface DPage {
  slug: T;
  title: T;
  /** Markdown: the page's one text block. Without it the page holds its title only. */
  body?: T;
  seoDescription?: T;
  noindex?: boolean;
  status?: Status;
}

export interface DCollection {
  key: string;
  name: T;
  jsonSchema: Record<string, unknown>;
  /**
   * `data` values of the form `@participant:ref`, `@place:ref`, `@session:ref` or `@activity:ref` become the id of
   * that item; `@cover:<text>` the id of the item's photograph (`Dataset.pictures`), with that
   * text as what it shows.
   */
  items: { ref: string; data: Record<string, unknown>; status?: Status }[];
  /**
   * Where the items are shown: a `collection@1` block under this heading, in this variant, on the
   * website's information page and on the app's info screen.
   */
  shown?: { heading: T; variant: "grid" | "list" };
}

/**
 * The opening of the festival's home, on its website and in its app.
 *
 * On the website it has the festival's name, with `line` beside it. The app shows the name of
 * the app above its screens already, so there `line` is the heading, with `text` under it.
 *
 * - `poster`: the picture whole, beside the texts on the website and above them in the app.
 * - `photo`: the picture across the screen, under the texts.
 * - `video`: `photo` under a silent loop, `video`, a file of the package (`pictures.ts`).
 */
export interface DHero {
  style: "poster" | "photo" | "video";
  /** The picture, by its key in `pictures`. Absent: the cover. */
  picture?: string;
  /** For `video`: the footage the loop is cut from. */
  video?: DVideo;
  /** How much the picture is darkened under the texts. Absent: medium. */
  shade?: "light" | "medium" | "strong";
  /**
   * On the website, over a picture: the festival's mark and name, drawn as one logo, in place of
   * the name.
   */
  logo?: boolean;
  /** A line of the festival's own: with the name on the website, the heading in the app. */
  line: T;
  /** A sentence under the app's heading. */
  text?: T;
}

/**
 * Where a part of the home leads: a page the demo makes and the app's screen of the same name
 * (`lineup`, `schedule`, `activities`, `places`, `map`, `info`, `news`), a collection's page
 * (`collection:<key>`; the app's information screen), an item (`article:<slug>`, `place:<ref>`,
 * `activity:<ref>`, `participant:<ref>`), or one of the data set's own pages (`page:<slug>`,
 * which the app has no screen of: no link there).
 */
export type DTarget = string;

/**
 * One part of the festival's home, on its website and in its app (`on` keeps it to one of them).
 * A part the festival has nothing for is left out: news without articles, a promo without one.
 */
export type DHomePart = { on?: "web" | "app" } & (
  | { part: "countdown"; variant?: "blocks" | "inline" }
  /** During the edition: what is on now, and in the app what is next. */
  | { part: "now" }
  /**
   * The tickets: a button to the edition's ticket shop, or with `items` the prices as cards. A
   * festival that sells its own tickets (`extras.tickets`) has its sale here instead.
   */
  | {
      part: "tickets";
      heading?: T;
      text?: T;
      items?: { name: T; description?: T; price?: number; priceNote?: T; highlight?: boolean }[];
    }
  /** A preview of the lineup, with the way to all of it. */
  | { part: "lineup"; variant?: "grid" | "list" | "directory"; limit?: number }
  /** A programme's rows: each section put forward, then the first kinds of event. */
  | { part: "programme" }
  | { part: "activities" }
  /** What is on next, and the way to the schedule. */
  | { part: "whatsOn" }
  | { part: "promo" }
  | { part: "news"; variant?: "grid" | "list" }
  | { part: "map" }
  | { part: "partners"; variant?: "strip" | "tiers" }
  /** The app's rows to its other screens, the edition's shop and the festival's links. */
  | { part: "links" }
  /**
   * A text of the festival's own (markdown), with a picture beside it on the website and under it
   * in the app, on a band of the website (`band`), with a button.
   */
  | {
      part: "text";
      heading?: T;
      body: T;
      variant?: "prose" | "centered";
      picture?: string;
      caption?: T;
      band?: "surface" | "accent";
      button?: { label: T; to: DTarget };
    }
  /** Photographs, by their keys in `pictures`. */
  | {
      part: "gallery";
      heading?: T;
      variant?: "grid" | "carousel";
      pictures: { key: string; caption?: T }[];
    }
  | {
      part: "cards";
      heading?: T;
      variant?: "grid" | "list";
      items: { ref: string; picture?: string; heading: T; body?: T; to?: DTarget; label?: T }[];
    }
  /** Parts side by side on the website, one after the other in the app. */
  | { part: "columns"; band?: "surface" | "accent"; parts: DHomePart[] }
);

/** `[longitude, latitude]`, GeoJSON's order. */
export type LngLat = [number, number];

/** An image's four corners on a map: top left first, clockwise. */
export type Corners = [LngLat, LngLat, LngLat, LngLat];

/**
 * A shape on a map: a point, an area (a ring, closed by the API) or a path. It stands
 * for `place:<ref>` or `<collection key>:<item ref>`, or is scenery with a name of its own.
 */
export interface DMapFeature {
  shape: "point" | "area" | "path";
  points: LngLat[];
  target?: string;
  name?: T;
  icon?: string;
  color?: string;
  opacity?: number;
  /** Metres: an area with a height is raised. */
  height?: number;
  size?: "s" | "m" | "l";
  minZoom?: number;
  status?: Status;
}

export interface DMap {
  ref: string;
  name: T;
  /** The place the map is of; absent: the whole event. */
  venue?: string;
  bounds: { west: number; south: number; east: number; north: number };
  center: { latitude: number; longitude: number };
  zoom: number;
  bearing?: number;
  pitch?: number;
  basemap?: "streets" | "none";
  /**
   * The plan drawn under the shapes, at these corners (`src/plans.ts`). It is also the floor plan
   * of the map's venue (of the event's only venue for a map without one).
   */
  plan?: { corners: Corners; draw: (map: DMap) => Art };
  features: DMapFeature[];
  status?: Status;
}

export interface Dataset {
  key: string;
  event: {
    /** The event's own name, the same every year. */
    name: T;
    slug: string;
    /** The country it is in, as an ISO 3166 code, and its city as the website writes it. */
    country: string;
    city: string;
    defaultLocale: string;
    enabledLocales: string[];
    /** What the event calls its activities ("Show", "Shows"), both or neither. */
    activityName?: T;
    activityNamePlural?: T;
    /** The addresses of the festival's own website and social networks, on the app's home. */
    links?: string[];
  };
  /** How the event looks, on its website and in its app. */
  look: {
    /** The theme's palette; a text colour that does not read on its background is moved. */
    colors: Colors;
    /** The theme's corner radius. Absent: the default app's. */
    radius?: "none" | "small" | "medium" | "large";
    /**
     * The festival's mark, as SVG shapes in a square of 100 in two colours: the event's logo, its
     * app's icon and its app's launch image are made of it.
     */
    mark: (ink: string, paper: string) => string;
    /** The fonts of the website and of the app, of the theme's families. Absent: the design's own on the website, the system font in the app. */
    fonts?: { display?: ThemeFont; body?: ThemeFont };
    /**
     * A font file of the festival's own for a role, over the family of `fonts`: a file of the
     * package (`assets/<event slug>/`), uploaded to the library and named by the themes of the
     * website and of the app.
     */
    fontFiles?: { display?: DFontFile; body?: DFontFile };
    /** How the name is set in the website's logo, beside the mark. Absent: `wide`. */
    logo?: "wide" | "condensed" | "serif";
    /** The website's header across the full width. */
    wideHeader?: boolean;
    /** The app's spacing and the design of its system font. Absent: the default app's. */
    density?: "compact" | "regular" | "comfortable";
    fontDesign?: "default" | "rounded" | "serif" | "monospaced";
  };
  /** The opening of the home and its parts, in order, on the website and in the app. */
  hero: DHero;
  home: DHomePart[];
  /**
   * Pages the website's menu puts under one entry, by the demo's names for them (`DTarget`): a
   * sub-menu under `label`, where the first of them was.
   */
  menuGroups?: { label: T; pages: string[] }[];
  /** A text under the website's footer links (markdown). */
  footer?: T;
  /**
   * The app's tab bar: icons by tab (`lineup`, `schedule`, `map`), and `places` puts a screen of
   * the stages or venues in the map's tab, the map going to More.
   */
  tabs?: { icons?: Record<string, string>; places?: boolean };
  /**
   * The tag kind the lineup filters by and what that filter is called, and the tags (by ref, of
   * that kind) the app's home previews the lineup by. Absent: the kind `genre`.
   */
  lineup?: { tagKind: string; label?: T; preview?: string[] };
  /** The tag kind the timetable filters by. Absent: the lineup's. */
  schedule?: { tagKind: string; label?: T };
  /** The tag kinds the lists of activities filter by, each with what the filter is called. */
  activityFilters?: { kind: string; label: T }[];
  /**
   * A programme that is its activities and has no lineup, as a film festival's films: the
   * activities' page is in the lineup's place under the event's word for them
   * (`activityNamePlural`), the home has a row of each of `rows` (tags by ref: sections) and of
   * each of `eventTypes` (activity types by ref: what is on besides the main programme), which
   * also have a page and a screen of their own. Its participants are on no lineup.
   */
  programme?: {
    scheduleTagKind?: string;
    scheduleTagLabel?: T;
    rows: string[];
    eventTypes: string[];
  };
  /** The current edition. Its name is the year of its first day (`build.ts`). */
  edition: {
    /** IANA time zone of the edition (and of last year's): sessions' local times are in it. */
    timeZone: string;
    days: number;
    dayStartsAt?: string;
    /** Its ticket shop, its cashless top-up, its shop and its playlist, by address. */
    tickets?: string;
    cashless?: string;
    shop?: string;
    playlist?: string;
  };
  /**
   * Last year's edition, a year before the current one, named after its year: who was on its lineup. It has
   * the same published places and partners as the current one: the same items, with an entry in
   * each edition.
   */
  pastEdition?: { lineup: string[] };
  /** ISO 4217 code of the sessions' prices. */
  currency?: string;
  /**
   * What the demo adds to the event: native ticket sales, as passes or per screening
   * (`tickets.ts`), and the volunteer sign-up form with its submissions (`submissions.ts`).
   */
  extras?: { tickets?: "passes" | "screenings"; volunteers?: boolean };
  /**
   * The photographs, by what they are of: `participant:<ref>` (every participant but one with
   * `image: false`), `article:<slug>` (its slug in the default language), `<collection key>:<item
   * ref>` (its `@cover:` value) and `cover`, the event's, which all have one; `activity:<ref>`
   * and `place:<ref>`, which have an image when they have one here.
   */
  pictures: Record<string, DPicture>;
  /** The partners' brands, by partner ref: every partner has one. */
  brands: Record<string, DBrand>;
  tags: DTag[];
  categories: DCategory[];
  places: DPlace[];
  participants: DParticipant[];
  activityTypes: DActivityType[];
  activities: DActivity[];
  sessions: DSession[];
  partners: DPartner[];
  faqs: DFaq[];
  articles: DArticle[];
  pages: DPage[];
  collections: DCollection[];
  /** The edition's maps, the first one by position being the edition's map. */
  maps?: DMap[];
}
