/**
 * A festival's website, made of the platform's blocks from what the festival has, as `app.ts`
 * makes its app. Its words are the platform's (in English, Spanish and French, the event's
 * languages among them), and every page and block is there only when the festival has what it
 * shows. The home is the festival's own: its data set says how it opens and what follows, in
 * order (`home.ts`).
 *
 * - Home: the opening (`Hero`): the festival's name, a line of its own, the edition's dates and
 *   city and the tickets, beside a poster shown whole or over a photo across the page, with a
 *   silent loop over it or the festival's logo in place of its name. Then the data set's parts: the countdown, what
 *   is on now, the tickets, a preview of the lineup, activities, what is on next, a promo, the
 *   news, the map, the partners, and texts, photographs and cards of its own, on bands and side
 *   by side.
 * - Lineup (filters by the lineup's tags and by day, a search), Schedule (the timetable of the
 *   current edition, filtered by the same tags), Activities when there are some, the places (the
 *   venues, or the stages, with their map, then the other places), Map, Info (the FAQs), News when
 *   there is some, Partners, and the previous edition's lineup and schedule when there is one.
 * - The menu: lineup, schedule, activities, places, map, info, news, some of them under one
 *   entry when the data set groups them; the footer: partners and the previous edition; the
 *   header's button: the tickets.
 * - A programme without a lineup (`Programme`, a film festival's films): no lineup; the home's
 *   `programme` part is a row of each section put forward and of the first two kinds of event;
 *   the activities' page, under the event's word for them, filters by the
 *   programme's tag kinds; an Events page lists the other activities by type. The menu: the
 *   activities, schedule, events, places, map, info, news.
 */
import type { Doc } from "./build.ts";
import {
  cardsBlock,
  galleryBlock,
  textBlocks,
  ticketsBlock,
  type Hero,
  type HomePart,
  type LinkTo,
} from "./home.ts";
import { slugify } from "./program.ts";

type Translated = Record<string, string>;

export interface WebsiteInput {
  id: (type: string, ref: string) => string;
  /** The event's default language, and every one. */
  L: string;
  locales: string[];
  eventId: string;
  eventName: string;
  /** The main edition: its name, dates and city. */
  edition: { id: string; name: Translated; startsOn: string; endsOn: string };
  city?: string | undefined;
  /** The edition before it, when it has a programme to show. */
  previous?: { id: string; name: Translated } | undefined;
  /** The home's opening and its parts, in order. */
  hero: Hero;
  home: HomePart[];
  /** The id of an item a part of the home leads to: an `article`, a `place`, an `activity`. */
  entityId: (kind: string, ref: string) => string;
  /** ISO 4217 code of the ticket prices the home shows. */
  currency?: string | undefined;
  /** Pages the menu puts under one entry, by their names here (`lineup`, `schedule`, ...). */
  menuGroups?: { label: Translated; pages: string[] }[] | undefined;
  /** A text under the footer's links (markdown). */
  footerText?: Translated | undefined;
  /** The header across the full width. */
  wideHeader?: boolean | undefined;
  /** The festival's logo, for the header. */
  logoId?: string | undefined;
  ticketsUrl?: string | undefined;
  /** The tag kind the lineup and the schedule filter by, and what each filter is called. */
  lineupTagKind: string;
  scheduleTagKind: string;
  lineupTagLabel?: Translated | undefined;
  scheduleTagLabel?: Translated | undefined;
  /** The place kind of the places sessions are at: `venue` across a city, `stage` on one site. */
  placeKind: "venue" | "stage";
  /** Whether there are places of another kind as well (hotels, points of interest). */
  otherPlaces: boolean;
  activities: boolean;
  news: boolean;
  /** Whether an article has a cover: news is a grid of covers, else a list. */
  newsCovers: boolean;
  faqs: boolean;
  partners: boolean;
  /** Whether the partners have tiers (`partner-tier` tags). */
  tiers: boolean;
  /** Whether a published promo is in the `block` slot. */
  promo: boolean;
  mapId?: string | undefined;
  /**
   * A festival whose programme is its activities and that has no lineup, as a film festival's
   * films: no lineup page or preview, the activities' page in the
   * lineup's place under the event's word for them, and a page of its other activities (galas,
   * talks) by type.
   */
  programme?: Programme | undefined;
}

/** `{ [k]: v }`, or nothing when `v` is absent. */
const opt = (k: string, v: unknown) => (v === undefined ? {} : { [k]: v });

/** A tag filter of an activities block (`filterByTagKinds`). */
export interface TagFilter {
  id: string;
  tagKind: string;
  label?: Translated | undefined;
}

export interface Programme {
  /** What the event calls its activities ("Films"). */
  name: Translated;
  /** The tag filters of the whole list ("section", "genre"), each with what it is called. */
  tagFilters: TagFilter[];
  /** The tag kind the schedule filters by, and what that filter is called. */
  scheduleTagKind?: string | undefined;
  scheduleTagLabel?: Translated | undefined;
  /** Tags the home shows a row of each of, in order (the sections it puts forward). */
  rows: { tagId: string; name: Translated }[];
  /** The types of what is on besides the main programme (galas, talks), each a row of events. */
  eventTypes: { id: string; name: Translated }[];
}

/** The edition's dates and its city, in each language: "June 10 – 14, 2026 · Toronto". */
export function editionDates(
  locales: string[],
  edition: { startsOn: string; endsOn: string },
  city: string | undefined,
): Translated {
  return Object.fromEntries(
    locales.map((l) => {
      const f = new Intl.DateTimeFormat(l, {
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      });
      const range = f.formatRange(
        new Date(`${edition.startsOn}T12:00:00Z`),
        new Date(`${edition.endsOn}T12:00:00Z`),
      );
      return [l, city ? `${range} · ${city}` : range];
    }),
  );
}

export function festivalWebsite(o: WebsiteInput): {
  pages: Doc[];
  site: Record<string, unknown>;
} {
  const { L } = o;
  const p = o.programme;
  /** The platform's words, in the event's languages; English stands in for another default. */
  const w = (en: string, es: string, fr?: string): Translated => {
    const all: Translated = { en, es, ...(fr ? { fr } : {}) };
    const out: Translated = {};
    for (const l of o.locales) if (all[l]) out[l] = all[l];
    if (!out[L]) out[L] = en;
    return out;
  };
  const page = (ref: string) => o.id("page", ref);
  const link = (ref: string, label?: Translated) => ({
    kind: "page",
    pageId: page(ref),
    ...(label ? { label } : {}),
  });
  const tickets = (label: Translated) =>
    o.ticketsUrl ? { kind: "url", url: o.ticketsUrl, label } : undefined;
  const pages: Doc[] = [];
  const add = (ref: string, title: Translated, blocks: Doc[], slug?: Translated) =>
    pages.push({
      id: page(ref),
      eventId: o.eventId,
      slug: slug ?? Object.fromEntries(Object.entries(title).map(([l, v]) => [l, slugify(v)])),
      title,
      blocks,
      position: pages.length,
      status: "published",
    });
  const opening = (heading: Translated): Doc => ({
    id: "hero",
    type: "hero@1",
    variant: "minimal",
    props: { heading },
  });

  // Words the pages share.
  const T = {
    lineup: w("Lineup", "Cartel", "Programmation"),
    schedule: w("Schedule", "Horarios", "Horaire"),
    activities: p?.name ?? w("Activities", "Actividades", "Activités"),
    events: w("Events", "Eventos", "Événements"),
    places:
      o.placeKind === "venue" ? w("Venues", "Salas", "Lieux") : w("Stages", "Escenarios", "Scènes"),
    otherPlaces: w("Also on the map", "También en el mapa", "Aussi sur la carte"),
    map: w("Map", "Mapa", "Carte"),
    info: w("Info", "Información", "Infos"),
    news: w("News", "Noticias", "Nouvelles"),
    partners: w("Partners", "Patrocinadores", "Partenaires"),
    tickets: w("Tickets", "Entradas", "Billets"),
    getTickets: w("Get tickets", "Compra tu entrada", "Acheter des billets"),
    fullLineup: w("See the full lineup", "Ver todo el cartel", "Voir toute la programmation"),
    fullSchedule: w("See the full schedule", "Ver todos los horarios", "Voir tout l'horaire"),
    whatsOn: w("What's on", "Programación", "À l'affiche"),
    onNow: w("On now", "Ahora", "En ce moment"),
    startsIn: w("Starts in", "Empieza en", "Début dans"),
  };

  const dates = editionDates(Object.keys(T.lineup), o.edition, o.city);

  // Where a part of the home leads (`DTarget`): a page, an item's own page, nothing else.
  const to: LinkTo = (target, label) => {
    const [kind, ref] = target.split(":") as [string, string | undefined];
    if (ref === undefined) return link(kind, label);
    if (kind === "collection") return link(`collection-${ref}`, label);
    if (kind === "page") return link(ref, label);
    return { kind: "entity", entity: kind, id: o.entityId(kind, ref), ...(label ? { label } : {}) };
  };

  // Home.
  const hero = o.hero;
  const heroLink = tickets(T.getTickets) ?? link("schedule", T.fullSchedule);
  const sectionRows: Doc[] = p
    ? [
        ...p.rows.map((r, i) => ({
          id: `row-${i + 1}`,
          type: "activities@1",
          variant: "grid",
          props: {
            heading: r.name,
            query: {
              source: "activities",
              sort: "position",
              filter: { tagId: r.tagId },
              limit: 5,
            },
            link: link("activities"),
          },
        })),
        ...p.eventTypes.slice(0, 2).map((t, i) => ({
          id: `events-${i + 1}`,
          type: "activities@1",
          variant: "grid",
          props: {
            heading: t.name,
            query: {
              source: "activities",
              sort: "position",
              filter: { activityTypeId: t.id },
              limit: 5,
            },
            link: link("events"),
          },
        })),
      ]
    : [];
  /** A band of the website around `blocks`, side by side when `columns`. */
  const band = (
    id: string,
    blocks: Doc[],
    at: { columns?: boolean; background?: "surface" | "accent" | undefined },
  ): Doc => ({
    id,
    type: "section@1",
    variant: at.columns ? "columns" : "stack",
    props: at.background ? { background: at.background } : {},
    children: blocks,
  });
  /** The blocks of a part of the home; `id` is unique on the page. */
  const blocksOf = (x: HomePart, id: string, inside = false): Doc[] => {
    if (x.on === "app") return [];
    switch (x.part) {
      case "countdown":
        return [
          {
            id,
            type: "countdown@1",
            variant: x.variant ?? "inline",
            props: { heading: T.startsIn, to: "editionStart" },
            moments: ["before"],
          },
        ];
      case "now":
        return [
          {
            id,
            type: "schedule@1",
            variant: "list",
            props: {
              heading: T.onNow,
              query: { source: "sessions", filter: { when: "now" }, sort: "start", limit: 12 },
            },
            moments: ["during"],
          },
        ];
      case "tickets": {
        const block = ticketsBlock(x, id, o.ticketsUrl, o.currency);
        return block ? [block] : [];
      }
      case "lineup":
        return p
          ? []
          : [
              {
                id,
                type: "lineup@1",
                variant: x.variant ?? "grid",
                props: {
                  heading: T.lineup,
                  query: { source: "participants", sort: "position", limit: x.limit ?? 10 },
                  // Names alone, in a list or a directory, say more with their genre and day.
                  ...(x.variant === "list" ? { showDays: true } : {}),
                },
              },
              { id: `${id}-more`, type: "button@1", props: { link: link("lineup", T.fullLineup) } },
            ];
      case "programme":
        return sectionRows;
      case "activities":
        return o.activities && !p
          ? [
              {
                id,
                type: "activities@1",
                variant: "grid",
                props: {
                  heading: T.activities,
                  query: { source: "activities", sort: "position", limit: inside ? 4 : 5 },
                  link: link("activities"),
                },
              },
            ]
          : [];
      case "whatsOn":
        return [
          {
            id,
            type: "schedule@1",
            variant: "list",
            props: {
              heading: T.whatsOn,
              query: {
                source: "sessions",
                filter: { when: "upcoming" },
                sort: "start",
                limit: inside ? 6 : 8,
              },
            },
            moments: ["before", "during"],
          },
          {
            id: `${id}-more`,
            type: "button@1",
            variant: inside ? "secondary" : "primary",
            props: { link: link("schedule", T.fullSchedule) },
            moments: ["before", "during"],
          },
        ];
      case "promo":
        return o.promo ? [{ id, type: "promo@1", props: {} }] : [];
      case "news":
        return o.news
          ? [
              {
                id,
                type: "news@1",
                variant: x.variant ?? (o.newsCovers ? "grid" : "list"),
                props: {
                  heading: T.news,
                  query: { source: "articles", sort: "published", limit: 3 },
                },
              },
            ]
          : [];
      case "map":
        return o.mapId
          ? [{ id, type: "map@1", variant: "inline", props: { heading: T.map, mapId: o.mapId } }]
          : [];
      case "partners":
        return o.partners
          ? [
              {
                id,
                type: "sponsors@1",
                variant: x.variant ?? "strip",
                props: {
                  heading: T.partners,
                  query: { source: "partners", sort: "position" },
                  ...(x.variant === "tiers" && o.tiers ? { tierKind: "partner-tier" } : {}),
                },
              },
            ]
          : [];
      case "links":
        return [];
      case "text": {
        const blocks = textBlocks(x, id, to);
        if (inside) return blocks;
        // The text in one column with its button under it, the picture in the other.
        const [text, ...rest] = blocks;
        const picture = rest.find((b) => b.type === "image@1");
        if (!picture) return x.band ? [band(`${id}-band`, blocks, { background: x.band })] : blocks;
        const button = rest.filter((b) => b.type === "button@1");
        return [
          band(`${id}-band`, [text!, picture, ...button], { columns: true, background: x.band }),
        ];
      }
      case "gallery":
        return [galleryBlock(x, id)];
      case "cards":
        return [cardsBlock(x, id, to)];
      case "columns": {
        // A section has one level of blocks, each a column: a part's first block stands for it.
        const columns = x.parts.flatMap((c, i) => blocksOf(c, `${id}-${i + 1}`, true).slice(0, 1));
        return columns.length ? [band(id, columns, { columns: true, background: x.band })] : [];
      }
    }
  };
  // A part is named after what it is, numbered when the home has several of it.
  const seen = new Map<string, number>();
  const partId = (x: HomePart) => {
    const n = (seen.get(x.part) ?? 0) + 1;
    seen.set(x.part, n);
    return n === 1 ? x.part : `${x.part}-${n}`;
  };
  const overPicture = hero.style !== "poster";
  const home: Doc[] = [
    {
      id: "hero",
      type: "hero@1",
      // A poster is shown whole beside the texts; a photo, or a loop over it, across the page
      // under them.
      variant: hero.style === "video" && hero.videoId ? "video" : overPicture ? "image" : "poster",
      props: overPicture
        ? {
            eyebrow: dates,
            heading: w(o.eventName, o.eventName),
            ...opt("logoId", hero.logoId),
            text: hero.line,
            imageId: hero.imageId,
            ...opt("videoId", hero.videoId),
            shade: hero.shade ?? "medium",
            link: heroLink,
          }
        : {
            eyebrow: hero.line,
            heading: w(o.eventName, o.eventName),
            text: dates,
            imageId: hero.imageId,
            link: heroLink,
          },
    },
    ...o.home.flatMap((x) => blocksOf(x, partId(x))),
  ];

  if (!p)
    add("lineup", T.lineup, [
      opening(T.lineup),
      {
        id: "lineup",
        type: "lineup@1",
        variant: "grid",
        props: {
          query: { source: "participants", sort: "position" },
          filterByTagKind: o.lineupTagKind,
          ...opt("filterLabel", o.lineupTagLabel),
          filterByDay: true,
          search: true,
        },
      },
    ]);
  // A programme's activities: the lineup's place.
  if (p)
    add("activities", T.activities, [
      opening(T.activities),
      {
        id: "activities",
        type: "activities@1",
        variant: "grid",
        props: {
          query: { source: "activities", sort: "position" },
          ...(p.tagFilters.length ? { filterByTagKinds: p.tagFilters } : {}),
          filterByType: true,
          filterByPlace: true,
          filterByDay: true,
          search: true,
        },
      },
    ]);
  add("schedule", T.schedule, [
    opening(T.schedule),
    {
      id: "schedule",
      type: "schedule@1",
      variant: "timetable",
      props: {
        query: { source: "sessions", sort: "start" },
        filterByTagKind: p?.scheduleTagKind ?? o.scheduleTagKind,
        ...opt("filterLabel", p?.scheduleTagKind ? p.scheduleTagLabel : o.scheduleTagLabel),
      },
    },
  ]);
  // A programme's other events, a list of each kind.
  if (p?.eventTypes.length)
    add("events", T.events, [
      opening(T.events),
      ...p.eventTypes.map((t, i) => ({
        id: `events-${i + 1}`,
        type: "activities@1",
        variant: "list",
        props: {
          heading: t.name,
          query: { source: "activities", sort: "position", filter: { activityTypeId: t.id } },
        },
      })),
    ]);
  if (o.activities && !p)
    add("activities", T.activities, [
      opening(T.activities),
      {
        id: "activities",
        type: "activities@1",
        variant: "grid",
        props: {
          query: { source: "activities", sort: "position" },
          filterByType: true,
          filterByPlace: true,
          filterByDay: true,
          search: true,
        },
      },
    ]);
  add("places", T.places, [
    opening(T.places),
    {
      id: "places",
      type: "places@1",
      variant: "map",
      props: {
        query: {
          source: "places",
          filter: { kind: o.placeKind },
          sort: "title",
        },
      },
    },
    ...(o.otherPlaces
      ? [
          {
            id: "other-places",
            type: "places@1",
            variant: "grid",
            props: {
              heading: T.otherPlaces,
              query: {
                source: "places",
                filter: { kind: "poi" },
                sort: "position",
              },
            },
          },
        ]
      : []),
  ]);
  if (o.mapId)
    add("map", T.map, [
      {
        id: "map",
        type: "map@1",
        variant: "full",
        props: { heading: T.map, mapId: o.mapId },
      },
    ]);
  if (o.faqs)
    add("info", T.info, [
      opening(T.info),
      {
        id: "faqs",
        type: "faq@1",
        variant: "accordion",
        props: {
          query: { source: "faqs", sort: "position" },
          groupByTagKind: "faq-category",
        },
      },
    ]);
  if (o.news)
    add("news", T.news, [
      opening(T.news),
      {
        id: "news",
        type: "news@1",
        variant: "list",
        props: {
          query: { source: "articles", sort: "published" },
          paginate: true,
        },
      },
    ]);
  if (o.partners)
    add("partners", T.partners, [
      opening(T.partners),
      {
        id: "partners",
        type: "sponsors@1",
        variant: "tiers",
        props: {
          query: { source: "partners", sort: "position" },
          ...(o.tiers ? { tierKind: "partner-tier" } : {}),
        },
      },
    ]);
  // The previous edition, as its own page: its lineup and its timetable.
  if (o.previous) {
    const edition = o.previous.id;
    add(
      "previous",
      o.previous.name,
      [
        opening(o.previous.name),
        p
          ? {
              id: "activities",
              type: "activities@1",
              variant: "grid",
              props: {
                heading: T.activities,
                query: { source: "activities", sort: "position", edition },
                search: true,
              },
            }
          : {
              id: "lineup",
              type: "lineup@1",
              variant: "grid",
              props: {
                heading: T.lineup,
                query: { source: "participants", sort: "position", edition },
                filterByTagKind: o.lineupTagKind,
                ...opt("filterLabel", o.lineupTagLabel),
                search: true,
              },
            },
        {
          id: "schedule",
          type: "schedule@1",
          variant: "timetable",
          props: {
            heading: T.schedule,
            query: { source: "sessions", sort: "start", edition },
          },
        },
      ],
      Object.fromEntries(Object.entries(o.previous.name).map(([l, v]) => [l, slugify(v)])),
    );
  }
  add("home", w("Home", "Inicio", "Accueil"), home, w("home", "inicio", "accueil"));

  const has = (ref: string) => pages.some((x) => x.id === page(ref));
  const nav = (
    p
      ? ["activities", "schedule", "events", "places", "map", "info", "news"]
      : ["lineup", "schedule", "activities", "places", "map", "info", "news"]
  )
    .filter(has)
    .flatMap((ref): Doc[] => {
      // A group stands where its first page was, the others under it.
      const group = o.menuGroups?.find((g) => g.pages.includes(ref));
      if (!group) return [{ id: ref, link: link(ref), children: [] }];
      const pagesIn = group.pages.filter(has);
      if (pagesIn[0] !== ref) return [];
      return [
        {
          id: `group-${ref}`,
          label: group.label,
          children: pagesIn.map((r) => ({ id: r, link: link(r) })),
        },
      ];
    });
  const footer = ["partners", "previous"].filter(has).map((ref) => ({ id: ref, link: link(ref) }));
  const button = tickets(T.tickets);
  const site: Record<string, unknown> = {
    title: w(o.eventName, o.eventName),
    homePageId: page("home"),
    ...(o.logoId ? { logoId: o.logoId } : {}),
    navigation: nav,
    footer: { ...opt("text", o.footerText), links: footer },
    ...(button ? { headerButton: button } : {}),
    redirects: [],
    detailPages: {
      ...(has("lineup") ? { participants: page("lineup") } : {}),
      ...(has("activities") ? { activities: page("activities") } : {}),
      places: page("places"),
      ...(has("news") ? { articles: page("news") } : {}),
    },
  };
  return { pages, site };
}
