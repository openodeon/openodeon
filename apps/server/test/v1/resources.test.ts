/**
 * The content model through /v1: per-entity rules (session participants and the lineup,
 * cycles, slugs, custom collections), bulk upsert, pagination, restore, the feeds of every
 * collection, and scheduled publication.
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

describe("the current edition", () => {
  it("is read as resolvedEditionId: the pinned edition, else the one the dates pick", async () => {
    const ev = await created("/v1/events", {
      name: { en: "Pinned" },
      slug: "pinned-fest",
      perpetual: false,
      locales: { defaultLocale: "en", enabledLocales: ["en"] },
    });
    const get = async () => {
      const res = await s.request(`/v1/events/${ev.id}`, { cookie: s.cookie });
      expect(res.status).toBe(200);
      return json<{ currentEditionId?: string; resolvedEditionId?: string }>(res);
    };
    expect((await get()).resolvedEditionId).toBeUndefined();
    // An edition long over and one far ahead: the one far ahead is upcoming, so current.
    const past = await created(`/v1/editions?event=${ev.id}`, {
      timeZone: "Europe/Paris",
      name: { en: "2001" },
      startsOn: "2001-07-01",
      endsOn: "2001-07-03",
    });
    const ahead = await created(`/v1/editions?event=${ev.id}`, {
      timeZone: "America/New_York",
      name: { en: "2999" },
      startsOn: "2999-07-01",
      endsOn: "2999-07-03",
    });
    expect(await get()).toMatchObject({ resolvedEditionId: ahead.id });
    expect((await get()).currentEditionId).toBeUndefined();

    const pin = await patch(`/v1/events/${ev.id}`, { currentEditionId: past.id });
    expect(pin.status, await pin.clone().text()).toBe(200);
    expect(await get()).toMatchObject({ currentEditionId: past.id, resolvedEditionId: past.id });
    // The read-only answer is not an input: writing it changes nothing.
    await patch(`/v1/events/${ev.id}`, { resolvedEditionId: ahead.id });
    expect(await get()).toMatchObject({ resolvedEditionId: past.id });
    // Only an edition of the same event.
    const other = await patch(`/v1/events/${ev.id}`, { currentEditionId: editionId });
    expect(other.status).toBe(422);
    expect((await json<{ error: { code: string } }>(other)).error.code).toBe("reference_not_found");
    const unpin = await patch(`/v1/events/${ev.id}`, { currentEditionId: null });
    expect(unpin.status, await unpin.clone().text()).toBe(200);
    expect(await get()).toMatchObject({ resolvedEditionId: ahead.id });
    expect((await get()).currentEditionId).toBeUndefined();
  });
});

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

  it("a participant, a place and a partner have no publication state of their own", async () => {
    for (const [name, body] of [
      ["participants", { kind: "person", name: { en: "Plain" } }],
      ["places", { kind: "room", name: { en: "Plain room" } }],
      ["partners", { name: { en: "Plain partner" } }],
    ] as const) {
      // A `status` in the body is not a field of theirs: nothing of it is kept.
      const item = await created<Record<string, unknown>>(`/v1/${name}?event=${eventId}`, {
        ...body,
        status: "draft",
      });
      expect(item, name).not.toHaveProperty("status");
      const changed = await patch(`/v1/${name}/${item.id}`, { status: "published" });
      expect(await json<Record<string, unknown>>(changed), name).not.toHaveProperty("status");
      for (const action of ["publish", "unpublish", "schedule"]) {
        const res = await post(`/v1/${name}/${item.id}/${action}`, {});
        expect(res.status, `${name} ${action}`).toBe(404);
      }
    }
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

describe("places and partners in editions", () => {
  const entriesOf = async (resource: string, edition: string) =>
    (
      await json<{ items: Record<string, any>[] }>(
        await s.request(`/v1/${resource}?edition=${edition}`, { cookie: s.cookie }),
      )
    ).items;
  const newEdition = async (name: string) =>
    (
      await created(`/v1/editions?event=${eventId}`, {
        timeZone: "Europe/Paris",
        name: { en: name },
        startsOn: `${name}-07-09`,
        endsOn: `${name}-07-11`,
      })
    ).id;

  it("a place is one item of the event, served in each edition it has an entry in", async () => {
    const next = await newEdition("2028");
    const stage = await created<{ slug: Record<string, string> }>(`/v1/places?event=${eventId}`, {
      kind: "stage",
      name: { en: "Shared stage", fr: "Scène commune" },
    });
    // In no edition yet: no feed knows it.
    const before = await feed("places");
    expect([...before.upserts, ...before.tombstones].map((x) => x.id)).not.toContain(stage.id);

    await created("/v1/place-entries", {
      editionId,
      placeId: stage.id,
      position: 7,
      status: "published",
    });
    await created("/v1/place-entries", {
      editionId: next,
      placeId: stage.id,
      position: 2,
      status: "published",
    });
    const here = await eventually(
      () => feed("places", { locale: "fr" }),
      (f) => f.upserts.some((u) => u.id === stage.id),
    );
    const there = await eventually(
      () => feed("places", { edition: next }),
      (f) => f.upserts.some((u) => u.id === stage.id),
    );
    // The same id and slug in both, each with its own entry's position.
    expect(here.upserts.find((u) => u.id === stage.id)).toMatchObject({
      name: "Scène commune",
      slug: stage.slug.en,
      position: 7,
    });
    expect(there.upserts.find((u) => u.id === stage.id)).toMatchObject({
      name: "Shared stage",
      slug: stage.slug.en,
      position: 2,
    });

    // Once per edition.
    const twice = await post("/v1/place-entries", { editionId, placeId: stage.id });
    expect(twice.status).toBe(409);
    expect(await json(twice)).toEqual({ error: { code: "already_in_edition" } });

    // A write of the place reaches every edition it is in.
    await patch(`/v1/places/${stage.id}`, { name: { en: "Renamed stage" } });
    for (const [edition, cursor] of [
      [editionId, here.cursor],
      [next, there.cursor],
    ] as const) {
      const delta = await eventually(
        () => feed("places", { edition, since: cursor }),
        (f) => f.upserts.some((u) => u.id === stage.id),
      );
      expect(delta.upserts.find((u) => u.id === stage.id)!.name).toBe("Renamed stage");
    }

    // Taken out of one edition, it stays in the other.
    const [entry] = (await entriesOf("place-entries", next)).filter((e) => e.placeId === stage.id);
    await s.request(`/v1/place-entries/${entry!.id}`, { method: "DELETE", cookie: s.cookie });
    const gone = await eventually(
      () => feed("places", { edition: next, since: there.cursor }),
      (f) => f.tombstones.some((t) => t.id === stage.id),
    );
    expect(gone.upserts.map((u) => u.id)).not.toContain(stage.id);
    expect((await feed("places")).upserts.map((u) => u.id)).toContain(stage.id);

    // Deleting the place takes it out of every edition.
    await s.request(`/v1/places/${stage.id}`, { method: "DELETE", cookie: s.cookie });
    await eventually(
      () => feed("places"),
      (f) => f.tombstones.some((t) => t.id === stage.id),
    );
    expect((await entriesOf("place-entries", editionId)).map((e) => e.placeId)).not.toContain(
      stage.id,
    );
  });

  it("a published or scheduled session announces whom it adds to the lineup, and leaves the others", async () => {
    const edition = await newEdition("2033");
    const person = (name: string) =>
      created(`/v1/participants?event=${eventId}`, { kind: "person", name: { en: name } });
    const [known, fresh, later] = [
      await person("Known"),
      await person("Fresh"),
      await person("Later"),
    ];
    // On the lineup already, not announced.
    await created("/v1/lineup-entries", { editionId: edition, participantId: known.id });
    await created("/v1/sessions", {
      editionId: edition,
      participants: headliners(known.id, fresh.id),
      status: "published",
    });
    const at = "2999-01-01T00:00:00Z";
    await created("/v1/sessions", {
      editionId: edition,
      participants: headliners(later.id),
      status: "published",
      publishedAt: at,
    });
    const entries = await json<{
      items: { participantId: string; status: string; publishedAt?: string }[];
    }>(
      await s.request(`/v1/lineup-entries?edition=${edition}&sort=position`, { cookie: s.cookie }),
    );
    expect(entries.items.map((e) => [e.participantId, e.status, e.publishedAt])).toEqual([
      [known.id, "draft", undefined],
      [fresh.id, "published", undefined],
      [later.id, "published", at],
    ]);
  });

  it("a session that names a place not in its edition puts it there, with the session's state", async () => {
    const edition = await newEdition("2029");
    const place = (name: string) =>
      created(`/v1/places?event=${eventId}`, { kind: "room", name: { en: name } });
    const [room, hall, tent] = [await place("Room"), await place("Hall"), await place("Tent")];
    const session = await created("/v1/sessions", {
      editionId: edition,
      label: { en: "In the room" },
      placeId: room.id,
    });
    // A published session shows where it is; one that comes back to a place leaves its entry.
    await created("/v1/sessions", {
      editionId: edition,
      label: { en: "In the hall" },
      placeId: hall.id,
      status: "published",
    });
    await patch(`/v1/sessions/${session.id}`, { placeId: hall.id });
    await patch(`/v1/sessions/${session.id}`, { placeId: tent.id });
    await patch(`/v1/sessions/${session.id}`, { placeId: room.id });
    // Published later, the session leaves the entries it made as they are.
    await post(`/v1/sessions/${session.id}/publish`, {});
    expect(
      (await entriesOf("place-entries", edition)).map((e) => [e.placeId, e.status, e.position]),
    ).toEqual([
      [room.id, "draft", 1],
      [hall.id, "published", 2],
      [tent.id, "draft", 3],
    ]);
  });

  it("a partner's item takes its position from its entry and its tags from both", async () => {
    const edition = await newEdition("2030");
    const [media, gold] = await Promise.all(
      ["Media", "Gold"].map((name) =>
        created(`/v1/tags?event=${eventId}`, { kind: "partner-tier", name: { en: name } }),
      ),
    );
    const partner = await created(`/v1/partners?event=${eventId}`, {
      name: { en: "Radio" },
      tagIds: [media!.id],
    });
    await created("/v1/partner-entries", {
      editionId: edition,
      partnerId: partner.id,
      position: 4,
      tagIds: [gold!.id, media!.id],
      status: "published",
    });
    const f = await eventually(
      () => feed("partners", { edition }),
      (x) => x.upserts.some((u) => u.id === partner.id),
    );
    expect(f.upserts.find((u) => u.id === partner.id)).toMatchObject({
      name: "Radio",
      position: 4,
      tagIds: [media!.id, gold!.id],
    });
    const twice = await post("/v1/partner-entries", { editionId: edition, partnerId: partner.id });
    expect(await json(twice)).toEqual({ error: { code: "already_in_edition" } });
  });

  it("an FAQ is in every edition, or in the one it names", async () => {
    const next = await newEdition("2031");
    const always = await created(`/v1/faqs?event=${eventId}`, {
      question: { en: "Every year?" },
      answer: { en: "Yes." },
      status: "published",
    });
    const once = await created(`/v1/faqs?event=${eventId}`, {
      editionId: next,
      question: { en: "This year?" },
      answer: { en: "Yes." },
      status: "published",
    });
    const there = await eventually(
      () => feed("faqs", { edition: next }),
      (f) => [always.id, once.id].every((id) => f.upserts.some((u) => u.id === id)),
    );
    expect(there.upserts.find((u) => u.id === once.id)!.editionId).toBe(next);
    const here = await eventually(
      () => feed("faqs"),
      (f) => f.upserts.some((u) => u.id === always.id),
    );
    expect(here.upserts.map((u) => u.id)).not.toContain(once.id);
    expect(here.tombstones.map((t) => t.id)).toContain(once.id);
  });

  it("a category is the event's, served to every edition", async () => {
    const next = await newEdition("2032");
    const category = await created(`/v1/categories?event=${eventId}`, {
      name: { en: "Workshops" },
      color: "#336699",
    });
    for (const edition of [editionId, next]) {
      const f = await eventually(
        () => feed("categories", { edition }),
        (x) => x.upserts.some((u) => u.id === category.id),
      );
      expect(f.upserts.find((u) => u.id === category.id)).toMatchObject({ name: "Workshops" });
    }
  });
});

describe("request bodies", () => {
  it("answers 415 to a body without a JSON Content-Type, not 500", async () => {
    const res = await s.request(`/v1/participants?event=${eventId}`, {
      method: "POST",
      cookie: s.cookie,
      body: "{}",
      headers: { "content-type": "text/plain" },
    });
    expect(res.status).toBe(415);
    expect(await json(res)).toEqual({
      error: { code: "unsupported_media_type", field: "content-type" },
    });
  });
});

describe("articles and pages", () => {
  it("maps a slug taken in the same locale to slug_taken", async () => {
    await created(`/v1/articles?event=${eventId}`, {
      slug: { en: "news", fr: "actu" },
      title: { en: "News" },
    });
    const dup = await post(`/v1/articles?event=${eventId}`, {
      slug: { en: "other", fr: "actu" },
      title: { en: "Other" },
    });
    expect(dup.status).toBe(409);
    expect(await json(dup)).toEqual({ error: { code: "slug_taken" } });
    // Pages are another namespace.
    await created(`/v1/pages?event=${eventId}`, { slug: { fr: "actu" }, title: { en: "Page" } });
  });
});

describe("custom collections", () => {
  const schema = {
    type: "object",
    properties: {
      name: { type: "string", "x-odeon-translatable": true },
      booth: { type: "integer", minimum: 1 },
      host: { type: "string", "x-odeon-ref": "participant" },
    },
    required: ["name"],
    additionalProperties: false,
  };

  it("validates schemas, items and references; guards key and schema changes", async () => {
    const bad = await post(`/v1/collections?event=${eventId}`, {
      key: "bad",
      name: { en: "Bad" },
      jsonSchema: { type: "object", properties: { x: { type: "string", pattern: "a" } } },
    });
    expect(bad.status).toBe(400);
    const col = await created(`/v1/collections?event=${eventId}`, {
      key: "exhibitors",
      name: { en: "Exhibitors" },
      jsonSchema: schema,
    });
    const dup = await post(`/v1/collections?event=${eventId}`, {
      key: "exhibitors",
      name: { en: "Again" },
      jsonSchema: schema,
    });
    expect(await json(dup)).toEqual({ error: { code: "key_taken" } });

    const item = (data: unknown) => post("/v1/collection-items", { collectionId: col.id, data });
    const invalid = await item({ name: { en: "Acme" }, booth: 0 });
    expect(await json(invalid)).toEqual({
      error: { code: "invalid_data", field: "data", path: "/booth", issue: "minimum" },
    });
    const ghost = await item({
      name: { en: "Acme" },
      host: "9a470000-0000-4000-8000-000000000999",
    });
    expect(await json(ghost)).toEqual({
      error: { code: "reference_not_found", field: "data", path: "/host" },
    });
    const ok = await item({ name: { en: "Acme", fr: "Acmé" }, booth: 4 });
    expect(ok.status).toBe(201);
    const { id: itemId } = await json<{ id: string }>(ok);
    await post(`/v1/collection-items/${itemId}/publish`, {});
    const [state] = await ownerQuery<{ n: number }>(
      "SELECT count(*)::int AS n FROM translation_state WHERE entity_id = $1 AND field = 'name'",
      [itemId],
    );
    expect(state!.n).toBe(2);

    // The key is fixed once items exist; a schema change must keep every item valid.
    expect(await json(await patch(`/v1/collections/${col.id}`, { key: "booths" }))).toEqual({
      error: { code: "key_locked", field: "key" },
    });
    const breaking = await patch(`/v1/collections/${col.id}`, {
      jsonSchema: { ...schema, required: ["name", "host"] },
    });
    expect(breaking.status).toBe(409);
    expect(await json(breaking)).toEqual({
      error: { code: "schema_change_breaks_items", ids: [itemId] },
    });
    const compatible = await patch(`/v1/collections/${col.id}`, {
      jsonSchema: {
        ...schema,
        properties: { ...schema.properties, url: { type: "string", format: "uri" } },
      },
    });
    expect(compatible.status).toBe(200);

    // x-odeon-order keeps the property order jsonb loses; the server completes it on write.
    const ordered = await patch(`/v1/collections/${col.id}`, {
      jsonSchema: {
        ...schema,
        properties: { ...schema.properties, url: { type: "string", format: "uri" } },
        "x-odeon-order": ["url", "name"],
      },
    });
    expect(ordered.status).toBe(200);
    const orderedSchema = (await json<{ jsonSchema: Record<string, unknown> }>(ordered)).jsonSchema;
    expect(orderedSchema["x-odeon-order"]).toEqual(["url", "name", "booth", "host"]);
    const unknownName = await patch(`/v1/collections/${col.id}`, {
      jsonSchema: { ...schema, "x-odeon-order": ["nope"] },
    });
    expect(unknownName.status).toBe(400);

    // Served at /feeds/collections/<key> as `collection:<key>`, flattened.
    const f = await eventually(
      () => feed("collections/exhibitors", { locale: "fr" }),
      (x) => x.upserts.length === 1,
    );
    expect(f.collection).toBe("collection:exhibitors");
    expect(f.upserts[0]!.data).toEqual({ name: "Acmé", booth: 4 });
    expect((await s.request(`/v1/feeds/collections/nope?edition=${editionId}`)).status).toBe(404);

    // Its definition is in `collections`: every collection that exists is served,
    // `name` flattened and `jsonSchema` as stored.
    const defs = await eventually(
      () => feed("collections", { locale: "fr" }),
      (x) => x.upserts.some((u) => u.id === col.id),
    );
    expect(defs.collection).toBe("collections");
    expect(defs.upserts.find((u) => u.id === col.id)).toMatchObject({
      key: "exhibitors",
      name: "Exhibitors",
      jsonSchema: orderedSchema,
    });

    // Not deletable while it has live items; items first, then the collection.
    const del = await s.request(`/v1/collections/${col.id}`, {
      method: "DELETE",
      cookie: s.cookie,
    });
    expect(await json(del)).toEqual({ error: { code: "collection_not_empty" } });
    await s.request(`/v1/collection-items/${itemId}`, { method: "DELETE", cookie: s.cookie });
    expect(
      (await s.request(`/v1/collections/${col.id}`, { method: "DELETE", cookie: s.cookie })).status,
    ).toBe(204);
    const after = await eventually(
      () => feed("collections/exhibitors", { since: f.cursor }),
      (x) => x.tombstones.length === 1,
    );
    expect(after.tombstones.map((t) => t.id)).toEqual([itemId]);
    const gone = await eventually(
      () => feed("collections", { since: defs.cursor }),
      (x) => x.tombstones.some((t) => t.id === col.id),
    );
    expect(gone.tombstones.map((t) => t.id)).toContain(col.id);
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

  it("pages lists with a cursor, sorts and filters, and restores deleted items", async () => {
    const pagedEvent = (
      await created("/v1/events", {
        name: { en: "Paged" },
        slug: "paged-fest",
        perpetual: false,
        locales: { defaultLocale: "en", enabledLocales: ["en"] },
      })
    ).id;
    for (const n of [1, 2, 3, 4, 5]) {
      await created(`/v1/faqs?event=${pagedEvent}`, {
        question: { en: `Q${n}` },
        answer: { en: "A" },
        status: n % 2 ? "published" : "draft",
      });
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const q: string = `/v1/faqs?event=${pagedEvent}&limit=2${cursor ? `&cursor=${cursor}` : ""}`;
      const page = await json<{ items: { question: { en: string } }[]; nextCursor: string | null }>(
        await s.request(q, { cookie: s.cookie }),
      );
      seen.push(...page.items.map((i) => i.question.en));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toEqual(["Q1", "Q2", "Q3", "Q4", "Q5"]);
    const desc = await json<{ items: { question: { en: string } }[] }>(
      await s.request(`/v1/faqs?event=${pagedEvent}&sort=-position&status=draft`, {
        cookie: s.cookie,
      }),
    );
    expect(desc.items.map((i) => i.question.en)).toEqual(["Q4", "Q2"]);
    const bad = await s.request(`/v1/faqs?cursor=nope`, { cookie: s.cookie });
    expect(await json(bad)).toEqual({ error: { code: "invalid_cursor" } });

    const all = await json<{ items: { id: string; position: number }[] }>(
      await s.request(`/v1/faqs?event=${pagedEvent}`, { cookie: s.cookie }),
    );
    const reordered = await post("/v1/faqs/reorder", {
      items: [
        { id: all.items[0]!.id, position: 10 },
        { id: all.items[1]!.id, position: 0 },
      ],
    });
    expect(reordered.status).toBe(200);

    const id = all.items[0]!.id;
    await s.request(`/v1/faqs/${id}`, { method: "DELETE", cookie: s.cookie });
    expect((await s.request(`/v1/faqs/${id}`, { cookie: s.cookie })).status).toBe(404);
    const deleted = await json<{ items: { id: string; updatedAt: string }[] }>(
      await s.request(`/v1/faqs?event=${pagedEvent}&deleted=true`, { cookie: s.cookie }),
    );
    expect(deleted.items.map((i) => i.id)).toEqual([id]);
    // Restore takes If-Match like other writes: the deleted version it was read at.
    const stale = await post(
      `/v1/faqs/${id}/restore`,
      {},
      { "if-match": '"2000-01-01T00:00:00Z"' },
    );
    expect(stale.status).toBe(412);
    const restored = await post(
      `/v1/faqs/${id}/restore`,
      {},
      {
        "if-match": `"${deleted.items[0]!.updatedAt}"`,
      },
    );
    expect(restored.status).toBe(200);
    expect((await s.request(`/v1/faqs/${id}`, { cookie: s.cookie })).status).toBe(200);
  });

  it("sorts by name or title: sort name, the event's default locale, then any locale", async () => {
    // An event of its own, whose default locale is not the first by tag.
    const fr = (
      await created("/v1/events", {
        name: { en: "Fest" },
        slug: "tri-fest",
        perpetual: false,
        locales: { defaultLocale: "fr", enabledLocales: ["fr", "en", "de"] },
      })
    ).id;
    const edition = (
      await created(`/v1/editions?event=${fr}`, {
        timeZone: "Europe/Paris",
        name: { fr: "2027" },
        startsOn: "2027-07-09",
        endsOn: "2027-07-11",
      })
    ).id;
    const people: [string, Record<string, unknown>][] = [
      // The French name sorts, not the English one that comes first by tag.
      ["delta", { name: { en: "Alpha in English", fr: "Delta" } }],
      // "Sort as" wins over the name, whatever the case.
      ["bravo", { name: { fr: "The Bravo" }, sortName: "BRAVO, The" }],
      // No French name: the first locale by tag that has one.
      ["charlie", { name: { en: "Zulu", de: "charlie" } }],
      ["echo", { name: { fr: "Echo" } }],
      ["alpha", { name: { fr: "alpha" } }],
    ];
    const ids = new Map<string, string>();
    for (const [key, body] of people) {
      ids.set((await created(`/v1/participants?event=${fr}`, { kind: "group", ...body })).id, key);
    }
    type Page = { items: { id: string }[]; nextCursor: string | null };
    const order = async (params: string) => {
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const res = await s.request(
          `/v1/participants?event=${fr}&limit=2&${params}${cursor ? `&cursor=${cursor}` : ""}`,
          { cookie: s.cookie },
        );
        expect(res.status, await res.clone().text()).toBe(200);
        const page: Page = await json<Page>(res);
        seen.push(...page.items.map((i) => ids.get(i.id)!));
        cursor = page.nextCursor;
      } while (cursor);
      return seen;
    };
    // Paged two by two: the cursor carries the name.
    expect(await order("sort=name")).toEqual(["alpha", "bravo", "charlie", "delta", "echo"]);
    expect(await order("sort=-name")).toEqual(["echo", "delta", "charlie", "bravo", "alpha"]);
    // The default order of the list stays the order of creation.
    expect(await order("")).toEqual(people.map(([key]) => key));
    // A cursor belongs to its sort.
    const first = await json<Page>(
      await s.request(`/v1/participants?event=${fr}&limit=2&sort=name`, { cookie: s.cookie }),
    );
    const mixed = await s.request(
      `/v1/participants?event=${fr}&sort=-name&cursor=${first.nextCursor}`,
      { cookie: s.cookie },
    );
    expect(await json(mixed)).toEqual({ error: { code: "invalid_cursor" } });

    // The same sort for places, for an edition's maps and by title (articles).
    for (const name of [{ fr: "Scène B", en: "A stage" }, { en: "scène a" }, { fr: "Scène C" }]) {
      await created(`/v1/places?event=${fr}`, { kind: "stage", name });
    }
    const places = await json<{ items: { name: Record<string, string> }[] }>(
      await s.request(`/v1/places?event=${fr}&sort=name`, { cookie: s.cookie }),
    );
    expect(places.items.map((p) => p.name.fr ?? p.name.en)).toEqual([
      "scène a",
      "Scène B",
      "Scène C",
    ]);
    for (const [slug, title] of [
      ["b", "Beta"],
      ["a", "alpha"],
    ]) {
      await created(`/v1/articles?event=${fr}`, { slug: { fr: slug }, title: { fr: title } });
    }
    const articles = await json<{ items: { title: Record<string, string> }[] }>(
      await s.request(`/v1/articles?event=${fr}&sort=-title`, { cookie: s.cookie }),
    );
    expect(articles.items.map((a) => a.title.fr)).toEqual(["Beta", "alpha"]);
    for (const name of [{ fr: "Plan B", en: "A map" }, { en: "plan a" }]) {
      await created("/v1/maps", { editionId: edition, name, basemap: "none" });
    }
    const maps = await json<{ items: { name: Record<string, string> }[] }>(
      await s.request(`/v1/maps?edition=${edition}&sort=name`, { cookie: s.cookie }),
    );
    expect(maps.items.map((m) => m.name.fr ?? m.name.en)).toEqual(["plan a", "Plan B"]);
    const unknown = await s.request(`/v1/faqs?event=${fr}&sort=name`, { cookie: s.cookie });
    expect(unknown.status).toBe(400);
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

  it("serves every collection's feed, flattened", async () => {
    await created(`/v1/tags?event=${eventId}`, {
      kind: "genre",
      name: { en: "Pop", fr: "Pop fr" },
    });
    for (const name of [
      "participants",
      "places",
      "categories",
      "tags",
      "partners",
      "articles",
      "faqs",
      "pages",
      "media",
    ]) {
      const f = await feed(name, { locale: "fr" });
      expect(f.collection).toBe(name);
    }
    const tags = await eventually(
      () => feed("tags", { locale: "fr" }),
      (f) => f.upserts.some((u) => u.name === "Pop fr"),
    );
    expect(tags.upserts.every((u) => typeof u.name === "string")).toBe(true);
  });
});
