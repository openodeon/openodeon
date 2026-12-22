/** What each lookup target is read from: the resource its rows are cached under, and its API group. */
import type { ApiGroup } from "./resources.ts";

export interface TargetSource {
  /** The resource's name in the content keys (`contentKeys.list`, `contentKeys.item`). */
  resource: string;
  group: ApiGroup;
}

export const TARGETS = {
  participant: { resource: "participants", group: "participants" },
  activity: { resource: "activities", group: "activities" },
  activityType: { resource: "activity-types", group: "activityTypes" },
  "activity-entries": { resource: "activity-entries", group: "activityEntries" },
  place: { resource: "places", group: "places" },
  partner: { resource: "partners", group: "partners" },
  category: { resource: "categories", group: "categories" },
  season: { resource: "seasons", group: "seasons" },
  session: { resource: "sessions", group: "sessions" },
  edition: { resource: "editions", group: "editions" },
  collection: { resource: "collections", group: "collections" },
  tag: { resource: "tags", group: "tags" },
  lineup: { resource: "lineup", group: "lineupEntries" },
  "place-entries": { resource: "place-entries", group: "placeEntries" },
  "partner-entries": { resource: "partner-entries", group: "partnerEntries" },
  form: { resource: "forms", group: "forms" },
  promo: { resource: "promos", group: "promos" },
  "promo-entries": { resource: "promo-entries", group: "promoEntries" },
  ticketType: { resource: "ticket-types", group: "ticketTypes" },
  priceList: { resource: "price-lists", group: "priceLists" },
  paymentAccount: { resource: "payment-accounts", group: "paymentAccounts" },
  allocation: { resource: "allocations", group: "allocations" },
} as const satisfies Record<string, TargetSource>;

export type PlainTarget = keyof typeof TARGETS;

/** The source of a target; a custom collection's items (`collection:<key>`) share one. */
export function targetSource(target: string): TargetSource | undefined {
  if (target.startsWith("collection:"))
    return { resource: "collection-items", group: "collectionItems" };
  return (TARGETS as Record<string, TargetSource>)[target];
}

/** Whether lookup target `target` lists the rows of `resource`. */
export const listsResource = (target: string, resource: string) =>
  targetSource(target)?.resource === resource;
