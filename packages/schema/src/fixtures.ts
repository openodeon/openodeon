/**
 * Fixtures: one edition of a festival in `Europe/Paris` (UTC+2 in July) over three days, whose
 * festival days start at 06:00, with sessions on several places, sessions that run past local
 * midnight, one that starts after local midnight but before UTC midnight, one with a day but no
 * time, one with no time at all, ones named by a label, by an activity or by their headliner, an
 * activity on twice, and text in English, French or both. Around it: activity types with fields
 * and roles, activities and their entries, participants (a group with a member), the lineup, places with and without
 * coordinates, categories, tags of several kinds, media, a partner, articles, FAQs, pages with blocks,
 * a form, a map with a point, a raised area and a path, the site document, the app document and a
 * custom collection. Some items are drafts or scheduled for later.
 *
 * Content in fixtures is made-up test data, not interface text.
 */
import type { BlockJson, StoredBlock } from "./blocks/define.ts";
import { blockRegistry } from "./blocks/index.ts";
import { countdownBlock } from "./blocks/countdown.ts";
import { scheduleBlock } from "./blocks/schedule.ts";
import type { App } from "./app.ts";
import { appCapabilities, capsHash, currentCapabilities } from "./capabilities.ts";
import type { Activity, ActivityEntry, ActivityType } from "./activities.ts";
import { creditsSchema, type Collection, type CollectionItem } from "./collections.ts";
import type { Edition, Event, Session } from "./entities.ts";
import type {
  Article,
  Faq,
  LineupEntry,
  PartnerEntry,
  PlaceEntry,
  Media,
  Page,
  Participant,
  Partner,
  Place,
  Tag,
  Category,
  Season,
} from "./festival.ts";
import type { Form } from "./forms.ts";
import { SITE_MEASUREMENT_DEFAULT } from "./insights.ts";
import type { EventMap, MapFeature } from "./map.ts";
import type { Promo, PromoEntry } from "./promos.ts";
import { translatablePaths } from "./locale.ts";
import { PROTOCOL } from "./protocol.ts";
import { Site as SiteEntity, type Site } from "./site.ts";
import { LAYOUT_SNAPSHOT_SCHEMA_VERSION, type LayoutSnapshot } from "./snapshot.ts";
import type { TicketType } from "./tickets.ts";

/** A fixture uuid: an 8-hex-digit prefix per entity and a number. */
const fx = (prefix: string, n: number) => `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const fixtureEvent: Event = {
  id: "e7e00000-0000-4000-8000-000000000001",
  orgId: "0a000000-0000-4000-8000-000000000001",
  name: { en: "Demo Festival", fr: "Festival démo" },
  slug: "festival-demo",
  perpetual: false,
  locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
  activityName: { en: "Show", fr: "Spectacle" },
  activityNamePlural: { en: "Shows", fr: "Spectacles" },
  schemaVersion: 1,
};

export const fixtureEdition: Edition = {
  id: "ed000000-0000-4000-8000-000000002027",
  eventId: fixtureEvent.id,
  name: { en: "Demo Festival 2027", fr: "Festival démo 2027" },
  startsOn: "2027-07-09",
  endsOn: "2027-07-11",
  timeZone: "Europe/Paris",
  dayStartsAt: "06:00",
  schemaVersion: 1,
};

// Media (organization)

const mediaId = (n: number) => fx("3ed1a000", n);

export const fixtureMedia: Media[] = [
  {
    id: mediaId(1),
    fileId: fx("f11e0000", 1),
    contentType: "image/jpeg",
    size: 182_340,
    width: 1200,
    height: 800,
    alt: {
      en: "The band on stage under blue lights",
      fr: "Le groupe sur scène sous des lumières bleues",
    },
    credit: { en: "Photo: A. Photographer" },
    schemaVersion: 1,
  },
  {
    id: mediaId(2),
    fileId: fx("f11e0000", 2),
    contentType: "application/pdf",
    size: 412_000,
    schemaVersion: 1,
  },
  {
    id: mediaId(3),
    fileId: fx("f11e0000", 3),
    contentType: "image/svg+xml",
    size: 4_120,
    width: 240,
    height: 80,
    alt: { en: "Brasserie du Coin logo" },
    schemaVersion: 1,
  },
];

// Tags (event)

const tagId = (n: number) => fx("7a900000", n);

export const fixtureTags: Tag[] = [
  {
    id: tagId(1),
    kind: "genre",
    name: { en: "Electronic", fr: "Électro" },
    position: 1,
    schemaVersion: 1,
  },
  {
    id: tagId(2),
    kind: "genre",
    name: { en: "French pop", fr: "Chanson" },
    position: 2,
    schemaVersion: 1,
  },
  {
    id: tagId(3),
    kind: "faq-category",
    name: { en: "Getting there", fr: "Accès" },
    position: 1,
    schemaVersion: 1,
  },
  {
    id: tagId(4),
    kind: "partner-tier",
    name: { en: "Main partner", fr: "Partenaire principal" },
    iconId: mediaId(3),
    position: 1,
    schemaVersion: 1,
  },
  {
    id: tagId(5),
    kind: "place-type",
    name: { en: "Food", fr: "Restauration" },
    position: 1,
    schemaVersion: 1,
  },
];

// Places and categories (edition)

const placeId = (n: number) => fx("91ace000", n);
/** Place ids by role. */
export const FIXTURE_PLACES = {
  grounds: placeId(1),
  gate: placeId(2),
  main: placeId(3),
  club: placeId(4),
  tent: placeId(5),
  food: placeId(6),
} as const;

export const fixturePlaces: Place[] = [
  {
    id: FIXTURE_PLACES.grounds,
    kind: "venue",
    name: { en: "Festival grounds", fr: "Site du festival" },
    latitude: 45.7578,
    longitude: 4.832,
    links: { en: [{ kind: "other", url: "https://maps.example/grounds" }] },
    schemaVersion: 1,
  },
  {
    id: FIXTURE_PLACES.gate,
    kind: "poi",
    parentId: FIXTURE_PLACES.grounds,
    name: { en: "Main gate", fr: "Entrée principale" },
    schemaVersion: 1,
  },
  {
    id: FIXTURE_PLACES.main,
    kind: "stage",
    parentId: FIXTURE_PLACES.grounds,
    name: { en: "Main stage", fr: "Grande scène" },
    slug: { en: "main-stage", fr: "grande-scene" },
    description: { en: "Open air, standing only.", fr: "En plein air, debout." },
    latitude: 45.7581,
    longitude: 4.8327,
    schemaVersion: 1,
  },
  {
    id: FIXTURE_PLACES.club,
    kind: "stage",
    parentId: FIXTURE_PLACES.grounds,
    name: { en: "The Club" },
    schemaVersion: 1,
  },
  {
    id: FIXTURE_PLACES.tent,
    kind: "room",
    parentId: FIXTURE_PLACES.grounds,
    name: { en: "Talks tent", fr: "Chapiteau des rencontres" },
    floorPlanId: mediaId(2),
    schemaVersion: 1,
  },
  {
    id: FIXTURE_PLACES.food,
    kind: "poi",
    parentId: FIXTURE_PLACES.grounds,
    name: { en: "Food court", fr: "Espace restauration" },
    tagIds: [tagId(5)],
    schemaVersion: 1,
  },
];

/** Every fixture place is in the fixture edition, in the order above. The food court is not shown yet. */
export const fixturePlaceEntries: PlaceEntry[] = fixturePlaces.map((p, i) => ({
  id: fx("91e00000", i + 1),
  editionId: fixtureEdition.id,
  placeId: p.id,
  position: i,
  status: p.id === FIXTURE_PLACES.food ? "draft" : "published",
  schemaVersion: 1,
}));

// The map (edition)

/** Map ids by role. `ground` is the id the `map@1` block's `full` fixture names. */
export const FIXTURE_MAPS = { ground: fx("3a900000", 1) } as const;

export const fixtureMaps: EventMap[] = [
  {
    id: FIXTURE_MAPS.ground,
    name: { en: "Site map", fr: "Plan du site" },
    placeId: FIXTURE_PLACES.grounds,
    bounds: { west: 4.826, south: 45.754, east: 4.838, north: 45.762 },
    center: { latitude: 45.7578, longitude: 4.832 },
    zoom: 16.5,
    bearing: 15,
    pitch: 30,
    basemap: "streets",
    overlays: [
      {
        id: "plan",
        imageId: mediaId(1),
        corners: [
          [4.8295, 45.7595],
          [4.8345, 45.7595],
          [4.8345, 45.7565],
          [4.8295, 45.7565],
        ],
        opacity: 0.8,
      },
    ],
    tiles: {
      state: "ready",
      name: "5d1c0f9a2b3e4d5c6b7a8f9e0d1c2b3a4f5e6d7c8b9a0f1e2d3c4b5a6f7e8d9c",
      size: 3_481_220,
      attribution: "© OpenStreetMap contributors",
    },
    position: 0,
    status: "published",
    schemaVersion: 1,
  },
];

/** Feature ids by role. */
export const FIXTURE_MAP_FEATURES = {
  gate: fx("fea70000", 1),
  main: fx("fea70000", 2),
  path: fx("fea70000", 3),
} as const;

export const fixtureMapFeatures: MapFeature[] = [
  // A point standing for a place: name and page are the gate's.
  {
    id: FIXTURE_MAP_FEATURES.gate,
    mapId: FIXTURE_MAPS.ground,
    geometry: { type: "Point", coordinates: [4.8312, 45.7569] },
    target: { entity: "place", id: FIXTURE_PLACES.gate },
    icon: "entrance",
    size: "l",
    position: 2,
    status: "published",
    schemaVersion: 1,
  },
  // A raised area standing for the main stage, its ring closed.
  {
    id: FIXTURE_MAP_FEATURES.main,
    mapId: FIXTURE_MAPS.ground,
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [4.8323, 45.7583],
          [4.8331, 45.7583],
          [4.8331, 45.7579],
          [4.8323, 45.7579],
          [4.8323, 45.7583],
        ],
      ],
    },
    target: { entity: "place", id: FIXTURE_PLACES.main },
    color: "#E4572E",
    opacity: 0.8,
    height: 12,
    base: 2,
    position: 1,
    status: "published",
    schemaVersion: 1,
  },
  // Scenery: a path with a name of its own, shown from zoom 15.
  {
    id: FIXTURE_MAP_FEATURES.path,
    mapId: FIXTURE_MAPS.ground,
    geometry: {
      type: "LineString",
      coordinates: [
        [4.8312, 45.7569],
        [4.8318, 45.7574],
        [4.8327, 45.7579],
      ],
    },
    name: { en: "River walk", fr: "Promenade du fleuve" },
    color: "#3A7CA5",
    showLabel: true,
    minZoom: 15,
    position: 0,
    status: "published",
    schemaVersion: 1,
  },
];

const categoryId = (n: number) => fx("7aac0000", n);
/** Category ids by role. */
export const FIXTURE_CATEGORIES = { music: categoryId(1), talks: categoryId(2) } as const;

export const fixtureCategories: Category[] = [
  {
    id: FIXTURE_CATEGORIES.music,
    name: { en: "Music", fr: "Musique" },
    color: "#d33f49",
    position: 1,
    schemaVersion: 1,
  },
  {
    id: FIXTURE_CATEGORIES.talks,
    name: { en: "Talks", fr: "Rencontres" },
    position: 2,
    schemaVersion: 1,
  },
];

/**
 * A venue's seasons, with the summer between them: the fixtures' event is a festival, so no seed
 * writes them. Block fixtures marked `venue` render with them.
 */
export const fixtureSeasons: Season[] = [
  {
    id: fx("5ea50000", 1),
    name: { en: "2026/27", fr: "Saison 2026-2027" },
    startsOn: "2026-09-01",
    endsOn: "2027-06-30",
    schemaVersion: 1,
  },
  {
    id: fx("5ea50000", 2),
    name: { en: "2027/28", fr: "Saison 2027-2028" },
    startsOn: "2027-09-01",
    endsOn: "2028-06-30",
    schemaVersion: 1,
  },
];

// Participants (event) and the lineup (edition)

const participantId = (n: number) => fx("9a470000", n);

export const fixtureParticipants: Participant[] = [
  {
    id: participantId(1),
    kind: "group",
    name: { fr: "Les Étoiles" },
    slug: { fr: "les-etoiles" },
    bio: {
      fr: "Quatuor lyonnais de chanson électrique.",
      en: "Electric chanson quartet from Lyon.",
    },
    imageId: mediaId(1),
    links: {
      en: [
        { kind: "website", url: "https://les-etoiles.example" },
        { kind: "music", url: "https://music.example/les-etoiles", label: "Listen" },
      ],
    },
    details: {
      en: [
        { label: "From", value: "Lyon" },
        { label: "Members", value: "4" },
      ],
      fr: [
        { label: "Origine", value: "Lyon" },
        { label: "Membres", value: "4" },
      ],
    },
    tagIds: [tagId(2)],
    schemaVersion: 1,
  },
  {
    id: participantId(2),
    kind: "person",
    name: { en: "Camille Roy" },
    slug: { en: "camille-roy" },
    sortName: "Roy, Camille",
    memberOfId: participantId(1),
    schemaVersion: 1,
  },
  {
    id: participantId(3),
    kind: "person",
    name: { en: "Aurore" },
    tagIds: [tagId(1)],
    links: { en: [{ kind: "social", url: "https://social.example/aurore" }] },
    schemaVersion: 1,
  },
  {
    id: participantId(4),
    kind: "person",
    name: { en: "Léa Martin" },
    sortName: "Martin, Léa",
    bio: { en: "Production manager." },
    schemaVersion: 1,
  },
  {
    // On the lineup, not announced yet (`fixtureLineup`).
    id: participantId(5),
    kind: "group",
    name: { en: "Surprise guest", fr: "Invité surprise" },
    schemaVersion: 1,
  },
];

export const fixtureLineup: LineupEntry[] = [
  {
    id: fx("11e00000", 1),
    editionId: fixtureEdition.id,
    participantId: participantId(1),
    position: 1,
    rank: 1,
    status: "published",
    schemaVersion: 1,
  },
  {
    id: fx("11e00000", 2),
    editionId: fixtureEdition.id,
    participantId: participantId(3),
    position: 2,
    rank: 2,
    tagIds: [tagId(2)],
    status: "published",
    schemaVersion: 1,
  },
  {
    id: fx("11e00000", 3),
    editionId: fixtureEdition.id,
    participantId: participantId(4),
    position: 3,
    status: "published",
    schemaVersion: 1,
  },
  {
    // Not announced yet.
    id: fx("11e00000", 4),
    editionId: fixtureEdition.id,
    participantId: participantId(5),
    position: 4,
    status: "draft",
    schemaVersion: 1,
  },
];

// Activity types and activities (event), their entries (edition)

const activityTypeId = (n: number) => fx("ac770000", n);
const activityId = (n: number) => fx("ac710000", n);

export const fixtureActivityTypes: ActivityType[] = [
  {
    id: activityTypeId(1),
    name: { en: "Talk", fr: "Rencontre" },
    namePlural: { en: "Talks", fr: "Rencontres" },
    jsonSchema: {
      type: "object",
      properties: {
        level: { type: "string", title: "Level", enum: ["beginner", "advanced"] },
        topics: {
          type: "array",
          title: "Topics",
          items: { type: "string", enum: ["live", "mixing", "production"] },
          uniqueItems: true,
        },
      },
      "x-odeon-order": ["level", "topics"],
    },
    roles: [
      { key: "speaker", label: { en: "Speaker", fr: "Intervenant" } },
      { key: "moderator", label: { en: "Moderator", fr: "Modération" } },
    ],
    position: 1,
    schemaVersion: 1,
  },
  {
    id: activityTypeId(2),
    name: { en: "Show", fr: "Spectacle" },
    namePlural: { en: "Shows", fr: "Spectacles" },
    sessionsName: { en: "Performances", fr: "Représentations" },
    jsonSchema: {
      type: "object",
      properties: {
        country: { type: "string", title: "Country", "x-odeon-translatable": true },
        credits: creditsSchema("Credits", true),
      },
      "x-odeon-order": ["country", "credits"],
    },
    roles: [{ key: "lead", label: { en: "Lead", fr: "Rôle principal" } }],
    position: 2,
    schemaVersion: 1,
  },
];

export const fixtureActivities: Activity[] = [
  {
    id: activityId(1),
    activityTypeId: activityTypeId(1),
    title: { en: "Making of the festival", fr: "Les coulisses du festival" },
    description: {
      en: "How a festival gets built in ten days.",
      fr: "Comment on monte un festival en dix jours.",
    },
    participants: [{ participantId: participantId(4), role: "speaker" }],
    schemaVersion: 1,
  },
  {
    id: activityId(2),
    activityTypeId: activityTypeId(1),
    title: { en: "Sound engineering 101" },
    slug: { en: "sound-engineering-101", fr: "sonorisation-101" },
    description: { fr: "Une introduction à la sonorisation en direct." },
    data: { level: "beginner", topics: ["live", "mixing"] },
    durationMinutes: 60,
    links: { en: [{ kind: "video", url: "https://video.example/sound-101" }] },
    schemaVersion: 1,
  },
  {
    // On twice: alone, then at the closing concert.
    id: activityId(3),
    activityTypeId: activityTypeId(2),
    title: { en: "Midnight Choir", fr: "Chœur de minuit" },
    imageId: mediaId(1),
    data: {
      country: { en: "France", fr: "France" },
      credits: {
        en: [{ role: "Conductor", names: ["Inès Laurent"] }],
        fr: [{ role: "Direction", names: ["Inès Laurent"] }],
      },
    },
    durationMinutes: 60,
    tagIds: [tagId(1)],
    schemaVersion: 1,
  },
  {
    id: activityId(4),
    activityTypeId: activityTypeId(2),
    title: { en: "Summer opera", fr: "Opéra d'été" },
    imageId: mediaId(1),
    durationMinutes: 150,
    minimumAge: 8,
    participants: [{ participantId: participantId(3), role: "lead" }],
    schemaVersion: 1,
  },
  {
    // No type; in the edition, not announced yet (`fixtureActivityEntries`).
    id: activityId(5),
    title: { en: "Night shorts", fr: "Courts de nuit" },
    schemaVersion: 1,
  },
];

export const fixtureActivityEntries: ActivityEntry[] = fixtureActivities.map((a, i) => ({
  id: fx("ac7e0000", i + 1),
  editionId: fixtureEdition.id,
  activityId: a.id,
  position: i + 1,
  ...(a.id === activityId(3) ? { tagIds: [tagId(2)] } : {}),
  status: a.id === activityId(5) ? "draft" : "published",
  schemaVersion: 1,
}));

// Sessions (edition)

const id = (n: number) => fx("5e550000", n);
const { gate, main, club, tent } = FIXTURE_PLACES;
const { music, talks } = FIXTURE_CATEGORIES;
const live = { position: 0, status: "published", schemaVersion: 1 } as const;

export const fixtureSessions: Session[] = [
  // Friday 9 July (Paris)
  {
    id: id(1),
    label: { en: "Doors open", fr: "Ouverture des portes" },
    startsAt: "2027-07-09T14:00:00Z",
    endsAt: "2027-07-09T14:30:00Z",
    placeId: gate,
    ...live,
  },
  {
    id: id(2),
    startsAt: "2027-07-09T15:00:00Z",
    endsAt: "2027-07-09T16:00:00Z",
    activityIds: [activityId(1)],
    placeId: tent,
    categoryId: talks,
    ...live,
  },
  {
    id: id(3),
    startsAt: "2027-07-09T19:00:00Z",
    endsAt: "2027-07-09T20:30:00Z",
    participants: [{ participantId: participantId(1), billing: "headliner" }],
    placeId: main,
    categoryId: music,
    tagIds: [tagId(2)],
    ...live,
  },
  {
    // 23:00 → 01:00 local: runs past local midnight.
    id: id(4),
    label: { en: "Night Shift" },
    startsAt: "2027-07-09T21:00:00Z",
    endsAt: "2027-07-09T23:00:00Z",
    placeId: club,
    categoryId: music,
    ...live,
  },
  // Saturday 10 July (Paris), or Friday's night as a festival day (before 06:00)
  {
    // 00:30 → 02:30 local on Saturday, but Friday in UTC and as a festival day.
    id: id(5),
    startsAt: "2027-07-09T22:30:00Z",
    endsAt: "2027-07-10T00:30:00Z",
    participants: [{ participantId: participantId(3), billing: "headliner" }],
    placeId: club,
    categoryId: music,
    ...live,
  },
  {
    id: id(6),
    label: { en: "Exhibition match", fr: "Match d'exhibition" },
    startsAt: "2027-07-10T12:00:00Z",
    endsAt: "2027-07-10T13:30:00Z",
    placeId: tent,
    ...live,
  },
  {
    id: id(7),
    startsAt: "2027-07-10T14:00:00Z",
    endsAt: "2027-07-10T15:00:00Z",
    activityIds: [activityId(2)],
    placeId: tent,
    categoryId: talks,
    ...live,
  },
  {
    // 23:30 → 00:30 local: runs past local midnight.
    id: id(8),
    startsAt: "2027-07-10T21:30:00Z",
    endsAt: "2027-07-10T22:30:00Z",
    activityIds: [activityId(3)],
    placeId: main,
    categoryId: music,
    ...live,
  },
  // Sunday 11 July (Paris)
  {
    // The choir's second performance, with a guest and a label of its own.
    id: id(9),
    label: { en: "Closing concert", fr: "Concert de clôture" },
    startsAt: "2027-07-11T18:00:00Z",
    endsAt: "2027-07-11T20:00:00Z",
    activityIds: [activityId(3)],
    participants: [{ participantId: participantId(1), billing: "support" }],
    placeId: main,
    categoryId: music,
    ...live,
  },
  {
    // 23:45 → 00:15 local.
    id: id(10),
    label: { en: "Last shuttle", fr: "Dernière navette" },
    startsAt: "2027-07-11T21:45:00Z",
    endsAt: "2027-07-11T22:15:00Z",
    placeId: gate,
    ...live,
  },
  {
    // The day is known, the time is not.
    id: id(11),
    label: { en: "Secret set", fr: "Set surprise" },
    day: "2027-07-10",
    placeId: main,
    categoryId: music,
    ...live,
  },
  {
    // Neither day nor time.
    id: id(12),
    label: { en: "Silent disco", fr: "Silent disco" },
    placeId: club,
    ...live,
    position: 1,
  },
  {
    // Named after its headliner, with a support act.
    id: id(13),
    startsAt: "2027-07-11T15:00:00Z",
    endsAt: "2027-07-11T16:00:00Z",
    participants: [
      { participantId: participantId(1), billing: "headliner" },
      { participantId: participantId(3), billing: "support" },
    ],
    placeId: main,
    categoryId: music,
    ...live,
  },
];

/**
 * The shows of the fixture event as a venue, beside the festival's sessions: one or two a fortnight
 * from May to November 2027 (Paris), in both seasons and the summer between them, with doors,
 * prices, ticket links, every status, a picture from its activity and one from its participant. Only
 * block fixtures marked `venue` render with them; no seed writes them.
 */
export const fixtureVenueSessions: Session[] = [
  {
    id: id(101),
    label: { en: "Spring gala", fr: "Gala de printemps" },
    startsAt: "2027-05-14T17:30:00Z",
    endsAt: "2027-05-14T20:00:00Z",
    doorsAt: "2027-05-14T17:00:00Z",
    priceMin: 25,
    priceMax: 40,
    currency: "EUR",
    links: { en: [{ kind: "tickets", url: "https://tickets.example/spring-gala" }] },
    placeId: main,
    categoryId: music,
    ...live,
  },
  {
    id: id(102),
    label: { en: "String quartet", fr: "Quatuor à cordes" },
    startsAt: "2027-05-28T18:00:00Z",
    endsAt: "2027-05-28T19:30:00Z",
    availability: "soldOut",
    placeId: club,
    categoryId: music,
    ...live,
  },
  {
    id: id(103),
    label: { en: "Poetry night", fr: "Nuit de la poésie" },
    startsAt: "2027-06-11T17:00:00Z",
    endsAt: "2027-06-11T19:00:00Z",
    placeId: tent,
    categoryId: talks,
    ...live,
  },
  {
    // Its participant's picture.
    id: id(104),
    startsAt: "2027-06-25T18:30:00Z",
    endsAt: "2027-06-25T20:00:00Z",
    participants: [{ participantId: participantId(1), billing: "headliner" }],
    placeId: main,
    categoryId: music,
    tagIds: [tagId(2)],
    ...live,
  },
  {
    id: id(105),
    startsAt: "2027-07-16T18:00:00Z",
    activityIds: [activityId(4)],
    endsAt: "2027-07-16T20:30:00Z",
    doorsAt: "2027-07-16T17:30:00Z",
    priceMin: 30,
    currency: "EUR",
    availability: "fewLeft",
    links: { en: [{ kind: "tickets", url: "https://tickets.example/summer-opera" }] },
    placeId: main,
    categoryId: music,
    ...live,
  },
  {
    // A second show the same evening.
    id: id(106),
    label: { en: "Meet the singers", fr: "Rencontre avec les chanteurs" },
    startsAt: "2027-07-16T20:45:00Z",
    endsAt: "2027-07-16T21:30:00Z",
    priceMin: 0,
    placeId: tent,
    categoryId: talks,
    ...live,
  },
  {
    id: id(107),
    label: { en: "Open-air cinema", fr: "Cinéma en plein air" },
    startsAt: "2027-07-23T19:30:00Z",
    endsAt: "2027-07-23T21:30:00Z",
    postponedAt: "2027-07-01T09:00:00Z",
    placeId: tent,
    ...live,
  },
  {
    id: id(108),
    label: { en: "Brass night", fr: "Nuit des cuivres" },
    startsAt: "2027-08-06T18:00:00Z",
    endsAt: "2027-08-06T20:00:00Z",
    placeId: main,
    categoryId: music,
    tagIds: [tagId(1)],
    ...live,
  },
  {
    id: id(109),
    label: { en: "Late summer jam", fr: "Bœuf de fin d'été" },
    startsAt: "2027-08-20T18:00:00Z",
    endsAt: "2027-08-20T21:00:00Z",
    placeId: club,
    categoryId: music,
    ...live,
  },
  {
    id: id(110),
    label: { en: "Season opening", fr: "Ouverture de saison" },
    startsAt: "2027-09-10T17:30:00Z",
    endsAt: "2027-09-10T20:00:00Z",
    doorsAt: "2027-09-10T17:00:00Z",
    priceMin: 0,
    placeId: main,
    categoryId: music,
    ...live,
  },
  {
    id: id(111),
    label: { en: "The new season, told", fr: "La nouvelle saison racontée" },
    startsAt: "2027-09-24T17:00:00Z",
    endsAt: "2027-09-24T18:00:00Z",
    placeId: tent,
    categoryId: talks,
    ...live,
  },
  {
    id: id(112),
    label: { en: "Piano recital", fr: "Récital de piano" },
    startsAt: "2027-10-08T18:00:00Z",
    endsAt: "2027-10-08T19:30:00Z",
    cancelledAt: "2027-09-20T08:00:00Z",
    placeId: club,
    categoryId: music,
    ...live,
  },
  {
    id: id(113),
    label: { en: "Jazz trio", fr: "Trio de jazz" },
    startsAt: "2027-10-22T18:00:00Z",
    endsAt: "2027-10-22T20:00:00Z",
    priceMin: 18,
    priceMax: 24,
    currency: "EUR",
    links: { en: [{ kind: "tickets", url: "https://tickets.example/jazz-trio" }] },
    placeId: club,
    categoryId: music,
    ...live,
  },
  {
    // 20:00 in Paris: winter time.
    id: id(114),
    label: { en: "Autumn choir", fr: "Chœur d'automne" },
    startsAt: "2027-11-05T19:00:00Z",
    endsAt: "2027-11-05T20:30:00Z",
    participants: [{ participantId: participantId(3), billing: "headliner" }],
    placeId: main,
    categoryId: music,
    ...live,
  },
];

// Partners, articles, FAQs and pages

export const fixturePartners: Partner[] = [
  {
    id: fx("ba470000", 1),
    name: { en: "Brasserie du Coin" },
    logoId: mediaId(3),
    links: { en: [{ kind: "website", url: "https://brasserie.example" }] },
    tagIds: [tagId(4)],
    schemaVersion: 1,
  },
];

export const fixturePartnerEntries: PartnerEntry[] = [
  {
    id: fx("ba4e0000", 1),
    editionId: fixtureEdition.id,
    partnerId: fixturePartners[0]!.id,
    position: 1,
    status: "published",
    schemaVersion: 1,
  },
];

// Promos: the partner's logo, 240 × 80, is wide enough for a promo.

export const fixturePromos: Promo[] = [
  {
    id: fx("9b0a0000", 1),
    name: "Brasserie, all weekend",
    partnerId: fixturePartners[0]!.id,
    imageId: { en: mediaId(3) },
    link: { en: { kind: "url", url: "https://brasserie.example/festival" } },
    schemaVersion: 1,
  },
];

export const fixturePromoEntries: PromoEntry[] = [
  {
    id: fx("9b0e0000", 1),
    editionId: fixtureEdition.id,
    promoId: fixturePromos[0]!.id,
    placements: [
      { slot: "block", weight: 1 },
      { slot: "lineup", weight: 2 },
      { slot: "place", weight: 1, targetIds: [placeId(1)] },
      { slot: "search", weight: 1 },
    ],
    status: "published",
    schemaVersion: 1,
  },
];

export const fixtureArticles: Article[] = [
  {
    id: fx("a471c1e0", 1),
    editionId: fixtureEdition.id,
    slug: { en: "lineup-announced", fr: "programmation-annoncee" },
    title: { en: "The 2027 lineup is out", fr: "La programmation 2027 est là" },
    body: { en: "Three days, four stages.", fr: "Trois jours, quatre scènes." },
    coverId: mediaId(1),
    pinned: true,
    seoTitle: { en: "Lineup 2027" },
    seoDescription: { en: "Everyone playing the Demo Festival in 2027." },
    seoImageId: mediaId(1),
    tagIds: [tagId(2)],
    status: "published",
    publishedAt: "2027-03-01T09:00:00Z",
    schemaVersion: 1,
  },
  {
    // Scheduled: published, but not public before its time.
    id: fx("a471c1e0", 2),
    slug: { en: "see-you-next-year" },
    title: { en: "See you next year" },
    status: "published",
    publishedAt: "2027-07-12T08:00:00Z",
    schemaVersion: 1,
  },
];

export const fixtureFaqs: Faq[] = [
  {
    id: fx("faa00000", 1),
    question: { en: "Can I bring water?", fr: "Puis-je apporter de l'eau ?" },
    answer: {
      en: "Yes, in a plastic bottle of up to **1 litre**.",
      fr: "Oui, dans une bouteille en plastique d'**1 litre** au plus.",
    },
    tagIds: [tagId(3)],
    position: 1,
    status: "published",
    schemaVersion: 1,
  },
  {
    id: fx("faa00000", 2),
    question: { en: "Where do I get my wristband?" },
    answer: { en: "At the main gate." },
    links: { en: [{ kind: "tickets", url: "https://tickets.example/demo-2027" }] },
    tagIds: [tagId(3)],
    position: 2,
    status: "draft",
    schemaVersion: 1,
  },
];

export const fixturePages: Page[] = [
  {
    id: fx("9a9e0000", 1),
    slug: { en: "practical-info", fr: "infos-pratiques" },
    title: { en: "Practical information", fr: "Infos pratiques" },
    seoDescription: { en: "Getting there, opening hours, what to bring." },
    // Every fixture of every block: ids are unique across them.
    blocks: blockRegistry.all().flatMap((d) => d.fixtures.map((f) => f.block)) as Page["blocks"],
    position: 1,
    status: "published",
    schemaVersion: 1,
  },
  {
    id: fx("9a9e0000", 2),
    slug: { en: "legal" },
    title: { en: "Legal notice", fr: "Mentions légales" },
    noindex: true,
    blocks: [
      {
        id: "legal-text",
        type: "richText@1",
        props: { body: { en: "Published by Demo Festival.", fr: "Édité par Festival démo." } },
      },
    ],
    position: 2,
    status: "published",
    schemaVersion: 1,
  },
];

// A custom collection (event) and its items

export const fixtureCollection: Collection = {
  id: fx("c0110000", 1),
  key: "food-trucks",
  name: { en: "Food trucks", fr: "Food trucks" },
  jsonSchema: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    properties: {
      name: { type: "string", title: "Name", minLength: 1, "x-odeon-role": "title" },
      menu: {
        type: "string",
        title: "Menu",
        "x-odeon-translatable": true,
        maxLength: 500,
        "x-odeon-role": "text",
      },
      placeId: { type: "string", title: "Pitch", "x-odeon-ref": "place" },
      vegetarian: { type: "boolean", title: "Vegetarian" },
      priceFrom: { type: "number", title: "Price from", minimum: 0 },
      cuisines: {
        type: "array",
        title: "Cuisines",
        items: { type: "string", enum: ["burgers", "crepes", "vegan"] },
      },
    },
    required: ["name"],
    additionalProperties: false,
  },
  schemaVersion: 1,
};

export const fixtureCollectionItems: CollectionItem[] = [
  {
    id: fx("c0111000", 1),
    collectionId: fixtureCollection.id,
    editionId: fixtureEdition.id,
    data: {
      name: "La Crêpe Mobile",
      menu: { en: "Sweet and savoury crêpes.", fr: "Crêpes sucrées et salées." },
      placeId: FIXTURE_PLACES.food,
      vegetarian: true,
      priceFrom: 4.5,
      cuisines: ["crepes"],
    },
    position: 1,
    status: "published",
    schemaVersion: 1,
  },
  {
    id: fx("c0111000", 2),
    collectionId: fixtureCollection.id,
    editionId: fixtureEdition.id,
    data: {
      name: "Burger Bus",
      menu: { en: "Burgers, also vegan." },
      cuisines: ["burgers", "vegan"],
    },
    position: 2,
    status: "draft",
    schemaVersion: 1,
  },
];

// A form (event)

export const fixtureForm: Form = {
  id: fx("f0a00000", 1),
  key: "contact",
  name: "Contact",
  fields: [
    {
      key: "name",
      type: "text",
      label: { en: "Your name", fr: "Votre nom" },
      placeholder: { en: "Ada Lovelace", fr: "Ada Lovelace" },
      required: true,
    },
    { key: "email", type: "email", label: { en: "Email", fr: "E-mail" }, required: true },
    {
      key: "phone",
      type: "phone",
      label: { en: "Phone", fr: "Téléphone" },
      help: { en: "Only if you prefer a call.", fr: "Seulement si vous préférez un appel." },
    },
    { key: "question", type: "step", label: { en: "Your question", fr: "Votre question" } },
    {
      key: "topic",
      type: "select",
      display: "radio",
      label: { en: "Topic", fr: "Sujet" },
      options: [
        { value: "tickets", label: { en: "Tickets", fr: "Billetterie" } },
        { value: "press", label: { en: "Press" } },
      ],
    },
    {
      key: "tickets",
      type: "number",
      label: { en: "How many tickets?", fr: "Combien de billets ?" },
      min: 1,
      max: 10,
      showIf: { field: "topic", in: ["tickets"] },
    },
    {
      key: "days",
      type: "multiselect",
      label: { en: "Days you are coming", fr: "Vos jours de présence" },
      options: [
        { value: "friday", label: { en: "Friday", fr: "Vendredi" } },
        { value: "saturday", label: { en: "Saturday", fr: "Samedi" } },
        { value: "sunday", label: { en: "Sunday", fr: "Dimanche" } },
      ],
    },
    { key: "arrival", type: "date", label: { en: "Arrival date", fr: "Date d'arrivée" } },
    {
      key: "answer_time",
      type: "info",
      label: { en: "When we answer", fr: "Notre délai de réponse" },
      help: {
        en: "We answer within two working days.",
        fr: "Nous répondons sous deux jours ouvrés.",
      },
    },
    { key: "message", type: "textarea", label: { en: "Message", fr: "Message" }, required: true },
    {
      key: "newsletter",
      type: "checkbox",
      label: { en: "Send me news", fr: "Recevoir les nouvelles" },
    },
  ],
  submitLabel: { en: "Send", fr: "Envoyer" },
  successMessage: {
    en: "Thank you, we will answer **soon**.",
    fr: "Merci, nous répondrons **vite**.",
  },
  successButtonLabel: { en: "Back to the programme", fr: "Retour au programme" },
  successButtonUrl: "/programme",
  closedMessage: { en: "This form is closed.", fr: "Ce formulaire est fermé." },
  consentText: {
    en: "I accept the [privacy notice](https://festival.example/privacy).",
    fr: "J'accepte la [politique de confidentialité](https://festival.example/privacy).",
  },
  status: "published",
  schemaVersion: 1,
};

// Ticket types of the edition: a pass, and a session ticket its sessions' price lists price.
export const fixtureTicketTypes: TicketType[] = [
  {
    id: fx("7c700000", 1),
    name: { en: "Festival pass", fr: "Pass festival" },
    description: { en: "Every day, every stage.", fr: "Tous les jours, toutes les scènes." },
    kind: "admission",
    scope: "edition",
    price: 18900,
    taxRate: 10,
    maxPerOrder: 6,
    personalized: true,
    position: 1,
    status: "published",
    schemaVersion: 1,
  },
  {
    id: fx("7c700000", 2),
    name: { en: "Adult", fr: "Adulte" },
    kind: "admission",
    scope: "session",
    price: 1200,
    taxRate: 10,
    saleFrom: "2027-05-01T08:00:00Z",
    position: 2,
    status: "published",
    schemaVersion: 1,
  },
];

// The site document (event)

export const fixtureSite: Site = {
  title: { en: "Demo Festival", fr: "Festival démo" },
  homePageId: fixturePages[0]!.id,
  logoId: mediaId(2),
  seoDescription: {
    en: "Three days of music by the lake.",
    fr: "Trois jours de musique au bord du lac.",
  },
  theme: {
    colors: {
      background: "#0a0a0a",
      surface: "#171717",
      surfaceRaised: "#262626",
      text: "#fafafa",
      muted: "#a3a3a3",
      primary: "#ff3d8b",
      onPrimary: "#0a0a0a",
      accent: "#ffd23f",
      onAccent: "#0a0a0a",
    },
    fonts: { display: "unbounded" },
    radius: "large",
    motion: "subtle",
  },
  design: { id: "default", settings: { wideHeader: true } },
  navigation: [
    { id: "info", link: { kind: "page", pageId: fixturePages[0]!.id }, children: [] },
    {
      id: "more",
      label: { en: "More", fr: "Plus" },
      children: [
        { id: "legal", link: { kind: "page", pageId: fixturePages[1]!.id } },
        {
          id: "main-stage",
          link: {
            kind: "entity",
            entity: "place",
            id: FIXTURE_PLACES.main,
            label: { en: "Main stage", fr: "Grande scène" },
          },
        },
      ],
    },
  ],
  footer: {
    text: { en: "Made with *openodeon*.", fr: "Fait avec *openodeon*." },
    links: [
      { id: "legal", link: { kind: "page", pageId: fixturePages[1]!.id } },
      { id: "mail", link: { kind: "email", email: "hello@festival.example" } },
    ],
  },
  headerButton: {
    kind: "url",
    url: "https://tickets.example/demo-2027",
    label: { en: "Tickets", fr: "Billets" },
  },
  redirects: [
    { from: "/infos", to: "/practical-info" },
    { from: "/blog/*", to: "https://blog.festival.example/*" },
  ],
  detailPages: { articles: fixturePages[0]!.id },
  schemaVersion: 1,
};

// The app document (event)

export const fixtureApp: App = {
  name: { en: "Demo Festival", fr: "Festival démo" },
  iconId: mediaId(2),
  homeScreenId: "home",
  // The schedule screen comes first: a shell without a tab bar shows the first screen.
  screens: [
    {
      id: "programme",
      title: { en: "Schedule", fr: "Programme" },
      blocks: [
        {
          id: "schedule-upcoming",
          type: "schedule@1",
          variant: "list",
          props: {
            query: { source: "sessions", filter: { when: "upcoming" }, sort: "start" },
            groupBy: "day",
          },
        },
      ],
    },
    {
      id: "home",
      title: { en: "Home", fr: "Accueil" },
      blocks: [
        ...countdownBlock.fixtures.map((f) => f.block),
        ...scheduleBlock.fixtures.map((f) => f.block),
      ],
    },
    {
      id: "faq",
      title: { en: "Questions", fr: "Questions" },
      blocks: [
        {
          id: "faq",
          type: "faq@1",
          props: { query: { source: "faqs", sort: "position" } },
        },
      ],
    },
  ],
  tabs: [
    { id: "home", screenId: "home", icon: "home" },
    {
      id: "programme",
      screenId: "programme",
      label: { en: "Lineup & times", fr: "Horaires" },
      icon: "calendar",
    },
  ],
  more: [{ id: "faq", screenId: "faq", icon: "question" }],
  theme: {
    colors: {
      background: "#ffffff",
      surface: "#f5f5f5",
      text: "#0a0a0a",
      muted: "#525252",
      primary: "#c2185b",
      onPrimary: "#ffffff",
    },
    radius: "large",
    density: "regular",
    fontDesign: "rounded",
    motion: "subtle",
  },
  measurement: "ask",
  schemaVersion: 1,
};

// Layout snapshots

/** Picks the translatable values at `path` for the first locale of `chain` that has one. */
function pick(value: unknown, path: string[], chain: readonly string[]): void {
  if (value === null || typeof value !== "object") return;
  const [head, ...rest] = path;
  if (head === "*") {
    if (Array.isArray(value)) for (const item of value) pick(item, path.slice(1), chain);
    return;
  }
  const holder = value as Record<string, unknown>;
  const child = holder[head!];
  if (child === undefined) return;
  if (rest.length > 0) return pick(child, rest, chain);
  const locale = chain.find((l) => (child as Record<string, unknown>)[l] !== undefined);
  if (locale === undefined) delete holder[head!];
  else holder[head!] = (child as Record<string, unknown>)[locale];
}

/** A copy of `value` with the translatable values at `paths` flattened through `chain`. */
function flattened<T>(value: T, paths: readonly string[], chain: readonly string[]): T {
  const out = structuredClone(value);
  for (const p of paths) pick(out, p.split("."), chain);
  return out;
}

/** A stored fixture block as a snapshot of `chain`'s first locale carries it. */
function wireBlock(block: StoredBlock, chain: readonly string[]): BlockJson {
  const { children, props, ...rest } = block;
  return {
    ...rest,
    props: flattened(props, blockRegistry.get(block.type)!.translatable, chain),
    ...(children ? { children: children.map((c) => wireBlock(c, chain)) } : {}),
  };
}

const FR_CHAIN = ["fr", fixtureEvent.locales.defaultLocale];

const fixtureSnapshotBase = {
  proto: PROTOCOL.current,
  schemaVersion: LAYOUT_SNAPSHOT_SCHEMA_VERSION,
  locale: "fr",
  capsHash: capsHash(currentCapabilities()),
  minSupportedBuild: 1,
  recommendedBuild: 1,
  event: {
    id: fixtureEvent.id,
    perpetual: fixtureEvent.perpetual,
    timeZone: fixtureEdition.timeZone,
    defaultLocale: fixtureEvent.locales.defaultLocale,
    enabledLocales: fixtureEvent.locales.enabledLocales,
    editionId: fixtureEdition.id,
    dayStartsAt: fixtureEdition.dayStartsAt!,
  },
} as const;

/** A screen of the fixture app as a French snapshot carries it. */
const wireScreen = (screen: App["screens"][number]) => ({
  id: screen.id,
  title: screen.title.fr ?? screen.title.en!,
  blocks: screen.blocks.map((b) =>
    wireBlock(b, FR_CHAIN),
  ) as LayoutSnapshot["screens"][number]["blocks"],
});

const wireTab = (tab: App["tabs"][number]) => {
  const screen = fixtureApp.screens.find((s) => s.id === tab.screenId)!;
  const label = tab.label ?? screen.title;
  return { id: tab.id, screenId: tab.screenId, label: label.fr ?? label.en!, icon: tab.icon };
};

/**
 * The fixture app as a French app snapshot of a client that renders every app block: its screens
 * with the placement key `moments`, its navigation and theme, controls and a
 * kill switch.
 */
export const fixtureLayoutSnapshot: LayoutSnapshot = {
  ...fixtureSnapshotBase,
  capsHash: capsHash(appCapabilities()),
  minSupportedBuild: 1,
  recommendedBuild: 2,
  maintenance: { message: "" },
  killSwitches: ["block:video@1"],
  event: {
    ...fixtureSnapshotBase.event,
    startsOn: fixtureEdition.startsOn,
    endsOn: fixtureEdition.endsOn,
  },
  screens: fixtureApp.screens.map(wireScreen),
  strings: { "app.tab.more": "Plus" },
  app: {
    version: 2,
    name: fixtureApp.name!.fr!,
    iconId: fixtureApp.iconId,
    homeScreenId: fixtureApp.homeScreenId,
    navigation: { tabs: fixtureApp.tabs.map(wireTab), more: fixtureApp.more.map(wireTab) },
    theme: fixtureApp.theme,
    measurement: fixtureApp.measurement!,
  },
};

/** The fixture site in French: every translatable value is plain text. */
const flatSite = flattened(
  fixtureSite,
  translatablePaths(SiteEntity.schema),
  FR_CHAIN,
) as unknown as {
  title: string;
  seoTitle?: string;
  seoDescription?: string;
  headerButton: NonNullable<LayoutSnapshot["site"]>["headerButton"];
  navigation: NonNullable<LayoutSnapshot["navigation"]>["header"];
  footer: NonNullable<LayoutSnapshot["navigation"]>["footer"];
};

const defined = <T extends Record<string, unknown>>(o: T): T =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

/**
 * A French web snapshot of the fixture site: its site document, navigation, theme and pages, with
 * every block fixture on the first page, and the event's edition dates.
 */
export const fixtureSiteSnapshot: LayoutSnapshot = {
  ...fixtureSnapshotBase,
  event: {
    ...fixtureSnapshotBase.event,
    startsOn: fixtureEdition.startsOn,
    endsOn: fixtureEdition.endsOn,
  },
  screens: [],
  strings: { "site.nav.menu": "Menu" },
  site: defined({
    version: 3,
    title: flatSite.title,
    homePageId: fixtureSite.homePageId!,
    logoId: fixtureSite.logoId,
    iconId: fixtureSite.iconId,
    seo: defined({
      title: flatSite.seoTitle,
      description: flatSite.seoDescription,
      imageId: fixtureSite.seoImageId,
    }),
    headerButton: flatSite.headerButton,
    design: fixtureSite.design,
    redirects: fixtureSite.redirects,
    detailPages: fixtureSite.detailPages,
    measurement: fixtureSite.measurement ?? SITE_MEASUREMENT_DEFAULT,
  }),
  navigation: { header: flatSite.navigation, footer: flatSite.footer },
  theme: fixtureSite.theme,
  pages: fixturePages.map((p) =>
    defined({
      id: p.id,
      slug: p.slug.fr ?? p.slug.en!,
      slugs: { en: p.slug.en!, fr: p.slug.fr ?? p.slug.en! },
      title: p.title.fr ?? p.title.en!,
      seo: defined({
        title: p.seoTitle?.fr ?? p.seoTitle?.en,
        description: p.seoDescription?.fr ?? p.seoDescription?.en,
        imageId: p.seoImageId,
      }),
      noindex: p.noindex,
      blocks: (p.blocks ?? []).map((b) => wireBlock(b, FR_CHAIN)),
    }),
  ) as LayoutSnapshot["pages"],
};
