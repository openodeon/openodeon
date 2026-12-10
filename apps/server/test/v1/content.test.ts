import { fixtureSessions } from "@openodeon/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { headliners, json, sliceServer, type SliceServer } from "./helpers.ts";

let s: SliceServer;
beforeAll(async () => {
  s = await sliceServer();
});
afterAll(() => s?.close());

const eventBody = {
  name: { en: "Fest" },
  slug: "summer-fest",
  perpetual: false,
  locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
};

async function makeEdition(cookie: string, slug = "summer-fest") {
  const ev = await json<{ id: string }>(
    await s.request("/v1/events", { method: "POST", cookie, json: { ...eventBody, slug } }),
  );
  const ed = await json<{ id: string }>(
    await s.request(`/v1/editions?event=${ev.id}`, {
      method: "POST",
      cookie,
      json: {
        timeZone: "Europe/Paris",
        name: { en: "Summer 2027" },
        startsOn: "2027-07-09",
        endsOn: "2027-07-11",
      },
    }),
  );
  return { eventId: ev.id, editionId: ed.id };
}

const sessionBody = (editionId: string) => ({
  editionId,
  label: { en: "Opening", fr: "Ouverture" },
  startsAt: "2027-07-09T18:00:00Z",
  endsAt: "2027-07-09T19:30:00Z",
});

describe("REST", () => {
  it("creates, lists, reads, updates and deletes events", async () => {
    const res = await s.request("/v1/events", {
      method: "POST",
      cookie: s.cookie,
      json: eventBody,
    });
    expect(res.status).toBe(201);
    const ev = await json<{ id: string; orgId: string; schemaVersion: number }>(res);
    expect(ev).toMatchObject({ ...eventBody, orgId: s.orgId, schemaVersion: 1 });

    const dup = await s.request("/v1/events", {
      method: "POST",
      cookie: s.cookie,
      json: eventBody,
    });
    expect(dup.status).toBe(409);
    expect(await json(dup)).toEqual({ error: { code: "slug_taken" } });

    const list = await json<{ items: { id: string }[] }>(
      await s.request("/v1/events", { cookie: s.cookie }),
    );
    expect(list.items.map((e) => e.id)).toContain(ev.id);

    const patched = await s.request(`/v1/events/${ev.id}`, {
      method: "PATCH",
      cookie: s.cookie,
      json: { locales: { defaultLocale: "en", enabledLocales: ["en", "fr", "de"] } },
    });
    expect(await json(patched)).toMatchObject({
      id: ev.id,
      perpetual: false,
      locales: { defaultLocale: "en", enabledLocales: ["en", "fr", "de"] },
    });

    const bad = await s.request(`/v1/events/${ev.id}`, {
      method: "PATCH",
      cookie: s.cookie,
      json: { locales: { defaultLocale: "de", enabledLocales: ["en"] } },
    });
    expect(bad.status).toBe(400);
    expect(await json(bad)).toEqual({
      error: { code: "invalid_body", field: "locales.defaultLocale" },
    });

    expect(
      (await s.request(`/v1/events/${ev.id}`, { method: "DELETE", cookie: s.cookie })).status,
    ).toBe(204);
    expect((await s.request(`/v1/events/${ev.id}`, { cookie: s.cookie })).status).toBe(404);
  });

  it("keeps an event perpetual or dated, and gives a venue one edition without dates", async () => {
    const req = (path: string, method = "GET", body?: unknown) =>
      s.request(path, { method, cookie: s.cookie, ...(body ? { json: body } : {}) });
    const venueBody = { ...eventBody, slug: "the-hall", perpetual: true };
    // A venue's create names its edition's zone; a dated event's names none.
    expect(await json(await req("/v1/events", "POST", venueBody))).toEqual({
      error: { code: "invalid_body", field: "edition" },
    });
    expect(
      await json(
        await req("/v1/events", "POST", {
          ...eventBody,
          slug: "dated",
          edition: { timeZone: "Europe/Paris" },
        }),
      ),
    ).toEqual({ error: { code: "invalid_body", field: "edition" } });
    const created = await req("/v1/events", "POST", {
      ...venueBody,
      edition: { timeZone: "Europe/Paris", dayStartsAt: "06:00" },
    });
    expect(created.status).toBe(201);
    const venue = await json<{ id: string; kind: string; resolvedEditionId: string }>(created);
    expect(venue).not.toHaveProperty("edition");
    const editions = await json<{ items: Record<string, unknown>[] }>(
      await req(`/v1/editions?event=${venue.id}`),
    );
    expect(editions.items).toEqual([
      expect.objectContaining({
        id: venue.resolvedEditionId,
        name: eventBody.name,
        timeZone: "Europe/Paris",
        dayStartsAt: "06:00",
      }),
    ]);
    const edition = editions.items[0]!;
    expect(edition).not.toHaveProperty("startsOn");

    // Whether the event is a venue never changes.
    expect(await json(await req(`/v1/events/${venue.id}`, "PATCH", { perpetual: false }))).toEqual({
      error: { code: "immutable_field", field: "perpetual" },
    });
    // Nor does its slug, which its address on the install is made from; the same value is taken.
    expect(await json(await req(`/v1/events/${venue.id}`, "PATCH", { slug: "renamed" }))).toEqual({
      error: { code: "immutable_field", field: "slug" },
    });
    expect((await req(`/v1/events/${venue.id}`, "PATCH", { slug: venueBody.slug })).status).toBe(
      200,
    );
    // Its one edition has no dates, has no second, and stays.
    expect(
      await json(
        await req(`/v1/editions/${String(edition.id)}`, "PATCH", {
          startsOn: "2027-07-09",
          endsOn: "2027-07-11",
        }),
      ),
    ).toEqual({ error: { code: "venue_edition_dates", field: "startsOn" } });
    const second = await req(`/v1/editions?event=${venue.id}`, "POST", {
      name: { en: "Again" },
      timeZone: "Europe/Paris",
    });
    expect(second.status).toBe(409);
    expect(await json(second)).toEqual({ error: { code: "venue_edition_exists" } });
    const gone = await req(`/v1/editions/${String(edition.id)}`, "DELETE");
    expect(gone.status).toBe(409);
    expect(await json(gone)).toEqual({ error: { code: "venue_edition_required" } });
    expect(
      (await req(`/v1/editions/${String(edition.id)}`, "PATCH", { timeZone: "Europe/Berlin" }))
        .status,
    ).toBe(200);

    // A dated event's editions have both dates.
    const fest = await json<{ id: string }>(
      await req("/v1/events", "POST", { ...eventBody, slug: "dated" }),
    );
    expect(
      await json(
        await req(`/v1/editions?event=${fest.id}`, "POST", {
          name: { en: "2027" },
          timeZone: "Europe/Paris",
        }),
      ),
    ).toEqual({ error: { code: "edition_dates_required", field: "startsOn" } });
    expect(
      await json(
        await req(`/v1/editions?event=${fest.id}`, "POST", {
          name: { en: "2027" },
          timeZone: "Europe/Paris",
          startsOn: "2027-07-09",
        }),
      ),
    ).toEqual({ error: { code: "invalid_body", field: "endsOn" } });
  });

  it("stores sessions with their schema version and translations, and keeps a tombstone", async () => {
    const { editionId } = await makeEdition(s.cookie, "sessions-fest");
    const res = await s.request("/v1/sessions", {
      method: "POST",
      cookie: s.cookie,
      json: sessionBody(editionId),
    });
    expect(res.status).toBe(201);
    const created = await json<{ id: string; updatedAt: string }>(res);
    // A new session is a draft at the end of its edition unless the request says otherwise.
    expect(created).toMatchObject({
      ...sessionBody(editionId),
      position: 1,
      status: "draft",
      schemaVersion: 1,
    });
    expect(created.updatedAt).toMatch(/Z$/);

    const row = await s.pool.connect();
    try {
      await row.query("BEGIN");
      await row.query("SELECT set_config('odeon.org_id', $1, true)", [s.orgId]);
      const r = await row.query("SELECT label, schema_version FROM sessions WHERE id = $1", [
        created.id,
      ]);
      expect(r.rows[0]).toEqual({
        label: { en: "Opening", fr: "Ouverture" },
        schema_version: 1,
      });
      await row.query("COMMIT");
    } finally {
      row.release();
    }

    const patched = await json<{ label: Record<string, string>; updatedAt: string }>(
      await s.request(`/v1/sessions/${created.id}`, {
        method: "PATCH",
        cookie: s.cookie,
        json: { label: { en: "Opening night" } },
      }),
    );
    expect(patched.label).toEqual({ en: "Opening night" });
    expect(patched.updatedAt > created.updatedAt).toBe(true);

    const list = await json<{ items: { id: string }[] }>(
      await s.request(`/v1/sessions?edition=${editionId}`, { cookie: s.cookie }),
    );
    expect(list.items.map((i) => i.id)).toEqual([created.id]);

    const del = await s.request(`/v1/sessions/${created.id}`, {
      method: "DELETE",
      cookie: s.cookie,
    });
    expect(del.status).toBe(204);
    expect((await s.request(`/v1/sessions/${created.id}`, { cookie: s.cookie })).status).toBe(404);
  });

  it("keeps a cancelled session public, served with its cancellation", async () => {
    const { editionId } = await makeEdition(s.cookie, "cancelled-fest");
    const created = await json<{ id: string }>(
      await s.request("/v1/sessions", {
        method: "POST",
        cookie: s.cookie,
        json: { ...sessionBody(editionId), status: "published" },
      }),
    );
    const cancelledAt = "2027-07-09T10:00:00Z";
    const patched = await s.request(`/v1/sessions/${created.id}`, {
      method: "PATCH",
      cookie: s.cookie,
      json: { cancelledAt },
    });
    expect(await json(patched)).toMatchObject({ status: "published", cancelledAt });
    // A feed serves a row once every transaction older than its write has ended: ask again until
    // then.
    let upserts: { id: string; cancelledAt?: string }[] = [];
    for (let i = 0; i < 50 && !upserts.length; i++) {
      if (i) await new Promise((r) => setTimeout(r, 100));
      upserts = (
        await json<{ upserts: typeof upserts }>(
          await s.request(`/v1/feeds/sessions?edition=${editionId}&locale=en&since=0`, {
            headers: { "X-Odeon-Proto": "1" },
          }),
        )
      ).upserts;
    }
    expect(upserts).toEqual([expect.objectContaining({ id: created.id, cancelledAt })]);
    // Taking the cancellation back clears it.
    const restored = await json<Record<string, unknown>>(
      await s.request(`/v1/sessions/${created.id}`, {
        method: "PATCH",
        cookie: s.cookie,
        json: { cancelledAt: null },
      }),
    );
    expect(restored).not.toHaveProperty("cancelledAt");
  });

  it("validates writes with the schema", async () => {
    const { editionId } = await makeEdition(s.cookie, "validation-fest");
    const post = (body: unknown) =>
      s.request("/v1/sessions", { method: "POST", cookie: s.cookie, json: body });
    for (const body of [
      {
        ...sessionBody(editionId),
        participants: [
          { participantId: "91ace000-0000-4000-8000-000000000003", billing: "opener" },
        ],
      },
      // Something is on: an activity, a participant or a label.
      { ...sessionBody(editionId), label: undefined },
      { ...sessionBody(editionId), label: undefined, activityIds: [] },
      {
        ...sessionBody(editionId),
        activityIds: [
          "91ace000-0000-4000-8000-000000000003",
          "91ace000-0000-4000-8000-000000000003",
        ],
      },
      { ...sessionBody(editionId), placeId: "place-main" },
      { ...sessionBody(editionId), endsAt: "2027-07-09T17:00:00Z" },
      { ...sessionBody(editionId), startsAt: "tomorrow" },
    ]) {
      const res = await post(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(await json(res)).toMatchObject({ error: { code: "invalid_body" } });
    }
    const unknownPlace = await post({
      ...sessionBody(editionId),
      placeId: "91ace000-0000-4000-8000-000000000003",
    });
    expect(unknownPlace.status).toBe(422);
    expect(await json(unknownPlace)).toEqual({
      error: { code: "reference_not_found", field: "placeId" },
    });
    const unknownEdition = await post(sessionBody(fixtureSessions[0]!.id));
    expect(unknownEdition.status).toBe(422);
    expect(await json(unknownEdition)).toEqual({
      error: { code: "edition_not_found", field: "editionId" },
    });
  });

  it("answers 422 with the field for every reference to nothing, 400 for a malformed id", async () => {
    const { eventId, editionId } = await makeEdition(s.cookie, "references-fest");
    const post = (path: string, body: unknown) =>
      s.request(path, { method: "POST", cookie: s.cookie, json: body });
    // Well-formed uuids that name no live row of the right scope.
    const nobody = "0b0d1e5a-0000-4000-8000-000000000001";
    const cases: [string, Record<string, unknown>, string, string][] = [
      [
        "/v1/sessions",
        { ...sessionBody(editionId), placeId: nobody },
        "placeId",
        "reference_not_found",
      ],
      [
        "/v1/sessions",
        { ...sessionBody(editionId), categoryId: nobody },
        "categoryId",
        "reference_not_found",
      ],
      [
        "/v1/sessions",
        { ...sessionBody(editionId), participants: headliners(nobody) },
        "participants",
        "reference_not_found",
      ],
      [
        "/v1/sessions",
        { ...sessionBody(editionId), activityIds: [nobody] },
        "activityIds",
        "reference_not_found",
      ],
      [
        "/v1/sessions",
        { ...sessionBody(editionId), tagIds: [nobody] },
        "tagIds",
        "reference_not_found",
      ],
      [
        `/v1/activities?event=${eventId}`,
        { title: { en: "Film" }, imageId: nobody },
        "imageId",
        "reference_not_found",
      ],
      [
        `/v1/activities?event=${eventId}`,
        { title: { en: "Film" }, activityTypeId: nobody },
        "activityTypeId",
        "reference_not_found",
      ],
      [
        `/v1/activities?event=${eventId}`,
        { title: { en: "Film" }, participants: [{ participantId: nobody }] },
        "participants",
        "reference_not_found",
      ],
      [
        "/v1/activity-entries",
        { editionId, activityId: nobody },
        "activityId",
        "reference_not_found",
      ],
      ["/v1/sessions", { ...sessionBody(nobody) }, "editionId", "edition_not_found"],
      [
        `/v1/participants?event=${nobody}`,
        { kind: "person", name: { en: "X" } },
        "eventId",
        "event_not_found",
      ],
      [
        `/v1/places?event=${eventId}`,
        { kind: "stage", name: { en: "Stage" }, parentId: nobody },
        "parentId",
        "reference_not_found",
      ],
      ["/v1/place-entries", { editionId, placeId: nobody }, "placeId", "reference_not_found"],
      ["/v1/partner-entries", { editionId, partnerId: nobody }, "partnerId", "reference_not_found"],
      [
        `/v1/faqs?event=${eventId}`,
        { question: { en: "Q" }, answer: { en: "A" }, editionId: nobody },
        "editionId",
        "reference_not_found",
      ],
      [
        "/v1/collection-items",
        { collectionId: nobody, data: {} },
        "collectionId",
        "collection_not_found",
      ],
    ];
    for (const [path, body, field, code] of cases) {
      const res = await post(path, body);
      expect(res.status, `${path} ${field}`).toBe(422);
      expect(await json(res)).toEqual({ error: { code, field } });
    }
    // Not a uuid at all (the version digit is 0): the body fails validation, whatever the field.
    const malformed = "00000000-0000-0000-0000-000000000001";
    for (const [body, field] of [
      [{ ...sessionBody(editionId), placeId: malformed }, "placeId"],
      [
        { ...sessionBody(editionId), participants: headliners(malformed) },
        "participants.0.participantId",
      ],
    ] as const) {
      const res = await post("/v1/sessions", body);
      expect(res.status, field).toBe(400);
      expect(await json(res)).toEqual({ error: { code: "invalid_body", field } });
    }
  });

  it("isolates organizations through the API", async () => {
    const { editionId } = await makeEdition(s.cookie, "isolated-fest");
    const mine = await json<{ id: string }>(
      await s.request("/v1/sessions", {
        method: "POST",
        cookie: s.cookie,
        json: sessionBody(editionId),
      }),
    );
    const other = await s.signIn("org-b@example.test");
    await s.createOrg(other, "org-b");

    expect((await s.request(`/v1/sessions/${mine.id}`, { cookie: other })).status).toBe(404);
    const list = await json<{ items: unknown[] }>(
      await s.request("/v1/sessions", { cookie: other }),
    );
    expect(list.items).toEqual([]);
    expect(
      (
        await s.request(`/v1/sessions/${mine.id}`, {
          method: "PATCH",
          cookie: other,
          json: { minimumAge: 12 },
        })
      ).status,
    ).toBe(404);
    expect(
      (await s.request(`/v1/sessions/${mine.id}`, { method: "DELETE", cookie: other })).status,
    ).toBe(404);
    // Writing into another organization's edition is refused as if it did not exist.
    const cross = await s.request("/v1/sessions", {
      method: "POST",
      cookie: other,
      json: sessionBody(editionId),
    });
    expect(cross.status).toBe(422);
    expect((await s.request(`/v1/sessions/${mine.id}`, { cookie: s.cookie })).status).toBe(200);
  });

  it("sends the headers the document declares on success and on errors", async () => {
    for (const [path, cookie, status] of [
      ["/v1/events", s.cookie, 200],
      ["/v1/events", undefined, 401],
      ["/v1/events/not-an-id", s.cookie, 404],
      ["/v1/events?limit=0", s.cookie, 400],
    ] as const) {
      const res = await s.request(path, { cookie, headers: { "x-request-id": "req-headers-1" } });
      expect(res.status, path).toBe(status);
      expect(res.headers.get("x-request-id"), path).toBe("req-headers-1");
      expect(res.headers.get("x-odeon-proto"), path).toMatch(/^\d+$/);
    }
  });
});
