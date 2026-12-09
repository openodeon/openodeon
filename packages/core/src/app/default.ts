/**
 * The festival pack's default app document: what an event's app shows until its first
 * publish, and what the first write of its document starts from. Home, schedule, lineup, map, news
 * and information screens, a tab bar with a More tab, and the light color preset.
 *
 * Home counts down to the edition before it and lists what is up next during it. A venue's home
 * has no countdown and always lists its upcoming shows: its moment is always `open`. A venue's
 * programme is an agenda of its upcoming shows by month, where a festival's is a list by day.
 *
 * Screen titles and block headings are interface strings of the `app` catalog, written into the
 * document in each of the event's enabled locales: once stored, they are the organizer's content.
 */
import { createI18n, msg, type MessageDescriptor } from "@openodeon/i18n";
import { App, APP_COLOR_PRESETS, type StoredBlock } from "@openodeon/schema";
import type { Owner } from "../resources/define.ts";

const T = {
  home: msg("app.screen.home.title", "Home"),
  schedule: msg("app.schedule.title", "Schedule"),
  lineup: msg("app.screen.lineup.title", "Lineup"),
  map: msg("app.screen.map.title", "Map"),
  news: msg("app.screen.news.title", "News"),
  info: msg("app.screen.info.title", "Info"),
  startsIn: msg("app.default.startsIn", "Starts in"),
  upNext: msg("app.default.upNext", "Up next"),
  comingUp: msg("app.default.comingUp", "Coming up"),
  latestNews: msg("app.default.latestNews", "Latest news"),
  partners: msg("app.default.partners", "Partners"),
};

/** The text of `m` in every locale. */
function texts(locales: readonly string[], m: MessageDescriptor): Record<string, string> {
  return Object.fromEntries(locales.map((l) => [l, createI18n("app", l).t(m)]));
}

/** The blocks of the home screen above its news. */
function homeTop(perpetual: boolean, t: (m: MessageDescriptor) => Record<string, string>) {
  const upcoming = { source: "sessions", filter: { when: "upcoming" }, sort: "start" } as const;
  if (perpetual) {
    return [
      {
        id: "home-coming-up",
        type: "schedule@1",
        props: { heading: t(T.comingUp), query: { ...upcoming, limit: 5 } },
      },
    ] satisfies StoredBlock[];
  }
  return [
    {
      id: "home-countdown",
      type: "countdown@1",
      props: { heading: t(T.startsIn), to: "editionStart" },
      moments: ["before"],
    },
    {
      id: "home-up-next",
      type: "schedule@1",
      props: { heading: t(T.upNext), query: { ...upcoming, limit: 5 } },
      moments: ["during"],
    },
  ] satisfies StoredBlock[];
}

/** The programme screen's one block: its upcoming sessions, as an agenda for a venue. */
function programme(perpetual: boolean): StoredBlock {
  const query = { source: "sessions", filter: { when: "upcoming" }, sort: "start" } as const;
  return perpetual
    ? { id: "schedule-upcoming", type: "schedule@1", variant: "agenda", props: { query } }
    : {
        id: "schedule-upcoming",
        type: "schedule@1",
        variant: "list",
        props: { query, groupBy: "day" },
      };
}

/** The default document for an event with these locales, perpetual or dated. Pure. */
export function defaultApp(event: { perpetual: boolean; enabledLocales: readonly string[] }): App {
  const t = (m: MessageDescriptor) => texts(event.enabledLocales, m);
  const screen = (id: keyof typeof T, blocks: StoredBlock[]) => ({ id, title: t(T[id]), blocks });
  return App.schema.parse({
    homeScreenId: "home",
    screens: [
      screen("home", [
        ...homeTop(event.perpetual, t),
        {
          id: "home-news",
          type: "news@1",
          props: {
            heading: t(T.latestNews),
            query: { source: "articles", sort: "published", limit: 3 },
          },
        },
      ]),
      screen("schedule", [programme(event.perpetual)]),
      screen("lineup", [
        {
          id: "lineup",
          type: "lineup@1",
          variant: "grid",
          props: { query: { source: "participants", sort: "rank" } },
        },
      ]),
      // The map screen: the edition's map edge to edge, with its sheet.
      screen("map", [{ id: "map", type: "map@1", variant: "full", props: {} }]),
      screen("news", [
        {
          id: "news",
          type: "news@1",
          variant: "list",
          props: { query: { source: "articles", sort: "published" }, paginate: true },
        },
      ]),
      screen("info", [
        {
          id: "faq",
          type: "faq@1",
          variant: "accordion",
          props: { query: { source: "faqs", sort: "position" } },
        },
        {
          id: "partners",
          type: "sponsors@1",
          variant: "strip",
          props: { heading: t(T.partners), query: { source: "partners", sort: "position" } },
        },
      ]),
    ],
    tabs: [
      { id: "home", screenId: "home", icon: "home" },
      { id: "schedule", screenId: "schedule", icon: "calendar" },
      { id: "lineup", screenId: "lineup", icon: "music" },
      { id: "map", screenId: "map", icon: "map" },
    ],
    more: [
      { id: "news", screenId: "news", icon: "news" },
      { id: "info", screenId: "info", icon: "info" },
    ],
    theme: {
      colors: { ...APP_COLOR_PRESETS.light },
      radius: "medium",
      density: "regular",
      fontDesign: "default",
      motion: "full",
    },
    schemaVersion: App.schemaVersion,
  });
}

/** The default document for the event an owner names. */
export const defaultAppOf = (owner: Pick<Owner, "perpetual" | "enabledLocales">): App =>
  defaultApp({ perpetual: owner.perpetual ?? false, enabledLocales: owner.enabledLocales });
