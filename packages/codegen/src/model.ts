/**
 * Everything the emitters need, collected from @openodeon/schema into the IR.
 */
import {
  appCapabilities,
  APP_VARIANT_SLACK,
  APP_VARIANT_WIDTHS,
  blockBaseName,
  blockCatalog,
  blockRegistry,
  capsHash,
  dataQuerySchema,
  entityDef,
  feeds,
  itemSchemaOf,
  layoutSnapshotSchema,
  momentSchema,
  PROTOCOL,
  statsBodySchema,
  statSurfaceSchema,
  type EntityName,
  type EntityServedAs,
} from "@openodeon/schema";
import { TypeCollector } from "./ir.ts";

export interface BlockModel {
  /** `schedule@1` */
  type: string;
  name: string;
  major: number;
  /** `Schedule`, `ScheduleV2` */
  base: string;
  propsStruct: string;
  surfaces: string[];
  variants: string[];
  defaultVariant: string;
  /** Whether the block holds child blocks. */
  children: boolean;
  fallback: string;
  /** Paths of the translatable props in the stored form: `heading`, `items.*.caption`. */
  translatable: string[];
}

export interface Model {
  types: TypeCollector;
  /** Emitter files, in output order. */
  files: string[];
  blocks: BlockModel[];
  protocol: { current: number };
  /** Sorted block types of the contract: all of them (Rust). */
  capabilities: string[];
  capsHash: string;
  /**
   * Sorted block types an app binary announces (Swift, Kotlin): those with the `app` surface, and
   * their hash for `X-Odeon-Client`.
   */
  appCapabilities: string[];
  appCapsHash: string;
  /** The widths the apps ask for, and how much narrower than its view a picture may be. */
  appVariantWidths: number[];
  appVariantSlack: number;
}

export const FILES = [
  "Entities",
  "Query",
  "Blocks",
  "Snapshot",
  "Feed",
  "Insights",
  "Protocol",
] as const;

const stored = (what: string) =>
  `${what} Stored shape: translatable fields are \`{ locale: value }\`.`;
const item = (what: string) => `${what} flattened to one locale. Feeds add \`updatedAt\`.`;

/**
 * The entities generated code has a type for: every entity of the schema's list but the site and
 * the app documents, which only the server and the admin read (clients get their snapshots).
 */
type Generated = Exclude<EntityName, "Site" | "App">;
/** An entity's stored shape, or (`:item`) the item its feed serves when that is a type of its own. */
type EntityRoot = Generated | `${Generated & EntityServedAs<"own" | "entry">}:item`;

/**
 * What the generated type of each says, in the order the `Entities` file declares them. Typed by
 * the schema's entity list: an entity or an item without a line here does not compile.
 */
const ENTITY_ROOTS: Record<EntityRoot, string> = {
  Event: "An event: a brand or series. Stored shape.",
  Edition: stored("One dated run of an event."),
  Session: stored("One occurrence: when and where activities or participants are on."),
  "Session:item": `${item("A session")} \`title\` and \`imageId\` are derived from what is on, \`tagIds\` include its activities' and participants'. Queries resolve over it.`,
  Participant: stored("An artist, speaker, athlete, band, team or company."),
  "Participant:item": `${item("A participant on an edition's lineup,")} \`position\` and \`rank\` come from the lineup entry, \`tagIds\` from both.`,
  LineupEntry: stored("A participant on an edition's lineup."),
  ActivityType: stored("A kind of activity of an event: its names, fields and roles."),
  "ActivityType:item": item("An activity type"),
  Activity: stored("A film, show, talk or contest: what is on."),
  "Activity:item": `${item("An activity of an edition,")} \`position\` comes from its entry in the edition, \`tagIds\` from both.`,
  ActivityEntry: stored("An activity in an edition."),
  Place: stored("A venue, stage, room, pitch or point of interest."),
  "Place:item": `${item("A place of an edition,")} \`position\` comes from its entry in the edition.`,
  PlaceEntry: stored("A place in an edition."),
  Partner: stored("A partner or sponsor."),
  "Partner:item": `${item("A partner of an edition,")} \`position\` comes from its entry in the edition, \`tagIds\` from both.`,
  PartnerEntry: stored("A partner in an edition."),
  Promo: stored("A sponsor's image with a link, shown in slots."),
  PromoEntry: stored("A promo in an edition: its placements and dates."),
  "Promo:item":
    "A promo of an edition flattened to one locale, with its entry's placements and dates and the image to draw. Feeds add `updatedAt`.",
  Category: stored("A thread through the programme."),
  "Category:item": item("A category"),
  Season: stored("A named run of days of a venue's programme."),
  "Season:item": item("A season"),
  Tag: stored("A label the organizer groups things by."),
  "Tag:item": item("A tag"),
  Article: stored("A news article."),
  "Article:item": item("An article"),
  Faq: stored("A frequently asked question."),
  "Faq:item": item("A question"),
  Page: stored("A website page."),
  "Page:item": item("A page"),
  Media: stored("An image or document in the organization's library."),
  "Media:item": item("A media item"),
  Form: stored("A form of the website."),
  "Form:item": item("A form"),
  EventMap: stored("A map of the edition: the whole event, or one venue."),
  "EventMap:item": item("A map"),
  MapFeature: stored("A point, an area or a path on a map."),
  "MapFeature:item": item("A map feature"),
  CustomCollection: stored("A custom collection of an event, typed by a JSON Schema."),
  TicketType: stored("What an edition sells and at what price: a pass, a day or a session ticket."),
  "TicketType:item": `${item("A ticket type")} Hidden and draft types are never served.`,
  CollectionItem: stored("An item of a custom collection."),
  "CollectionItem:item": `${item("A custom collection item")} \`data\` is generic JSON, valid against the collection's JSON Schema.`,
};

export function buildModel(): Model {
  const types = new TypeCollector();

  types.file = "Entities";
  for (const [root, doc] of Object.entries(ENTITY_ROOTS)) {
    const [name, served] = root.split(":") as [Generated, "item" | undefined];
    types.root(
      served ? itemSchemaOf(name as EntityServedAs<"own" | "entry">) : entityDef(name).schema,
      doc,
    );
  }

  types.file = "Query";
  types.root(dataQuerySchema, "What a data block shows. Resolved by the Rust core.");

  types.file = "Blocks";
  types.root(momentSchema, "When a placed block shows, against the edition window.");
  const blocks: BlockModel[] = blockCatalog().map((b) => {
    const base = blockBaseName(b.type);
    const def = blockRegistry.get(b.type)!;
    const propsStruct = types.root(
      def.flatProps,
      `Props of \`${b.type}\`, flattened to one locale.`,
    );
    if (propsStruct !== `${base}Props`) throw new Error(`${b.type}: props named ${propsStruct}`);
    return { ...b, base, propsStruct };
  });

  types.file = "Snapshot";
  types.root(layoutSnapshotSchema, "Layout snapshot for one capability set and one locale.");

  types.file = "Feed";
  for (const [name, f] of Object.entries(feeds)) {
    const path = name === "custom" ? "collection:<key>" : name;
    types.root(f.upsert, "An item in a feed, with the time of the change.");
    types.root(f.response, `\`GET /v1/feeds/${path}\` response.`);
  }

  types.file = "Insights";
  types.root(
    statsBodySchema,
    "`POST /v1/devices/{id}/stats` body: an install's counts per local hour.",
  );
  types.root(statSurfaceSchema, "Where a count comes from.");

  return {
    types,
    files: [...FILES],
    blocks,
    protocol: { current: PROTOCOL.current },
    capabilities: blocks.map((b) => b.type),
    capsHash: capsHash(blocks.map((b) => b.type)),
    appCapabilities: appCapabilities(),
    appCapsHash: capsHash(appCapabilities()),
    appVariantWidths: [...APP_VARIANT_WIDTHS],
    appVariantSlack: APP_VARIANT_SLACK,
  };
}
