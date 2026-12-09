/**
 * Every entity of the contract, once: its name, and for an entity served to clients the feed it is
 * served in. The JSON Schema, the feed schemas, the query sources, codegen, the resource
 * definitions of the core and the renderer's feed types are all read from this list, or checked
 * against it by their types.
 *
 * The list holds names only and imports nothing, so `query.ts`, which the blocks import, can read
 * it. `entity-defs.ts` binds each name to its definition.
 *
 * Custom collections are not in it: an organizer makes them at runtime, and each has a feed of its
 * own, `collection:<key>`. Their items share one entity, `CollectionItem`, which the list names
 * under `CUSTOM_FEED`, a pattern and never a feed's name.
 */

/** What the list says of a custom collection item's feed: one per collection, named by its key. */
export const CUSTOM_FEED = "collection:<key>";

interface ServedEntry {
  /** The feed's name, also its resource's in `/v1`, or `CUSTOM_FEED`. */
  name: string;
  /** What its upsert is named after in generated code, when not the entity: `<Singular>Upsert`. */
  singular?: string;
  /** What its response is named after: `<Plural>Feed`. */
  plural: string;
  /**
   * The item the feed serves.
   * - `own`: the entity flattened to one locale, a type of the contract (`<Name>Item`).
   * - `entry`: the entity with what its entry in the edition holds (`position`, `rank`), a type of
   *   the contract too. The entity belongs to the event and is public in an edition while its entry
   *   there is.
   * - `feedOnly`: the entity flattened, in the contract as its feed's upsert only.
   */
  item: "own" | "entry" | "feedOnly";
  /** The `DataQuery` source that reads the feed, when blocks can query it. */
  query?: string;
}

interface EntityEntry {
  /** The entity's name: its `defineEntity` name and its type in the contract. */
  name: string;
  feed?: ServedEntry;
}

/** In the order the contract's JSON Schema lists them. */
export const ENTITY_LIST = [
  { name: "Event" },
  { name: "Edition" },
  {
    name: "Session",
    feed: { name: "sessions", plural: "Sessions", item: "own", query: "sessions" },
  },
  {
    name: "Participant",
    feed: { name: "participants", plural: "Participants", item: "entry", query: "participants" },
  },
  { name: "LineupEntry" },
  // The event's activity types, with their fields and roles.
  {
    name: "ActivityType",
    feed: { name: "activity-types", plural: "ActivityTypes", item: "own" },
  },
  // The activities of the edition: those whose entry in it is public.
  {
    name: "Activity",
    feed: { name: "activities", plural: "Activities", item: "entry", query: "activities" },
  },
  { name: "ActivityEntry" },
  { name: "Place", feed: { name: "places", plural: "Places", item: "entry", query: "places" } },
  { name: "PlaceEntry" },
  {
    name: "Category",
    feed: { name: "categories", plural: "Categories", item: "own", query: "categories" },
  },
  // A venue's seasons: their names and days.
  { name: "Season", feed: { name: "seasons", plural: "Seasons", item: "own", query: "seasons" } },
  { name: "Tag", feed: { name: "tags", plural: "Tags", item: "own", query: "tags" } },
  {
    name: "Partner",
    feed: { name: "partners", plural: "Partners", item: "entry", query: "partners" },
  },
  { name: "PartnerEntry" },
  // The edition's public promos, with their placements and dates and the image to draw.
  { name: "Promo", feed: { name: "promos", plural: "Promos", item: "entry" } },
  { name: "PromoEntry" },
  {
    name: "Article",
    feed: { name: "articles", plural: "Articles", item: "own", query: "articles" },
  },
  { name: "Faq", feed: { name: "faqs", plural: "Faqs", item: "own", query: "faqs" } },
  { name: "Page", feed: { name: "pages", plural: "Pages", item: "own", query: "pages" } },
  { name: "Media", feed: { name: "media", plural: "Media", item: "own", query: "media" } },
  // Published forms: the public definition only, never settings or submissions.
  { name: "Form", feed: { name: "forms", plural: "Forms", item: "own" } },
  // The edition's maps, with the names of their styles.
  { name: "EventMap", feed: { name: "maps", plural: "EventMaps", item: "own" } },
  // The features of the edition's maps. One feed for all of them, by `mapId`.
  { name: "MapFeature", feed: { name: "map-features", plural: "MapFeatures", item: "own" } },
  { name: "Site" },
  { name: "App" },
  // The event's custom collections: the definitions (`key`, `name`, `jsonSchema`) that clients
  // present the items of `collection:<key>` with. Every collection that exists is public; a
  // deleted one is a tombstone.
  {
    name: "CustomCollection",
    feed: { name: "collections", plural: "CustomCollections", item: "feedOnly" },
  },
  // The edition's public ticket types: never a hidden one, never a draft.
  {
    name: "TicketType",
    feed: { name: "ticket-types", plural: "TicketTypes", item: "own" },
  },
  // An item of any custom collection: `data` is generic JSON.
  {
    name: "CollectionItem",
    feed: {
      name: CUSTOM_FEED,
      singular: "CustomItem",
      plural: "CustomItems",
      item: "own",
      query: "custom",
    },
  },
] as const satisfies readonly EntityEntry[];

type Entry = (typeof ENTITY_LIST)[number];
export type EntityName = Entry["name"];
type Served = Extract<Entry, { feed: unknown }>;

/** An entity served in a feed, and the entities whose item is of one kind. */
export type ServedEntityName = Served["name"];
export type EntityServedAs<K extends ServedEntry["item"]> = Extract<
  Served,
  { feed: { item: K } }
>["name"];

/** A feed with a fixed item type. Custom collections are served as `collection:<key>`. */
export type FeedCollection = Exclude<Served["feed"]["name"], typeof CUSTOM_FEED>;
/** The entity a feed serves. */
export type EntityOfFeed<F extends FeedCollection | typeof CUSTOM_FEED> = Extract<
  Served,
  { feed: { name: F } }
>["name"];
export type QuerySource = Extract<Served["feed"], { query: string }>["query"];

/** `names` as given, when it holds every `T`: a name left out does not compile. */
const everyOnce =
  <T extends string>() =>
  <const A extends readonly T[]>(
    names: A &
      ([Exclude<T, A[number]>] extends [never] ? unknown : { missing: Exclude<T, A[number]> }),
  ): A =>
    names;

/**
 * The feeds with a fixed item type, in the order generated code, the OpenAPI document and the
 * pointer's heads list them, which is not the entities'.
 */
export const FEED_COLLECTIONS = everyOnce<FeedCollection>()([
  "sessions",
  "participants",
  "activities",
  "activity-types",
  "places",
  "categories",
  "seasons",
  "tags",
  "partners",
  "articles",
  "faqs",
  "pages",
  "media",
  "forms",
  "promos",
  "maps",
  "map-features",
  "collections",
  "ticket-types",
]);

export function isFeedCollection(name: string): name is FeedCollection {
  return (FEED_COLLECTIONS as readonly string[]).includes(name);
}

/** A served entity's entry of the list, with the feed it is served in. */
export type ServedEntity = { name: ServedEntityName; feed: ServedEntry };

const served: readonly ServedEntity[] = ENTITY_LIST.filter((e): e is Served => "feed" in e);

/** The entity of each feed with a fixed item type, in the feeds' order. */
export const FEED_ENTITIES: readonly ServedEntity[] = FEED_COLLECTIONS.map((feed) =>
  served.find((e) => e.feed.name === feed)!,
);

/** The entity every custom collection's items are. */
export const CUSTOM_ENTITY: ServedEntity = served.find((e) => e.feed.name === CUSTOM_FEED)!;

/**
 * The sources of a `DataQuery`, in the feeds' order, `custom` last. Extensible: decoders map
 * unknown values to `unknown` and resolvers ignore them.
 */
export const QUERY_SOURCES = [...FEED_ENTITIES, CUSTOM_ENTITY].flatMap((e) =>
  e.feed.query === undefined ? [] : [e.feed.query],
) as [QuerySource, ...QuerySource[]];
