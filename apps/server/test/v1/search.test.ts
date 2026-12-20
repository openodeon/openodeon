import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { json, sliceServer, type SliceServer } from "./helpers.ts";

let s: SliceServer;
let eventId: string;

type Item = Record<string, any> & { id: string };
type Page = { items: Item[]; nextCursor: string | null };

function post(path: string, body: unknown, cookie = s.cookie) {
  return s.request(path, { method: "POST", cookie, json: body });
}
async function created(path: string, body: unknown, cookie = s.cookie): Promise<Item> {
  const res = await post(path, body, cookie);
  expect(res.status, await res.clone().text()).toBe(201);
  return json<Item>(res);
}
async function list(path: string, params: Record<string, string>, cookie = s.cookie) {
  const res = await s.request(`/v1/${path}?${new URLSearchParams(params)}`, { cookie });
  expect(res.status, await res.clone().text()).toBe(200);
  return json<Page>(res);
}
/** Names (English, else any locale) of the participants `q` finds in the event. */
async function names(q: string, extra: Record<string, string> = {}) {
  const page = await list("participants", { event: eventId, q, ...extra });
  return page.items.map((i) => i.name.en ?? Object.values(i.name)[0]).sort();
}

beforeAll(async () => {
  s = await sliceServer("search-org");
  eventId = (
    await created("/v1/events", {
      name: { en: "Fest" },
      slug: "search-fest",
      perpetual: false,
      locales: { defaultLocale: "en", enabledLocales: ["en", "fr", "de", "ja", "el", "gsw"] },
    })
  ).id;
  await created(`/v1/editions?event=${eventId}`, {
    timeZone: "Europe/Paris",
    name: { en: "Summer 2027" },
    startsOn: "2027-07-09",
    endsOn: "2027-07-11",
  });
  for (const [name, extra] of [
    [{ en: "Beyoncé" }, {}],
    [{ en: "Zürich Chamber Orchestra", fr: "Orchestre de chambre de Zurich" }, {}],
    [{ en: "The Concerts Collective" }, { sortName: "Collective, The" }],
    [{ fr: "Les Étoiles" }, {}],
    [{ gsw: "Chuchichäschtli Trio" }, {}],
    [{ el: "Ορχήστρα Αθηνών" }, {}],
    [{ ja: "東京スカパラダイスオーケストラ" }, {}],
    [{ en: "O'Brien & Sons" }, { status: "published" }],
  ] as const) {
    await created(`/v1/participants?event=${eventId}`, { kind: "group", name, ...extra });
  }
});
afterAll(() => s?.close());

describe("matching", () => {
  it("treats query syntax as text, and an empty query as none", async () => {
    expect(await names("o'brien &")).toEqual(["O'Brien & Sons"]);
    for (const q of ["!", "a & | b", "beyonce:*", "(", "\\", "''", "<->"]) {
      const res = await s.request(
        `/v1/participants?${new URLSearchParams({ event: eventId, q })}`,
        {
          cookie: s.cookie,
        },
      );
      expect(res.status, q).toBe(200);
    }
    expect(await names("beyonce:*")).toEqual(["Beyoncé"]);
    const all = await names("");
    expect(all).toHaveLength(8);
    expect(await names("   ")).toEqual(all);
    // Only punctuation: no word to search, so no search.
    expect(await names("&")).toEqual(all);
  });
});

describe("lists", () => {
  it("finds a write right away, renamed or new, through the normal write path", async () => {
    const p = await created(`/v1/participants?event=${eventId}`, {
      kind: "person",
      name: { en: "Alpha" },
    });
    expect(await names("alpha")).toEqual(["Alpha"]);
    await s.request(`/v1/participants/${p.id}`, {
      method: "PATCH",
      cookie: s.cookie,
      // The slug made from the first name stays with the item, and is searched: rename it too.
      json: { name: { en: "Omega" }, slug: { en: "omega" } },
    });
    expect(await names("alpha")).toEqual([]);
    expect(await names("omega")).toEqual(["Omega"]);
  });

  it("never matches another organization's items", async () => {
    const cookie = await s.signIn("other-search@example.test");
    await s.createOrg(cookie, "other-search-org");
    const other = await created(
      "/v1/events",
      {
        name: { en: "Fest" },
        slug: "other-fest",
        perpetual: false,
        locales: { defaultLocale: "en", enabledLocales: ["en"] },
      },
      cookie,
    );
    await created(
      `/v1/participants?event=${other.id}`,
      { kind: "person", name: { en: "Beyoncé Elsewhere" } },
      cookie,
    );
    // Without the event filter, so only row-level security keeps them apart.
    const mine = await list("participants", { q: "beyonce" });
    expect(mine.items.map((i) => i.name.en)).toEqual(["Beyoncé"]);
    const theirs = await list("participants", { q: "beyonce" }, cookie);
    expect(theirs.items.map((i) => i.name.en)).toEqual(["Beyoncé Elsewhere"]);
    expect((await list("events", { q: "fest" }, cookie)).items.map((i) => i.slug)).toEqual([
      "other-fest",
    ]);
  });
});
