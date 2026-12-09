/**
 * Slugs of participants and places: made from the name in the event's default locale
 * when a write gives none, unique per event, type and locale, served in feeds, and given to a row
 * written without one by its next write.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { feedSettled, json, sliceServer, type SliceServer } from "./helpers.ts";

let s: SliceServer;
let owner: pg.Pool;
let eventId: string;
let editionId: string;

type Item = { id: string; slug?: Record<string, string>; updatedAt: string };

beforeAll(async () => {
  s = await sliceServer("slugs-org");
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  eventId = await make("/v1/events", {
    name: { en: "Fest" },
    slug: "slug-fest",
    perpetual: false,
    locales: { defaultLocale: "fr", enabledLocales: ["fr", "en"] },
  });
  editionId = await make(`/v1/editions?event=${eventId}`, {
    timeZone: "Europe/Paris",
    name: { fr: "2027" },
    startsOn: "2027-07-09",
    endsOn: "2027-07-11",
  });
});
afterAll(async () => {
  await owner?.end();
  await s?.close();
});

const post = (path: string, body: unknown, cookie = s.cookie) =>
  s.request(path, { method: "POST", cookie, json: body });
async function created(path: string, body: unknown): Promise<Item> {
  const res = await post(path, body);
  expect(res.status, await res.clone().text()).toBe(201);
  return json<Item>(res);
}
const make = async (path: string, body: unknown) => (await created(path, body)).id;
const participant = (name: Record<string, string>, extra: object = {}) =>
  created(`/v1/participants?event=${eventId}`, { kind: "person", name, ...extra });
const place = (name: Record<string, string>, extra: object = {}) =>
  created(`/v1/places?event=${eventId}`, { kind: "stage", name, ...extra });
const patch = (path: string, body: unknown, cookie = s.cookie) =>
  s.request(path, { method: "PATCH", cookie, json: body });

describe("a write without a slug", () => {
  it("makes one from the name in the default locale, suffixed when taken", async () => {
    expect((await participant({ fr: "Les Étoiles du Nord", en: "Northern Stars" })).slug).toEqual({
      fr: "les-etoiles-du-nord",
    });
    expect((await participant({ fr: "Les étoiles du nord !" })).slug).toEqual({
      fr: "les-etoiles-du-nord-2",
    });
    expect((await participant({ fr: "Les Etoiles Du Nord" })).slug).toEqual({
      fr: "les-etoiles-du-nord-3",
    });
    // Places are a namespace of their own, the event's.
    const stage = await place({ fr: "Les Étoiles du Nord" });
    expect(stage.slug).toEqual({ fr: "les-etoiles-du-nord" });
    expect((await place({ fr: "Les étoiles du Nord" })).slug).toEqual({
      fr: "les-etoiles-du-nord-2",
    });
    // A place keeps its slug in every edition it is in, and no other place of the event takes it.
    const next = await make(`/v1/editions?event=${eventId}`, {
      timeZone: "Europe/Paris",
      name: { fr: "2028" },
      startsOn: "2028-07-09",
      endsOn: "2028-07-11",
    });
    for (const edition of [editionId, next]) {
      await created("/v1/place-entries", { editionId: edition, placeId: stage.id });
    }
    const taken = await post(`/v1/places?event=${eventId}`, {
      kind: "stage",
      name: { fr: "Autre scène" },
      slug: { fr: "les-etoiles-du-nord" },
    });
    expect(taken.status).toBe(409);
    expect((await json<{ error: { code: string } }>(taken)).error.code).toBe("slug_taken");
  });

  it("falls back to another locale's name, then to the entity type; long names are cut", async () => {
    expect((await participant({ en: "Only English" })).slug).toEqual({ fr: "only-english" });
    expect((await participant({ fr: "مرحبا" })).slug).toEqual({ fr: "participant" });
    expect((await participant({ fr: "🎉" })).slug).toEqual({ fr: "participant-2" });
    expect((await place({ fr: "مسرح" })).slug).toEqual({ fr: "place" });
    const long = await participant({ fr: `${"a".repeat(79)} b c` });
    expect(long.slug).toEqual({ fr: "a".repeat(79) });
  });

  it("keeps a slug the write gives, and refuses one that is taken", async () => {
    const given = await participant({ fr: "Camille" }, { slug: { fr: "camille-roy", en: "cam" } });
    expect(given.slug).toEqual({ fr: "camille-roy", en: "cam" });
    // Only the default locale is filled; a slug in another locale is left as written.
    expect((await participant({ fr: "Autre" }, { slug: { en: "other" } })).slug).toEqual({
      en: "other",
    });
    const taken = await post(`/v1/participants?event=${eventId}`, {
      kind: "person",
      name: { fr: "X" },
      slug: { fr: "camille-roy" },
    });
    expect(taken.status).toBe(409);
    expect((await json<{ error: { code: string } }>(taken)).error.code).toBe("slug_taken");
    // A generated slug steps around a given one.
    expect((await participant({ fr: "Camille Roy" })).slug).toEqual({ fr: "camille-roy-2" });
    const bad = await post(`/v1/participants?event=${eventId}`, {
      kind: "person",
      name: { fr: "X" },
      slug: { fr: "Not A Slug" },
    });
    expect(bad.status).toBe(400);
  });

  it("an update keeps the slug when the name changes, and makes one again when it is cleared", async () => {
    const p = await participant({ fr: "Premier Nom" });
    const renamed = await json<Item>(
      await patch(`/v1/participants/${p.id}`, { name: { fr: "Second Nom" } }),
    );
    expect(renamed.slug).toEqual({ fr: "premier-nom" });
    const cleared = await json<Item>(await patch(`/v1/participants/${p.id}`, { slug: null }));
    expect(cleared.slug).toEqual({ fr: "second-nom" });
  });

  it("bulk writes, which imports use, make slugs the same way", async () => {
    const res = await post(`/v1/participants/bulk?event=${eventId}`, {
      source: "csv",
      items: [
        { ref: "1", kind: "person", name: { fr: "Duo Jumeau" } },
        { ref: "2", kind: "person", name: { fr: "Duo Jumeau" } },
      ],
    });
    expect(res.status, await res.clone().text()).toBe(200);
    const { items } = await json<{ items: { id: string }[] }>(res);
    const slugs = await Promise.all(
      items.map(
        async (i) =>
          (await json<Item>(await s.request(`/v1/participants/${i.id}`, { cookie: s.cookie })))
            .slug,
      ),
    );
    expect(slugs).toEqual([{ fr: "duo-jumeau" }, { fr: "duo-jumeau-2" }]);
  });

  it("feed items carry the slug of their locale", async () => {
    const p = await participant({ fr: "Flux" }, { slug: { fr: "flux", en: "feed" } });
    await created("/v1/lineup-entries", { editionId, participantId: p.id, status: "published" });
    const stage = await place({ fr: "Scène du Flux" });
    await created("/v1/place-entries", { editionId, placeId: stage.id, status: "published" });
    await feedSettled(owner);
    const feed = async (name: string, locale: string) =>
      (
        await json<{ upserts: { id: string; slug?: string }[] }>(
          await s.request(`/v1/feeds/${name}?edition=${editionId}&locale=${locale}`),
        )
      ).upserts;
    expect((await feed("participants", "en")).find((i) => i.id === p.id)!.slug).toBe("feed");
    expect((await feed("participants", "fr")).find((i) => i.id === p.id)!.slug).toBe("flux");
    // English has none: the default locale's, as for every translatable field.
    expect((await feed("places", "en")).find((i) => i.id === stage.id)!.slug).toBe("scene-du-flux");
  });
});

describe("rows written without a slug", () => {
  /** A row written without a slug, as the seed writes them. */
  const unslugged = async (name: object) => {
    const r = await owner.query(
      `INSERT INTO participants (org_id, event_id, kind, name, schema_version)
       VALUES ($1, $2, 'person', $3, 1) RETURNING id`,
      [s.orgId, eventId, name],
    );
    return r.rows[0].id as string;
  };

  it("get a slug from their next write, unless a translator makes it", async () => {
    const id = await unslugged({ fr: "Ancien", en: "Old" });
    const translator = await s.memberWithRole("translator@slugs.test", s.orgId, "translator");
    const res = await patch(
      `/v1/participants/${id}`,
      { name: { fr: "Ancien", en: "Older" } },
      translator,
    );
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await json<Item>(res)).slug).toBeUndefined();
    const written = await json<Item>(await patch(`/v1/participants/${id}`, { sortName: "Ancien" }));
    expect(written.slug).toEqual({ fr: "ancien" });
  });
});
