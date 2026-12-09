// Writes app/src/test/resources/fixtures/en.json: the schema's block fixtures (packages/schema,
// `defineBlock` fixtures) as an app snapshot of the default locale carries them, and the fixture
// entities as the feeds serve them at the fixture's "now" (Saturday of the fixture festival,
// 14:00 in Paris). The golden tests render every block fixture from it; German falls back to
// this English content, as a feed's locale chain does. `venue` holds what a fixture marked `venue`
// renders with: the event as a venue with its seasons, and its shows beside the edition's sessions.
//
//   node apps/android/scripts/export-fixtures.ts        (from the repository root)
//
// Run it after a block's fixtures change, then re-record the goldens (scripts/test.sh --record).
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  Activity,
  activityItem,
  ActivityType,
  type ActivityItem,
  type ActivityTypeItem,
  Article,
  blockRegistry,
  Collection,
  customFeedName,
  EventMap,
  Faq,
  fixtureActivities,
  fixtureActivityEntries,
  fixtureActivityTypes,
  fixtureArticles,
  fixtureCollection,
  fixtureCollectionItems,
  fixtureFaqs,
  fixtureForm,
  fixtureLayoutSnapshot,
  fixtureLineup,
  fixtureMapFeatures,
  fixtureMaps,
  fixtureMedia,
  fixtureParticipants,
  fixturePartnerEntries,
  fixturePartners,
  fixturePlaceEntries,
  fixturePlaces,
  fixturePromoEntries,
  fixturePromos,
  fixtureSeasons,
  fixtureSessions,
  fixtureVenueSessions,
  fixtureTags,
  fixtureTicketTypes,
  fixtureCategories,
  flattenCollectionItem,
  Form,
  isPublic,
  MapFeature,
  Media,
  Participant,
  participantItem,
  Partner,
  partnerItem,
  Place,
  placeItem,
  Session,
  sessionItem,
  Tag,
  TicketType,
  Category,
  translatablePaths,
} from "../../../packages/schema/src/index.ts";

const NOW = new Date("2027-07-10T12:00:00Z");
const ORG = "0a000000-0000-4000-8000-000000000001";
const event = fixtureLayoutSnapshot.event;
const chain = ["en", ...event.enabledLocales.filter((l) => l !== "en")];

type Json = Record<string, unknown>;

/** The first locale of the chain that holds a value, at every path (`items.*.caption`). */
function flatten(value: unknown, path: string[]): unknown {
  if (value === null || typeof value !== "object") return value;
  if (path.length === 0) {
    const map = value as Record<string, unknown>;
    const hit = chain.find((l) => typeof map[l] === "string" && map[l] !== "");
    return hit === undefined ? undefined : map[hit];
  }
  const [head, ...rest] = path;
  if (head === "*" && Array.isArray(value)) return value.map((v) => flatten(v, rest));
  const obj = { ...(value as Json) };
  if (head !== undefined && head in obj) {
    const out = flatten(obj[head], rest);
    if (out === undefined) delete obj[head];
    else obj[head] = out;
  }
  return obj;
}

function flattenAll(value: unknown, paths: string[]): unknown {
  return paths.reduce((v, p) => flatten(v, p.split(".")), value);
}

/** A stored block as the snapshot of the default locale carries it. */
function wire(block: Json): Json {
  const { children, props, ...rest } = block;
  const def = blockRegistry.get(block.type as string);
  return {
    ...rest,
    props: flattenAll(props, def?.translatable ?? []),
    ...(Array.isArray(children) ? { children: (children as Json[]).map(wire) } : {}),
  };
}

const items = (list: readonly object[], schema: Parameters<typeof translatablePaths>[0]) =>
  list
    .filter((i) => isPublic(i as { status?: "draft" | "published"; publishedAt?: string }, NOW))
    .map((item) => ({
      ...(flattenAll(item, translatablePaths(schema)) as Json),
      updatedAt: "2027-07-01T00:00:00Z",
    }));

const participants = items(fixtureParticipants, Participant.schema) as unknown as Parameters<
  typeof participantItem
>[0][];
const places = items(fixturePlaces, Place.schema) as unknown as Parameters<typeof placeItem>[0][];
const partners = items(fixturePartners, Partner.schema) as unknown as Parameters<
  typeof partnerItem
>[0][];
const lineup = fixtureLineup.filter((e) => isPublic(e, NOW));
const lined = lineup.flatMap((entry) => {
  const p = participants.find((x) => x.id === entry.participantId);
  return p ? [participantItem(p, entry)] : [];
});

/** The first locale of the chain with a non-empty value of a translatable map. */
const pick = (map: Record<string, string>) =>
  chain.map((l) => map[l]).find((v) => typeof v === "string" && v !== "");

/** As the feeds do: the event's activity types, flattened, roles' labels included. */
const activityTypes = items(fixtureActivityTypes, ActivityType.schema).map((t) => ({
  ...t,
  roles: fixtureActivityTypes
    .find((x) => x.id === t.id)
    ?.roles?.map((r) => ({ key: r.key, label: pick(r.label) ?? r.key })),
})) as unknown as (ActivityTypeItem & { updatedAt: string })[];

/** The activities whose entry is public, with their type's fields flattened. */
const activities = fixtureActivityEntries
  .filter((e) => isPublic(e, NOW))
  .flatMap((entry) => {
    const raw = fixtureActivities.find((a) => a.id === entry.activityId);
    const a = items(raw ? [raw] : [], Activity.schema)[0] as unknown as
      | Omit<ActivityItem, "position">
      | undefined;
    if (!raw || !a) return [];
    const schema = fixtureActivityTypes.find((t) => t.id === raw.activityTypeId)?.jsonSchema;
    const data =
      raw.data === undefined
        ? undefined
        : flattenCollectionItem(schema, raw.data, (v: Record<string, unknown>) => {
            const hit = chain.find((l) => v[l] !== undefined && v[l] !== "");
            return hit === undefined ? undefined : v[hit];
          });
    return [
      {
        ...activityItem({ ...a, ...(data ? { data } : {}) }, entry),
        updatedAt: "2027-07-01T00:00:00Z",
      },
    ];
  });

/** Sessions as the feed serves them: the title and picture derived from what is public of each. */
const sessionItems = (list: typeof fixtureSessions) =>
  items(list, Session.schema).flatMap(
    (s) =>
      sessionItem(s as unknown as Parameters<typeof sessionItem>[0], activities, lined, "en") ?? [],
  );

const feeds = {
  sessions: sessionItems(fixtureSessions),
  activities,
  "activity-types": activityTypes,
  participants: lined.map((p) => ({ ...p, updatedAt: "2027-07-01T00:00:00Z" })),
  // As the feeds do: a place or a partner the edition holds, with its entry's position.
  places: fixturePlaceEntries
    .filter((e) => isPublic(e, NOW))
    .flatMap((entry) => {
      const p = places.find((x) => x.id === entry.placeId);
      return p ? [{ ...placeItem(p, entry), updatedAt: "2027-07-01T00:00:00Z" }] : [];
    }),
  categories: items(fixtureCategories, Category.schema),
  tags: items(fixtureTags, Tag.schema),
  partners: fixturePartnerEntries
    .filter((e) => isPublic(e, NOW))
    .flatMap((entry) => {
      const p = partners.find((x) => x.id === entry.partnerId);
      return p ? [{ ...partnerItem(p, entry), updatedAt: "2027-07-01T00:00:00Z" }] : [];
    }),
  articles: items(fixtureArticles, Article.schema),
  faqs: items(fixtureFaqs, Faq.schema),
  maps: items(fixtureMaps, EventMap.schema),
  "map-features": items(fixtureMapFeatures, MapFeature.schema),
  media: items(fixtureMedia, Media.schema).map((m, i) => ({
    ...m,
    url: `https://api.example/v1/media-files/${ORG}/${m.id as string}/sig${i + 1}`,
  })),
  // The form `form@1`'s fixtures name.
  forms: items([fixtureForm], Form.schema),
  // As the feed serves the edition's public ticket types (`tickets@1`'s `sale` style), booking rules left out.
  "ticket-types": items(fixtureTicketTypes, TicketType.schema).map(
    ({ booking: _booking, ...t }) => t,
  ),
  // As the feed serves a promo whose entry is public: one locale's image with its size, alt text
  // and URL, the link, the entry's placements and dates.
  promos: fixturePromoEntries
    .filter((e) => isPublic(e, NOW))
    .flatMap((entry) => {
      const promo = fixturePromos.find((p) => p.id === entry.promoId);
      const mediaIndex = fixtureMedia.findIndex((m) => m.id === (promo && pick(promo.imageId)));
      const media = fixtureMedia[mediaIndex];
      if (!promo || !media) return [];
      const alt = media.alt ? pick(media.alt) : undefined;
      const link = promo.link
        ? chain.map((l) => promo.link?.[l]).find((v) => v !== undefined)
        : undefined;
      return [
        {
          id: promo.id,
          image: {
            id: media.id,
            url: `https://api.example/v1/media-files/${ORG}/${media.id}/sig${mediaIndex + 1}`,
            width: media.width,
            height: media.height,
            ...(alt ? { alt } : {}),
          },
          ...(link ? { link } : {}),
          placements: entry.placements,
          ...(entry.startsAt ? { startsAt: entry.startsAt } : {}),
          ...(entry.endsAt ? { endsAt: entry.endsAt } : {}),
          updatedAt: "2027-07-01T00:00:00Z",
        },
      ];
    }),
  // The custom collection's definition and its published items, data flattened.
  collections: items([fixtureCollection], Collection.schema),
  [customFeedName(fixtureCollection.key)]: fixtureCollectionItems
    .filter((i) => isPublic(i, NOW))
    .map((i) => ({
      ...i,
      data: flattenCollectionItem(fixtureCollection.jsonSchema, i.data, pick),
      updatedAt: "2027-07-01T00:00:00Z",
    })),
};

/** App-surface types the app does not draw yet, as `ClientInfo.NOT_RENDERED` lists them. */
const NOT_RENDERED = new Set<string>([]);
const blocks = blockRegistry
  .all()
  .filter((def) => def.surfaces.includes("app") && !NOT_RENDERED.has(def.type))
  .flatMap((def) =>
    def.fixtures.map((f) => ({
      name: f.name,
      type: def.type,
      block: wire(f.block as unknown as Json),
      ...(f.venue ? { venue: true } : {}),
    })),
  );

const { startsOn: _startsOn, endsOn: _endsOn, ...dateless } = event;
const venue = {
  event: {
    ...dateless,
    name: "Demo Festival",
    perpetual: true,
    seasons: Object.fromEntries(
      fixtureSeasons.map((s) => [
        s.id,
        { name: pick(s.name), startsOn: s.startsOn, endsOn: s.endsOn },
      ]),
    ),
  },
  sessions: sessionItems(fixtureVenueSessions),
};

const out = join(import.meta.dirname, "../app/src/test/resources/fixtures/en.json");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(
  out,
  `${JSON.stringify({ now: NOW.toISOString(), event: { ...event, name: "Demo Festival 2027" }, blocks, feeds, venue }, null, 2)}\n`,
);
console.log(`export-fixtures: ${blocks.length} block fixtures, wrote ${out}`);
