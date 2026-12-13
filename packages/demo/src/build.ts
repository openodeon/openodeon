/**
 * What the seed writes for an event (`Built`): the management API's create bodies
 * (apps/server/openapi/v1.json) in the order they must be written, its images, its website and
 * its app. `build` turns a data set (`types.ts`) into it for a given first day. Ids are made from
 * the data set's key and each item's `ref` (`demoId`), so seeding again updates the same items
 * instead of adding new ones.
 */
import { createHash } from "node:crypto";
import { basename } from "node:path";
import { festivalApp, legible } from "./app.ts";
import type { Hero, HomePart } from "./home.ts";
import {
  appIcon,
  brandLogo,
  brandPromo,
  heroLogo,
  launchImage,
  siteLogo,
  type Art,
} from "./art.ts";
import { fontFile, loopFile, pictureFile } from "./pictures.ts";
import { addDays, firstDay, localInstant, today, type When } from "./time.ts";
import type { Dataset, DHomePart, DLink, Status, T } from "./types.ts";
import { editionDates, festivalWebsite, type Programme, type TagFilter } from "./website.ts";

export type Doc = Record<string, unknown> & { id: string };

/**
 * An image of the library: drawn for the demo (`art`), or a file of the package at `path` that
 * came from `url`.
 */
export interface BuiltMedia {
  id: string;
  art?: Art;
  /**
   * The drawing is stored as a PNG: an app's icon and launch image, which a build takes as no
   * other type.
   */
  png?: true;
  file?: { url: string; path: string };
  alt?: Record<string, string>;
  credit?: Record<string, string>;
}

/** The app document, as far as the seed changes it. */
export interface AppDoc {
  screens: (Doc & { title: Record<string, string>; blocks?: Doc[] })[];
  tabs: Doc[];
  more: Doc[];
  theme?: Record<string, unknown>;
  iconId?: string;
  splashId?: string;
  splashColor?: string;
}

export interface Built {
  key: string;
  eventId: string;
  eventSlug: string;
  /** The current edition. */
  editionId: string;
  /** The current edition's dates. */
  startsOn: string;
  endsOn: string;
  /** The country it is in, as an ISO 3166 code. */
  country?: string;
  media: BuiltMedia[];
  /** Resources in writing order; a resource can come twice (places inside places). */
  steps: { resource: string; docs: Doc[] }[];
  /** The site document (`PATCH /v1/site`): written after the pages it names, then published. */
  site: Record<string, unknown>;
  /** What changes in the default app: a festival's screens, tabs, theme and icon. */
  app?: (doc: AppDoc) => AppDoc;
  /**
   * What the demo adds to this event: native ticket sales, as passes or per screening
   * (`tickets.ts`), and the volunteer sign-up form with its submissions (`submissions.ts`).
   */
  extras?: { tickets?: "passes" | "screenings"; volunteers?: boolean };
}

/** A version 4 uuid made from a name. */
export function demoId(dataset: string, type: string, ref: string): string {
  const h = createHash("sha256").update(`demo:${dataset}:${type}:${ref}`).digest("hex").split("");
  h[12] = "4";
  h[16] = "89ab"[parseInt(h[16]!, 16) % 4]!;
  const s = h.join("");
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20, 32)}`;
}

/**
 * The website of the generated event (`--scale large`): pages of blocks that list its content,
 * and the site document that names them. Its texts are in English and French: a home page (the
 * lineup, the latest news, the partners), the program, the activities (out of the menu, where
 * their pages are), news and information.
 */
export function website(o: {
  /** The id of the page named. */
  id: (ref: string) => string;
  eventId: string;
  name: Record<string, string>;
}): {
  /** The home page first. It links to the others, so it is written after them. */
  pages: Doc[];
  /** The site document (`PATCH /v1/site`). */
  site: Record<string, unknown>;
} {
  const tr = (en: string, fr: string) => ({ en, fr });
  const homeId = o.id("home");
  const programId = o.id("program");
  const activitiesId = o.id("activities");
  const newsId = o.id("news");
  const infoId = o.id("info");
  const pageLink = (pageId: string, label?: Record<string, string>) => ({
    kind: "page",
    pageId,
    ...(label ? { label } : {}),
  });
  const pages: Doc[] = [
    {
      id: homeId,
      slug: { en: "home" },
      title: tr("Home", "Accueil"),
      blocks: [
        {
          id: "hero",
          type: "hero@1",
          variant: "minimal",
          props: {
            heading: o.name,
            link: pageLink(programId, tr("See the program", "Voir le programme")),
          },
        },
        {
          id: "lineup",
          type: "lineup@1",
          props: {
            heading: tr("Lineup", "Programmation"),
            query: { source: "participants", sort: "rank" },
          },
        },
        {
          id: "news",
          type: "news@1",
          props: {
            heading: tr("News", "Actualités"),
            query: { source: "articles", sort: "published", limit: 3 },
          },
        },
        {
          id: "sponsors",
          type: "sponsors@1",
          props: {
            heading: tr("Partners", "Partenaires"),
            query: { source: "partners", sort: "position" },
          },
        },
      ],
    },
    {
      id: programId,
      slug: tr("program", "programme"),
      title: tr("Program", "Programme"),
      blocks: [
        {
          id: "schedule",
          type: "schedule@1",
          props: { query: { source: "sessions", sort: "start" }, groupBy: "day" },
        },
      ],
    },
    // The activities' pages live under a page of their own: the artists' are under the program,
    // and a page holds the detail pages of one type.
    {
      id: activitiesId,
      slug: tr("activities", "activites"),
      title: tr("Activities", "Activités"),
      blocks: [
        {
          id: "activities",
          type: "activities@1",
          props: {
            query: { source: "activities", sort: "title" },
            filterByType: true,
            filterByPlace: true,
            filterByDay: true,
            search: true,
          },
        },
      ],
    },
    {
      id: newsId,
      slug: tr("news", "actualites"),
      title: tr("News", "Actualités"),
      blocks: [
        {
          id: "news",
          type: "news@1",
          variant: "grid",
          props: { query: { source: "articles", sort: "published" } },
        },
      ],
    },
    {
      id: infoId,
      slug: tr("info", "infos"),
      title: tr("Information", "Informations"),
      blocks: [
        {
          id: "places",
          type: "places@1",
          props: {
            heading: tr("Places", "Lieux"),
            query: { source: "places", sort: "position" },
          },
        },
        {
          id: "faq",
          type: "faq@1",
          props: {
            heading: tr("Questions and answers", "Questions et réponses"),
            query: { source: "faqs", sort: "position" },
          },
        },
      ],
    },
  ].map((x, i) => ({ ...x, eventId: o.eventId, position: i, status: "published" }));
  return {
    pages,
    site: {
      title: o.name,
      homePageId: homeId,
      navigation: [programId, newsId, infoId].map((pageId, i) => ({
        id: `nav${i + 1}`,
        link: pageLink(pageId),
        children: [],
      })),
      footer: { links: [] },
      // Where the page of an artist, a place, an article and an activity lives: a page apiece.
      detailPages: {
        participants: programId,
        activities: activitiesId,
        places: infoId,
        articles: newsId,
      },
    },
  };
}

/** A custom collection a page or a screen shows. */
export interface CollectionBlock {
  key: string;
  heading: Record<string, string>;
  variant: "grid" | "list";
}

/** The `collection@1` block of a collection, its items in their order. */
function collectionBlock(c: CollectionBlock): Doc {
  return {
    id: `collection-${c.key}`,
    type: "collection@1",
    variant: c.variant,
    props: {
      heading: c.heading,
      query: { source: "custom", collection: c.key, sort: "position" },
    },
  };
}

const DAY = 86_400_000;

export function build(d: Dataset, when: When, now = new Date()): Built {
  const L = d.event.defaultLocale;
  const id = (type: string, ref: string) => demoId(d.key, type, ref);
  const t = (v: T): Record<string, string> => (typeof v === "string" ? { [L]: v } : v);
  const opt = <V>(key: string, v: V | undefined, f: (v: V) => unknown = (x) => x) =>
    v === undefined ? {} : { [key]: f(v) };
  const links = (v: DLink[] | undefined) =>
    opt("links", v?.length ? v : undefined, (x) => ({ [L]: x }));
  const tags = (refs: string[] | undefined) =>
    opt("tagIds", refs?.length ? refs : undefined, (x) => x.map((r) => id("tag", r)));
  const status = (s: Status | undefined) => ({ status: s ?? "published" });
  const first = (v: T) => (typeof v === "string" ? v : (v[L] ?? Object.values(v)[0]!));

  const eventId = id("event", "event");
  const editionId = id("edition", "current");
  const ev = { eventId };
  const ed = { editionId };
  const tz = d.edition.timeZone;
  const startsOn = firstDay(when, d.edition.days, tz, now);
  const endsOn = addDays(startsOn, Math.max(d.edition.days - 1, 0));
  /** Local time `time`, `days` from today. */
  const fromToday = (days: number, time: string) =>
    localInstant(addDays(today(tz, now), days), time, tz).toISOString();

  const media: BuiltMedia[] = [];
  const locales = d.event.enabledLocales;
  /**
   * The demo's own words, in the event's languages among English, French and Spanish; English
   * stands in for a default language that is none of them.
   */
  const tr = (en: string, fr: string, es: string): Record<string, string> => {
    const all: Record<string, string> = { en, fr, es };
    const out = Object.fromEntries(locales.flatMap((l) => (all[l] ? [[l, all[l]]] : [])));
    out[L] ??= en;
    return out;
  };
  /** A value of the data set in the language `l`, else in its default one. */
  const inLocale = (v: T, l: string) => (typeof v === "string" ? v : (v[l] ?? first(v)));
  const image = (ref: string, art: Art, alt: Record<string, string>, png?: true): string => {
    const mediaId = id("media", ref);
    media.push({
      id: mediaId,
      art,
      ...(png ? { png } : {}),
      alt,
      credit: { en: "Generated for the demo" },
    });
    return mediaId;
  };

  const everyLocale = (v: string) => Object.fromEntries(locales.map((l) => [l, v]));
  /**
   * The image of `key`, the data set's photograph of it, a file of the package; nothing when it
   * has none. A changed photograph is a new image.
   */
  const pictured = (key: string, alt: Record<string, string>): string | undefined => {
    const p = d.pictures[key];
    if (!p) return undefined;
    const source = `https://unsplash.com/photos/${p.page}`;
    const mediaId = id("media", `${key}-${p.photo}`);
    // A photograph the home shows again is the same image.
    if (media.some((m) => m.id === mediaId)) return mediaId;
    media.push({
      id: mediaId,
      file: { url: source, path: pictureFile(d.event.slug, key, p) },
      alt,
      credit: everyLocale(`${p.by} / Unsplash. ${source}`),
    });
    return mediaId;
  };
  /** The image of `key`, which must have a photograph. */
  const photograph = (key: string, alt: Record<string, string>): string => {
    const mediaId = pictured(key, alt);
    if (!mediaId) throw new Error(`${d.key}: no photograph of ${key}`);
    return mediaId;
  };

  /** A file of the package that is not a photograph: the home's loop, credited to its source. */
  const filed = (ref: string, path: string, credit: string): string => {
    const mediaId = id("media", `${ref}-${basename(path)}`);
    media.push({
      id: mediaId,
      file: { url: path, path },
      alt: everyLocale(eventName),
      credit: everyLocale(credit),
    });
    return mediaId;
  };

  const partnerLine = tr("Festival partner", "Partenaire du festival", "Colaborador del festival");
  /** An image drawn for the demo, a new image when its drawing changed. */
  const drawn = (ref: string, art: Art, alt: Record<string, string>, png?: true) =>
    image(
      `${ref}-${createHash("sha256").update(art.svg).digest("hex").slice(0, 12)}`,
      art,
      alt,
      png,
    );
  const brand = (ref: string) => {
    const b = d.brands[ref];
    if (!b) throw new Error(`${d.key}: no brand for the partner ${ref}`);
    return b;
  };

  const event: Doc = {
    id: eventId,
    name: t(d.event.name),
    slug: d.event.slug,
    perpetual: false,
    locales: { defaultLocale: L, enabledLocales: d.event.enabledLocales },
    ...opt("activityName", d.event.activityName, t),
    ...opt("activityNamePlural", d.event.activityNamePlural, t),
  };
  // An edition is named after its year, the same in every language: the event's name is the
  // event's. Two editions around a new year are both named after the year their first day is in.
  const yearName = (firstDay: string) =>
    Object.fromEntries(d.event.enabledLocales.map((l) => [l, firstDay.slice(0, 4)]));
  const editions: Doc[] = [
    {
      id: editionId,
      ...ev,
      name: yearName(startsOn),
      startsOn,
      endsOn,
      timeZone: d.edition.timeZone,
      ...opt("dayStartsAt", d.edition.dayStartsAt),
    },
  ];
  const pastId = id("edition", "past");
  if (d.pastEdition) {
    editions.unshift({
      id: pastId,
      ...ev,
      name: yearName(addDays(startsOn, -364)),
      startsOn: addDays(startsOn, -364),
      endsOn: addDays(endsOn, -364),
      timeZone: d.edition.timeZone,
      ...opt("dayStartsAt", d.edition.dayStartsAt),
    });
  }

  const tagDocs: Doc[] = d.tags.map((x, i) => ({
    id: id("tag", x.ref),
    ...ev,
    kind: x.kind,
    name: t(x.name),
    position: i,
  }));

  const categories: Doc[] = d.categories.map((x, i) => ({
    id: id("category", x.ref),
    ...ev,
    name: t(x.name),
    ...opt("color", x.color),
    position: i,
  }));

  // Each map's plan, drawn from the map's own shapes (src/plans.ts).
  const plans = new Map<string, string>();
  for (const m of d.maps ?? []) {
    if (m.plan)
      plans.set(
        m.ref,
        image(
          `plan-${m.ref}`,
          m.plan.draw(m),
          Object.fromEntries(locales.map((l) => [l, inLocale(m.name, l)])),
        ),
      );
  }
  // A venue's floor plan is the plan of its map; a map of the whole event is that of its only venue.
  const venues = d.places.filter((p) => p.kind === "venue" && !p.parent);
  const floorPlan = (ref: string) => {
    const m =
      d.maps?.find((x) => x.plan && x.venue === ref) ??
      (venues.length === 1 ? d.maps?.find((x) => x.plan && !x.venue) : undefined);
    return m && plans.get(m.ref);
  };
  const place = (x: Dataset["places"][number]): Doc => ({
    id: id("place", x.ref),
    ...ev,
    kind: x.kind,
    ...opt("parentId", x.parent, (r) => id("place", r)),
    name: t(x.name),
    ...opt("description", x.description, t),
    ...opt("imageId", pictured(`place:${x.ref}`, t(x.name))),
    ...(x.at ? { latitude: x.at[0], longitude: x.at[1] } : {}),
    ...opt("floorPlanId", x.kind === "venue" && !x.parent ? floorPlan(x.ref) : undefined),
    ...tags(x.tags),
  });
  // A place is written after the place it is inside.
  const depth = (x: Dataset["places"][number]): number => {
    const parent = d.places.find((p) => p.ref === x.parent);
    return parent ? depth(parent) + 1 : 0;
  };
  const placeLevels: Doc[][] = [];
  for (const x of d.places) (placeLevels[depth(x)] ??= []).push(place(x));
  // Places belong to the event and have no publication state of their own: an entry puts each in
  // the edition, in the data set's order, and carries the data set's status. Last year's edition
  // had the places that are published now, which are the same rows.
  const placeEntries: Doc[] = d.places.map((x, i) => ({
    id: id("place-entry", x.ref),
    ...ed,
    placeId: id("place", x.ref),
    position: i,
    ...status(x.status),
  }));
  if (d.pastEdition) {
    for (const [i, x] of d.places.entries()) {
      if ((x.status ?? "published") !== "published") continue;
      placeEntries.push({
        id: id("place-entry-past", x.ref),
        editionId: pastId,
        placeId: id("place", x.ref),
        position: i,
        ...status(undefined),
      });
    }
  }

  const participant = (x: Dataset["participants"][number]): Doc => ({
    id: id("participant", x.ref),
    ...ev,
    kind: x.kind,
    name: t(x.name),
    ...opt("sortName", x.sortName),
    ...opt("memberOfId", x.memberOf, (r) => id("participant", r)),
    ...opt("bio", x.bio, t),
    ...(x.image === false
      ? {}
      : {
          imageId: photograph(
            `participant:${x.ref}`,
            tr(
              `Photograph for ${first(x.name)}`,
              `Photo pour ${first(x.name)}`,
              `Fotografía para ${first(x.name)}`,
            ),
          ),
        }),
    ...links(x.links),
    ...opt("details", x.details),
    ...tags(x.tags),
  });
  const all = d.participants.map(participant);
  // A member is written after its group.
  const groups = all.filter((_, i) => !d.participants[i]!.memberOf);
  const members = all.filter((_, i) => d.participants[i]!.memberOf);

  const billed = d.participants
    .filter((x) => x.lineup !== false)
    .toSorted((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
  const lineup: Doc[] = billed.map((x, i) => ({
    id: id("lineup", x.ref),
    ...ed,
    participantId: id("participant", x.ref),
    position: i,
    ...opt("rank", x.rank),
    ...status(x.status),
  }));
  for (const [i, ref] of (d.pastEdition?.lineup ?? []).entries()) {
    lineup.push({
      id: id("lineup-past", ref),
      editionId: pastId,
      participantId: id("participant", ref),
      position: i,
      ...status(undefined),
    });
  }

  const activityTypes: Doc[] = d.activityTypes.map((x, i) => ({
    id: id("activity-type", x.ref),
    ...ev,
    name: t(x.name),
    namePlural: t(x.namePlural),
    ...opt("sessionsName", x.sessionsName, t),
    ...opt("jsonSchema", x.jsonSchema),
    ...opt("roles", x.roles, (rs) => rs.map((r) => ({ key: r.key, label: t(r.label) }))),
    position: i,
  }));
  const activityOf = new Map(d.activities.map((x) => [x.ref, x]));
  const activities: Doc[] = d.activities.map((x) => ({
    id: id("activity", x.ref),
    ...ev,
    ...opt("activityTypeId", x.type, (r) => id("activity-type", r)),
    title: t(x.title),
    ...opt("slug", x.slug, t),
    ...opt("description", x.description, t),
    ...opt("imageId", pictured(`activity:${x.ref}`, t(x.title))),
    ...opt("data", x.data),
    ...opt("durationMinutes", x.minutes),
    ...opt("minimumAge", x.minimumAge),
    ...opt("participants", x.participants, (ps) =>
      ps.map((p) => ({
        participantId: id("participant", p.ref),
        ...(p.role ? { role: p.role } : {}),
      })),
    ),
    ...links(x.links),
    ...tags(x.tags),
  }));
  // An activity is in the edition its sessions are in, as a participant is on its lineup.
  // The types take turns, each in its own order, so the first few of a list show every type. A
  // programme keeps the data set's order: its lists are its sections'.
  const turns = new Map<string, number>();
  const turnOf = d.activities.map((x, i) => {
    const turn = turns.get(x.type ?? "") ?? 0;
    turns.set(x.type ?? "", turn + 1);
    return d.programme ? i : turn * d.activities.length + i;
  });
  const placeOf = new Map(
    [...turnOf.keys()]
      .sort((a, b) => turnOf[a]! - turnOf[b]!)
      .map((index, place) => [index, place]),
  );
  const activityEntries: Doc[] = d.activities.map((x, i) => ({
    id: id("activity-entry", x.ref),
    ...ed,
    activityId: id("activity", x.ref),
    position: placeOf.get(i) ?? i,
    ...status(x.status),
  }));

  const sessions: Doc[] = d.sessions.map((x, i) => {
    const day = x.day === undefined ? undefined : addDays(startsOn, x.day);
    const start = day && x.start ? localInstant(day, x.start, tz) : undefined;
    const [priceMin, priceMax] = x.price ?? [];
    // The box office's page of the show: the session's own, else its activity's or its artist's.
    const page = x.ref ?? x.activities?.[0] ?? x.participants?.[0] ?? String(i);
    const billed = [
      ...(x.participants ?? []).map((r) => ({
        participantId: id("participant", r),
        billing: "headliner",
      })),
      ...(x.support ?? []).map((r) => ({
        participantId: id("participant", r),
        billing: "support",
      })),
    ];
    for (const r of x.activities ?? []) {
      if (!activityOf.has(r)) throw new Error(`${d.key}: session ${page} names no activity ${r}`);
    }
    return {
      id: id("session", x.ref ?? `#${i}`),
      ...ed,
      ...opt("activityIds", x.activities, (rs) => rs.map((r) => id("activity", r))),
      ...(billed.length ? { participants: billed } : {}),
      ...opt("label", x.label, t),
      ...(start
        ? {
            startsAt: start.toISOString(),
            endsAt: new Date(start.getTime() + (x.minutes ?? 60) * 60_000).toISOString(),
          }
        : opt("day", day)),
      ...opt("placeId", x.place, (r) => id("place", r)),
      ...opt("categoryId", x.category, (r) => id("category", r)),
      ...links(
        x.tickets
          ? [{ kind: "tickets", url: `https://tickets.example/${d.event.slug}/${page}` }]
          : undefined,
      ),
      ...tags(x.tags),
      ...opt("doorsAt", day && start ? x.doors : undefined, (time) =>
        localInstant(day!, time, tz).toISOString(),
      ),
      ...opt("priceMin", priceMin),
      ...opt("priceMax", priceMax),
      ...(x.price && !(priceMin === 0 && priceMax === undefined)
        ? { currency: d.currency ?? "EUR" }
        : {}),
      ...opt("availability", x.availability),
      ...opt("onSaleAt", x.onSaleInDays, (n) => fromToday(n, "10:00")),
      ...opt("minimumAge", x.minimumAge),
      position: i,
      ...status(x.publishInDays === undefined ? x.status : "published"),
      ...opt("publishedAt", x.publishInDays, (n) => fromToday(n, "10:00")),
      ...(x.cancelled ? { cancelledAt: new Date(now.getTime() - DAY).toISOString() } : {}),
      ...(x.postponed ? { postponedAt: new Date(now.getTime() - 2 * DAY).toISOString() } : {}),
    };
  });

  const partners: Doc[] = d.partners.map((x) => ({
    id: id("partner", x.ref),
    ...ev,
    name: { [L]: x.name },
    logoId: drawn(
      `partner-${x.ref}`,
      brandLogo(x.name, brand(x.ref)),
      tr(`${x.name} logo`, `Logo de ${x.name}`, `Logotipo de ${x.name}`),
    ),
    ...links(x.url ? [{ kind: "website", url: x.url }] : undefined),
  }));
  // A partner's tier is that year's, and so is whether it is shown: both are its entry's in the
  // edition, not the partner's.
  const partnerEntries: Doc[] = d.partners.map((x, i) => ({
    id: id("partner-entry", x.ref),
    ...ed,
    partnerId: id("partner", x.ref),
    position: i,
    ...tags(x.tier ? [x.tier] : undefined),
    ...status(x.status),
  }));
  if (d.pastEdition) {
    for (const [i, x] of d.partners.entries()) {
      if ((x.status ?? "published") !== "published") continue;
      partnerEntries.push({
        id: id("partner-entry-past", x.ref),
        editionId: pastId,
        partnerId: id("partner", x.ref),
        position: i,
        ...tags(x.tier ? [x.tier] : undefined),
        ...status(undefined),
      });
    }
  }

  const sponsors = d.partners.filter((x) => (x.status ?? "published") === "published").slice(0, 3);

  // The contest of the first promo's partner, which that promo opens and which has its own page,
  // `/form/contest`.
  const name = first(d.event.name);
  const forms: Doc[] = [];
  const contestPartner = sponsors[0];
  const contestFormId = contestPartner ? id("form", "contest") : undefined;
  if (contestPartner && contestFormId) {
    const p = contestPartner.name;
    forms.push({
      id: contestFormId,
      ...ev,
      key: "contest",
      name: `${p} contest`,
      title: tr(
        "Win two passes for next year",
        "Gagnez deux pass pour l'an prochain",
        "Gana dos abonos para el año que viene",
      ),
      intro: tr(
        `${p} offers two passes for next year's ${name} to five people. Answer below before the last day: the winners are drawn the day after and told by email.`,
        `${p} offre deux pass pour ${name} l'an prochain à cinq personnes. Répondez avant le dernier jour : le tirage a lieu le lendemain et les gagnants sont prévenus par e-mail.`,
        `${p} regala dos abonos para ${name} del año que viene a cinco personas. Responde antes del último día: el sorteo es al día siguiente y avisamos a los ganadores por correo.`,
      ),
      fields: [
        {
          key: "name",
          type: "text",
          label: tr("Your name", "Votre nom", "Tu nombre"),
          required: true,
        },
        {
          key: "email",
          type: "email",
          label: tr("Email", "E-mail", "Correo electrónico"),
          required: true,
        },
        {
          key: "day",
          type: "select",
          label: tr(
            "Which day did you like best?",
            "Quel jour avez-vous préféré ?",
            "¿Qué día te gustó más?",
          ),
          required: true,
          options: Array.from({ length: d.edition.days }, (_, i) => ({
            value: `day${i + 1}`,
            label: tr(`Day ${i + 1}`, `Jour ${i + 1}`, `Día ${i + 1}`),
          })),
        },
        {
          key: "news",
          type: "checkbox",
          label: tr(
            `Send me the news of ${p}`,
            `Recevoir les nouvelles de ${p}`,
            `Quiero recibir las novedades de ${p}`,
          ),
        },
      ],
      submitLabel: tr("Enter the draw", "Participer", "Participar"),
      successMessage: tr(
        "You are in the draw. Good luck!",
        "Vous participez au tirage. Bonne chance !",
        "Ya participas en el sorteo. ¡Suerte!",
      ),
      consentText: tr(
        `I agree that ${p} and ${name} keep my name and address to draw the winners and tell them.`,
        `J'accepte que ${p} et ${name} gardent mon nom et mon adresse pour tirer au sort les gagnants et les prévenir.`,
        `Acepto que ${p} y ${name} guarden mi nombre y mi dirección para sortear los premios y avisar a los ganadores.`,
      ),
      ...status(undefined),
    });
  }

  // Promos: the first published partners' images, in slots across the edition. The first runs in
  // the blocks and the lists and opens its partner's contest, the second on a participant's page,
  // the third on a place's and in the apps' sessions on the second day only. The apps' own
  // screens have the first two: search the first, favorites the second, and the More screen
  // both.
  const promos: Doc[] = sponsors.map((x, i) => ({
    id: id("promo", x.ref),
    ...ev,
    name: `${x.name}, ${["all weekend", "on the lineup", "on site"][i]}`,
    partnerId: id("partner", x.ref),
    imageId: {
      [L]: drawn(
        `promo-${x.ref}`,
        brandPromo(x.name, inLocale(brand(x.ref).line ?? partnerLine, L), brand(x.ref)),
        tr(
          `${x.name}, festival partner`,
          `${x.name}, partenaire du festival`,
          `${x.name}, colaborador del festival`,
        ),
      ),
    },
    ...(i === 0 && contestFormId
      ? { link: { [L]: { kind: "form", formId: contestFormId } } }
      : x.url
        ? { link: { [L]: { kind: "url", url: x.url } } }
        : {}),
  }));
  const firstBilled = billed[0] ? id("participant", billed[0].ref) : undefined;
  const firstPlace = d.places[0] ? id("place", d.places[0].ref) : undefined;
  const placements = [
    [
      { slot: "block", weight: 3 },
      { slot: "lineup", weight: 2 },
      { slot: "schedule" },
      { slot: "search" },
      { slot: "more" },
    ],
    [
      { slot: "block" },
      { slot: "places" },
      { slot: "participant", ...(firstBilled ? { targetIds: [firstBilled] } : {}) },
      { slot: "favorites" },
      { slot: "more", weight: 2 },
    ],
    [
      { slot: "block" },
      { slot: "place", ...(firstPlace ? { targetIds: [firstPlace] } : {}) },
      { slot: "session" },
    ],
  ];
  const promoEntries: Doc[] = sponsors.map((x, i) => ({
    id: id("promo-entry", x.ref),
    ...ed,
    promoId: id("promo", x.ref),
    placements: placements[i]!,
    // The third promo runs on the second day only.
    ...(i === 2
      ? {
          startsAt: localInstant(addDays(startsOn, 1), "00:00", d.edition.timeZone).toISOString(),
          endsAt: localInstant(addDays(startsOn, 2), "00:00", d.edition.timeZone).toISOString(),
        }
      : {}),
    ...status(undefined),
  }));

  // Whether a `promo@1` block has a promo to show: the website's home page and the app's home
  // screen have one if so.
  const blockSlot = promoEntries.some((e) =>
    (e.placements as { slot: string }[]).some((p) => p.slot === "block"),
  );

  const faqs: Doc[] = d.faqs.map((x, i) => ({
    id: id("faq", `#${i}`),
    ...ev,
    question: t(x.question),
    answer: t(x.answer),
    ...tags(x.tag ? [x.tag] : undefined),
    position: i,
    ...status(x.status),
  }));

  const articles: Doc[] = d.articles.map((x) => ({
    id: id("article", first(x.slug)),
    ...ev,
    ...(x.edition === false ? {} : ed),
    slug: t(x.slug),
    title: t(x.title),
    body: t(x.body),
    coverId: photograph(`article:${first(x.slug)}`, t(x.title)),
    ...opt("pinned", x.pinned),
    ...tags(x.tags),
    ...status(x.status),
    ...(x.status === "draft"
      ? {}
      : { publishedAt: new Date(now.getTime() - x.daysAgo * DAY).toISOString() }),
  }));

  // The website and the app, made of what the event has (`website.ts`, `app.ts`).
  const shown = (x: { status?: Status }) => (x.status ?? "published") === "published";
  const label = (v: T | undefined) => (v === undefined ? undefined : t(v));
  const eventName = first(d.event.name);
  const coverId = photograph("cover", everyLocale(eventName));
  // The event's own mark makes its website's logo, in the theme's colours on nothing, and its
  // app's icon and launch image, on the theme's primary colour.
  const { primary = "#1c1c22", background = "#ffffff", text = "#1c1c22" } = d.look.colors;
  const logoId = drawn(
    "logo",
    siteLogo(eventName, d.look.mark, {
      ink: primary,
      paper: background,
      text,
      face: d.look.logo ?? "wide",
    }),
    everyLocale(eventName),
  );
  const iconId = drawn(
    "icon",
    appIcon(d.look.mark, background, primary),
    everyLocale(eventName),
    true,
  );
  const splashId = drawn(
    "splash",
    launchImage(d.look.mark, background, primary),
    everyLocale(eventName),
    true,
  );
  const colors = legible(d.look.colors, (s) => {
    throw new Error(`${d.key}: ${s}`);
  });
  const lineupTagKind = d.lineup?.tagKind ?? "genre";
  const scheduleTagKind = d.schedule?.tagKind ?? lineupTagKind;
  const lineupTagLabel = label(d.lineup?.label);
  const scheduleTagLabel = label(d.schedule ? d.schedule.label : d.lineup?.label);
  const tagRow = (ref: string) => {
    const tag = d.tags.find((x) => x.ref === ref);
    if (!tag) throw new Error(`${d.key}: no tag ${ref}`);
    return { tagId: id("tag", ref), name: t(tag.name) };
  };
  const onShow = d.activities.filter(shown);
  const typesShown = d.activityTypes.flatMap((x) => {
    const count = onShow.filter((a) => a.type === x.ref).length;
    return count ? [{ id: id("activity-type", x.ref), name: t(x.namePlural), count }] : [];
  });
  const tagFilters: TagFilter[] = (d.activityFilters ?? []).map((f) => ({
    id: f.kind,
    tagKind: f.kind,
    label: t(f.label),
  }));
  const programme: Programme | undefined = d.programme && {
    name: t(d.event.activityNamePlural ?? { en: "Films", fr: "Films", es: "Películas" }),
    tagFilters,
    scheduleTagKind: d.programme.scheduleTagKind,
    scheduleTagLabel: label(d.programme.scheduleTagLabel),
    rows: d.programme.rows.map(tagRow),
    eventTypes: typesShown.filter((x) =>
      d.programme!.eventTypes.some((r) => id("activity-type", r) === x.id),
    ),
  };
  // The places sessions are at: stages on one site, else venues across a town.
  const at = new Set(d.sessions.map((x) => x.place));
  const placeKind = d.places.some((x) => at.has(x.ref) && x.kind === "stage") ? "stage" : "venue";
  const mainMap = (d.maps ?? []).find(shown);
  const edition = { id: editionId, name: yearName(startsOn), startsOn, endsOn };
  // The home's opening and its parts, with their texts in the event's languages and their
  // pictures in the library.
  const pictureOf = (key: string) => photograph(key, everyLocale(eventName));
  const video = d.hero.video;
  const hero: Hero = {
    style: d.hero.style,
    imageId: d.hero.picture ? pictureOf(d.hero.picture) : coverId,
    ...(d.hero.style === "video" && video
      ? {
          videoId: filed(
            "loop",
            loopFile(d.event.slug, video),
            `Pexels. https://www.pexels.com/video/${video.page}/`,
          ),
        }
      : {}),
    ...(d.hero.logo && d.hero.style !== "poster"
      ? {
          logoId: drawn(
            "hero-logo",
            heroLogo(eventName, d.look.mark, "#ffffff", primary),
            everyLocale(eventName),
          ),
        }
      : {}),
    shade: d.hero.shade,
    line: t(d.hero.line),
    text: label(d.hero.text),
  };
  const part = (x: DHomePart): HomePart => {
    switch (x.part) {
      case "text":
        return {
          on: x.on,
          part: "text",
          heading: label(x.heading),
          body: t(x.body),
          variant: x.variant,
          imageId: x.picture ? pictureOf(x.picture) : undefined,
          caption: label(x.caption),
          band: x.band,
          button: x.button && { label: t(x.button.label), to: x.button.to },
        };
      case "gallery":
        return {
          on: x.on,
          part: "gallery",
          heading: label(x.heading),
          variant: x.variant,
          pictures: x.pictures.map((p) => ({
            imageId: pictureOf(p.key),
            caption: label(p.caption),
          })),
        };
      case "cards":
        return {
          on: x.on,
          part: "cards",
          heading: label(x.heading),
          variant: x.variant,
          items: x.items.map((c) => ({
            ref: c.ref,
            imageId: c.picture ? pictureOf(c.picture) : undefined,
            heading: t(c.heading),
            body: label(c.body),
            to: c.to,
            label: label(c.label),
          })),
        };
      case "tickets":
        return {
          on: x.on,
          part: "tickets",
          heading: label(x.heading),
          text: label(x.text),
          items: x.items?.map((i) => ({
            name: t(i.name),
            description: label(i.description),
            price: i.price,
            priceNote: label(i.priceNote),
            highlight: i.highlight,
          })),
        };
      case "columns":
        return { on: x.on, part: "columns", band: x.band, parts: x.parts.map(part) };
      default:
        return x;
    }
  };
  const home = d.home.map(part);
  // An article is named by its slug in the default language, as its id is.
  const entityId = (kind: string, ref: string) => id(kind, ref);
  const web = festivalWebsite({
    id,
    L,
    locales,
    eventId,
    eventName,
    edition,
    city: d.event.city,
    ...(d.pastEdition ? { previous: { id: pastId, name: yearName(addDays(startsOn, -364)) } } : {}),
    hero,
    home,
    entityId,
    currency: d.currency,
    menuGroups: d.menuGroups?.map((g) => ({ label: t(g.label), pages: g.pages })),
    footerText: label(d.footer),
    logoId,
    ticketsUrl: d.edition.tickets,
    lineupTagKind,
    scheduleTagKind,
    lineupTagLabel,
    scheduleTagLabel,
    placeKind,
    otherPlaces: d.places.some((x) => x.kind === "poi" && shown(x)),
    activities: onShow.length > 0,
    news: d.articles.some(shown),
    newsCovers: d.articles.some(shown),
    faqs: d.faqs.some(shown),
    partners: d.partners.some(shown),
    tiers: d.partners.some((x) => shown(x) && x.tier),
    promo: blockSlot,
    mapId: mainMap && id("map", mainMap.ref),
    programme,
  });
  // A collection the data set shows has a page of its own, out of the menu, where its items'
  // pages live, and is listed after the questions on the information page.
  const collectionBlocks = d.collections.flatMap((c) =>
    c.shown
      ? [collectionBlock({ key: c.key, heading: t(c.shown.heading), variant: c.shown.variant })]
      : [],
  );
  const collectionPages: Doc[] = d.collections.flatMap((c, i) =>
    c.shown
      ? [
          {
            id: id("page", `collection-${c.key}`),
            ...ev,
            slug: everyLocale(c.key),
            title: t(c.shown.heading),
            blocks: [collectionBlocks[i]!],
            position: web.pages.length + i,
            status: "published",
          },
        ]
      : [],
  );
  const infoPage = web.pages.find((x) => x.id === id("page", "info"));
  if (infoPage) infoPage.blocks = [...(infoPage.blocks as Doc[]), ...collectionBlocks];
  const ownPages: Doc[] = d.pages.map((x, i) => ({
    id: id("page", first(x.slug)),
    ...ev,
    slug: t(x.slug),
    title: t(x.title),
    ...(x.body ? { blocks: [{ id: "text", type: "richText@1", props: { body: t(x.body) } }] } : {}),
    ...opt("seoDescription", x.seoDescription, t),
    ...opt("noindex", x.noindex),
    position: web.pages.length + collectionPages.length + i,
    ...status(x.status),
  }));
  // A page is written after the pages its blocks link to: the home page last.
  const pages = [...web.pages.slice(0, -1), ...collectionPages, ...ownPages, web.pages.at(-1)!];
  const footer = web.site.footer as { links: Doc[] };
  /** The festival's own font files, in the library: what the two themes name. */
  const fontFiles: { displayFileId?: string; bodyFileId?: string } = {};
  for (const role of ["display", "body"] as const) {
    const font = d.look.fontFiles?.[role];
    if (!font) continue;
    fontFiles[`${role}FileId`] = filed(
      `font-${role}`,
      fontFile(d.event.slug, font),
      `${font.name}, SIL Open Font License 1.1. ${font.source}`,
    );
  }

  const site = {
    ...web.site,
    footer: {
      ...footer,
      links: [
        ...footer.links,
        ...ownPages
          .filter((x) => x.status === "published")
          .map((x) => ({ id: x.id, link: { kind: "page", pageId: x.id } })),
      ],
    },
    detailPages: {
      ...(web.site.detailPages as Record<string, unknown>),
      ...(collectionPages.length
        ? {
            collections: Object.fromEntries(
              d.collections.flatMap((c) =>
                c.shown ? [[c.key, id("page", `collection-${c.key}`)]] : [],
              ),
            ),
          }
        : {}),
    },
    theme: {
      colors,
      fonts: { ...d.look.fonts, ...fontFiles },
      motion: "full",
      ...opt("radius", d.look.radius),
    },
    design: { id: "default", settings: d.look.wideHeader ? { wideHeader: true } : {} },
  };
  const festival = festivalApp({
    dates: editionDates(locales, edition, d.event.city),
    words: (es, en, fr) => tr(en, fr ?? en, es),
    hero,
    home,
    entityId,
    currency: d.currency,
    density: d.look.density,
    fontDesign: d.look.fontDesign,
    fonts: d.look.fonts || d.look.fontFiles ? { ...d.look.fonts, ...fontFiles } : undefined,
    tabs: d.tabs,
    placeKind,
    iconId,
    splashId,
    splashColor: primary,
    radius: d.look.radius,
    links: { tickets: d.edition.tickets, cashless: d.edition.cashless, shop: d.edition.shop },
    ...(d.edition.tickets || d.edition.cashless ? { button: { show: "automatic" as const } } : {}),
    playlistUrl: d.edition.playlist,
    festivalLinks: d.event.links ?? [],
    previewTags: (d.lineup?.preview ?? []).map(tagRow),
    blockPromo: blockSlot,
    colors,
    lineupTagKind,
    scheduleTagKind,
    lineupTagLabel,
    scheduleTagLabel,
    ...(onShow.length
      ? { activities: { count: onShow.length, types: typesShown, tagFilters } }
      : {}),
    programme,
  });
  // The collections shown are also at the end of the app's information screen.
  const app = (stored: AppDoc): AppDoc => {
    const doc = festival(stored);
    if (!collectionBlocks.length) return doc;
    return {
      ...doc,
      screens: doc.screens.map((x) => {
        if (x.id !== "info") return x;
        const kept = (x.blocks ?? []).filter((b) => !collectionBlocks.some((c) => c.id === b.id));
        return { ...x, blocks: [...kept, ...collectionBlocks] };
      }),
    };
  };

  // `key` names the item's photograph, which is in a `@cover:` value's place.
  const resolve = (v: unknown, key: string): unknown => {
    if (typeof v === "string") {
      const cover = /^@cover:(.+)$/.exec(v);
      if (cover) return photograph(key, { [L]: cover[1]! });
      const m = /^@(participant|place|session|activity):(.+)$/.exec(v);
      return m ? id(m[1]!, m[2]!) : v;
    }
    if (Array.isArray(v)) return v.map((x) => resolve(x, key));
    if (v && typeof v === "object") {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolve(x, key)]));
    }
    return v;
  };
  const collections: Doc[] = d.collections.map((c) => ({
    id: id("collection", c.key),
    ...ev,
    key: c.key,
    name: t(c.name),
    jsonSchema: c.jsonSchema,
  }));
  const items: Doc[] = d.collections.flatMap((c) =>
    c.items.map((x, i) => ({
      id: id(`item-${c.key}`, x.ref),
      collectionId: id("collection", c.key),
      ...ed,
      data: resolve(x.data, `${c.key}:${x.ref}`) as Record<string, unknown>,
      position: i,
      ...status(x.status),
    })),
  );

  // The map: written after the places and items its shapes stand for.
  const maps: Doc[] = (d.maps ?? []).map((m, i) => ({
    id: id("map", m.ref),
    ...ed,
    name: t(m.name),
    ...opt("placeId", m.venue, (r) => id("place", r)),
    bounds: m.bounds,
    center: m.center,
    zoom: m.zoom,
    ...opt("bearing", m.bearing),
    ...opt("pitch", m.pitch),
    basemap: m.basemap ?? "streets",
    ...opt("overlays", m.plan, (p) => [
      { id: "plan", imageId: plans.get(m.ref), corners: p.corners, opacity: 0.85 },
    ]),
    position: i,
    ...status(m.status),
  }));
  const target = (ref: string) => {
    const [kind, item] = ref.split(":") as [string, string];
    return kind === "place"
      ? { entity: "place", id: id("place", item) }
      : { entity: `collection:${kind}`, id: id(`item-${kind}`, item) };
  };
  const features: Doc[] = (d.maps ?? []).flatMap((m) =>
    m.features.map((f, i) => ({
      id: id(`feature-${m.ref}`, `#${i}`),
      ...ed,
      mapId: id("map", m.ref),
      geometry:
        f.shape === "point"
          ? { type: "Point", coordinates: f.points[0] }
          : f.shape === "path"
            ? { type: "LineString", coordinates: f.points }
            : { type: "Polygon", coordinates: [f.points] },
      ...opt("target", f.target, target),
      ...opt("name", f.name, t),
      ...opt("icon", f.icon),
      ...opt("color", f.color),
      ...opt("opacity", f.opacity),
      ...opt("height", f.height),
      ...opt("size", f.size),
      ...opt("minZoom", f.minZoom),
      position: i,
      ...status(f.status),
    })),
  );

  const steps = [
    { resource: "events", docs: [event] },
    { resource: "editions", docs: editions },
    // Pages first without their blocks: blocks link to pages, and pages to each other.
    { resource: "pages", docs: pages.map((x) => ({ ...x, blocks: [] })) },
    { resource: "tags", docs: tagDocs },
    { resource: "categories", docs: categories },
    ...placeLevels.map((docs) => ({ resource: "places", docs })),
    { resource: "place-entries", docs: placeEntries },
    { resource: "participants", docs: groups },
    { resource: "participants", docs: members },
    { resource: "lineup-entries", docs: lineup },
    { resource: "activity-types", docs: activityTypes },
    { resource: "activities", docs: activities },
    { resource: "activity-entries", docs: activityEntries },
    { resource: "sessions", docs: sessions },
    { resource: "partners", docs: partners },
    { resource: "partner-entries", docs: partnerEntries },
    { resource: "forms", docs: forms },
    { resource: "promos", docs: promos },
    { resource: "promo-entries", docs: promoEntries },
    { resource: "faqs", docs: faqs },
    { resource: "articles", docs: articles },
    { resource: "pages", docs: pages },
    { resource: "collections", docs: collections },
    { resource: "collection-items", docs: items },
    { resource: "maps", docs: maps },
    { resource: "map-features", docs: features },
  ].filter((s) => s.docs.length > 0);

  return {
    key: d.key,
    eventId,
    eventSlug: d.event.slug,
    editionId,
    startsOn,
    endsOn,
    country: d.event.country,
    media,
    steps,
    site,
    app,
    ...opt("extras", d.extras),
  };
}
