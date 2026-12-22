/**
 * What a write of one resource changes in the rows of others: the server's hooks add entries, and
 * its triggers give a new version (`updatedAt`) to every item served with what was written
 * (`packages/core/src/resources`, the baseline migration's triggers). A cached row of these is
 * stale after the write. Names follow by themselves: a row names another by its id.
 */
import type { Resource } from "./resources.ts";

export interface Change {
  op: "save" | "delete";
  /** The item as it was cached before the write; absent when it is not known. */
  before?: Resource | undefined;
  /** The item as the write left it; absent for a delete, and when the caller has none. */
  after?: Resource | null | undefined;
  /** Whether the edition is known to hold an entry (of `resource`) of the item `id`. */
  holds?: ((resource: EntryResource, id: string) => boolean) | undefined;
}

export type EntryResource = "lineup" | "activity-entries" | "place-entries";

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Whether a save may have changed one of `fields`: always, when the item before is not known. */
export function changed({ before, after }: Change, fields: readonly string[]): boolean {
  return !before || !after || fields.some((f) => !same(before[f], after[f]));
}

const participantIds = (r: Resource) =>
  ((r.participants as { participantId: string }[] | undefined) ?? []).map((p) => p.participantId);

/** The fields of a session that name what its edition holds entries of. */
const NAMED: Record<EntryResource, { field: string; ids: (session: Resource) => string[] }> = {
  lineup: { field: "participants", ids: participantIds },
  "activity-entries": {
    field: "activityIds",
    ids: (s) => (s.activityIds as string[] | undefined) ?? [],
  },
  "place-entries": {
    field: "placeId",
    ids: (s) => (typeof s.placeId === "string" ? [s.placeId] : []),
  },
};

/** The resources a save changes besides the item itself. */
function afterSave(resource: string, change: Change): string[] {
  switch (resource) {
    // What a changed field names and the edition does not hold yet is added to the edition. A new
    // entry touches the sessions that name its item, and one of the lineup the activity entries.
    case "sessions": {
      const { after, holds } = change;
      const added = (Object.keys(NAMED) as EntryResource[]).filter((entries) => {
        const { field, ids } = NAMED[entries];
        if (!changed(change, [field])) return false;
        return !after || !holds || !ids(after).every((id) => holds(entries, id));
      });
      if (!added.length) return [];
      return [
        ...new Set([
          ...added,
          ...(added.includes("lineup") ? ["activity-entries"] : []),
          "sessions",
        ]),
      ];
    }
    case "participants":
      return changed(change, ["name", "imageId", "tagIds"]) ? ["lineup", "sessions"] : ["lineup"];
    case "lineup":
      return ["sessions", "activity-entries"];
    // Its participants are added to the lineup of every edition it is in.
    case "activities":
      return [
        "activity-entries",
        ...(changed(change, ["participants"]) ? ["lineup"] : []),
        ...(changed(change, ["title", "imageId", "tagIds", "participants"]) ? ["sessions"] : []),
      ];
    case "activity-entries":
      return ["activity-entries", "lineup", "sessions"];
    case "activity-types":
      return ["activities", "activity-entries"];
    case "places":
      return ["place-entries"];
    case "partners":
      return ["partner-entries"];
    case "promos":
      return ["promo-entries"];
    case "media":
      return ["promos", "promo-entries"];
    // A season's days are what the sessions' list filters by.
    case "seasons":
      return ["sessions"];
    case "collections":
      return ["collection-items"];
    // A session carries its price, its availability and since when it sells.
    case "ticket-types":
    case "allocations":
      return ["sessions"];
    case "price-lists":
      return ["sessions", "session-tickets"];
    case "session-tickets":
      return ["sessions", "allocations"];
    default:
      return [];
  }
}

/** What deleting an item changes besides: its entries go, and every reference to it is cleared. */
const AFTER_DELETE: Record<string, readonly string[]> = {
  participants: ["participants", "activities", "activity-entries", "lineup", "sessions"],
  activities: ["activity-entries", "sessions"],
  places: ["places", "place-entries", "sessions", "maps"],
  partners: ["partner-entries", "promos", "promo-entries"],
  categories: ["sessions"],
  tags: [
    "participants",
    "lineup",
    "activities",
    "activity-entries",
    "sessions",
    "places",
    "place-entries",
    "partners",
    "partner-entries",
    "articles",
    "faqs",
  ],
};

/** The resources whose cached rows a write of `resource` makes stale, besides the item written. */
export function staleAfter(resource: string, change: Change = { op: "save" }): string[] {
  if (change.op === "save") return afterSave(resource, change);
  return [...new Set([...(AFTER_DELETE[resource] ?? []), ...afterSave(resource, change)])];
}
