/**
 * The content resources the admin manages, one entry each. Everything else (list columns, filters,
 * the form, status actions, reorder) is derived from the entity's zod schema and this entry, so a
 * new entity of the schema needs one entry here and nothing per screen.
 */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import {
  Activity,
  ActivityEntry,
  Article,
  Faq,
  LineupEntry,
  Media,
  Page as PageEntity,
  Participant,
  Partner,
  PartnerEntry,
  Place,
  PlaceEntry,
  Season,
  Session,
  Tag,
  Category,
} from "@openodeon/schema";
import type { Client } from "@openodeon/sdk";
import {
  CalendarClock,
  CalendarRange,
  FileText,
  HelpCircle,
  Image,
  ListOrdered,
  MapPin,
  Mic2,
  Newspaper,
  Handshake,
  Tags,
  Route,
  Shapes,
  type LucideIcon,
} from "lucide-react";
import type { z } from "zod";
import { api } from "../api/client.ts";

export type Scope = "edition" | "event" | "org";

/** A stored item as the API returns it. */
export type Resource = Record<string, unknown> & {
  id: string;
  updatedAt: string;
  createdAt: string;
};

export interface Page {
  items: Resource[];
  nextCursor: string | null;
}

type Opts = { ifMatch?: string };

/** The operations every resource of the content API has; some are absent per resource. */
export interface ResourceApi {
  list(params?: Record<string, unknown>, options?: { signal?: AbortSignal }): Promise<Page>;
  get(id: string): Promise<Resource>;
  /** `params` is `{ event }` for a resource made in an event (`createParams`). */
  create(body: Record<string, unknown>, params?: { event: string }): Promise<Resource>;
  update(id: string, patch: Record<string, unknown>, params?: Opts): Promise<Resource>;
  delete(id: string, params?: Opts): Promise<void>;
  restore(id: string, params?: Opts): Promise<Resource>;
  /** Erases a deleted item for good. Absent for events and editions. */
  purge?(id: string): Promise<void>;
  reorder?(body: { items: { id: string; position: number }[] }): Promise<Page>;
  publish?(id: string, params?: Opts): Promise<Resource>;
  unpublish?(id: string, params?: Opts): Promise<Resource>;
  schedule?(id: string, body: { publishedAt: string }, params?: Opts): Promise<Resource>;
  /** Publishes, unpublishes or schedules several items in one write: all of them or none. */
  publication?(body: {
    action: "publish" | "unpublish" | "schedule";
    publishedAt?: string;
    items: { id: string; ifMatch?: string }[];
  }): Promise<{ items: Resource[] }>;
}

export type ApiGroup = keyof Client;

/** The SDK's methods for one resource, typed loosely enough to drive them generically. */
export function resourceApi(group: ApiGroup): ResourceApi {
  return api[group] as unknown as ResourceApi;
}

export interface ResourceConfig {
  /** URL segment: `/c/<key>`. */
  key: string;
  group: ApiGroup;
  entity: { name: string; schema: z.ZodObject };
  scope: Scope;
  /** The field that names an item in lists and titles. */
  titleField: string;
  /** Extra list columns, by field name, after the title. */
  columns: string[];
  /** Sort keys the list accepts; it opens with the first. */
  sorts: string[];
  /** The list opens with its first sort descending. */
  newestFirst?: boolean;
  one: MessageDescriptor;
  many: MessageDescriptor;
  /**
   * The title of the page that creates one, a sentence of its own per resource: "new" agrees with
   * the noun in most languages, so it cannot be put in front of `one`.
   */
  newOne?: MessageDescriptor;
  icon: LucideIcon;
  /** Form fields left out (shown elsewhere, or set by the screen). */
  hidden?: string[];
  /**
   * The form's first fields, in order; the others follow in the schema's order. What names the
   * item comes first, then what places it (kind, time, place), then the long texts.
   */
  formOrder?: string[];
  /** Whether the list shows a "new" button (entries are added from their own screen). */
  creatable?: boolean;
  /** The key of the resource whose screen shows this one as a tab, instead of a sidebar entry. */
  tabOf?: string;
  /** Its tab's label, when the screen's tabs cannot all be named by `many`. */
  tabLabel?: MessageDescriptor;
  /** When set, the resource is only for perpetual events (venues); absent: every event has it. */
  venueOnly?: boolean;
  /**
   * Its items are entries: each puts an item of the event in the edition (the lineup, the
   * edition's places, its partners). Names the resource of those items, the field of an entry
   * that holds one's id, and what that field looks up. Its screen is the edition's list
   * (`EntriesPage`), at `screen` under the edition, and the event's items are a tab of it.
   */
  entryOf?: { resource: string; field: string; target: string; screen: string };
  /**
   * The media field shown as a small image before the name in the list (the item's picture, logo,
   * cover or icon), or `self` for media items. Without one, the list shows names alone.
   */
  thumbnail?: string;
}

const has = (schema: z.ZodObject, f: string) => f in (schema.shape as object);

export const hasStatus = (r: ResourceConfig) => has(r.entity.schema, "status");
export const hasPosition = (r: ResourceConfig) => has(r.entity.schema, "position");
export const hasTags = (r: ResourceConfig) => has(r.entity.schema, "tagIds");

/** Fields the generic form never shows: status and order have their own controls. */
export const MANAGED_FIELDS = ["status", "publishedAt", "position"];

export const RESOURCES: ResourceConfig[] = [
  {
    key: "sessions",
    group: "sessions",
    entity: Session,
    scope: "edition",
    // Named by what is on (`sessionTitle`): it has no title of its own.
    titleField: "label",
    columns: ["startsAt", "placeId", "categoryId", "availability"],
    sorts: ["startsAt", "position", "createdAt", "updatedAt"],
    one: msg("admin.resource.sessions.one", "Session"),
    many: msg("admin.resource.sessions.many", "Sessions"),
    newOne: msg("admin.resource.sessions.new", "New session"),
    icon: CalendarClock,
    formOrder: ["activityIds", "participants", "label", "startsAt", "placeId", "categoryId"],
  },
  {
    key: "activity-entries",
    group: "activityEntries",
    entity: ActivityEntry,
    scope: "edition",
    titleField: "activityId",
    columns: [],
    sorts: ["position", "createdAt", "updatedAt"],
    one: msg("admin.resource.activity_entries.one", "Activity of the edition"),
    many: msg("admin.resource.activities.many", "Activities"),
    tabLabel: msg("admin.entries.tab", "This edition"),
    icon: Shapes,
    creatable: false,
    entryOf: {
      resource: "activities",
      field: "activityId",
      target: "activity",
      screen: "activities",
    },
  },
  {
    key: "activities",
    group: "activities",
    entity: Activity,
    scope: "event",
    titleField: "title",
    columns: ["activityTypeId", "durationMinutes"],
    sorts: ["title", "createdAt", "updatedAt"],
    one: msg("admin.resource.activities.one", "Activity"),
    many: msg("admin.resource.activities.many", "Activities"),
    newOne: msg("admin.resource.activities.new", "New activity"),
    tabOf: "activity-entries",
    tabLabel: msg("admin.resource.activities.all", "All activities"),
    icon: Shapes,
    thumbnail: "imageId",
    formOrder: [
      "title",
      "imageId",
      "activityTypeId",
      "durationMinutes",
      "minimumAge",
      "description",
      "tagIds",
      "data",
      "participants",
      "links",
      "slug",
    ],
  },
  {
    key: "participants",
    group: "participants",
    entity: Participant,
    scope: "event",
    titleField: "name",
    columns: ["kind", "memberOfId"],
    sorts: ["name", "createdAt", "updatedAt"],
    one: msg("admin.resource.participants.one", "Participant"),
    many: msg("admin.resource.participants.many", "Participants"),
    newOne: msg("admin.resource.participants.new", "New participant"),
    tabOf: "lineup",
    tabLabel: msg("admin.resource.participants.all", "All participants"),
    icon: Mic2,
    thumbnail: "imageId",
    formOrder: ["name", "slug", "kind", "memberOfId", "sortName"],
  },
  {
    key: "lineup",
    group: "lineupEntries",
    entity: LineupEntry,
    scope: "edition",
    titleField: "participantId",
    columns: ["rank"],
    sorts: ["position", "createdAt", "updatedAt"],
    one: msg("admin.resource.lineup.one", "Lineup entry"),
    many: msg("admin.resource.lineup.many", "Lineup"),
    tabLabel: msg("admin.entries.tab", "This edition"),
    icon: ListOrdered,
    creatable: false,
    entryOf: {
      resource: "participants",
      field: "participantId",
      target: "participant",
      screen: "lineup",
    },
  },
  {
    key: "place-entries",
    group: "placeEntries",
    entity: PlaceEntry,
    scope: "edition",
    titleField: "placeId",
    columns: [],
    sorts: ["position", "createdAt", "updatedAt"],
    one: msg("admin.resource.place_entries.one", "Place of the edition"),
    many: msg("admin.resource.places.many", "Places"),
    tabLabel: msg("admin.entries.tab", "This edition"),
    icon: MapPin,
    creatable: false,
    entryOf: { resource: "places", field: "placeId", target: "place", screen: "places" },
  },
  {
    key: "places",
    group: "places",
    entity: Place,
    scope: "event",
    titleField: "name",
    columns: ["kind", "parentId"],
    sorts: ["name", "createdAt", "updatedAt"],
    one: msg("admin.resource.places.one", "Place"),
    many: msg("admin.resource.places.many", "Places"),
    newOne: msg("admin.resource.places.new", "New place"),
    tabOf: "place-entries",
    tabLabel: msg("admin.resource.places.all", "All places"),
    icon: MapPin,
    // The place's picture, not its floor plan.
    thumbnail: "imageId",
    formOrder: [
      "name",
      "slug",
      "kind",
      "parentId",
      "description",
      "latitude",
      "longitude",
      "imageId",
      "floorPlanId",
    ],
  },
  {
    key: "categories",
    group: "categories",
    entity: Category,
    scope: "event",
    titleField: "name",
    columns: ["color"],
    sorts: ["position", "name", "createdAt", "updatedAt"],
    // A session's category, set up next to the sessions.
    one: msg("admin.resource.categories.one", "Category"),
    many: msg("admin.resource.categories.many", "Categories"),
    newOne: msg("admin.resource.categories.new", "New category"),
    icon: Route,
    tabOf: "sessions",
  },
  {
    key: "seasons",
    group: "seasons",
    entity: Season,
    scope: "event",
    titleField: "name",
    columns: ["startsOn", "endsOn"],
    sorts: ["startsOn", "name", "createdAt", "updatedAt"],
    // A venue's programme in runs of days ("2026/27"), set up next to its shows.
    one: msg("admin.resource.seasons.one", "Season"),
    many: msg("admin.resource.seasons.many", "Seasons"),
    newOne: msg("admin.resource.seasons.new", "New season"),
    icon: CalendarRange,
    tabOf: "sessions",
    venueOnly: true,
  },
  {
    key: "tags",
    group: "tags",
    entity: Tag,
    scope: "event",
    titleField: "name",
    columns: ["kind"],
    sorts: ["position", "name", "createdAt", "updatedAt"],
    one: msg("admin.resource.tags.one", "Tag"),
    many: msg("admin.resource.tags.many", "Tags"),
    newOne: msg("admin.resource.tags.new", "New tag"),
    icon: Tags,
    thumbnail: "iconId",
    formOrder: ["name", "kind"],
  },
  {
    key: "partner-entries",
    group: "partnerEntries",
    entity: PartnerEntry,
    scope: "edition",
    titleField: "partnerId",
    columns: [],
    sorts: ["position", "createdAt", "updatedAt"],
    one: msg("admin.resource.partner_entries.one", "Partner of the edition"),
    many: msg("admin.resource.partners.many", "Partners"),
    tabLabel: msg("admin.entries.tab", "This edition"),
    icon: Handshake,
    creatable: false,
    entryOf: { resource: "partners", field: "partnerId", target: "partner", screen: "partners" },
  },
  {
    key: "partners",
    group: "partners",
    entity: Partner,
    scope: "event",
    titleField: "name",
    // The logo is the picture before the name.
    columns: [],
    sorts: ["name", "createdAt", "updatedAt"],
    one: msg("admin.resource.partners.one", "Partner"),
    many: msg("admin.resource.partners.many", "Partners"),
    newOne: msg("admin.resource.partners.new", "New partner"),
    tabOf: "partner-entries",
    tabLabel: msg("admin.resource.partners.all", "All partners"),
    icon: Handshake,
    thumbnail: "logoId",
  },
  {
    key: "articles",
    group: "articles",
    entity: Article,
    scope: "event",
    titleField: "title",
    columns: ["editionId", "pinned"],
    sorts: ["createdAt", "updatedAt", "title"],
    newestFirst: true,
    one: msg("admin.resource.articles.one", "Article"),
    many: msg("admin.resource.articles.many", "Articles"),
    newOne: msg("admin.resource.articles.new", "New article"),
    icon: Newspaper,
    // The cover, not the sharing image.
    thumbnail: "coverId",
    formOrder: ["title", "slug", "editionId", "body", "coverId", "pinned"],
  },
  {
    key: "faqs",
    group: "faqs",
    entity: Faq,
    scope: "event",
    titleField: "question",
    columns: ["editionId"],
    sorts: ["position", "createdAt", "updatedAt"],
    one: msg("admin.resource.faqs.one", "Question"),
    many: msg("admin.resource.faqs.many", "FAQ"),
    newOne: msg("admin.resource.faqs.new", "New question"),
    icon: HelpCircle,
    formOrder: ["question", "answer", "editionId"],
  },
  {
    key: "pages",
    group: "pages",
    entity: PageEntity,
    scope: "event",
    titleField: "title",
    columns: ["slug", "noindex"],
    sorts: ["position", "title", "createdAt", "updatedAt"],
    one: msg("admin.resource.pages.one", "Page"),
    many: msg("admin.resource.pages.many", "Pages"),
    icon: FileText,
  },
  {
    key: "media",
    group: "media",
    entity: Media,
    scope: "org",
    titleField: "alt",
    columns: ["contentType", "size"],
    sorts: ["createdAt", "updatedAt"],
    one: msg("admin.resource.media.one", "Media item"),
    many: msg("admin.resource.media.many", "Media"),
    icon: Image,
    thumbnail: "self",
    // Media are created by uploading (second pass); this pass edits their metadata.
    creatable: false,
  },
];

export function resourceByKey(key: string): ResourceConfig | undefined {
  return RESOURCES.find((r) => r.key === key);
}

/** Whether an event has the resource (unknown `perpetual`: every resource counts). */
export const hasResource = (r: ResourceConfig, perpetual?: boolean) =>
  !r.venueOnly || perpetual === undefined || perpetual;

/**
 * The lists of one screen, in tab order: the resource with the sidebar entry, then its tabs, those
 * the event has (`perpetual`: a venue).
 */
export function resourceTabs(r: ResourceConfig, perpetual?: boolean): ResourceConfig[] {
  const owner = (r.tabOf && resourceByKey(r.tabOf)) || r;
  return [owner, ...RESOURCES.filter((x) => x.tabOf === owner.key && hasResource(x, perpetual))];
}

/** The path of a resource's list under an edition's pages: its own screen, or the generic list. */
export function listPath(base: string, r: ResourceConfig): string {
  return `${base}/${r.entryOf ? r.entryOf.screen : `c/${r.key}`}`;
}

/** The list filter naming the owner: `{ edition }`, `{ event }` or nothing for media. */
export function ownerParams(
  r: ResourceConfig,
  ids: { eventId: string; editionId: string },
): Record<string, string> {
  if (r.scope === "edition") return { edition: ids.editionId };
  if (r.scope === "event") return { event: ids.eventId };
  return {};
}

/** The owner field of a create body: an edition's id. A resource made in an event has none. */
export function ownerBody(
  r: ResourceConfig,
  ids: { eventId: string; editionId: string },
): Record<string, string> {
  if (r.scope === "edition") return { editionId: ids.editionId };
  return {};
}

/** The query of a create: `{ event }` for a resource made in an event (`POST /v1/x?event=`). */
export function createParams(
  r: ResourceConfig,
  ids: { eventId: string; editionId: string },
): { event: string } | undefined {
  return r.scope === "event" ? { event: ids.eventId } : undefined;
}
