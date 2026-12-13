/**
 * A festival's app: the default app document (`publishApp` in `seed.ts`) with a home built from
 * what the festival has, the programme as a timetable, the lineup with the ways through it, and
 * the festival's colours as its theme. `website.ts` makes its website the same way.
 *
 * The home is the festival's own (`home.ts`): its opening, a line of the festival's under a
 * poster or over a photo across the screen, with a loop over it, then the data set's parts in order. The countdown before the edition, what is on now and
 * next during it; the button (`button`: tickets, cashless or the edition's own link) or the
 * ticket prices as cards; a lineup preview of the first tag the festival puts forward
 * (`previewTags`), else of the lineup's first, with the whole lineup and the edition's playlist
 * under it; the activities, ten of them as cards with "See all" and, for a long programme, a row
 * per type; a promo; the latest news; the map; the information, the news and the edition's shop;
 * the festival's links; the partners; and texts, photographs and cards of its own. The
 * activities have a screen in More, first, and for a long programme one per type. A programme
 * without a lineup (a film festival's films) has its activities in the lineup's tab, a row of each
 * section put forward and of the first two kinds of event on the home, and its other events first
 * in More. The tab bar's icons, a screen of the places in the map's tab, the spacing and the
 * font's design are the data set's as well.
 */
import {
  contrastRatio,
  MIN_TEXT_CONTRAST,
  themeContrastIssues,
  type ThemeColorKey,
  type ThemeFont,
} from "@openodeon/schema";
import type { AppDoc, Doc } from "./build.ts";
import {
  cardsBlock,
  galleryBlock,
  textBlocks,
  ticketsBlock,
  type Hero,
  type HomePart,
  type LinkTo,
} from "./home.ts";
import type { Programme, TagFilter } from "./website.ts";

type Translated = Record<string, string>;
export type Colors = Partial<Record<ThemeColorKey, string>>;

export interface AppInput {
  /** The main edition's dates and city, as one line (`editionDates`). */
  dates: Translated;
  /** The text in the event's languages, from Spanish and English (and French). */
  words: (es: string, en: string, fr?: string) => Translated;
  /** The home's opening and its parts, in order (`home.ts`). */
  hero: Hero;
  home: HomePart[];
  /** The id of an item a part of the home leads to: an `article`, a `place`, an `activity`. */
  entityId: (kind: string, ref: string) => string;
  /** ISO 4217 code of the ticket prices the home shows. */
  currency?: string | undefined;
  /** The theme's spacing and the design of its system font. Absent: the default app's. */
  density?: "compact" | "regular" | "comfortable" | undefined;
  fontDesign?: "default" | "rounded" | "serif" | "monospaced" | undefined;
  /** The theme's families and font files, the website's. Absent: the system font. */
  fonts?:
    | { display?: ThemeFont; body?: ThemeFont; displayFileId?: string; bodyFileId?: string }
    | undefined;
  /**
   * The tab bar: icons by tab, and `places` puts a screen of the stages or venues (`placeKind`)
   * in the map's tab, the map going to More.
   */
  tabs?: { icons?: Record<string, string>; places?: boolean } | undefined;
  placeKind: "venue" | "stage";
  /** The app's icon. */
  iconId?: string | undefined;
  /** The app's launch image and the colour behind it. */
  splashId?: string | undefined;
  splashColor?: string | undefined;
  /** The theme's corner radius. Absent: the default app's. */
  radius?: "none" | "small" | "medium" | "large" | undefined;
  /** The edition's links: its ticket shop, its cashless top-up, a link of its own, its shop. */
  links: {
    tickets?: string | undefined;
    cashless?: string | undefined;
    custom?: string | undefined;
    shop?: string | undefined;
  };
  /**
   * The home's button: `automatic` is the tickets before the edition and the cashless during it;
   * the others are always there, while `links` has their address. `label` is its text: the
   * tickets' heading, the cashless link's in place of "Top up your cashless", and the custom
   * link's, which has no button without one. Absent: no button.
   */
  button?:
    | { show: "automatic" | "tickets" | "cashless" | "custom"; label?: Translated | undefined }
    | undefined;
  /** The edition's playlist, a link under the lineup preview. */
  playlistUrl?: string | undefined;
  /** The addresses of the festival's links (its website and social networks), in order. */
  festivalLinks: string[];
  /** The tags the home previews the lineup by, in order: the first one is the preview's. */
  previewTags: { tagId: string; name: Translated }[];
  /** Whether a published promo is in the app's `block` slot. */
  blockPromo: boolean;
  /** The festival's colours, the theme's palette. */
  colors: Colors;
  /** The tag kind the lineup filters by. */
  lineupTagKind: string;
  /** The tag kind the timetable filters by: who it is for, else the lineup's. */
  scheduleTagKind: string;
  /** What the lineup's and the timetable's tag filters are called. */
  lineupTagLabel?: Translated | undefined;
  scheduleTagLabel?: Translated | undefined;
  /**
   * The main edition's published activities: how many, their types in the types' order with how
   * many each, and the tag kinds they are filtered by. Absent when it has none.
   */
  activities?: {
    count: number;
    types: { id: string; name: Translated; count: number }[];
    tagFilters: TagFilter[];
  };
  /**
   * A programme of activities without a lineup (`website.ts`): its activities in the lineup's tab,
   * a row of each section and kind of event on the home, and a screen of its other events.
   */
  programme?: Programme | undefined;
}

/** Past this many activities, the whole list is rows rather than cards, and each type has a screen. */
const MANY_ACTIVITIES = 40;

/**
 * The activities' screens: the whole list, from More and from the home's "See all", and for a long
 * programme with types one screen per type, which the home's rows lead to. Rows for a long list,
 * cards with their pictures for a short one; the search, the types, the days and the places to
 * find one's way, and who it is for.
 */
function activityScreens(
  a: NonNullable<AppInput["activities"]>,
  title: Translated,
): { screens: { id: string; title: Translated; blocks: Doc[] }[]; byType: boolean } {
  const many = a.count > MANY_ACTIVITIES;
  const list = (id: string, filter?: { activityTypeId: string }): Doc => ({
    id,
    type: "activities@1",
    variant: many ? "list" : "grid",
    props: {
      query: { source: "activities", sort: "position", ...(filter ? { filter } : {}) },
      ...(a.tagFilters.length ? { filterByTagKinds: a.tagFilters } : {}),
      ...(filter ? {} : { filterByType: true }),
      filterByDay: true,
      filterByPlace: true,
      search: true,
    },
  });
  const byType = many && a.types.length > 1;
  return {
    screens: [
      { id: "activities", title, blocks: [list("activities")] },
      ...(byType
        ? a.types.map((t, i) => ({
            id: `activities-${i + 1}`,
            title: t.name,
            blocks: [list(`activities-${i + 1}`, { activityTypeId: t.id })],
          }))
        : []),
    ],
    byType,
  };
}

/**
 * A programme's screens: its whole list under the event's word for it ("Films"), filtered by its
 * tag kinds, type, day and place and searched, and the events besides it, a list of each kind.
 */
function programmeScreens(
  p: Programme,
  a: AppInput["activities"],
  eventsTitle: Translated,
): { screens: { id: string; title: Translated; blocks: Doc[] }[]; byType: boolean } {
  return {
    screens: [
      {
        id: "activities",
        title: p.name,
        blocks: [
          {
            id: "activities",
            type: "activities@1",
            variant: (a?.count ?? 0) > MANY_ACTIVITIES ? "list" : "grid",
            props: {
              query: { source: "activities", sort: "position" },
              ...(p.tagFilters.length ? { filterByTagKinds: p.tagFilters } : {}),
              filterByType: true,
              filterByDay: true,
              filterByPlace: true,
              search: true,
            },
          },
        ],
      },
      ...(p.eventTypes.length
        ? [
            {
              id: "events",
              title: eventsTitle,
              blocks: p.eventTypes.map((t, i) => ({
                id: `events-${i + 1}`,
                type: "activities@1",
                variant: "list",
                props: {
                  heading: t.name,
                  query: {
                    source: "activities",
                    sort: "position",
                    filter: { activityTypeId: t.id },
                  },
                },
              })),
            },
          ]
        : []),
    ],
    byType: false,
  };
}

/** `c` moved towards `to` by `t` (0 to 1), channel by channel. */
function mix(c: string, to: string, t: number): string {
  const a = Number.parseInt(c.slice(1), 16);
  const b = Number.parseInt(to.slice(1), 16);
  const ch = (s: number) =>
    Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t)
      .toString(16)
      .padStart(2, "0");
  return `#${ch(16)}${ch(8)}${ch(0)}`;
}

/** `text` darkened or lightened, away from `on`, until the pair reaches `MIN_TEXT_CONTRAST`. */
export function readable(text: string, on: string): string {
  const to = contrastRatio("#000000", on) > contrastRatio("#ffffff", on) ? "#000000" : "#ffffff";
  for (let t = 0.05; t <= 1; t += 0.05) {
    const c = mix(text, to, t);
    if (contrastRatio(c, on) >= MIN_TEXT_CONTRAST) return c;
  }
  return to;
}

/**
 * The palette with every text pair under 4.5:1 made to read: the text colour is moved towards
 * black or white until the pair does, and `note` says so.
 */
export function legible(colors: Colors, note: (s: string) => void): Colors {
  const out = { ...colors };
  // Each pair once, in the order the product checks them; a text colour moved is checked again
  // with the pairs after it.
  for (let pass = 0; pass < 3; pass++) {
    const issues = themeContrastIssues(out);
    if (!issues.length) break;
    for (const { text, on, ratio } of issues) {
      const before = out[text]!;
      out[text] = readable(before, out[on]!);
      note(
        `app theme: ${text} ${before} on ${on} ${out[on]} is ${ratio.toFixed(2)}:1, under 4.5:1: ${text} is ${out[text]}`,
      );
    }
  }
  return out;
}

/**
 * The home's opening: the edition's dates and city, the festival's own line as the heading (its
 * name is the app's) and a sentence, under a poster shown whole or over a photo across the
 * screen, with a silent loop over it.
 */
function heroBlock(o: Pick<AppInput, "dates" | "hero">): Doc {
  const { hero } = o;
  const over = hero.style !== "poster";
  return {
    id: "home-hero",
    type: "hero@1",
    variant: hero.style === "video" && hero.videoId ? "video" : over ? "image" : "poster",
    props: {
      eyebrow: o.dates,
      heading: hero.line,
      ...(hero.text ? { text: hero.text } : {}),
      imageId: hero.imageId,
      ...(over && hero.videoId ? { videoId: hero.videoId } : {}),
      ...(over ? { shade: hero.shade ?? "medium" } : {}),
    },
  };
}

/** The change to the default app document, and what goes beside it. */
export function festivalApp(o: AppInput): (doc: AppDoc) => AppDoc {
  const { words } = o;
  const { tickets, cashless, custom, shop } = o.links;
  const barText = o.button?.label;
  const playlist = o.playlistUrl;
  const url = (u: string, label?: Translated) => ({
    kind: "url",
    url: u,
    ...(label ? { label } : {}),
  });
  const cashlessLabel = words(
    "Recarga tu cashless",
    "Top up your cashless",
    "Recharger ton cashless",
  );

  // The button: `automatic` is the tickets before the edition and the cashless during it; the
  // others are always there, while their link is.
  const cta = (moments: string[] | undefined, kind: "tickets" | "cashless" | "custom"): Doc[] => {
    const at = moments ? { moments } : {};
    if (kind === "tickets" && tickets)
      return [
        {
          id: "home-tickets",
          type: "tickets@1",
          variant: "button",
          props: {
            ...(barText ? { heading: barText } : {}),
            items: [],
            link: url(tickets),
          },
          ...at,
        },
      ];
    if (kind === "cashless" && cashless)
      return [
        {
          id: "home-cashless",
          type: "button@1",
          props: { link: url(cashless, barText ?? cashlessLabel) },
          ...at,
        },
      ];
    if (kind === "custom" && custom && barText)
      return [
        {
          id: "home-custom",
          type: "button@1",
          props: { link: url(custom, barText) },
          ...at,
        },
      ];
    return [];
  };
  const show = o.button?.show;
  const ctas =
    show === "automatic"
      ? [...cta(["before"], "tickets"), ...cta(["during"], "cashless")]
      : show
        ? cta(undefined, show)
        : [];

  return (doc: AppDoc): AppDoc => {
    const screen = (id: string) => doc.screens.find((s) => s.id === id);
    const block = (screenId: string, id: string) =>
      screen(screenId)?.blocks?.find((b) => b.id === id);
    const title = (id: string) => screen(id)?.title;
    const blocks = (list: (Doc | undefined | false | "")[]) => list.filter((b): b is Doc => !!b);
    const countdown = block("home", "home-countdown");
    const upNext = block("home", "home-up-next");
    const news = block("home", "home-news");
    const partners = block("info", "partners");
    const actsTitle = words("Actividades", "Activities", "Activités");
    const pg = o.programme;
    const acts = pg
      ? programmeScreens(pg, o.activities, words("Eventos", "Events", "Événements"))
      : o.activities
        ? activityScreens(o.activities, actsTitle)
        : undefined;
    const preview = o.previewTags[0] ?? {
      tagId: undefined,
      name: title("lineup"),
    };
    const placesTab = !!o.tabs?.places;
    // Where a part of the home leads (`DTarget`): a screen, an item, nothing for a page of the
    // website alone.
    const to: LinkTo = (target, label) => {
      const [kind, ref] = target.split(":") as [string, string | undefined];
      const at = (screenId: string) => ({ kind: "screen", screenId, ...(label ? { label } : {}) });
      if (ref === undefined) {
        if (kind === "places") return at(placesTab ? "places" : "map");
        if (kind === "lineup" && pg) return at("activities");
        return kind === "activities" && !acts ? undefined : at(kind);
      }
      if (kind === "collection") return at("info");
      if (kind === "page") return undefined;
      return {
        kind: "entity",
        entity: kind,
        id: o.entityId(kind, ref),
        ...(label ? { label } : {}),
      };
    };
    const programmeRows: Doc[] = pg
      ? [
          ...pg.rows.map((r, i) => ({
            id: `home-row-${i + 1}`,
            type: "activities@1",
            variant: "grid",
            props: {
              heading: r.name,
              query: {
                source: "activities",
                sort: "position",
                filter: { tagId: r.tagId },
                limit: 10,
              },
              link: { kind: "screen", screenId: "activities" },
            },
          })),
          ...pg.eventTypes.slice(0, 2).map((t, i) => ({
            id: `home-events-${i + 1}`,
            type: "activities@1",
            variant: "grid",
            props: {
              heading: t.name,
              query: {
                source: "activities",
                sort: "position",
                filter: { activityTypeId: t.id },
                limit: 10,
              },
              link: { kind: "screen", screenId: "events" },
            },
          })),
        ]
      : [];
    /** The blocks of a part of the home; `id` is unique on the screen. */
    const blocksOf = (x: HomePart, id: string): (Doc | undefined | false | "")[] => {
      if (x.on === "web") return [];
      switch (x.part) {
        case "countdown":
          return [countdown && { ...countdown, ...(x.variant ? { variant: x.variant } : {}) }];
        case "now":
          return [
            {
              id: "home-now",
              type: "schedule@1",
              props: {
                heading: words("Ahora", "On now", "En ce moment"),
                query: { source: "sessions", filter: { when: "now" }, sort: "start" },
              },
              moments: ["during"],
            },
            upNext && {
              ...upNext,
              props: {
                ...(upNext.props as object),
                query: {
                  source: "sessions",
                  filter: { when: "next" },
                  sort: "start",
                  limit: 5,
                },
              },
            },
          ];
        case "tickets":
          // The prices as cards before the edition, the cashless button during it; else the
          // button the festival chose.
          if (x.items?.length) {
            const prices = ticketsBlock(x, id, tickets, o.currency);
            return [prices && { ...prices, moments: ["before"] }, ...cta(["during"], "cashless")];
          }
          return ctas;
        case "lineup":
          return pg
            ? []
            : [
                {
                  id: "home-lineup",
                  type: "lineup@1",
                  variant: x.variant ?? "grid",
                  props: {
                    ...(preview.name ? { heading: preview.name } : {}),
                    query: {
                      source: "participants",
                      sort: "position",
                      ...(preview.tagId ? { filter: { tagId: preview.tagId } } : {}),
                      // A phone's cards are a screen wide or half of one: six of them at most.
                      limit: x.variant === "list" ? (x.limit ?? 6) : Math.min(x.limit ?? 6, 6),
                    },
                  },
                },
                // Rows rather than tinted buttons: a tinted button writes in the primary colour,
                // which a light brand colour (a yellow) leaves unreadable on a light background.
                {
                  id: "home-lineup-more",
                  type: "linkList@1",
                  variant: "list",
                  props: {
                    items: [
                      { id: "lineup", link: { kind: "screen", screenId: "lineup" } },
                      ...(playlist
                        ? [
                            {
                              id: "playlist",
                              link: url(
                                playlist,
                                words(
                                  "Escucha la playlist",
                                  "Listen to the playlist",
                                  "Écouter la playlist",
                                ),
                              ),
                            },
                          ]
                        : []),
                    ],
                  },
                },
              ];
        case "programme":
          return programmeRows;
        case "activities":
          // What is on besides the lineup: a row of cards in the platform's word for activities
          // (the festival has none of its own), "See all" leading to the whole list, and for a
          // long programme with types a row per type.
          return acts && !pg
            ? [
                {
                  id: "home-activities",
                  type: "activities@1",
                  variant: "grid",
                  props: {
                    heading: actsTitle,
                    query: { source: "activities", sort: "position", limit: 10 },
                    link: { kind: "screen", screenId: "activities" },
                  },
                },
                acts.byType && {
                  id: "home-activity-types",
                  type: "linkList@1",
                  variant: "list",
                  props: {
                    items: acts.screens
                      .slice(1)
                      .map((sc) => ({ id: sc.id, link: { kind: "screen", screenId: sc.id } })),
                  },
                },
              ]
            : [];
        // The app's "now" has what is next under it.
        case "whatsOn":
          return [];
        case "promo":
          return [o.blockPromo && { id: "home-promo", type: "promo@1", props: {} }];
        case "news":
          return [news && { ...news, ...(x.variant ? { variant: x.variant } : {}) }];
        case "map":
          return [
            {
              id: "home-map",
              type: "map@1",
              variant: "inline",
              props: title("map") ? { heading: title("map") } : {},
            },
          ];
        case "links":
          return [
            {
              id: "home-more",
              type: "linkList@1",
              variant: "list",
              props: {
                items: [
                  { id: "info", link: { kind: "screen", screenId: "info" } },
                  { id: "news", link: { kind: "screen", screenId: "news" } },
                  ...(shop
                    ? [{ id: "shop", link: url(shop, words("Tienda", "Shop", "Boutique")) }]
                    : []),
                  ...(show !== "cashless" && cashless
                    ? [{ id: "cashless", link: url(cashless, cashlessLabel) }]
                    : []),
                ],
              },
            },
            // The festival's links, each named by its site.
            o.festivalLinks.length > 0 && {
              id: "home-links",
              type: "linkList@1",
              variant: "list",
              props: {
                heading: words("Síguenos", "Follow us", "Suivez-nous"),
                items: o.festivalLinks.map((u, i) => ({ id: `link-${i + 1}`, link: url(u) })),
              },
            },
          ];
        case "partners":
          return [
            partners && {
              ...partners,
              id: "home-partners",
              ...(x.variant ? { variant: x.variant } : {}),
            },
          ];
        case "text":
          return textBlocks(x, id, to);
        case "gallery":
          return [galleryBlock(x, id)];
        case "cards":
          return [cardsBlock(x, id, to)];
        // An app screen is a flat list: the columns one after the other.
        case "columns":
          return x.parts.flatMap((c, i) => blocksOf(c, `${id}-${i + 1}`));
      }
    };
    const seen = new Map<string, number>();
    const partId = (x: HomePart) => {
      const n = (seen.get(x.part) ?? 0) + 1;
      seen.set(x.part, n);
      return n === 1 ? `home-${x.part}` : `home-${x.part}-${n}`;
    };
    const home = blocks([heroBlock(o), ...o.home.flatMap((x) => blocksOf(x, partId(x)))]);
    const placesTitle =
      o.placeKind === "venue"
        ? words("Salas", "Venues", "Lieux")
        : words("Escenarios", "Stages", "Scènes");
    const icon = (t: Doc) => {
      const named = o.tabs?.icons?.[t.id as string];
      return named ? { ...t, icon: named } : t;
    };
    return {
      // A seed again writes over the document it wrote: the activities' screens once.
      // A programme without a lineup has no lineup screen: its activities are in its tab.
      screens: [
        ...doc.screens.filter(
          (s) =>
            !s.id.startsWith("activities") &&
            s.id !== "events" &&
            s.id !== "places" &&
            !(pg && s.id === "lineup"),
        ),
        ...(acts?.screens ?? []),
        ...(placesTab
          ? [
              {
                id: "places",
                title: placesTitle,
                blocks: [
                  {
                    id: "places",
                    type: "places@1",
                    variant: "list",
                    props: {
                      query: { source: "places", filter: { kind: o.placeKind }, sort: "title" },
                    },
                  },
                ],
              },
            ]
          : []),
      ].map((s) => {
        if (s.id === "home") return { ...s, blocks: home };
        if (s.id === "schedule")
          return {
            ...s,
            blocks: [
              {
                id: "schedule",
                type: "schedule@1",
                variant: "timetable",
                props: {
                  query: { source: "sessions", sort: "start" },
                  filterByTagKind: pg?.scheduleTagKind ?? o.scheduleTagKind,
                  ...((pg?.scheduleTagKind ? pg.scheduleTagLabel : o.scheduleTagLabel)
                    ? {
                        filterLabel: pg?.scheduleTagKind ? pg.scheduleTagLabel : o.scheduleTagLabel,
                      }
                    : {}),
                },
              },
            ],
          };
        if (s.id === "lineup")
          return {
            ...s,
            blocks: [
              {
                id: "lineup",
                type: "lineup@1",
                variant: "grid",
                props: {
                  query: { source: "participants", sort: "position" },
                  filterByTagKind: o.lineupTagKind,
                  ...(o.lineupTagLabel ? { filterLabel: o.lineupTagLabel } : {}),
                  filterByDay: true,
                  search: true,
                },
              },
            ],
          };
        if (s.id === "info")
          return {
            ...s,
            blocks: (s.blocks ?? []).map((b) =>
              b.type === "faq@1"
                ? {
                    ...b,
                    props: {
                      ...(b.props as object),
                      groupByTagKind: "faq-category",
                    },
                  }
                : b,
            ),
          };
        return s;
      }),
      // A programme's activities take the lineup's tab; the apps have no icon of a film.
      // The places take the map's tab when the festival says so, the map going to More.
      tabs: doc.tabs
        .map((t) =>
          pg && t.id === "lineup"
            ? { id: "activities", screenId: "activities", icon: "star" }
            : t.id === "map" || t.id === "places"
              ? placesTab
                ? { id: "places", screenId: "places", icon: "pin" }
                : { id: "map", screenId: "map", icon: "map" }
              : t,
        )
        .map(icon),
      // The activities come first in More: they are the programme besides the lineup. A
      // programme's other events are first there instead.
      more: [
        ...(pg
          ? acts?.screens.some((s) => s.id === "events")
            ? [{ id: "events", screenId: "events", icon: "calendar" }]
            : []
          : acts
            ? [{ id: "activities", screenId: "activities", icon: "star" }]
            : []),
        ...(placesTab ? [{ id: "map", screenId: "map", icon: "map" }] : []),
        ...(doc.more ?? []).filter(
          (m) => !["activities", "events", "map", "places"].includes(m.id as string),
        ),
      ].map(icon),
      theme: {
        ...doc.theme,
        colors: o.colors,
        ...(o.radius ? { radius: o.radius } : {}),
        ...(o.density ? { density: o.density } : {}),
        ...(o.fontDesign ? { fontDesign: o.fontDesign } : {}),
        ...(o.fonts ? { fonts: o.fonts } : {}),
      },
      ...(o.iconId ? { iconId: o.iconId } : {}),
      ...(o.splashId ? { splashId: o.splashId } : {}),
      ...(o.splashColor ? { splashColor: o.splashColor } : {}),
    };
  };
}
