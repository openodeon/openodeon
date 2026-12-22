/**
 * The cache after a write: the saved row is put where it is held, and what else the write changed
 * is read again. Nothing here is waited for: a save is over once the server has answered it, and a
 * read that fails later is that read's failure, not the save's.
 */
import type { QueryClient } from "@tanstack/react-query";
import { changed, staleAfter, type Change, type EntryResource } from "./dependents.ts";
import { contentKeys, TAGS_IN_USE } from "./queries.ts";
import type { Resource } from "./resources.ts";
import { listsResource } from "./targets.ts";

/** The lookups that list the rows of any of `resources`, their searches included. */
const lookupsOf = (qc: QueryClient, orgId: string, resources: readonly string[]) =>
  qc
    .getQueryCache()
    .findAll({ queryKey: contentKeys.lookups(orgId) })
    .filter((q) => resources.some((r) => listsResource(String(q.queryKey[2]), r)));

/** Marks the lists, items and lookups of `resources` stale: those on screen are read again. */
export function readAgain(qc: QueryClient, orgId: string, resources: readonly string[]) {
  for (const r of resources) {
    void qc.invalidateQueries({ queryKey: contentKeys.list(orgId, r) });
    void qc.invalidateQueries({ queryKey: contentKeys.item(orgId, r) });
  }
  for (const { queryKey } of lookupsOf(qc, orgId, resources))
    void qc.invalidateQueries({ queryKey, exact: true });
}

const ENTRY_FIELD: Record<EntryResource, string> = {
  lineup: "participantId",
  "activity-entries": "activityId",
  "place-entries": "placeId",
};

/** Whether a loaded, current lookup of the edition's entries names an item. */
const holdsIn =
  (qc: QueryClient, orgId: string, editionId: string) =>
  (resource: EntryResource, id: string): boolean => {
    const state = qc.getQueryState<Resource[]>(contentKeys.lookup(orgId, resource, editionId));
    if (!state?.data || state.isInvalidated) return false;
    return state.data.some((e) => e[ENTRY_FIELD[resource]] === id);
  };

/**
 * After an item of `resource` is written and its new version is not at hand (it was created or
 * reordered elsewhere on the screen): its lists and lookups are stale, with what the write changed.
 */
export function noteWritten(
  qc: QueryClient,
  orgId: string,
  resource: string,
  change: Change = { op: "save" },
) {
  readAgain(qc, orgId, [...new Set([resource, ...staleAfter(resource, change)])]);
}

/** After an item is deleted: as `noteWritten`, and its own cached copy goes stale unread. */
export function noteDeleted(qc: QueryClient, orgId: string, resource: string) {
  noteWritten(qc, orgId, resource, { op: "delete" });
}

/**
 * After an item is created or saved, with the version the server answered. The item's cache and
 * the lookups that hold it take that version, so its page and its name everywhere are right at
 * once and the next save sends its `updatedAt`. A lookup that does not hold it is read again.
 */
export function keepSaved(qc: QueryClient, orgId: string, resource: string, saved: Resource) {
  const key = contentKeys.item(orgId, resource, saved.id);
  const before = qc.getQueryData<Resource>(key);
  // An older read still on its way would put the previous version back.
  void qc.cancelQueries({ queryKey: key, exact: true });
  qc.setQueryData(key, saved);
  for (const query of lookupsOf(qc, orgId, [resource])) {
    const { queryKey } = query;
    // The items of another collection.
    if (resource === "collection-items" && queryKey[3] !== saved.collectionId) continue;
    const { data, dataUpdatedAt, isInvalidated, fetchStatus } = query.state;
    const held = Array.isArray(data) && data.some((r: Resource) => r.id === saved.id);
    if (held) {
      // Only this row is new: the others are as old as they were.
      qc.setQueryData(
        queryKey,
        (data as Resource[]).map((r) => (r.id === saved.id ? saved : r)),
        { updatedAt: dataUpdatedAt },
      );
    }
    if (!held || isInvalidated || fetchStatus !== "idle")
      void qc.invalidateQueries({ queryKey, exact: true });
  }
  const editionId = typeof saved.editionId === "string" ? saved.editionId : undefined;
  const change: Change = {
    op: "save",
    before,
    after: saved,
    holds: editionId ? holdsIn(qc, orgId, editionId) : undefined,
  };
  const others = staleAfter(resource, change);
  readAgain(qc, orgId, others);
  // Its own lists. The one read for the tags in use has another answer only after a change of tags.
  if (!others.includes(resource)) {
    const retagged = changed(change, ["tagIds"]);
    void qc.invalidateQueries({
      queryKey: contentKeys.list(orgId, resource),
      predicate: (q) => retagged || q.queryKey[4] !== TAGS_IN_USE,
    });
  }
  // What a session sells is worked out at the end of the write, after its answer is made, and
  // gives the session one more version.
  if (resource === "sessions" && !others.includes("sessions"))
    void qc.invalidateQueries({ queryKey: key, exact: true });
}
