/**
 * Slugs of participants and places: made from the name in the event's default locale when a write
 * gives none, unique per event, type and locale.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { json, sliceServer, type SliceServer } from "./helpers.ts";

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
});
