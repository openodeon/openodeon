/**
 * Promos through /v1: a promo's image per locale and its ratio, its link's kinds, an entry's
 * placements and their targets, publishing with the image's alt text, the `promos` feed of an
 * edition (served while the entry is public, whatever its dates), translators kept out, a media
 * item a promo needs, and deleting an item of the event whose entry is published.
 */
import { createResourceService, resourceDef } from "@openodeon/core";
import { createDb } from "@openodeon/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BASE_URL, localFiles, testServer } from "../helpers.ts";
import * as img from "../media/images.ts";
import { feedSettled } from "./helpers.ts";

type Server = Awaited<ReturnType<typeof testServer>>;
type Body = Record<string, any>;

let s: Server;
let orgId: string;
let owner: string;
let translator: string;
let eventId: string;
let editionId: string;
let otherEdition: string;
let wide: Body;
let wideFr: Body;
let noAlt: Body;

async function call(method: string, path: string, json?: unknown, cookie = owner) {
  const res = await s.request(path, { method, cookie, json });
  return { status: res.status, body: (res.status === 204 ? null : await res.json()) as Body };
}
async function made(path: string, json: unknown) {
  const r = await call("POST", path, json);
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body;
}
async function uploaded(bytes: Uint8Array, alt?: string) {
  const form = new FormData();
  form.set("file", new Blob([bytes]), "f.bin");
  if (alt) form.set("alt", JSON.stringify({ en: alt }));
  const res = await s.request("/v1/media/upload", { method: "POST", cookie: owner, body: form });
  expect(res.status, await res.clone().text()).toBe(201);
  return (await res.json()) as Body;
}
async function feed(edition: string, locale = "en") {
  await feedSettled(s.pool);
  const r = await call("GET", `/v1/feeds/promos?edition=${edition}&locale=${locale}`);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as { upserts: Body[]; tombstones: { id: string }[] };
}

beforeAll(async () => {
  s = await testServer(localFiles(), { media: { baseUrl: BASE_URL } });
  owner = await s.signIn("owner@promos.test");
  orgId = await s.createOrg(owner, "promos-a");
  translator = await s.memberWithRole("translator@promos.test", orgId, "translator");
  eventId = (
    await made("/v1/events", {
      name: { en: "Fest" },
      slug: "promo-fest",
      perpetual: false,
      locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
    })
  ).id;
  const edition = (year: number) =>
    made(`/v1/editions?event=${eventId}`, {
      timeZone: "Europe/Paris",
      name: { en: String(year) },
      startsOn: `${year}-07-09`,
      endsOn: `${year}-07-11`,
    });
  editionId = (await edition(2027)).id;
  otherEdition = (await edition(2028)).id;
  wide = await uploaded(await img.png(1200, 360), "A pint on the lawn");
  wideFr = await uploaded(await img.png(1000, 250));
  await call("PATCH", `/v1/media/${wideFr.id}`, { alt: { fr: "Une pinte" } });
  noAlt = await uploaded(await img.png(900, 300));
});
afterAll(() => s?.close());

describe("a promo", () => {
  it("needs an image in the default locale, twice to five times as wide as it is high", async () => {
    const square = await uploaded(await img.png(400, 400), "Square");
    const create = (imageId: object) =>
      call("POST", `/v1/promos?event=${eventId}`, { name: "Beer", imageId });
    expect((await create({ fr: wideFr.id })).body).toEqual({
      error: { code: "promo_image_missing", field: "imageId" },
    });
    expect((await create({ en: wide.id, fr: square.id })).body).toEqual({
      error: { code: "promo_image_ratio", field: "imageId" },
    });
    expect((await create({ en: crypto.randomUUID() })).body).toEqual({
      error: { code: "reference_not_found", field: "imageId" },
    });
    expect((await create({ en: wide.id, fr: wideFr.id })).status).toBe(201);
  });

  it("links to an address, an item or a form, never a page or a screen, and without a label", async () => {
    const create = (link: object) =>
      call("POST", `/v1/promos?event=${eventId}`, {
        name: "Linked",
        imageId: { en: wide.id },
        link: { en: link },
      });
    expect((await create({ kind: "url", url: "https://brewery.example" })).status).toBe(201);
    for (const link of [
      { kind: "page", pageId: crypto.randomUUID() },
      { kind: "screen", screenId: "home" },
      { kind: "url", url: "https://brewery.example", label: "Go" },
    ]) {
      const r = await create(link);
      expect(r.status, JSON.stringify(link)).toBe(400);
      expect(r.body.error.code).toBe("invalid_body");
      expect(r.body.error.field).toMatch(/^link\.en\./);
    }
  });

  it("is not written by a translator: its image and link are chosen, not translated", async () => {
    const promo = await made(`/v1/promos?event=${eventId}`, {
      name: "Translated",
      imageId: { en: wide.id },
    });
    const r = await call(
      "PATCH",
      `/v1/promos/${promo.id}`,
      { imageId: { en: wide.id, fr: wideFr.id } },
      translator,
    );
    expect(r.status).toBe(403);
    const units = await call(
      "GET",
      `/v1/translations/units?event=${eventId}&locale=fr&limit=500`,
      undefined,
      translator,
    );
    expect(units.status, JSON.stringify(units.body)).toBe(200);
    expect(JSON.stringify(units.body)).not.toContain(promo.id);
  });
});

describe("an entry", () => {
  let promo: Body;
  let participant: Body;
  let place: Body;
  let session: Body;
  let foreignSession: Body;

  beforeAll(async () => {
    promo = await made(`/v1/promos?event=${eventId}`, {
      name: "Placed",
      imageId: { en: wide.id },
    });
    participant = await made(`/v1/participants?event=${eventId}`, {
      kind: "person",
      name: { en: "Nina" },
    });
    place = await made(`/v1/places?event=${eventId}`, { kind: "stage", name: { en: "Dome" } });
    session = await made("/v1/sessions", { editionId, label: { en: "Talk" } });
    foreignSession = await made("/v1/sessions", {
      editionId: otherEdition,
      label: { en: "Next year" },
    });
  });

  it("places a promo once per slot, weighed 1 to 100, 1 when it says nothing", async () => {
    const entry = await made("/v1/promo-entries", {
      editionId,
      promoId: promo.id,
      placements: [{ slot: "block" }, { slot: "lineup", weight: 3 }],
    });
    expect(entry.placements).toEqual([
      { slot: "block", weight: 1 },
      { slot: "lineup", weight: 3 },
    ]);
    const again = await call("POST", "/v1/promo-entries", {
      editionId,
      promoId: promo.id,
      placements: [],
    });
    expect(again.body).toEqual({ error: { code: "already_in_edition" } });
    const patch = (placements: object[]) =>
      call("PATCH", `/v1/promo-entries/${entry.id}`, { placements });
    for (const [placements, field] of [
      [[{ slot: "block" }, { slot: "block", weight: 2 }], "placements"],
      [[{ slot: "block", weight: 0 }], "placements.0.weight"],
      [[{ slot: "block", weight: 101 }], "placements.0.weight"],
      [[{ slot: "lineup", targetIds: [participant.id] }], "placements.0.targetIds"],
      [[{ slot: "header" }], "placements.0.slot"],
    ] as const) {
      const r = await patch(placements as unknown as object[]);
      expect(r.status, JSON.stringify(placements)).toBe(400);
      expect(r.body).toEqual({ error: { code: "invalid_body", field } });
    }
  });

  it("limits a detail slot to items of its kind: the event's, and sessions of its edition", async () => {
    const other = await made(`/v1/promos?event=${eventId}`, {
      name: "Targeted",
      imageId: { en: wide.id },
    });
    const entry = await made("/v1/promo-entries", {
      editionId,
      promoId: other.id,
      placements: [
        { slot: "participant", targetIds: [participant.id] },
        { slot: "place", targetIds: [place.id] },
        { slot: "session", targetIds: [session.id] },
      ],
    });
    const patch = (placements: object[]) =>
      call("PATCH", `/v1/promo-entries/${entry.id}`, { placements });
    for (const placements of [
      [{ slot: "participant", targetIds: [place.id] }],
      [{ slot: "place", targetIds: [participant.id] }],
      [{ slot: "session", targetIds: [foreignSession.id] }],
    ]) {
      const r = await patch(placements);
      expect(r.status, JSON.stringify(placements)).toBe(422);
      expect(r.body).toEqual({ error: { code: "reference_not_found", field: "placements" } });
    }
  });

  it("is published only when the default locale's image has alt text", async () => {
    const bare = await made(`/v1/promos?event=${eventId}`, {
      name: "No alt",
      imageId: { en: noAlt.id, fr: wideFr.id },
    });
    const entry = await made("/v1/promo-entries", {
      editionId,
      promoId: bare.id,
      placements: [{ slot: "block" }],
    });
    expect(entry.status).toBe("draft");
    const refused = await call("POST", `/v1/promo-entries/${entry.id}/publish`, {});
    expect(refused).toEqual({
      status: 422,
      body: { error: { code: "promo_image_alt_missing", field: "status" } },
    });
    const created = await call("POST", "/v1/promo-entries", {
      editionId: otherEdition,
      promoId: bare.id,
      placements: [],
      status: "published",
    });
    expect(created.body).toEqual({ error: { code: "promo_image_alt_missing", field: "status" } });
    // The French image's alt text is not the default locale's.
    const alt = await call("PATCH", `/v1/media/${noAlt.id}`, { alt: { en: "A tent" } });
    expect(alt.status, JSON.stringify(alt.body)).toBe(200);
    expect((await call("POST", `/v1/promo-entries/${entry.id}/publish`, {})).status).toBe(200);
    // Published, its default image cannot become one without alt text.
    const blank = await uploaded(await img.png(800, 200));
    expect(
      (await call("PATCH", `/v1/promos/${bare.id}`, { imageId: { en: blank.id } })).body,
    ).toEqual({ error: { code: "promo_image_alt_missing", field: "imageId" } });
  });
});

describe("the promos feed", () => {
  it("serves a promo of the edition while its entry is public, with what drawing it needs", async () => {
    const promo = await made(`/v1/promos?event=${eventId}`, {
      name: "Served",
      imageId: { en: wide.id, fr: wideFr.id },
      link: { en: { kind: "url", url: "https://brewery.example" } },
    });
    const entry = await made("/v1/promo-entries", {
      editionId,
      promoId: promo.id,
      placements: [{ slot: "schedule" }],
      // Over long ago: clients apply the dates, the feed serves it.
      startsAt: "2020-07-01T10:00:00Z",
      endsAt: "2020-07-03T22:00:00Z",
    });
    // A draft entry, and an entry in another edition, are not served here.
    const hidden = await made(`/v1/promos?event=${eventId}`, {
      name: "Elsewhere",
      imageId: { en: wide.id },
    });
    await made("/v1/promo-entries", {
      editionId: otherEdition,
      promoId: hidden.id,
      placements: [{ slot: "block" }],
      status: "published",
    });
    const ids = (f: { upserts: Body[] }) => f.upserts.map((u) => u.id);
    expect(ids(await feed(editionId))).not.toContain(promo.id);
    expect(ids(await feed(editionId))).not.toContain(hidden.id);
    expect(ids(await feed(otherEdition))).toContain(hidden.id);

    expect((await call("POST", `/v1/promo-entries/${entry.id}/publish`, {})).status).toBe(200);
    const en = (await feed(editionId)).upserts.find((u) => u.id === promo.id)!;
    expect(en).toMatchObject({
      id: promo.id,
      image: { id: wide.id, width: 1200, height: 360, alt: "A pint on the lawn" },
      link: { kind: "url", url: "https://brewery.example" },
      placements: [{ slot: "schedule", weight: 1 }],
      startsAt: "2020-07-01T10:00:00Z",
      endsAt: "2020-07-03T22:00:00Z",
    });
    expect(en.image.url).toMatch(/^http/);
    expect(en).not.toHaveProperty("name");
    // French: its own image, and the default locale's link.
    const fr = (await feed(editionId, "fr")).upserts.find((u) => u.id === promo.id)!;
    expect(fr.image).toMatchObject({ id: wideFr.id, width: 1000, height: 250, alt: "Une pinte" });
    expect(fr.link).toEqual({ kind: "url", url: "https://brewery.example" });

    // New alt text reaches the item.
    await call("PATCH", `/v1/media/${wide.id}`, { alt: { en: "A pint at dusk" } });
    const renamed = (await feed(editionId)).upserts.find((u) => u.id === promo.id)!;
    expect(renamed.image.alt).toBe("A pint at dusk");

    expect((await call("POST", `/v1/promo-entries/${entry.id}/unpublish`, {})).status).toBe(200);
    const after = await feed(editionId);
    expect(ids(after)).not.toContain(promo.id);
    expect(after.tombstones.map((t) => t.id)).toContain(promo.id);
  });
});

describe("a promo's image", () => {
  const published = async (name: string, imageId: object) => {
    const promo = await made(`/v1/promos?event=${eventId}`, { name, imageId });
    await made("/v1/promo-entries", {
      editionId,
      promoId: promo.id,
      placements: [{ slot: "block" }],
      status: "published",
    });
    return promo;
  };

  it("is not deleted while a live promo needs it, and the feed goes on serving", async () => {
    const only = await uploaded(await img.png(1200, 360), "Only image");
    const source = await uploaded(await img.png(1200, 360), "Default image");
    const french = await uploaded(await img.png(1200, 360));
    const alone = await published("Alone", { en: only.id });
    const both = await published("Both", { en: source.id, fr: wideFr.id });
    const translated = await published("Translated image", { en: wide.id, fr: french.id });
    // The only image, and the default locale's image: refused, nothing changes.
    for (const m of [only, source]) {
      expect(await call("DELETE", `/v1/media/${m.id}`)).toEqual({
        status: 409,
        body: { error: { code: "promo_image_in_use" } },
      });
    }
    expect((await call("GET", `/v1/promos/${alone.id}`)).body.imageId).toEqual({ en: only.id });
    expect((await call("GET", `/v1/promos/${both.id}`)).body.imageId).toEqual({
      en: source.id,
      fr: wideFr.id,
    });
    // Another locale's image goes from that locale, which shows the default locale's again.
    expect((await call("DELETE", `/v1/media/${french.id}`)).status).toBe(204);
    expect((await call("GET", `/v1/promos/${translated.id}`)).body.imageId).toEqual({
      en: wide.id,
    });
    for (const locale of ["en", "fr"]) {
      const f = await feed(editionId, locale);
      const served = new Map(f.upserts.map((u) => [u.id, u]));
      expect([...served.keys()]).toEqual(
        expect.arrayContaining([alone.id, both.id, translated.id]),
      );
      expect(served.get(translated.id)!.image.id).toBe(wide.id);
    }
  });

  it("keeps its alt text in the default locale while a promo showing it is published", async () => {
    const m = await uploaded(await img.png(1200, 360), "A stage at night");
    const promo = await published("Described", { en: m.id });
    for (const alt of [null, { fr: "Une scène" }]) {
      expect(await call("PATCH", `/v1/media/${m.id}`, { alt })).toEqual({
        status: 422,
        body: { error: { code: "promo_image_alt_missing", field: "alt" } },
      });
    }
    // Other locales are free, and so is the text once no entry of the promo is published.
    const both = { en: "A stage at night", fr: "Une scène" };
    expect((await call("PATCH", `/v1/media/${m.id}`, { alt: both })).status).toBe(200);
    const entries = await call("GET", `/v1/promo-entries?edition=${editionId}&limit=100`);
    const entry = entries.body.items.find((e: Body) => e.promoId === promo.id);
    expect((await call("POST", `/v1/promo-entries/${entry.id}/unpublish`, {})).status).toBe(200);
    expect((await call("PATCH", `/v1/media/${m.id}`, { alt: null })).status).toBe(200);
  });

  it("stays with a deleted promo, which comes back only while it is live", async () => {
    const m = await uploaded(await img.png(1200, 360), "Gone with it");
    const promo = await made(`/v1/promos?event=${eventId}`, {
      name: "Deleted",
      imageId: { en: m.id },
    });
    expect((await call("DELETE", `/v1/promos/${promo.id}`)).status).toBe(204);
    expect((await call("DELETE", `/v1/media/${m.id}`)).status).toBe(204);
    expect(await call("POST", `/v1/promos/${promo.id}/restore`, {})).toEqual({
      status: 422,
      body: { error: { code: "reference_not_found", field: "imageId" } },
    });
    expect((await call("POST", `/v1/media/${m.id}/restore`, {})).status).toBe(200);
    expect((await call("POST", `/v1/promos/${promo.id}/restore`, {})).status).toBe(200);
  });
});

describe("deleting an item an edition shows", () => {
  it("needs content:publish while one of its entries is published: promos, partners, the lineup, places", async () => {
    const writer = {
      orgId,
      userId: null,
      role: "owner",
      source: "api" as const,
      scopes: ["content:read", "content:write"],
    };
    const cases: [string, string, string, Body, Body][] = [
      [
        "promos",
        "promo-entries",
        "promoId",
        { name: "Gone", imageId: { en: wide.id } },
        { placements: [] },
      ],
      ["partners", "partner-entries", "partnerId", { name: { en: "Radio" } }, {}],
      [
        "participants",
        "lineup-entries",
        "participantId",
        { kind: "person", name: { en: "Ines" } },
        {},
      ],
      ["places", "place-entries", "placeId", { kind: "venue", name: { en: "Tent" } }, {}],
    ];
    for (const [items, entries, field, body, extra] of cases) {
      const service = createResourceService(createDb(s.pool), resourceDef(items)!);
      const live = await made(`/v1/${items}?event=${eventId}`, body);
      const draft = await made(`/v1/${items}?event=${eventId}`, body);
      await made(`/v1/${entries}`, { ...extra, editionId, [field]: live.id, status: "published" });
      await made(`/v1/${entries}`, { ...extra, editionId, [field]: draft.id });
      await expect(service.delete(writer, live.id), items).rejects.toMatchObject({
        code: "forbidden",
        details: { permission: "content:publish" },
      });
      await service.delete(writer, draft.id);
      expect((await call("GET", `/v1/${items}/${draft.id}`)).status, items).toBe(404);
      expect((await call("DELETE", `/v1/${items}/${live.id}`)).status, items).toBe(204);
    }
  });
});
