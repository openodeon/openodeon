/**
 * Every resource, in a stable order (the catalog, the routes and the OpenAPI document
 * follow it). Each line says only what the entity schema and table cannot: where the entity
 * belongs, what names its owner on creation, the feed that serves it, and its per-entity hooks.
 *
 * The served entities are those of the schema's entity list (`ENTITY_LIST`): a definition whose
 * feed the list does not name, or a feed of the list that no definition serves, does not compile,
 * and `checkFeeds` holds each definition to the entity the list serves in its feed.
 */
import { schema } from "@openodeon/db";
import {
  Activity,
  ActivityEntry,
  ActivityType,
  Article,
  Collection,
  CollectionItem,
  Edition,
  Event,
  EventMap,
  Faq,
  Form,
  FormSettings,
  FormSubmission,
  LineupEntry,
  MapFeature,
  Media,
  Page,
  Participant,
  Partner,
  PartnerEntry,
  Place,
  Promo,
  PromoEntry,
  PlaceEntry,
  PushNotification,
  Session,
  Tag,
  Category,
  Season,
  Allocation,
  CheckInList,
  Code,
  PaymentAccount,
  PriceList,
  SessionTickets,
  TicketSettings,
  TicketType,
  CUSTOM_FEED,
  ENTITY_LIST,
  type EntityDefinition,
} from "@openodeon/schema";
import { PUSH_SERVER_SET, pushNotificationFilters, pushNotificationHooks } from "./push.ts";
import { activityEntryHooks, activityHooks, activityTypeHooks } from "./activities.ts";
import { z } from "zod";
import { collectionHooks, collectionItemHooks } from "./collections.ts";
import { checkPrivacy, defineResource, type FeedName, type ResourceDef } from "./define.ts";
import {
  activityFeed,
  activityTypeFeed,
  collectionItemFeed,
  formFeed,
  mapFeatureFeed,
  mapFeed,
  mediaFeed,
  pageFeed,
  participantFeed,
  partnerFeed,
  placeFeed,
  promoFeed,
  sessionFeed,
} from "./feeds.ts";
import {
  editionHooks,
  eventHooks,
  mediaFilters,
  mediaHooks,
  participantHooks,
  placeHooks,
  sessionFilters,
  sessionHooks,
} from "./festival.ts";
import {
  MAP_SERVER_SET,
  mapFeatureFilters,
  mapFeatureHooks,
  mapFeatureNormalize,
  mapHooks,
  mapNormalize,
} from "./maps.ts";
import { pageHooks } from "./pages.ts";
import { promoEntryHooks, promoHooks } from "./promos.ts";
import { seasonHooks } from "./seasons.ts";
import {
  formHooks,
  formSettingsHooks,
  formSubmissionFilters,
  formSubmissionHooks,
} from "./forms.ts";
import {
  allocationFilters,
  allocationHooks,
  paymentAccountHooks,
  priceListHooks,
  sessionTicketsFilters,
  sessionTicketsHooks,
  ticketSettingsHooks,
  ticketTypeFeed,
  ticketTypeHooks,
} from "../tickets/hooks.ts";
import { checkInListFilters, checkInListHooks } from "../tickets/checkin.ts";
import { codeFilters, codeHooks, codeNormalize } from "../tickets/codes.ts";

type AnyEntity = EntityDefinition<string, number, z.ZodRawShape>;
const e = (x: unknown) => x as AnyEntity;

const inEvent = { kind: "event", field: "eventId", inDoc: false } as const;
const inEdition = { kind: "edition", field: "editionId", inDoc: false } as const;

/**
 * A list sort by a translatable name or title, case ignored: the text in the event's default
 * locale, else in the first locale (by tag) that has one, so an item never sorts by a language
 * the organizer does not work in while its own is filled. `first` names a plain column that
 * wins when set (a participant's "Sort as"). Items without any text come first.
 */
function nameSort(
  column: string,
  owner: "event" | "edition",
  first?: string,
): { expr: string; type: string } {
  const locale =
    owner === "event"
      ? "SELECT e.default_locale FROM events e WHERE e.id = t.event_id"
      : "SELECT e.default_locale FROM events e JOIN editions d ON d.event_id = e.id WHERE d.id = t.edition_id";
  const any = `SELECT x.value FROM jsonb_each_text(t.${column}) x WHERE x.value <> '' ORDER BY x.key LIMIT 1`;
  const parts = [
    ...(first ? [`nullif(t.${first}, '')`] : []),
    `nullif(t.${column} ->> (${locale}), '')`,
    `(${any})`,
    "''",
  ];
  return { expr: `lower(coalesce(${parts.join(", ")}))`, type: "text" };
}

const defs = [
  defineResource({
    name: "events",
    entityType: "event",
    entity: e(Event),
    table: schema.events,
    scope: "organization",
    custom: ["locales"],
    serverSet: ["resolvedEditionId", "products"],
    immutable: ["orgId"],
    kept: ["perpetual", "slug"],
    createInput: {
      edition: z
        .object({
          timeZone: Edition.schema.shape.timeZone,
          dayStartsAt: Edition.schema.shape.dayStartsAt,
        })
        .optional()
        .describe(
          "A venue's one edition, made with it: the time zone of its days and local times, and the local time its days start at. Required for a venue (`perpetual`), refused for a dated event, whose editions are made afterwards.",
        ),
    },
    write: "settings:manage",
    // An event or an edition is not removed for good: everything in it would have to go with it,
    // which is not built.
    purge: false,
    hooks: eventHooks,
  }),
  defineResource({
    name: "editions",
    entityType: "edition",
    entity: e(Edition),
    table: schema.editions,
    scope: "event",
    parent: { kind: "event", field: "eventId", inDoc: true },
    sorts: { startsOn: { expr: "coalesce(t.starts_on, 'infinity'::date)", type: "date" } },
    defaultSort: "startsOn",
    purge: false,
    hooks: editionHooks,
  }),
  defineResource({
    name: "sessions",
    entityType: "session",
    entity: e(Session),
    table: schema.sessions,
    scope: "edition",
    parent: inEdition,
    custom: ["activityIds", "participants"],
    serverSet: ["shortId"],
    feed: { name: "sessions", ...sessionFeed },
    sorts: {
      startsAt: {
        expr: "coalesce(t.starts_at, t.day::timestamptz, 'infinity'::timestamptz)",
        type: "timestamptz",
      },
    },
    defaultSort: "startsAt",
    filters: sessionFilters,
    hooks: sessionHooks,
  }),
  defineResource({
    name: "participants",
    entityType: "participant",
    entity: e(Participant),
    table: schema.participants,
    scope: "event",
    entries: { table: "lineup_entries", column: "participant_id" },
    feed: { name: "participants", ...participantFeed },
    parent: inEvent,
    sorts: { name: nameSort("name", "event", "sort_name") },
    hooks: participantHooks,
  }),
  defineResource({
    name: "lineup-entries",
    entityType: "lineup_entry",
    entity: e(LineupEntry),
    table: schema.lineupEntries,
    scope: "edition",
    parent: { kind: "edition", field: "editionId", inDoc: true },
    immutable: ["participantId"],
  }),
  defineResource({
    name: "activity-types",
    entityType: "activity_type",
    entity: e(ActivityType),
    table: schema.activityTypes,
    scope: "event",
    parent: inEvent,
    sorts: { name: nameSort("name", "event") },
    feed: { name: "activity-types", ...activityTypeFeed },
    hooks: activityTypeHooks,
  }),
  defineResource({
    name: "activities",
    entityType: "activity",
    entity: e(Activity),
    table: schema.activities,
    scope: "event",
    entries: { table: "activity_entries", column: "activity_id" },
    feed: { name: "activities", ...activityFeed },
    parent: inEvent,
    custom: ["participants"],
    sorts: { title: nameSort("title", "event") },
    hooks: activityHooks,
  }),
  defineResource({
    name: "activity-entries",
    entityType: "activity_entry",
    entity: e(ActivityEntry),
    table: schema.activityEntries,
    scope: "edition",
    parent: { kind: "edition", field: "editionId", inDoc: true },
    immutable: ["activityId"],
    hooks: activityEntryHooks,
  }),
  defineResource({
    name: "places",
    entityType: "place",
    entity: e(Place),
    table: schema.places,
    scope: "event",
    entries: { table: "place_entries", column: "place_id" },
    feed: { name: "places", ...placeFeed },
    parent: inEvent,
    sorts: { name: nameSort("name", "event") },
    hooks: placeHooks,
  }),
  defineResource({
    name: "place-entries",
    entityType: "place_entry",
    entity: e(PlaceEntry),
    table: schema.placeEntries,
    scope: "edition",
    parent: { kind: "edition", field: "editionId", inDoc: true },
    immutable: ["placeId"],
  }),
  defineResource({
    name: "categories",
    entityType: "category",
    entity: e(Category),
    table: schema.categories,
    scope: "event",
    parent: inEvent,
    sorts: { name: nameSort("name", "event") },
    feed: { name: "categories" },
  }),
  defineResource({
    name: "seasons",
    entityType: "season",
    entity: e(Season),
    table: schema.seasons,
    scope: "event",
    parent: inEvent,
    sorts: {
      startsOn: { expr: "t.starts_on", type: "date" },
      name: nameSort("name", "event"),
    },
    defaultSort: "startsOn",
    feed: { name: "seasons" },
    hooks: seasonHooks,
  }),
  defineResource({
    name: "tags",
    entityType: "tag",
    entity: e(Tag),
    table: schema.tags,
    scope: "event",
    parent: inEvent,
    sorts: { name: nameSort("name", "event") },
    feed: { name: "tags" },
  }),
  defineResource({
    name: "partners",
    entityType: "partner",
    entity: e(Partner),
    table: schema.partners,
    scope: "event",
    entries: { table: "partner_entries", column: "partner_id" },
    feed: { name: "partners", ...partnerFeed },
    parent: inEvent,
    sorts: { name: nameSort("name", "event") },
  }),
  defineResource({
    name: "partner-entries",
    entityType: "partner_entry",
    entity: e(PartnerEntry),
    table: schema.partnerEntries,
    scope: "edition",
    parent: { kind: "edition", field: "editionId", inDoc: true },
    immutable: ["partnerId"],
  }),
  // Promos: the event's, each put in an edition by an entry. Neither product gates them.
  defineResource({
    name: "promos",
    entityType: "promo",
    entity: e(Promo),
    table: schema.promos,
    scope: "event",
    entries: { table: "promo_entries", column: "promo_id" },
    feed: { name: "promos", ...promoFeed },
    parent: inEvent,
    sorts: { name: { expr: "lower(t.name)", type: "text" } },
    hooks: promoHooks,
  }),
  defineResource({
    name: "promo-entries",
    entityType: "promo_entry",
    entity: e(PromoEntry),
    table: schema.promoEntries,
    scope: "edition",
    parent: { kind: "edition", field: "editionId", inDoc: true },
    immutable: ["promoId"],
    hooks: promoEntryHooks,
  }),
  defineResource({
    name: "articles",
    entityType: "article",
    entity: e(Article),
    table: schema.articles,
    scope: "event",
    parent: inEvent,
    sorts: { title: nameSort("title", "event") },
    feed: { name: "articles" },
  }),
  defineResource({
    name: "faqs",
    entityType: "faq",
    entity: e(Faq),
    table: schema.faqs,
    scope: "event",
    parent: inEvent,
    feed: { name: "faqs" },
  }),
  defineResource({
    name: "pages",
    entityType: "page",
    entity: e(Page),
    table: schema.pages,
    scope: "event",
    parent: inEvent,
    custom: ["blocks"],
    // The website's draft: `site:write` writes it, and a page's status makes nothing
    // public by itself.
    write: "site:write",
    publish: "site:write",
    sorts: { title: nameSort("title", "event") },
    feed: { name: "pages", ...pageFeed },
    product: "site",
    hooks: pageHooks,
  }),
  defineResource({
    name: "media",
    entityType: "media",
    entity: e(Media),
    table: schema.media,
    scope: "organization",
    // The file and what was measured from it never change; alt text and credit do.
    immutable: ["fileId", "contentType", "size", "width", "height", "thumbhash"],
    write: "media:write",
    filters: mediaFilters,
    feed: { name: "media", ...mediaFeed },
    hooks: mediaHooks,
  }),
  defineResource({
    name: "collections",
    entityType: "collection",
    entity: e(Collection),
    table: schema.collections,
    scope: "event",
    parent: inEvent,
    // Every collection that is not deleted is served: a collection has no publication status.
    feed: { name: "collections" },
    owns: [{ resource: "collection-items", column: "collection_id" }],
    hooks: collectionHooks,
  }),
  defineResource({
    name: "collection-items",
    entityType: "collection_item",
    entity: e(CollectionItem),
    table: schema.collectionItems,
    scope: "event",
    parent: { kind: "collection", field: "collectionId", inDoc: true },
    immutable: ["collectionId"],
    feed: { name: CUSTOM_FEED, ...collectionItemFeed },
    hooks: collectionItemHooks,
  }),
  // Forms: the public definition. Its private half is at the end. Neither product gates them.
  defineResource({
    name: "forms",
    entityType: "form",
    entity: e(Form),
    table: schema.forms,
    scope: "event",
    parent: inEvent,
    sorts: { name: { expr: "lower(t.name)", type: "text" } },
    feed: { name: "forms", ...formFeed },
    // Its settings and what visitors sent through it.
    owns: [
      { resource: "form-settings", column: "form_id" },
      { resource: "form-submissions", column: "form_id" },
    ],
    hooks: formHooks,
  }),
  // The map: an edition's maps and their features. `tiles` is the server's.
  defineResource({
    name: "maps",
    entityType: "map",
    entity: e(EventMap),
    table: schema.maps,
    scope: "edition",
    parent: inEdition,
    serverSet: MAP_SERVER_SET,
    normalize: mapNormalize,
    sorts: { name: nameSort("name", "edition") },
    feed: { name: "maps", ...mapFeed },
    owns: [{ resource: "map-features", column: "map_id" }],
    hooks: mapHooks,
  }),
  defineResource({
    name: "map-features",
    entityType: "map_feature",
    entity: e(MapFeature),
    table: schema.mapFeatures,
    scope: "edition",
    parent: inEdition,
    custom: ["target"],
    // A feature stays on its map; another map's is a new feature.
    immutable: ["mapId"],
    normalize: mapFeatureNormalize,
    filters: mapFeatureFilters,
    feed: { name: "map-features", ...mapFeatureFeed },
    hooks: mapFeatureHooks,
  }),
  // Push notifications: drafted with `push:write`, sent through their own operations
  // with `push:send`. In no feed.
  defineResource({
    name: "push-notifications",
    entityType: "push_notification",
    entity: e(PushNotification),
    table: schema.pushNotifications,
    scope: "event",
    parent: inEvent,
    write: "push:write",
    serverSet: PUSH_SERVER_SET,
    operations: ["list", "get", "create", "update", "delete", "restore", "purge"],
    filters: pushNotificationFilters,
    product: "app",
    hooks: pushNotificationHooks,
  }),
  // The private half of forms, opened by `forms:read` and `forms:write`. A
  // form's settings are made with the form and carry its id: `GET /form-settings/{form id}`.
  defineResource({
    name: "form-settings",
    entityType: "form_settings",
    entity: e(FormSettings),
    table: schema.formSettings,
    scope: "event",
    parent: inEvent,
    private: true,
    read: "forms:read",
    write: "forms:write",
    operations: ["get", "update"],
    immutable: ["formId"],
    hooks: formSettingsHooks,
  }),
  // Rows come from the public submit endpoint (forms/service.ts): staff mark them handled, write
  // a note and tags on them, delete and restore them.
  defineResource({
    name: "form-submissions",
    entityType: "form_submission",
    entity: e(FormSubmission),
    table: schema.formSubmissions,
    scope: "event",
    parent: inEvent,
    private: true,
    read: "forms:read",
    write: "forms:write",
    operations: ["list", "get", "update", "delete", "restore", "purge"],
    immutable: [
      "formId",
      "data",
      "emails",
      "consent",
      "consentText",
      "locale",
      "source",
      "ipPrefix",
      "userAgent",
    ],
    filters: formSubmissionFilters,
    hooks: formSubmissionHooks,
  }),
  // Ticketing: the organization's payment accounts, and each edition's catalog, written with
  // `tickets:write`. The catalog belongs to the `tickets` product; payment accounts to no event.
  // Credentials and orders are not resources. Codes are a private resource: `codes:write` reads
  // and writes them, which no token holds, so no MCP tool or API client reaches them.
  defineResource({
    name: "payment-accounts",
    entityType: "payment_account",
    entity: e(PaymentAccount),
    table: schema.paymentAccounts,
    scope: "organization",
    write: "tickets:write",
    // The key written for an account must be of its mode, and its provider's.
    kept: ["mode", "provider"],
    serverSet: ["connected"],
    sorts: { name: { expr: "lower(t.name)", type: "text" } },
    hooks: paymentAccountHooks,
  }),
  defineResource({
    name: "ticket-settings",
    entityType: "ticket_settings",
    entity: e(TicketSettings),
    table: schema.ticketSettings,
    scope: "edition",
    parent: inEdition,
    write: "tickets:write",
    product: "tickets",
    hooks: ticketSettingsHooks,
  }),
  defineResource({
    name: "ticket-types",
    entityType: "ticket_type",
    entity: e(TicketType),
    table: schema.ticketTypes,
    scope: "edition",
    parent: inEdition,
    write: "tickets:write",
    publish: "tickets:write",
    serverSet: ["shortId"],
    sorts: { name: nameSort("name", "edition") },
    feed: { name: "ticket-types", ...ticketTypeFeed },
    product: "tickets",
    hooks: ticketTypeHooks,
  }),
  defineResource({
    name: "allocations",
    entityType: "allocation",
    entity: e(Allocation),
    table: schema.allocations,
    scope: "edition",
    parent: inEdition,
    write: "tickets:write",
    // A pool stays the pool of its session, or of the edition.
    immutable: ["sessionId"],
    serverSet: ["allTypes"],
    filters: allocationFilters,
    product: "tickets",
    hooks: allocationHooks,
  }),
  defineResource({
    name: "price-lists",
    entityType: "price_list",
    entity: e(PriceList),
    table: schema.priceLists,
    scope: "edition",
    parent: inEdition,
    write: "tickets:write",
    sorts: { name: { expr: "lower(t.name)", type: "text" } },
    product: "tickets",
    hooks: priceListHooks,
  }),
  defineResource({
    name: "session-tickets",
    entityType: "session_tickets",
    entity: e(SessionTickets),
    table: schema.sessionTickets,
    scope: "edition",
    parent: inEdition,
    write: "tickets:write",
    custom: ["capacity"],
    serverSet: ["allocationId"],
    immutable: ["sessionId"],
    filters: sessionTicketsFilters,
    product: "tickets",
    hooks: sessionTicketsHooks,
  }),
  defineResource({
    name: "codes",
    entityType: "code",
    entity: e(Code),
    table: schema.codes,
    scope: "edition",
    parent: inEdition,
    private: true,
    read: "codes:write",
    write: "codes:write",
    serverSet: ["used"],
    normalize: codeNormalize,
    filters: codeFilters,
    sorts: { code: { expr: "t.code", type: "text" } },
    product: "tickets",
    hooks: codeHooks,
  }),
  // Check-in lists (H1): private, read by the doors' staff, written with the catalog. Not of the
  // `tickets` product: check-in keeps working while it is off (K1).
  defineResource({
    name: "checkin-lists",
    entityType: "checkin_list",
    entity: e(CheckInList),
    table: schema.checkinLists,
    scope: "edition",
    parent: inEdition,
    private: true,
    read: "checkin:scan",
    write: "tickets:write",
    serverSet: ["automatic"],
    immutable: ["admits", "day", "sessionId"],
    filters: checkInListFilters,
    hooks: checkInListHooks,
  }),
];

export const resourceDefs: readonly ResourceDef[] = defs;

/** The feeds the definitions serve, as their types name them. */
type ServedFeed = NonNullable<(typeof defs)[number]["serves"]>;

/**
 * Holds the definitions to the schema's entity list: each feed of the list is served by one
 * definition, of the entity the list names. `every` does not compile while a feed of the list has
 * no definition; a feed the list does not name is refused where its definition is written.
 */
function checkFeeds(
  all: readonly ResourceDef[],
  _every: [Exclude<FeedName, ServedFeed>] extends [never]
    ? true
    : { unserved: Exclude<FeedName, ServedFeed> },
): void {
  for (const e of ENTITY_LIST) {
    if (!("feed" in e)) continue;
    const serving = all.filter((d) => d.feed?.name === e.feed.name);
    if (serving.length !== 1) {
      throw new Error(`feed ${e.feed.name}: served by ${serving.length} definitions, not one`);
    }
    const def = serving[0]!;
    if (def.entity.name !== e.name) {
      throw new Error(`${def.name}: serves ${e.feed.name}, the feed of ${e.name}`);
    }
    if ((e.feed.item === "entry") !== (def.entries !== undefined)) {
      throw new Error(
        `${def.name}: ${e.name} is served with its entry exactly when it has entries`,
      );
    }
  }
}

checkPrivacy(resourceDefs);
checkFeeds(resourceDefs, true);

/**
 * The feed a write of the resource changes: its own, or for the entries of a resource served
 * through them, that resource's. Null for a resource in no feed and for one served through its
 * entries, whose own writes reach the feed by touching them.
 */
export function feedOfWrites(def: ResourceDef): string | null {
  if (def.feed) return def.entries ? null : def.feed.name;
  return resourceDefs.find((d) => d.entries?.table === def.tableName)?.feed?.name ?? null;
}

export function resourceDef(name: string): ResourceDef {
  const d = resourceDefs.find((r) => r.name === name);
  if (!d) throw new Error(`unknown resource ${name}`);
  return d;
}
