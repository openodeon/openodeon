// @vitest-environment jsdom
/** What a write changes in the cache: the rows it keeps, and what is read again. */
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { staleAfter } from "../src/content/dependents.ts";
import { contentKeys } from "../src/content/queries.ts";
import type { Resource } from "../src/content/resources.ts";
import { keepSaved } from "../src/content/saved.ts";

const row = (id: string, more: Record<string, unknown> = {}) =>
  ({ id, updatedAt: "v1", ...more }) as unknown as Resource;

describe("what a write makes stale", () => {
  const save = (resource: string, before?: Resource, after?: Resource) =>
    staleAfter(resource, { op: "save", before, after });

  it("reads the sessions again only for a change they show of a participant or an activity", () => {
    const p = row("p", { name: "Ada", bio: "x" });
    expect(save("participants", p, { ...p, bio: "y" })).toEqual(["lineup"]);
    expect(save("participants", p, { ...p, name: "Eva" })).toEqual(["lineup", "sessions"]);
    expect(save("participants")).toEqual(["lineup", "sessions"]);
    const a = row("a", { title: { en: "Talk" }, participants: [] });
    expect(save("activities", a, { ...a, durationMinutes: 5 })).toEqual(["activity-entries"]);
    expect(save("activities", a, { ...a, participants: [{ participantId: "p" }] })).toEqual([
      "activity-entries",
      "lineup",
      "sessions",
    ]);
  });

  it("reads an edition's entries again when a changed field names what it does not hold", () => {
    const before = row("s", { participants: [], activityIds: ["a"], placeId: "l" });
    const after = { ...before, participants: [{ participantId: "p" }] } as unknown as Resource;
    const holds = (held: boolean) => () => held;
    const stale = (b: Resource | undefined, a: Resource, held: boolean) =>
      staleAfter("sessions", { op: "save", before: b, after: a, holds: holds(held) });
    // A new time: nothing it names is new.
    expect(stale(before, { ...before, startsAt: "x" } as unknown as Resource, false)).toEqual([]);
    expect(stale(before, after, true)).toEqual([]);
    expect(stale(before, after, false)).toEqual(["lineup", "activity-entries", "sessions"]);
    expect(stale(before, { ...before, placeId: "m" } as unknown as Resource, false)).toEqual([
      "place-entries",
      "sessions",
    ]);
    // A new session, or one whose cached version is gone.
    expect(stale(undefined, before, false)).toContain("sessions");
  });

  it("reaches everything that named a deleted item", () => {
    expect(staleAfter("tags", { op: "save" })).toEqual([]);
    expect(staleAfter("tags", { op: "delete" })).toContain("sessions");
    expect(staleAfter("places", { op: "delete" })).toEqual(
      expect.arrayContaining(["places", "sessions", "maps", "place-entries"]),
    );
  });
});

describe("keeping a saved row", () => {
  const org = "o";
  const lookup = (target: string, scope = "e") => contentKeys.lookup(org, target, scope);
  const state = (qc: QueryClient, key: readonly unknown[]) => qc.getQueryState(key)!;

  it("puts it in its item and its lookup, and leaves unrelated lookups fresh", () => {
    const qc = new QueryClient();
    qc.setQueryData(lookup("tag"), [row("t1"), row("t2")], { updatedAt: 1000 });
    qc.setQueryData(lookup("session"), [row("s")]);
    keepSaved(qc, org, "tags", row("t1", { updatedAt: "v2" }));
    expect(qc.getQueryData<Resource>(contentKeys.item(org, "tags", "t1"))?.updatedAt).toBe("v2");
    expect(qc.getQueryData<Resource[]>(lookup("tag"))?.map((r) => r.updatedAt)).toEqual([
      "v2",
      "v1",
    ]);
    // The other rows are as old as they were.
    expect(state(qc, lookup("tag"))).toMatchObject({ dataUpdatedAt: 1000, isInvalidated: false });
    expect(state(qc, lookup("session")).isInvalidated).toBe(false);
  });

  it("marks a lookup that lacks the row, and one that was already stale", () => {
    const qc = new QueryClient();
    qc.setQueryData(lookup("tag"), [row("t1")]);
    keepSaved(qc, org, "tags", row("new"));
    expect(state(qc, lookup("tag")).isInvalidated).toBe(true);
    keepSaved(qc, org, "tags", row("t1", { updatedAt: "v2" }));
    expect(state(qc, lookup("tag")).isInvalidated).toBe(true);
  });

  it("reads the tags in use again only after a change of tags", () => {
    const qc = new QueryClient();
    const used = contentKeys.tagsInUse(org, "places", "e");
    const list = contentKeys.list(org, "places", "e", {});
    qc.setQueryData(contentKeys.item(org, "places", "p"), row("p", { tagIds: ["t"] }));
    for (const key of [used, list]) qc.setQueryData(key, []);
    keepSaved(qc, org, "places", row("p", { tagIds: ["t"], name: "x" }));
    expect([used, list].map((k) => state(qc, k).isInvalidated)).toEqual([false, true]);
    keepSaved(qc, org, "places", row("p", { tagIds: [] }));
    expect(state(qc, used).isInvalidated).toBe(true);
  });

  it("is not undone by an older read that was on its way", async () => {
    const qc = new QueryClient();
    const key = contentKeys.item(org, "tags", "t1");
    let answer!: (r: Resource) => void;
    qc.setQueryData(key, row("t1"));
    void qc.prefetchQuery({ queryKey: key, queryFn: () => new Promise((r) => (answer = r)) });
    keepSaved(qc, org, "tags", row("t1", { updatedAt: "v2" }));
    answer(row("t1"));
    await new Promise((r) => setTimeout(r, 0));
    expect(qc.getQueryData<Resource>(key)?.updatedAt).toBe("v2");
  });

  it("does not wait for, or fail with, what is read again", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let reads = 0;
    const observer = new QueryObserver(qc, {
      queryKey: lookup("lineup"),
      queryFn: () => (++reads, Promise.reject(new Error("down"))),
      initialData: [row("l")],
      staleTime: Infinity,
    });
    const stop = observer.subscribe(() => {});
    keepSaved(qc, org, "participants", row("p"));
    expect(reads).toBe(1);
    await new Promise((r) => setTimeout(r, 0));
    expect(observer.getCurrentResult().data).toHaveLength(1);
    stop();
  });
});
