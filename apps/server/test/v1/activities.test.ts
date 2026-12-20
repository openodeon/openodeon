/**
 * Activities and the sessions that name them, through /v1: an activity's slug, checked data, roles
 * and participants, and a session's derived title, with what makes it served.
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
});

describe("sessions", () => {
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
});
