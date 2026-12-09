/**
 * Activities and the sessions that name them, through /v1: types with fields and roles, the
 * checks of an activity's data and roles, entries in editions, the activities and activity-types
 * feeds, a session's derived title and picture, what makes a session served, the touches that
 * move sessions up their feed, the tag filter, search and duplicating a session.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { headliners, json, sliceServer, type SliceServer } from "./helpers.ts";

let s: SliceServer;
let eventId: string;
let editionId: string;

type Item = Record<string, any> & { id: string };
type Feed = { cursor: string; upserts: Item[]; tombstones: { id: string }[] };

beforeAll(async () => {
  s = await sliceServer("activities-org");
  eventId = (
    await created("/v1/events", {
      name: { en: "Film fest" },
      slug: "film-fest",
      perpetual: false,
      locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
    })
  ).id;
  editionId = (
    await created(`/v1/editions?event=${eventId}`, {
      timeZone: "Europe/Paris",
      name: { en: "2027" },
      startsOn: "2027-07-09",
      endsOn: "2027-07-11",
    })
  ).id;
});
afterAll(() => s?.close());

function post(path: string, body: unknown) {
  return s.request(path, { method: "POST", cookie: s.cookie, json: body });
}
function patch(path: string, body: unknown) {
  return s.request(path, { method: "PATCH", cookie: s.cookie, json: body });
}
async function created<T = Item>(path: string, body: unknown): Promise<T & Item> {
  const res = await post(path, body);
  expect(res.status, await res.clone().text()).toBe(201);
  return json<T & Item>(res);
}
async function ok(res: Response | Promise<Response>): Promise<Item> {
  const r = await res;
  expect(r.status, await r.clone().text()).toBeLessThan(300);
  return r.status === 204 ? ({} as Item) : json<Item>(r);
}
const error = async (res: Response | Promise<Response>) => {
  const r = await res;
  return { status: r.status, ...(await json<{ error: Record<string, unknown> }>(r)) };
};

/** A committed write is served once every older transaction on the cluster has ended. */
async function eventually<T>(get: () => Promise<T>, done: (t: T) => boolean, ms = 10_000) {
  const until = Date.now() + ms;
  for (;;) {
    const v = await get();
    if (done(v) || Date.now() > until) return v;
    await new Promise((r) => setTimeout(r, 25));
  }
}
async function feed(name: string, q: Record<string, string> = {}): Promise<Feed> {
  const p = new URLSearchParams({ edition: editionId, ...q });
  const res = await s.request(`/v1/feeds/${name}?${p}`);
  expect(res.status, await res.clone().text()).toBe(200);
  return json<Feed>(res);
}
/** The feed's item `id`, once it is served as `ready` says. */
async function served(name: string, id: string, ready: (i: Item | undefined) => boolean, q = {}) {
  const f = await eventually(
    () => feed(name, q),
    (x) => ready(x.upserts.find((u) => u.id === id)),
  );
  return f.upserts.find((u) => u.id === id);
}

const participant = (name: string, more: Record<string, unknown> = {}) =>
  created(`/v1/participants?event=${eventId}`, { kind: "person", name: { en: name }, ...more });

describe("activity types", () => {
  it("hold fields and roles, are served to every edition, and cannot go while an activity names one", async () => {
    const type = await created(`/v1/activity-types?event=${eventId}`, {
      name: { en: "Film", fr: "Film" },
      namePlural: { en: "Films", fr: "Films" },
      sessionsName: { en: "Screenings", fr: "Séances" },
      jsonSchema: {
        type: "object",
        properties: {
          year: { type: "integer", title: "Year", minimum: 1890 },
          country: { type: "string", title: "Country", "x-odeon-translatable": true },
        },
        "x-odeon-order": ["year"],
      },
      roles: [{ key: "director", label: { en: "Director", fr: "Réalisation" } }],
    });
    // The API completes the property order.
    expect(type.jsonSchema["x-odeon-order"]).toEqual(["year", "country"]);
    const role = await error(
      post(`/v1/activity-types?event=${eventId}`, {
        name: { en: "Talk" },
        namePlural: { en: "Talks" },
        jsonSchema: {
          type: "object",
          properties: { t: { type: "string", "x-odeon-role": "title" } },
        },
      }),
    );
    expect(role).toMatchObject({
      status: 400,
      error: { code: "invalid_body", field: "jsonSchema" },
    });

    const item = await served("activity-types", type.id, (i) => !!i, { locale: "fr" });
    expect(item).toMatchObject({
      name: "Film",
      namePlural: "Films",
      sessionsName: "Séances",
      roles: [{ key: "director", label: "Réalisation" }],
    });

    const film = await created(`/v1/activities?event=${eventId}`, {
      title: { en: "Typed" },
      activityTypeId: type.id,
    });
    expect(
      await error(
        s.request(`/v1/activity-types/${type.id}`, { method: "DELETE", cookie: s.cookie }),
      ),
    ).toEqual({
      status: 409,
      error: { code: "in_use" },
    });
    await ok(s.request(`/v1/activities/${film.id}`, { method: "DELETE", cookie: s.cookie }));
    await ok(s.request(`/v1/activity-types/${type.id}`, { method: "DELETE", cookie: s.cookie }));
  });
});

describe("activities", () => {
  let type: Item;
  beforeAll(async () => {
    type = await created(`/v1/activity-types?event=${eventId}`, {
      name: { en: "Show" },
      namePlural: { en: "Shows" },
      jsonSchema: {
        type: "object",
        properties: {
          country: { type: "string", title: "Country", "x-odeon-translatable": true },
          genres: {
            type: "array",
            title: "Genres",
            items: { type: "string", enum: ["drama", "comedy"] },
            uniqueItems: true,
          },
        },
        required: ["country"],
      },
      roles: [
        { key: "director", label: { en: "Director" } },
        { key: "cast", label: { en: "Cast" } },
      ],
    });
  });

  it("are written with a slug from the title, checked data and roles, and read back with their participants", async () => {
    const [ada, bob] = [await participant("Ada"), await participant("Bob")];
    const activity = await created(`/v1/activities?event=${eventId}`, {
      title: { en: "The Long Night", fr: "La longue nuit" },
      activityTypeId: type.id,
      data: { country: { en: "France", fr: "France" }, genres: ["drama"] },
      durationMinutes: 95,
      minimumAge: 12,
      participants: [
        { participantId: ada.id, role: "director" },
        { participantId: ada.id, role: "cast" },
        { participantId: bob.id },
      ],
    });
    expect(activity).toMatchObject({
      slug: { en: "the-long-night" },
      participants: [
        { participantId: ada.id, role: "director" },
        { participantId: ada.id, role: "cast" },
        { participantId: bob.id },
      ],
    });
    expect(
      (await ok(s.request(`/v1/activities/${activity.id}`, { cookie: s.cookie }))).participants,
    ).toHaveLength(3);

    const body = { title: { en: "Checked" }, activityTypeId: type.id };
    // Data against the type's schema, as a custom item's.
    expect(
      await error(
        post(`/v1/activities?event=${eventId}`, { ...body, data: { genres: ["drama"] } }),
      ),
    ).toMatchObject({
      status: 400,
      error: { code: "invalid_data", field: "data" },
    });
    expect(
      await error(
        post(`/v1/activities?event=${eventId}`, {
          ...body,
          data: { country: { en: "X" }, genres: ["drama", "drama"] },
        }),
      ),
    ).toMatchObject({ status: 400, error: { code: "invalid_data", issue: "unique_items" } });
    // A role is one of the type's.
    expect(
      await error(
        post(`/v1/activities?event=${eventId}`, {
          ...body,
          participants: [{ participantId: ada.id, role: "writer" }],
        }),
      ),
    ).toEqual({ status: 422, error: { code: "role_not_found", field: "participants" } });
    // Without a type: no data, no role.
    for (const extra of [
      { data: { country: "X" } },
      { participants: [{ participantId: ada.id, role: "cast" }] },
    ]) {
      expect(
        await error(
          post(`/v1/activities?event=${eventId}`, { title: { en: "Untyped" }, ...extra }),
        ),
      ).toMatchObject({ status: 400, error: { code: "invalid_body" } });
    }
    // Never twice with one role.
    expect(
      await error(
        post(`/v1/activities?event=${eventId}`, {
          ...body,
          participants: [
            { participantId: ada.id, role: "cast" },
            { participantId: ada.id, role: "cast" },
          ],
        }),
      ),
    ).toMatchObject({ status: 400, error: { code: "invalid_body", field: "participants" } });
  });

  it("are in an edition once, through their entry, which puts their participants on the lineup", async () => {
    const director = await participant("Director");
    const activity = await created(`/v1/activities?event=${eventId}`, {
      title: { en: "Entered" },
      activityTypeId: type.id,
      data: { country: { en: "Chile" } },
      participants: [{ participantId: director.id, role: "director" }],
    });
    const entry = await created("/v1/activity-entries", {
      editionId,
      activityId: activity.id,
      status: "published",
    });
    expect(
      await error(post("/v1/activity-entries", { editionId, activityId: activity.id })),
    ).toEqual({
      status: 409,
      error: { code: "already_in_edition" },
    });
    const lineup = await ok(
      s.request(`/v1/lineup-entries?edition=${editionId}`, { cookie: s.cookie }),
    );
    expect(
      (lineup.items as Item[]).filter((e) => e.participantId === director.id).map((e) => e.status),
    ).toEqual(["published"]);

    // The activities feed serves it with its entry's position, its data flattened, and only the
    // participants public in the edition.
    const item = await served("activities", activity.id, (i) => !!i?.participants);
    expect(item).toMatchObject({
      title: "Entered",
      position: entry.position,
      data: { country: "Chile" },
      participants: [{ participantId: director.id, role: "director" }],
    });
    // A new participant of the activity joins the lineup of every edition it is in, as a draft
    // with the entry's state there.
    const writer = await participant("Writer");
    await ok(
      patch(`/v1/activities/${activity.id}`, {
        participants: [
          { participantId: director.id, role: "director" },
          { participantId: writer.id },
        ],
      }),
    );
    const again = await ok(
      s.request(`/v1/lineup-entries?edition=${editionId}`, { cookie: s.cookie }),
    );
    expect((again.items as Item[]).some((e) => e.participantId === writer.id)).toBe(true);
  });

  it("are found by title, by data and by their participants' names", async () => {
    const zed = await participant("Zedekiah Quill");
    const a = await created(`/v1/activities?event=${eventId}`, {
      title: { en: "Searchable" },
      activityTypeId: type.id,
      data: { country: { en: "Mongolia" } },
      participants: [{ participantId: zed.id }],
    });
    const find = async (q: string) =>
      (
        (
          await ok(
            s.request(`/v1/activities?event=${eventId}&q=${encodeURIComponent(q)}`, {
              cookie: s.cookie,
            }),
          )
        ).items as Item[]
      ).map((x) => x.id);
    expect(await find("searcha")).toEqual([a.id]);
    expect(await find("mongol")).toEqual([a.id]);
    expect(await find("zedekiah")).toEqual([a.id]);
  });
});

describe("sessions", () => {
  it("name activities, participants with a billing, or a label; one of them at least", async () => {
    expect(await error(post("/v1/sessions", { editionId }))).toEqual({
      status: 400,
      error: { code: "invalid_body", field: "activityIds" },
    });
    const a = await created(`/v1/activities?event=${eventId}`, { title: { en: "Short" } });
    expect(
      await error(post("/v1/sessions", { editionId, activityIds: [a.id, a.id] })),
    ).toMatchObject({
      status: 400,
      error: { code: "invalid_body", field: "activityIds" },
    });
    // An activity named for the first time enters the edition with the session's state.
    const session = await created("/v1/sessions", { editionId, activityIds: [a.id] });
    expect(session.activityIds).toEqual([a.id]);
    const entries = await ok(
      s.request(`/v1/activity-entries?edition=${editionId}`, { cookie: s.cookie }),
    );
    expect((entries.items as Item[]).find((e) => e.activityId === a.id)).toMatchObject({
      status: "draft",
    });
  });

  it("are titled after their first activity, their headliners or their label, and served once what they name is public", async () => {
    const star = await participant("Star");
    const opener = await participant("Opener");
    await created("/v1/lineup-entries", { editionId, participantId: star.id, status: "published" });
    await created("/v1/lineup-entries", {
      editionId,
      participantId: opener.id,
      status: "published",
    });
    const named = await created("/v1/sessions", {
      editionId,
      participants: [
        { participantId: opener.id, billing: "support" },
        { participantId: star.id, billing: "headliner" },
      ],
      status: "published",
    });
    expect(await served("sessions", named.id, (i) => !!i)).toMatchObject({
      title: "Star",
      participants: [
        { participantId: opener.id, billing: "support" },
        { participantId: star.id, billing: "headliner" },
      ],
    });

    // An activity not yet public: the session that names only it is not served.
    const feature = await created(`/v1/activities?event=${eventId}`, {
      title: { en: "Feature", fr: "Long métrage" },
      tagIds: [
        (await created(`/v1/tags?event=${eventId}`, { kind: "genre", name: { en: "Noir" } })).id,
      ],
    });
    await created("/v1/activity-entries", { editionId, activityId: feature.id });
    const screening = await created("/v1/sessions", {
      editionId,
      activityIds: [feature.id],
      participants: headliners(star.id),
      status: "published",
    });
    // Its participant is public: named after it until the activity is.
    expect((await served("sessions", screening.id, (i) => !!i))?.title).toBe("Star");
    const hidden = await created("/v1/sessions", {
      editionId,
      activityIds: [feature.id],
      status: "published",
    });
    const before = await eventually(
      () => feed("sessions"),
      (f) => f.tombstones.some((t) => t.id === hidden.id),
    );
    expect(before.upserts.map((u) => u.id)).not.toContain(hidden.id);
    expect(before.tombstones.map((t) => t.id)).toContain(hidden.id);

    // Publishing the activity's entry moves both sessions up the feed, served with its title.
    const entry = (
      (await ok(s.request(`/v1/activity-entries?edition=${editionId}`, { cookie: s.cookie })))
        .items as Item[]
    ).find((e) => e.activityId === feature.id)!;
    await ok(post(`/v1/activity-entries/${entry.id}/publish`, {}));
    const delta = await eventually(
      () => feed("sessions", { since: before.cursor, locale: "fr" }),
      (f) => [screening.id, hidden.id].every((id) => f.upserts.some((u) => u.id === id)),
    );
    const byId = Object.fromEntries(delta.upserts.map((u) => [u.id, u]));
    expect(byId[hidden.id]).toMatchObject({ title: "Long métrage", activityIds: [feature.id] });
    expect(byId[screening.id]).toMatchObject({ title: "Long métrage", tagIds: feature.tagIds });

    // Renaming the activity moves its sessions up again; a field the item does not show does not.
    const cursor = delta.cursor;
    await ok(patch(`/v1/activities/${feature.id}`, { title: { en: "Feature", fr: "Le film" } }));
    const renamed = await eventually(
      () => feed("sessions", { since: cursor, locale: "fr" }),
      (f) => f.upserts.some((u) => u.id === hidden.id),
    );
    expect(renamed.upserts.find((u) => u.id === hidden.id)!.title).toBe("Le film");

    // Deleting it takes it out of its sessions: the one that named only it is a tombstone again.
    await ok(s.request(`/v1/activities/${feature.id}`, { method: "DELETE", cookie: s.cookie }));
    const after = await eventually(
      () => feed("sessions", { since: renamed.cursor }),
      (f) => f.tombstones.some((t) => t.id === hidden.id),
    );
    expect(after.upserts.find((u) => u.id === screening.id)?.title).toBe("Star");
    // Left with nothing on, it is read as stored, and a write of it names something again.
    const stored = await ok(s.request(`/v1/sessions/${hidden.id}`, { cookie: s.cookie }));
    expect(stored).not.toHaveProperty("activityIds");
    expect(await error(patch(`/v1/sessions/${hidden.id}`, { minimumAge: 12 }))).toEqual({
      status: 400,
      error: { code: "invalid_body", field: "activityIds" },
    });
    await ok(patch(`/v1/sessions/${hidden.id}`, { label: { en: "To be announced" } }));
  });

  it("are filtered by their tags, their activities' and their participants'", async () => {
    const tag = async (name: string) =>
      (await created(`/v1/tags?event=${eventId}`, { kind: "filter", name: { en: name } })).id;
    const [own, ofActivity, ofEntry, ofParticipant, none] = [
      await tag("Own"),
      await tag("Of activity"),
      await tag("Of entry"),
      await tag("Of participant"),
      await tag("None"),
    ];
    const a = await created(`/v1/activities?event=${eventId}`, {
      title: { en: "Tagged" },
      tagIds: [ofActivity],
    });
    await created("/v1/activity-entries", { editionId, activityId: a.id, tagIds: [ofEntry] });
    const p = await participant("Tagged one", { tagIds: [ofParticipant] });
    const [x, y, z] = [
      await created("/v1/sessions", { editionId, label: { en: "x" }, tagIds: [own] }),
      await created("/v1/sessions", { editionId, activityIds: [a.id] }),
      await created("/v1/sessions", { editionId, participants: headliners(p.id) }),
    ];
    const ids = async (t: string) =>
      (
        (await ok(s.request(`/v1/sessions?edition=${editionId}&tag=${t}`, { cookie: s.cookie })))
          .items as Item[]
      ).map((i) => i.id);
    expect(await ids(own)).toEqual([x.id]);
    expect(await ids(ofActivity)).toEqual([y.id]);
    expect(await ids(ofEntry)).toEqual([y.id]);
    expect(await ids(ofParticipant)).toEqual([z.id]);
    expect(await ids(none)).toEqual([]);
  });

  it("are listed by an activity they name, wherever it is in their list", async () => {
    const [short, feature, other] = [
      await created(`/v1/activities?event=${eventId}`, { title: { en: "Listed short" } }),
      await created(`/v1/activities?event=${eventId}`, { title: { en: "Listed feature" } }),
      await created(`/v1/activities?event=${eventId}`, { title: { en: "Not listed" } }),
    ];
    const [first, second] = [
      await created("/v1/sessions", { editionId, activityIds: [short.id, feature.id] }),
      await created("/v1/sessions", { editionId, activityIds: [feature.id] }),
    ];
    await created("/v1/sessions", { editionId, activityIds: [other.id] });
    const ids = async (q: string) =>
      (
        (await ok(s.request(`/v1/sessions?edition=${editionId}&${q}`, { cookie: s.cookie })))
          .items as Item[]
      ).map((i) => i.id);
    expect(await ids(`activity=${short.id}`)).toEqual([first.id]);
    expect((await ids(`activity=${feature.id}`)).sort()).toEqual([first.id, second.id].sort());
    expect(await ids(`activity=${crypto.randomUUID()}`)).toEqual([]);
    expect(await ids("activity=nope")).toEqual([]);
  });

  it("are found by their label, their activities' titles and their participants' names", async () => {
    const a = await created(`/v1/activities?event=${eventId}`, { title: { en: "Xylophone hour" } });
    const p = await participant("Quentin Yarrow");
    const [labelled, showing, playing] = [
      await created("/v1/sessions", { editionId, label: { en: "Wombat parade" } }),
      await created("/v1/sessions", { editionId, activityIds: [a.id] }),
      await created("/v1/sessions", { editionId, participants: headliners(p.id) }),
    ];
    const find = async (q: string) =>
      (
        (await ok(s.request(`/v1/sessions?edition=${editionId}&q=${q}`, { cookie: s.cookie })))
          .items as Item[]
      ).map((i) => i.id);
    expect(await find("wombat")).toEqual([labelled.id]);
    expect(await find("xyloph")).toEqual([showing.id]);
    expect(await find("yarrow")).toEqual([playing.id]);
  });

  it("are duplicated as a draft of their edition, with what is on and how to get in", async () => {
    const a = await created(`/v1/activities?event=${eventId}`, {
      title: { en: "Block of shorts" },
    });
    const b = await created(`/v1/activities?event=${eventId}`, { title: { en: "Second short" } });
    const p = await participant("Guest");
    const original = await created("/v1/sessions", {
      editionId,
      activityIds: [a.id, b.id],
      participants: [{ participantId: p.id, billing: "support" }],
      startsAt: "2027-07-10T18:00:00Z",
      priceMin: 8,
      currency: "EUR",
      status: "published",
      cancelledAt: "2027-07-01T10:00:00Z",
    });
    const res = await post(`/v1/sessions/${original.id}/duplicate`, {});
    expect(res.status, await res.clone().text()).toBe(201);
    const copy = await json<Item>(res);
    expect(copy.id).not.toBe(original.id);
    expect(copy).toMatchObject({
      editionId,
      activityIds: [a.id, b.id],
      participants: [{ participantId: p.id, billing: "support" }],
      startsAt: "2027-07-10T18:00:00Z",
      priceMin: 8,
      currency: "EUR",
      status: "draft",
    });
    expect(copy).not.toHaveProperty("cancelledAt");
    expect(copy.position).toBeGreaterThan(original.position);
    expect((await post(`/v1/sessions/${crypto.randomUUID()}/duplicate`, {})).status).toBe(404);
  });
});
