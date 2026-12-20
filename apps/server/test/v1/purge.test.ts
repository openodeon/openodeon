/**
 * Removing deleted items for good through /v1: what goes with an item, who may, and that the feed
 * answers the same before and after (the tombstone stays, at the row's position).
 */
import { TOKEN_SCOPES, rolePermissions, SUPPORT_PERMISSIONS } from "@openodeon/core";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { feedSettled, json, sliceServer, type SliceServer } from "./helpers.ts";

let s: SliceServer;
let eventId: string;
let editionId: string;

beforeAll(async () => {
  s = await sliceServer("purge-org");
  eventId = (
    await json<{ id: string }>(
      await post("/v1/events", {
        name: { en: "Purge" },
        slug: "purge-fest",
        perpetual: false,
        locales: { defaultLocale: "en", enabledLocales: ["en"] },
      }),
    )
  ).id;
  editionId = (
    await json<{ id: string }>(
      await post(`/v1/editions?event=${eventId}`, {
        timeZone: "Europe/Paris",
        name: { en: "2027" },
        startsOn: "2027-07-09",
        endsOn: "2027-07-11",
        dayStartsAt: "06:00",
      }),
    )
  ).id;
});
afterAll(() => s?.close());

function post(path: string, body?: unknown) {
  return s.request(path, { method: "POST", cookie: s.cookie, ...(body ? { json: body } : {}) });
}
const del = (path: string) => s.request(path, { method: "DELETE", cookie: s.cookie });
async function created(path: string, body: unknown) {
  const res = await post(path, body);
  expect(res.status, await res.clone().text()).toBe(201);
  return json<{ id: string; updatedAt: string }>(res);
}
async function ownerQuery<T>(text: string, values: unknown[] = []): Promise<T[]> {
  const c = new pg.Client({ connectionString: s.ownerUrl });
  await c.connect();
  try {
    return (await c.query(text, values)).rows as T[];
  } finally {
    await c.end();
  }
}

type Feed = {
  collection: string;
  cursor: string;
  full: boolean;
  upserts: Record<string, any>[];
  tombstones: { id: string; deletedAt: string }[];
};
/** A feed read once every write made so far can be served. */
async function feed(path: string, q: Record<string, string> = {}): Promise<Feed> {
  await feedSettled(s.pool);
  const res = await s.request(
    `/v1/feeds/${path}?${new URLSearchParams({ edition: editionId, ...q })}`,
  );
  expect(res.status, await res.clone().text()).toBe(200);
  return json<Feed>(res);
}
const heads = async () =>
  (
    await json<{ heads: Record<string, string> }>(
      await s.request(`/v1/snapshots/current?event=${eventId}`),
    )
  ).heads;

describe("purge", () => {
  it("removes a deleted session for good and keeps its tombstone where it was", async () => {
    const keep = await created("/v1/sessions", {
      editionId,
      label: { en: "Stays" },
      status: "published",
    });
    const gone = await created("/v1/sessions", {
      editionId,
      label: { en: "Goes" },
      status: "published",
    });
    const first = await feed("sessions");
    expect(first.upserts.map((u) => u.id).sort()).toEqual([keep.id, gone.id].sort());

    // A live item is deleted first.
    const live = await post(`/v1/sessions/${gone.id}/purge`);
    expect(live.status).toBe(409);
    expect(await json(live)).toEqual({ error: { code: "not_deleted" } });

    expect((await del(`/v1/sessions/${gone.id}`)).status).toBe(204);
    const before = {
      since: await feed("sessions", { since: first.cursor }),
      all: await feed("sessions"),
    };
    expect(before.since.tombstones.map((t) => t.id)).toEqual([gone.id]);
    const headBefore = (await heads()).sessions;

    expect((await post(`/v1/sessions/${gone.id}/purge`)).status).toBe(204);
    expect(await ownerQuery("SELECT 1 FROM sessions WHERE id = $1", [gone.id])).toEqual([]);
    // Neither a live nor a deleted item any more.
    expect((await post(`/v1/sessions/${gone.id}/restore`)).status).toBe(404);
    expect((await post(`/v1/sessions/${gone.id}/purge`)).status).toBe(404);
    const trash = await json<{ items: unknown[] }>(
      await s.request(`/v1/sessions?edition=${editionId}&deleted=true`, { cookie: s.cookie }),
    );
    expect(trash.items).toEqual([]);

    // A client behind the removal and a first sync both get what they got before it.
    expect(await feed("sessions", { since: first.cursor })).toEqual(before.since);
    expect(await feed("sessions")).toEqual(before.all);
    // A client past it gets nothing, and the head has not moved.
    const past = await feed("sessions", { since: before.since.cursor });
    expect([past.upserts, past.tombstones, past.cursor]).toEqual([[], [], before.since.cursor]);
    expect((await heads()).sessions).toBe(headBefore);

    // Pages cut through rows and markers alike.
    const one = await feed("sessions", { limit: "1" });
    const two = await feed("sessions", { limit: "1", since: one.cursor });
    expect([...one.upserts, ...two.tombstones].map((r) => r.id)).toEqual([keep.id, gone.id]);
    expect(two.cursor).toBe(before.all.cursor);

    const log = await ownerQuery<{ action: string }>(
      "SELECT action FROM audit_log WHERE entity_id = $1 ORDER BY created_at",
      [gone.id],
    );
    expect(log.map((l) => l.action)).toEqual(["session.create", "session.delete", "session.purge"]);
  });

  it("removes every kind of content, with what points at it and what belongs to it", async () => {
    const tag = await created(`/v1/tags?event=${eventId}`, { kind: "genre", name: { en: "Jazz" } });
    const category = await created(`/v1/categories?event=${eventId}`, { name: { en: "Music" } });
    const place = await created(`/v1/places?event=${eventId}`, {
      kind: "venue",
      name: { en: "Park" },
      tagIds: [tag.id],
    });
    await created("/v1/place-entries", { editionId, placeId: place.id, status: "published" });
    const partner = await created(`/v1/partners?event=${eventId}`, { name: { en: "Radio" } });
    await created("/v1/partner-entries", { editionId, partnerId: partner.id, status: "published" });
    const article = await created(`/v1/articles?event=${eventId}`, {
      slug: { en: "news" },
      title: { en: "News" },
      status: "published",
    });
    const faq = await created(`/v1/faqs?event=${eventId}`, {
      question: { en: "When?" },
      answer: { en: "Soon." },
      status: "published",
    });
    // A session that uses the place and the category: deleting those clears it.
    const session = await created("/v1/sessions", {
      editionId,
      label: { en: "Uses them" },
      placeId: place.id,
      categoryId: category.id,
      tagIds: [tag.id],
      status: "published",
    });
    const map = await created("/v1/maps", {
      editionId,
      name: { en: "Site" },
      basemap: "none",
      status: "published",
    });
    const feature = await created("/v1/map-features", {
      editionId,
      mapId: map.id,
      geometry: { type: "Point", coordinates: [4.83, 45.75] },
      status: "published",
    });

    const feeds = [
      "tags",
      "categories",
      "places",
      "partners",
      "articles",
      "faqs",
      "maps",
      "map-features",
    ];
    const first = Object.fromEntries(
      await Promise.all(feeds.map(async (f) => [f, (await feed(f)).cursor] as const)),
    );
    // A map's features are deleted before it, as the admin does.
    const doomed: [string, string][] = [
      ["map-features", feature.id],
      ["maps", map.id],
      ["tags", tag.id],
      ["categories", category.id],
      ["places", place.id],
      ["partners", partner.id],
      ["articles", article.id],
      ["faqs", faq.id],
    ];
    for (const [resource, id] of doomed) {
      expect((await del(`/v1/${resource}/${id}`)).status, resource).toBe(204);
    }
    const before = Object.fromEntries(
      await Promise.all(feeds.map(async (f) => [f, await feed(f, { since: first[f]! })] as const)),
    );
    for (const f of feeds) expect(before[f]!.tombstones.length, f).toBe(1);

    // The feature goes with its map.
    for (const [resource, id] of doomed.slice(1)) {
      const res = await post(`/v1/${resource}/${id}/purge`);
      expect(res.status, `${resource}: ${await res.clone().text()}`).toBe(204);
    }
    expect((await post(`/v1/map-features/${feature.id}/purge`)).status).toBe(404);
    for (const table of [
      "tags",
      "categories",
      "places",
      "place_entries",
      "partners",
      "partner_entries",
      "articles",
      "faqs",
      "maps",
      "map_features",
    ]) {
      const [left] = await ownerQuery<{ n: number }>(
        `SELECT count(*)::int AS n FROM ${table} WHERE org_id = $1 AND deleted_at IS NOT NULL`,
        [s.orgId],
      );
      expect(left!.n, table).toBe(0);
    }
    for (const f of feeds) expect(await feed(f, { since: first[f]! }), f).toEqual(before[f]);
    // The session lives on, without what was removed.
    const kept = await json<Record<string, unknown>>(
      await s.request(`/v1/sessions/${session.id}`, { cookie: s.cookie }),
    );
    expect([kept.placeId, kept.categoryId, kept.tagIds]).toEqual([undefined, undefined, undefined]);
  });

  it("is for people of the organization: no token scope, not support access", () => {
    expect(TOKEN_SCOPES as readonly string[]).not.toContain("trash:purge");
    expect(SUPPORT_PERMISSIONS).not.toContain("trash:purge");
    expect(rolePermissions("editor").has("trash:purge")).toBe(true);
    expect(rolePermissions("translator").has("trash:purge")).toBe(false);
    expect(rolePermissions("viewer").has("trash:purge")).toBe(false);
  });
});
