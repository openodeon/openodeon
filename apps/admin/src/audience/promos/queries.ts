/**
 * The keys of the banners. A banner and its entry in an edition are content: their lists and
 * items are under the content keys.
 */
import { contentKeys } from "../../content/queries.ts";

export const promoKeys = {
  /** Every list of banners, of every event. */
  lists: (orgId: string) => contentKeys.list(orgId, "promos"),
  /** The banners of an event. */
  list: (orgId: string, eventId: string) => contentKeys.list(orgId, "promos", eventId),
  /** Every banner read as an item, in every edition: a write of its image gives it a new version. */
  items: (orgId: string) => contentKeys.item(orgId, "promos"),
  /** A banner in every edition it was read in; `null` for one not created yet. */
  item: (orgId: string, id: string | null) => contentKeys.item(orgId, "promos", id),
  /** A banner with its entry in an edition, as the editor reads them together. */
  itemIn: (orgId: string, id: string | null, editionId: string) =>
    contentKeys.item(orgId, "promos", id, editionId),
  /** Every list of entries, of every edition. */
  entryLists: (orgId: string) => contentKeys.list(orgId, "promo-entries"),
  /** The banners an edition runs. */
  entries: (orgId: string, editionId: string) =>
    contentKeys.list(orgId, "promo-entries", editionId),
};
