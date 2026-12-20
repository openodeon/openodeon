/**
 * The content model through /v1: session participants and the lineup, references and cycles, bulk
 * upsert, and publication: drafts and scheduled items in the feeds, and many sessions published in
 * one write.
 */
import { publishScheduled } from "@openodeon/core";
import { withOrg } from "@openodeon/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { headliners, json, sliceServer, type SliceServer } from "./helpers.ts";

let s: SliceServer;
let eventId: string;
let editionId: string;

beforeAll(async () => {
  s = await sliceServer("content-org");
  eventId = (
    await json<{ id: string }>(
      await post("/v1/events", {
        name: { en: "Fest" },
        slug: "content-fest",
        perpetual: false,
        locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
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

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return s.request(path, { method: "POST", cookie: s.cookie, json: body, headers });
}
function patch(path: string, body: unknown) {
  return s.request(path, { method: "PATCH", cookie: s.cookie, json: body });
}
async function created<T = { id: string; updatedAt: string }>(path: string, body: unknown) {
  const res = await post(path, body);
  expect(res.status, await res.clone().text()).toBe(201);
  return json<T & { id: string; updatedAt: string }>(res);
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

/** A committed write is served once every older transaction on the cluster has ended. */
async function eventually<T>(get: () => Promise<T>, ok: (t: T) => boolean, ms = 10_000) {
  const until = Date.now() + ms;
  for (;;) {
    const v = await get();
    if (ok(v) || Date.now() > until) return v;
    await new Promise((r) => setTimeout(r, 25));
  }
}

type Feed = {
  proto: number;
  collection: string;
  cursor: string;
  upserts: Record<string, any>[];
  tombstones: { id: string; deletedAt: string }[];
};
async function feed(path: string, q: Record<string, string> = {}, headers = {}): Promise<Feed> {
  const p = new URLSearchParams({ edition: editionId, ...q });
  const res = await s.request(`/v1/feeds/${path}?${p}`, { headers });
  expect(res.status, await res.clone().text()).toBe(200);
  return json<Feed>(res);
}

describe("sessions, participants and the lineup", () => {
  it("adds a lineup entry for a session's participant with the session's state, and names the session after those announced", async () => {
    const a = await created(`/v1/participants?event=${eventId}`, {
      kind: "group",
      name: { en: "The Moths", fr: "Les Papillons" },
    });
    const b = await created(`/v1/participants?event=${eventId}`, {
      kind: "person",
      name: { en: "Ines" },
    });
    const session = await created<{ participants: unknown[]; title?: unknown }>("/v1/sessions", {
      editionId,
      startsAt: "2027-07-10T20:00:00Z",
      participants: headliners(a.id, b.id),
    });
    expect(session.participants).toEqual(headliners(a.id, b.id));
    expect(session.title).toBeUndefined();

    // Both are now on the lineup, at the end, as drafts like the session: nobody is announced.
    const lineup = async () =>
      (
        await json<{
          items: { id: string; participantId: string; status: string; position: number }[];
        }>(await s.request(`/v1/lineup-entries?edition=${editionId}`, { cookie: s.cookie }))
      ).items;
    expect((await lineup()).map((e) => [e.participantId, e.status])).toEqual([
      [a.id, "draft"],
      [b.id, "draft"],
    ]);
    const entryOf = async (id: string) => (await lineup()).find((e) => e.participantId === id)!.id;

    // Publishing the session leaves its entries as they are: it has no label and names nobody
    // public, so it is not served yet.
    const start = (await feed("sessions")).cursor;
    await post(`/v1/sessions/${session.id}/publish`, {});
    expect((await lineup()).map((e) => e.status)).toEqual(["draft", "draft"]);
    const hidden = await eventually(
      () => feed("sessions", { since: start }),
      (f) => f.tombstones.some((t) => t.id === session.id),
    );
    expect(hidden.upserts.map((u) => u.id)).not.toContain(session.id);

    // The first participant is announced: the session is touched, lists it and is named after
    // it in each locale.
    await post(`/v1/lineup-entries/${await entryOf(a.id)}/publish`, {});
    const fr = await eventually(
      () => feed("sessions", { locale: "fr" }),
      (f) => f.upserts.some((u) => u.id === session.id),
    );
    const item = fr.upserts.find((u) => u.id === session.id)!;
    expect(item.title).toBe("Les Papillons");
    expect(item.participants).toEqual(headliners(a.id));

    // The second one is announced: the session names both.
    const cursor = fr.cursor;
    await post(`/v1/lineup-entries/${await entryOf(b.id)}/publish`, {});
    const delta = await eventually(
      () => feed("sessions", { since: cursor, locale: "en" }),
      (f) => f.upserts.some((u) => u.id === session.id && u.participants?.length === 2),
    );
    expect(delta.upserts.find((u) => u.id === session.id)!.title).toBe("The Moths and Ines");

    // The participants feed serves the lineup in its order, with the later updatedAt of both rows.
    const people = await eventually(
      () => feed("participants"),
      (f) => f.upserts.length >= 2,
    );
    expect(people.upserts.map((u) => [u.id, u.position])).toEqual([
      [a.id, 1],
      [b.id, 2],
    ]);
  });

  it("refuses unknown and foreign references, and cycles", async () => {
    const other = await created("/v1/events", {
      name: { en: "Fest" },
      slug: "other-fest",
      perpetual: false,
      locales: { defaultLocale: "en", enabledLocales: ["en"] },
    });
    const stranger = await created(`/v1/participants?event=${other.id}`, {
      kind: "person",
      name: { en: "Elsewhere" },
    });
    const res = await post("/v1/sessions", {
      editionId,
      label: { en: "Mixed" },
      participants: headliners(stranger.id),
    });
    expect(res.status).toBe(422);
    expect(await json(res)).toEqual({
      error: { code: "reference_not_found", field: "participants" },
    });
    const tag = await post(`/v1/participants?event=${eventId}`, {
      kind: "person",
      name: { en: "Tagged" },
      tagIds: ["7a900000-0000-4000-8000-000000000999"],
    });
    expect(await json(tag)).toEqual({ error: { code: "reference_not_found", field: "tagIds" } });

    const band = await created(`/v1/participants?event=${eventId}`, {
      kind: "group",
      name: { en: "Band" },
    });
    const member = await created(`/v1/participants?event=${eventId}`, {
      kind: "person",
      name: { en: "Member" },
      memberOfId: band.id,
    });
    const cycle = await patch(`/v1/participants/${band.id}`, { memberOfId: member.id });
    expect(cycle.status).toBe(422);
    expect(await json(cycle)).toEqual({ error: { code: "cycle", field: "memberOfId" } });

    const venue = await created(`/v1/places?event=${eventId}`, {
      kind: "venue",
      name: { en: "Park" },
    });
    const stage = await created(`/v1/places?event=${eventId}`, {
      kind: "stage",
      name: { en: "Stage" },
      parentId: venue.id,
    });
    expect((await patch(`/v1/places/${venue.id}`, { parentId: stage.id })).status).toBe(422);

    // A session, an entry and a place name places, partners and categories of their own event.
    const elsewhere = await created(`/v1/places?event=${other.id}`, {
      kind: "stage",
      name: { en: "Elsewhere" },
    });
    const sponsor = await created(`/v1/partners?event=${other.id}`, { name: { en: "Elsewhere" } });
    const thread = await created(`/v1/categories?event=${other.id}`, { name: { en: "Elsewhere" } });
    for (const [path, body, field] of [
      ["/v1/sessions", { editionId, label: { en: "T" }, placeId: elsewhere.id }, "placeId"],
      ["/v1/sessions", { editionId, label: { en: "T" }, categoryId: thread.id }, "categoryId"],
      ["/v1/place-entries", { editionId, placeId: elsewhere.id }, "placeId"],
      ["/v1/partner-entries", { editionId, partnerId: sponsor.id }, "partnerId"],
      [
        `/v1/places?event=${eventId}`,
        { kind: "stage", name: { en: "Inside" }, parentId: elsewhere.id },
        "parentId",
      ],
    ] as const) {
      const foreign = await post(path, body);
      expect(foreign.status, field).toBe(422);
      expect(await json(foreign)).toEqual({ error: { code: "reference_not_found", field } });
    }
  });
});

describe("bulk upsert, pagination and restore", () => {
  it("upserts idempotently by source and ref", async () => {
    const body = {
      source: "pretalx:demo",
      items: [
        { ref: "t-1", kind: "genre", name: { en: "Jazz" } },
        { ref: "t-2", kind: "genre", name: { en: "Rock" } },
      ],
    };
    const first = await json<{ items: { id: string; ref: string; result: string }[] }>(
      await post(`/v1/tags/bulk?event=${eventId}`, body),
    );
    expect(first.items.map((i) => [i.ref, i.result])).toEqual([
      ["t-1", "created"],
      ["t-2", "created"],
    ]);
    const again = await json<{ items: { id: string; result: string }[] }>(
      await post(`/v1/tags/bulk?event=${eventId}`, body),
    );
    expect(again.items.map((i) => i.result)).toEqual(["unchanged", "unchanged"]);
    expect(again.items.map((i) => i.id)).toEqual(first.items.map((i) => i.id));
    const changed = await json<{ items: { id: string; result: string }[] }>(
      await post(`/v1/tags/bulk?event=${eventId}`, {
        ...body,
        items: [{ ...body.items[0], name: { en: "Jazz & blues" } }],
      }),
    );
    expect(changed.items[0]).toMatchObject({ id: first.items[0]!.id, result: "updated" });
    // A failure names the item and rolls back the whole request.
    const failed = await post(`/v1/tags/bulk?event=${eventId}`, {
      items: [
        { kind: "genre", name: { en: "Folk" } },
        {
          kind: "genre",
          name: { en: "Bad" },
          iconId: "3ed1a000-0000-4000-8000-000000000999",
        },
      ],
    });
    expect(failed.status).toBe(422);
    expect(await json(failed)).toEqual({
      error: { code: "reference_not_found", field: "iconId", index: 1 },
    });
    const tags = await json<{ items: { name: { en: string } }[] }>(
      await s.request(`/v1/tags?event=${eventId}`, { cookie: s.cookie }),
    );
    expect(tags.items.map((t) => t.name.en)).not.toContain("Folk");
  });
});

describe("feeds and publication", () => {
  it("serves drafts and scheduled items as tombstones, and publishes them later with a newer time", async () => {
    const start = (await feed("partners")).cursor;
    // A partner is served in an edition while its entry there is public.
    const partner = await created(`/v1/partners?event=${eventId}`, { name: { en: "Acme" } });
    const entry = await created("/v1/partner-entries", { editionId, partnerId: partner.id });
    const draft = await eventually(
      () => feed("partners", { since: start }),
      (f) => f.tombstones.some((t) => t.id === partner.id),
    );
    const tomb = draft.tombstones.find((t) => t.id === partner.id)!;
    // A first sync carries tombstones too.
    expect((await feed("partners")).tombstones.map((t) => t.id)).toContain(partner.id);

    // Scheduled one second ahead: still a tombstone, and a publication job is queued for then.
    const at = new Date(Date.now() + 1000).toISOString();
    await post(`/v1/partner-entries/${entry.id}/schedule`, { publishedAt: at });
    const jobs = await ownerQuery<{ key: string }>(
      "SELECT key FROM graphile_worker._private_jobs WHERE key LIKE 'content.publish_scheduled:%'",
    ).catch(() =>
      ownerQuery<{ key: string }>(
        "SELECT key FROM graphile_worker.jobs WHERE key LIKE 'content.publish_scheduled:%'",
      ),
    );
    expect(jobs.map((j) => j.key)).toContain(`content.publish_scheduled:${s.orgId}:${at}`);
    await new Promise((r) => setTimeout(r, 1200));
    const touched = await withOrg(s.db, s.orgId, (tx) => publishScheduled(tx, s.orgId));
    expect(touched.partner_entries).toBe(1);
    expect(await withOrg(s.db, s.orgId, (tx) => publishScheduled(tx, s.orgId))).toEqual({});
    const live = await eventually(
      () => feed("partners", { since: draft.cursor }),
      (f) => f.upserts.some((u) => u.id === partner.id),
    );
    const up = live.upserts.find((u) => u.id === partner.id)!;
    expect(up.updatedAt > tomb.deletedAt).toBe(true);

    // Unpublish, then publish: each step is later than the one before.
    await post(`/v1/partner-entries/${entry.id}/unpublish`, {});
    const hidden = await eventually(
      () => feed("partners", { since: live.cursor }),
      (f) => f.tombstones.some((t) => t.id === partner.id),
    );
    const hiddenAt = hidden.tombstones.find((t) => t.id === partner.id)!.deletedAt;
    expect(hiddenAt > (up.updatedAt as string)).toBe(true);
    await post(`/v1/partner-entries/${entry.id}/publish`, {});
    const back = await eventually(
      () => feed("partners", { since: hidden.cursor }),
      (f) => f.upserts.some((u) => u.id === partner.id),
    );
    const backAt = back.upserts.find((u) => u.id === partner.id)!.updatedAt as string;
    expect(backAt > hiddenAt).toBe(true);

    // A write of the partner itself moves it up the feed too, as a later upsert.
    await patch(`/v1/partners/${partner.id}`, { name: { en: "Acme Co" } });
    const renamed = await eventually(
      () => feed("partners", { since: back.cursor }),
      (f) => f.upserts.some((u) => u.id === partner.id),
    );
    const again = renamed.upserts.find((u) => u.id === partner.id)!;
    expect(again.name).toBe("Acme Co");
    expect((again.updatedAt as string) > backAt).toBe(true);
  });

  it("publishes, schedules and unpublishes many sessions in one write, all or none", async () => {
    const make = async (title: string) =>
      created("/v1/sessions", { editionId, label: { en: title } });
    const [a, b, c] = [await make("Many A"), await make("Many B"), await make("Many C")];
    const items = [a, b, c].map((x) => ({ id: x.id, ifMatch: x.updatedAt }));
    const at = new Date(Date.now() + 86_400_000).toISOString().replace(/\.\d+Z$/, "Z");
    const scheduled = await post("/v1/sessions/publication", {
      action: "schedule",
      publishedAt: at,
      items,
    });
    expect(scheduled.status, await scheduled.clone().text()).toBe(200);
    const after = (await json<{ items: Record<string, any>[] }>(scheduled)).items;
    expect(after.map((i) => [i.id, i.status, i.publishedAt])).toEqual(
      [a, b, c].map((x) => [x.id, "published", at]),
    );
    // Each item is audited as its own update.
    const audited = await ownerQuery<{ entity_id: string }>(
      "SELECT entity_id FROM audit_log WHERE action = 'session.update' AND entity_id = ANY($1)",
      [[a.id, b.id, c.id]],
    );
    expect(audited.map((r) => r.entity_id).sort()).toEqual([a.id, b.id, c.id].sort());

    // One item changed since it was read: nothing is written, and the error names it.
    const stale = await post("/v1/sessions/publication", {
      action: "publish",
      items: [
        { id: a.id, ifMatch: after[0]!.updatedAt },
        { id: b.id, ifMatch: b.updatedAt },
      ],
    });
    expect(stale.status).toBe(412);
    expect(await json(stale)).toMatchObject({ error: { code: "version_mismatch", index: 1 } });
    const still = await json<Record<string, any>>(
      await s.request(`/v1/sessions/${a.id}`, { cookie: s.cookie }),
    );
    expect(still.publishedAt).toBe(at);

    const published = await post("/v1/sessions/publication", {
      action: "publish",
      items: [{ id: a.id }, { id: b.id }],
    });
    expect(
      (await json<{ items: Record<string, any>[] }>(published)).items.map((i) => [
        i.status,
        i.publishedAt,
      ]),
    ).toEqual([
      ["published", undefined],
      ["published", undefined],
    ]);
    const drafts = await post("/v1/sessions/publication", {
      action: "unpublish",
      items: [{ id: a.id }, { id: c.id }],
    });
    expect(
      (await json<{ items: Record<string, any>[] }>(drafts)).items.map((i) => i.status),
    ).toEqual(["draft", "draft"]);

    // A time goes with schedule only; an unknown item fails the whole write.
    expect(
      (await post("/v1/sessions/publication", { action: "schedule", items: [{ id: a.id }] }))
        .status,
    ).toBe(400);
    const missing = await post("/v1/sessions/publication", {
      action: "publish",
      items: [{ id: a.id }, { id: crypto.randomUUID() }],
    });
    expect(missing.status).toBe(404);
    expect(
      (
        await json<Record<string, any>>(
          await s.request(`/v1/sessions/${a.id}`, { cookie: s.cookie }),
        )
      ).status,
    ).toBe("draft");
  });
});
