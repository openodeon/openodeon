/**
 * Translation through /v1: the per-locale view and its states, bulk writes through the
 * write path, roles, list-valued fields, custom collection properties, activity types' role labels
 * and activities' data, media, the glossary, string
 * overrides, XLIFF and CSV round trips, a large import run as a job, and tenant isolation.
 */
import { resourceCatalog, stringOverridesFor, valueHash, type ImportStatus } from "@openodeon/core";
import { withOrg } from "@openodeon/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startWorker } from "../../src/jobs/index.ts";
import { json, sliceServer, type SliceServer } from "./helpers.ts";

type Unit = {
  id: string;
  entityType: string;
  entityId: string;
  field: string;
  index?: number;
  key?: string;
  state: "missing" | "outdated" | "current";
  listMismatch?: boolean;
  source: string;
  sourceHash: string;
  target: string | null;
  context: Record<string, unknown>;
  glossary: { term: string; rule: string; translation?: string }[];
};
type Result = { id: string; result: string; code?: string; sourceHash?: string };

let s: SliceServer;
let eventId: string;
let editionId: string;
const ids: Record<string, string> = {};
const cookies: Record<string, string> = {};

async function req(path: string, init: { method?: string; json?: unknown; cookie?: string } = {}) {
  return s.request(path, { ...init, cookie: init.cookie ?? s.cookie });
}
async function created(path: string, body: unknown) {
  const res = await req(path, { method: "POST", json: body });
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

async function units(query: string, cookie?: string) {
  const res = await req(`/v1/translations/units?event=${eventId}&${query}`, { cookie });
  expect(res.status, await res.clone().text()).toBe(200);
  return json<{ items: Unit[]; nextCursor: string | null }>(res);
}
async function allUnits(query: string) {
  const out: Unit[] = [];
  let cursor: string | null = null;
  do {
    const page = await units(`${query}&limit=500${cursor ? `&cursor=${cursor}` : ""}`);
    out.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return out;
}
const unitOf = async (id: string, locale = "fr") =>
  (await units(`locale=${locale}&entity=${id.split(":")[1]}`)).items.find((u) => u.id === id);

async function write(
  units: { id: string; target: string | null; sourceHash?: string }[],
  opts: { locale?: string; cookie?: string; event?: string } = {},
) {
  return req(`/v1/translations/units?event=${opts.event ?? eventId}`, {
    method: "POST",
    cookie: opts.cookie,
    json: { locale: opts.locale ?? "fr", units },
  });
}
async function written(units: Parameters<typeof write>[0], opts?: Parameters<typeof write>[1]) {
  const res = await write(units, opts);
  expect(res.status, await res.clone().text()).toBe(200);
  return (await json<{ results: Result[] }>(res)).results;
}

beforeAll(async () => {
  s = await sliceServer("translation-org");
  eventId = (
    await created("/v1/events", {
      name: { en: "Fest" },
      slug: "trn-fest",
      perpetual: false,
      locales: { defaultLocale: "en", enabledLocales: ["en", "fr", "de"] },
    })
  ).id;
  editionId = (
    await created(`/v1/editions?event=${eventId}`, {
      timeZone: "Europe/Paris",
      name: { en: "2027 edition" },
      startsOn: "2027-07-09",
      endsOn: "2027-07-11",
    })
  ).id;
  const file = await json<{ id: string; size: number }>(
    await s.request("/v1/files", {
      method: "POST",
      cookie: s.cookie,
      body: new TextEncoder().encode(
        '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>',
      ),
      headers: { "content-type": "image/svg+xml" },
    }),
  );
  const media = (alt: string) =>
    created("/v1/media", {
      fileId: file.id,
      contentType: "image/svg+xml",
      size: file.size,
      width: 1,
      height: 1,
      alt: { en: alt },
    });
  // The library belongs to the organization: one item this event uses, one another event uses,
  // one nothing uses.
  ids.media = (await media("The stage at night")).id;
  ids.otherMedia = (await media("Another event's poster")).id;
  ids.spareMedia = (await media("Used by nothing")).id;
  ids.otherEvent = (
    await created("/v1/events", {
      name: { en: "Fest" },
      slug: "other-fest",
      perpetual: false,
      locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
    })
  ).id;
  await created(`/v1/participants?event=${ids.otherEvent}`, {
    kind: "group",
    name: { en: "Elsewhere" },
    imageId: ids.otherMedia,
  });
  ids.participant = (
    await created(`/v1/participants?event=${eventId}`, {
      kind: "group",
      name: { en: "Night Owls" },
      imageId: ids.media,
      bio: { en: "# Night Owls\n\nThe *Night Owls* play **loud** music." },
      links: {
        en: [
          { kind: "website", url: "https://owls.test", label: "Website" },
          { kind: "music", url: "https://music.test/owls" },
        ],
      },
      details: { en: [{ label: "Origin", value: "Lyon" }] },
    })
  ).id;
  ids.activity = (
    await created(`/v1/activities?event=${eventId}`, {
      title: { en: "Opening night" },
      description: { en: "Doors at *eight*." },
    })
  ).id;
  ids.article = (
    await created(`/v1/articles?event=${eventId}`, {
      slug: { en: "welcome" },
      title: { en: "Welcome" },
    })
  ).id;
  ids.article2 = (
    await created(`/v1/articles?event=${eventId}`, {
      slug: { en: "news", fr: "bienvenue" },
      title: { en: "News", fr: "Nouvelles" },
    })
  ).id;
  ids.collection = (
    await created(`/v1/collections?event=${eventId}`, {
      key: "exhibitors",
      name: { en: "Exhibitors" },
      jsonSchema: {
        type: "object",
        properties: {
          name: { type: "string", "x-odeon-translatable": true, title: "Name", maxLength: 12 },
          booth: { type: "integer" },
        },
        required: ["name"],
        additionalProperties: false,
      },
    })
  ).id;
  ids.item = (
    await created("/v1/collection-items", {
      collectionId: ids.collection,
      data: { name: { en: "Bakery" }, booth: 4 },
    })
  ).id;
  ids.activityType = (
    await created(`/v1/activity-types?event=${eventId}`, {
      name: { en: "Film" },
      namePlural: { en: "Films" },
      sessionsName: { en: "Screenings" },
      jsonSchema: {
        type: "object",
        properties: {
          country: { type: "string", title: "Country", "x-odeon-translatable": true },
          year: { type: "integer", title: "Year" },
        },
      },
      roles: [
        { key: "director", label: { en: "Director" } },
        { key: "cast", label: { en: "Cast", fr: "Interprètes" } },
      ],
    })
  ).id;
  ids.film = (
    await created(`/v1/activities?event=${eventId}`, {
      title: { en: "The Long Night" },
      activityTypeId: ids.activityType,
      data: { country: { en: "Iceland" }, year: 2026 },
    })
  ).id;
  ids.session = (await created("/v1/sessions", { editionId, label: { en: "Doors open" } })).id;
  for (const role of ["editor", "translator", "viewer"]) {
    cookies[role] = await s.memberWithRole(`${role}@trn.test`, s.orgId, role);
  }
});
afterAll(() => s?.close());

const uid = (type: string, key: string, field: string, rest = "") =>
  `${type}:${ids[key]}:${field}${rest}`;

describe("the translation view", () => {
  it("lists missing units with their source, context and limits", async () => {
    const all = await allUnits("locale=fr");
    const byId = new Map(all.map((u) => [u.id, u]));
    expect(byId.get(uid("participant", "participant", "name"))).toMatchObject({
      state: "missing",
      source: "Night Owls",
      sourceHash: valueHash("Night Owls"),
      target: null,
      context: {
        entityLabel: "Night Owls",
        fieldLabelId: "field.common.name.label",
        kind: "text",
        maxBytes: 65_536,
        maxLength: null,
      },
    });
    expect(byId.get(uid("participant", "participant", "bio"))?.context.kind).toBe("markdown");
    // List-valued fields: one unit per translatable string, by index and key.
    expect(byId.get(uid("participant", "participant", "links", ":0:label"))).toMatchObject({
      index: 0,
      key: "label",
      source: "Website",
      context: { list: "links", link: { kind: "website", url: "https://owls.test" } },
    });
    expect(byId.has(uid("participant", "participant", "links", ":1:label"))).toBe(false);
    expect(byId.get(uid("participant", "participant", "details", ":0:value"))?.source).toBe("Lyon");
    // Custom collection properties, with the schema's title and length bound.
    expect(byId.get(uid("collection_item", "item", "name"))).toMatchObject({
      source: "Bakery",
      context: { fieldTitle: "Name", maxLength: 12, collection: "exhibitors" },
    });
    // An activity type's names and role labels, an activity's data by its type's schema, and a
    // session's label.
    expect(
      all.filter((u) => u.entityId === ids.activityType).map((u) => [u.id, u.source, u.state]),
    ).toEqual([
      [uid("activity_type", "activityType", "name"), "Film", "missing"],
      [uid("activity_type", "activityType", "namePlural"), "Films", "missing"],
      [uid("activity_type", "activityType", "sessionsName"), "Screenings", "missing"],
      [uid("activity_type", "activityType", "roles:director:label"), "Director", "missing"],
      [uid("activity_type", "activityType", "roles:cast:label"), "Cast", "current"],
    ]);
    expect(byId.get(uid("activity_type", "activityType", "roles:cast:label"))).toMatchObject({
      field: "roles:cast:label",
      target: "Interprètes",
      context: { entityLabel: "Film", fieldLabelId: "field.activityType.roles.label" },
    });
    expect(all.filter((u) => u.entityId === ids.film).map((u) => u.field)).toEqual([
      "title",
      "slug",
      "data:country",
    ]);
    expect(byId.get(uid("activity", "film", "data:country"))).toMatchObject({
      source: "Iceland",
      context: { entityLabel: "The Long Night", fieldTitle: "Country", fieldLabelId: null },
    });
    expect(byId.get(uid("session", "session", "label"))).toMatchObject({
      source: "Doors open",
      context: { fieldLabelId: "field.session.label.label" },
    });
    // Of the organization's media library, what this event uses is in its view.
    expect(byId.get(uid("media", "media", "alt"))?.source).toBe("The stage at night");
    expect(byId.has(uid("media", "otherMedia", "alt"))).toBe(false);
    expect(byId.has(uid("media", "spareMedia", "alt"))).toBe(false);
    // A value already there is current; one with no source has no unit.
    expect(byId.get(uid("article", "article2", "title"))?.state).toBe("current");
    expect(all.every((u) => u.source !== "")).toBe(true);
  });

  it("pages with a stable cursor and filters by state, entity type and entity", async () => {
    const all = await allUnits("locale=fr");
    const paged: Unit[] = [];
    let cursor: string | null = null;
    do {
      const page = await units(`locale=fr&limit=3${cursor ? `&cursor=${cursor}` : ""}`);
      expect(page.items.length).toBeLessThanOrEqual(3);
      paged.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor);
    expect(paged.map((u) => u.id)).toEqual(all.map((u) => u.id));
    const current = await units("locale=fr&state=current");
    expect(current.items.every((u) => u.state === "current")).toBe(true);
    const activities = await units("locale=fr&entityType=activity,media");
    expect(new Set(activities.items.map((u) => u.entityType))).toEqual(
      new Set(["activity", "media"]),
    );
    const one = await units(`locale=fr&entity=${ids.activity}`);
    expect(one.items.map((u) => u.field)).toEqual(["title", "slug", "description"]);
  });

  it("refuses the source locale, a locale that is not enabled and an unknown event", async () => {
    for (const [q, status, code] of [
      ["locale=en", 400, "source_locale"],
      ["locale=it", 400, "locale_not_enabled"],
      ["locale=fr&entityType=nope", 400, "invalid_entity_type"],
      ["locale=fr&cursor=garbage", 400, "invalid_cursor"],
    ] as const) {
      const res = await req(`/v1/translations/units?event=${eventId}&${q}`);
      expect(res.status, q).toBe(status);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe(code);
    }
    const res = await req(`/v1/translations/units?event=${crypto.randomUUID()}&locale=fr`);
    expect(res.status).toBe(404);
  });
});

describe("writing translations", () => {
  it("writes, then tracks the source: outdated after a source edit, current after", async () => {
    const id = uid("activity", "activity", "title");
    const hash = valueHash("Opening night");
    expect(
      await written([{ id, target: "Soirée d'ouverture", sourceHash: hash }], {
        cookie: cookies.translator,
      }),
    ).toEqual([{ id, result: "written" }]);
    expect(await unitOf(id)).toMatchObject({ state: "current", target: "Soirée d'ouverture" });
    const row = await ownerQuery<{ origin: string; source_hash: string }>(
      `SELECT origin, source_hash FROM translation_state WHERE entity_id = $1 AND field = 'title'
        AND locale = 'fr'`,
      [ids.activity],
    );
    expect(row).toEqual([{ origin: "api", source_hash: hash }]);

    // Editing the source flags the translation.
    const patched = await req(`/v1/activities/${ids.activity}`, {
      method: "PATCH",
      json: { title: { en: "Opening night!", fr: "Soirée d'ouverture" } },
    });
    expect(patched.status).toBe(200);
    expect((await unitOf(id))?.state).toBe("outdated");
    // A write against the old source is reported, not applied.
    expect(await written([{ id, target: "Ouverture", sourceHash: hash }])).toEqual([
      { id, result: "outdated", sourceHash: valueHash("Opening night!") },
    ]);
    // The same text again, checked against the new source: confirmed, current.
    expect(await written([{ id, target: "Soirée d'ouverture" }])).toEqual([
      { id, result: "confirmed" },
    ]);
    expect((await unitOf(id))?.state).toBe("current");
    // Editing the translation alone keeps it current; writing it again changes nothing.
    expect(await written([{ id, target: "Soirée d’ouverture" }])).toEqual([
      { id, result: "written" },
    ]);
    expect((await unitOf(id))?.state).toBe("current");
    expect(await written([{ id, target: "Soirée d’ouverture" }])).toEqual([
      { id, result: "unchanged" },
    ]);
    const audit = await ownerQuery<{ action: string; source: string }>(
      `SELECT action, source FROM audit_log WHERE entity_id = $1 ORDER BY created_at`,
      [ids.activity],
    );
    expect(audit.map((a) => a.action)).toContain("translation.confirm");
    expect(audit.filter((a) => a.action === "activity.update").length).toBeGreaterThanOrEqual(3);
  });

  it("checks every unit and reports per unit", async () => {
    const bad = [
      { id: "nope", target: "x" },
      { id: `activity:${crypto.randomUUID()}:title`, target: "x" },
      { id: uid("activity", "activity", "nope"), target: "x" },
      { id: uid("article", "article", "slug"), target: "Mauvais Slug" },
      { id: uid("collection_item", "item", "name"), target: "Boulangerie artisanale" },
      { id: uid("participant", "participant", "bio"), target: "" },
      { id: uid("participant", "participant", "name"), target: "Les Hiboux" },
      { id: uid("participant", "participant", "name"), target: "Doublon" },
    ];
    expect(await written(bad, { cookie: cookies.translator })).toEqual([
      { id: "nope", result: "failed", code: "invalid_unit_id" },
      { id: bad[1]!.id, result: "failed", code: "unit_not_found" },
      { id: bad[2]!.id, result: "failed", code: "unit_not_found" },
      { id: bad[3]!.id, result: "failed", code: "invalid_slug" },
      { id: bad[4]!.id, result: "failed", code: "too_long" },
      { id: bad[5]!.id, result: "failed", code: "empty" },
      { id: bad[6]!.id, result: "written" },
      { id: bad[6]!.id, result: "failed", code: "duplicate_unit" },
    ]);
  });

  it("fails one entity's units on a conflict and writes the others", async () => {
    const res = await written([
      { id: uid("article", "article", "slug"), target: "bienvenue" },
      { id: uid("article", "article", "title"), target: "Bienvenue" },
      { id: uid("activity", "activity", "description"), target: "Portes à *huit* heures." },
    ]);
    expect(res.map((r) => [r.result, r.code])).toEqual([
      ["failed", "slug_taken"],
      ["failed", "slug_taken"],
      ["written", undefined],
    ]);
    expect((await unitOf(uid("article", "article", "title")))?.state).toBe("missing");
  });

  it("writes list fields whole when the target list does not fit", async () => {
    const label = uid("participant", "participant", "links", ":0:label");
    expect(await written([{ id: label, target: "Site web" }])).toEqual([
      { id: label, result: "written" },
    ]);
    const detail = (k: string) => uid("participant", "participant", "details", `:0:${k}`);
    expect(await written([{ id: detail("label"), target: "Origine" }])).toEqual([
      { id: detail("label"), result: "failed", code: "list_incomplete" },
    ]);
    expect(
      await written([
        { id: detail("label"), target: "Origine" },
        { id: detail("value"), target: "Lyon" },
      ]),
    ).toEqual([
      { id: detail("label"), result: "written" },
      { id: detail("value"), result: "written" },
    ]);
    // Now the list fits: one string at a time.
    expect(await written([{ id: detail("value"), target: "Lyon (France)" }])).toEqual([
      { id: detail("value"), result: "written" },
    ]);
    const p = await json<{ links: Record<string, unknown>; details: Record<string, unknown> }>(
      await req(`/v1/participants/${ids.participant}`),
    );
    expect(p.links.fr).toEqual([
      { kind: "website", url: "https://owls.test", label: "Site web" },
      { kind: "music", url: "https://music.test/owls" },
    ]);
    expect(p.details.fr).toEqual([{ label: "Origine", value: "Lyon (France)" }]);

    // The source list grows: the French list no longer fits and is reported.
    await req(`/v1/participants/${ids.participant}`, {
      method: "PATCH",
      json: {
        details: {
          en: [
            { label: "Origin", value: "Lyon" },
            { label: "Since", value: "2019" },
          ],
          fr: [{ label: "Origine", value: "Lyon (France)" }],
        },
      },
    });
    const after = (await units(`locale=fr&entity=${ids.participant}`)).items.filter(
      (u) => u.field === "details",
    );
    expect(after.map((u) => [u.state, u.listMismatch])).toEqual(Array(4).fill(["outdated", true]));
  });

  it("translates custom collection properties and media, as a translator", async () => {
    const name = uid("collection_item", "item", "name");
    const alt = uid("media", "media", "alt");
    expect(
      await written(
        [
          { id: name, target: "Boulangerie" },
          { id: alt, target: "La scène la nuit" },
        ],
        { cookie: cookies.translator },
      ),
    ).toEqual([
      { id: name, result: "written" },
      { id: alt, result: "written" },
    ]);
    const item = await json<{ data: { name: Record<string, string>; booth: number } }>(
      await req(`/v1/collection-items/${ids.item}`),
    );
    expect(item.data).toEqual({ name: { en: "Bakery", fr: "Boulangerie" }, booth: 4 });
    expect((await unitOf(alt))?.state).toBe("current");
    // Media values are originals: a newer source value makes the translation outdated.
    await req(`/v1/media/${ids.media}`, {
      method: "PATCH",
      json: { alt: { en: "The main stage at night", fr: "La scène la nuit" } },
    });
    expect((await unitOf(alt))?.state).toBe("outdated");
    expect(await written([{ id: alt, target: "La scène la nuit" }])).toEqual([
      { id: alt, result: "confirmed" },
    ]);
    expect((await unitOf(alt))?.state).toBe("current");
  });

  it("translates role labels, activity data and session labels, as a translator", async () => {
    const director = uid("activity_type", "activityType", "roles:director:label");
    const country = uid("activity", "film", "data:country");
    const label = uid("session", "session", "label");
    expect(
      await written(
        [
          { id: director, target: "Réalisation" },
          { id: country, target: "Islande", sourceHash: valueHash("Iceland") },
          { id: label, target: "Ouverture des portes" },
        ],
        { cookie: cookies.translator },
      ),
    ).toEqual([
      { id: director, result: "written" },
      { id: country, result: "written" },
      { id: label, result: "written" },
    ]);
    const type = await json<{ roles: { key: string; label: Record<string, string> }[] }>(
      await req(`/v1/activity-types/${ids.activityType}`),
    );
    expect(type.roles).toEqual([
      { key: "director", label: { en: "Director", fr: "Réalisation" } },
      { key: "cast", label: { en: "Cast", fr: "Interprètes" } },
    ]);
    const film = await json<{ data: Record<string, unknown> }>(
      await req(`/v1/activities/${ids.film}`),
    );
    expect(film.data).toEqual({ country: { en: "Iceland", fr: "Islande" }, year: 2026 });
    expect((await unitOf(director))?.state).toBe("current");
    expect(
      await ownerQuery<{ field: string }>(
        `SELECT field FROM translation_state WHERE entity_id = $1 AND locale = 'fr' ORDER BY field`,
        [ids.film],
      ),
    ).toEqual([{ field: "data:country" }]);

    // A new source text makes the translation outdated; a translator writes no source text, and
    // may write the other locales through the resource's own update too.
    await req(`/v1/activities/${ids.film}`, {
      method: "PATCH",
      json: { data: { country: { en: "Iceland (Reykjavík)", fr: "Islande" }, year: 2026 } },
    });
    expect((await unitOf(country))?.state).toBe("outdated");
    const patch = (path: string, body: unknown) =>
      req(path, { method: "PATCH", cookie: cookies.translator, json: body });
    expect(
      (
        await patch(`/v1/activities/${ids.film}`, {
          data: { country: { en: "Iceland (Reykjavík)", fr: "Islande" }, year: 2027 },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await patch(`/v1/activities/${ids.film}`, {
          data: { country: { en: "Iceland (Reykjavík)", fr: "Islande (Reykjavik)" }, year: 2026 },
        })
      ).status,
    ).toBe(200);
    expect((await unitOf(country))?.state).toBe("current");
    const roles = (fr: string, en = "Director") => [
      { key: "director", label: { en, fr } },
      { key: "cast", label: { en: "Cast", fr: "Interprètes" } },
    ];
    expect(
      (await patch(`/v1/activity-types/${ids.activityType}`, { roles: roles("Mise en scène") }))
        .status,
    ).toBe(200);
    expect(
      (
        await patch(`/v1/activity-types/${ids.activityType}`, {
          roles: roles("Mise en scène", "Directed by"),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await patch(`/v1/activity-types/${ids.activityType}`, {
          roles: roles("Mise en scène").slice(0, 1),
        })
      ).status,
    ).toBe(403);

    // A unit of a role or a property that is not there.
    for (const id of [
      uid("activity_type", "activityType", "roles:writer:label"),
      uid("activity", "film", "data:year"),
    ]) {
      expect(await written([{ id, target: "x" }])).toEqual([
        { id, result: "failed", code: "unit_not_found" },
      ]);
    }
    for (const id of [
      uid("activity", "film", "data:not-a-name"),
      uid("activity_type", "activityType", "roles:director:name"),
    ]) {
      expect(await written([{ id, target: "x" }])).toEqual([
        { id, result: "failed", code: "invalid_unit_id" },
      ]);
    }
  });

  it("is for roles with translations:write, in locales other than the source", async () => {
    const id = uid("activity", "activity", "title");
    const viewer = await write([{ id, target: "x" }], { cookie: cookies.viewer });
    expect(viewer.status).toBe(403);
    expect(await viewer.json()).toEqual({
      error: { code: "forbidden", permission: "translations:write" },
    });
    expect((await write([{ id, target: "x" }], { locale: "en" })).status).toBe(400);
    const other = await write([{ id, target: "x" }], { locale: "it" });
    expect(((await other.json()) as { error: { code: string } }).error.code).toBe(
      "locale_not_enabled",
    );
    expect((await units("locale=fr", cookies.viewer)).items.length).toBeGreaterThan(0);
    // A viewer reads and exports, but does not import.
    const exported = await req(`/v1/translations/export?event=${eventId}&locale=fr`, {
      cookie: cookies.viewer,
    });
    expect(exported.status).toBe(200);
    const imported = await s.request(
      `/v1/translations/import?event=${eventId}&locale=fr&format=xliff`,
      {
        method: "POST",
        cookie: cookies.viewer,
        body: await exported.text(),
        headers: { "content-type": "application/xliff+xml" },
      },
    );
    expect(imported.status).toBe(403);
    // A translator writes no source text, through this API or the content API.
    const source = await req(`/v1/activities/${ids.activity}`, {
      method: "PATCH",
      cookie: cookies.translator,
      json: { title: { en: "Changed" } },
    });
    expect(source.status).toBe(403);
  });

  it("counts units per locale and entity type", async () => {
    const res = await req(`/v1/translations/progress?event=${eventId}`);
    const p = await json<{
      sourceLocale: string;
      locales: {
        locale: string;
        counts: Record<string, number>;
        entityTypes: Record<string, Record<string, number>>;
      }[];
    }>(res);
    expect(p.sourceLocale).toBe("en");
    expect(p.locales.map((l) => l.locale)).toEqual(["fr", "de"]);
    const fr = p.locales[0]!;
    expect(fr.counts.total).toBe(fr.counts.missing! + fr.counts.outdated! + fr.counts.current!);
    expect(fr.counts.total).toBe((await allUnits("locale=fr")).length);
    const de = p.locales[1]!;
    expect(de.counts.missing).toBe(de.counts.total);
    expect(de.entityTypes.media).toMatchObject({ total: 1, missing: 1 });
  });

  it("takes the source text as a translation: a name that is the same is not missing", async () => {
    const name = `edition:${editionId}:name`;
    const missing = async () => {
      const p = await json<{ locales: { counts: Record<string, number> }[] }>(
        await req(`/v1/translations/progress?event=${eventId}&locale=de`),
      );
      return p.locales[0]!.counts.missing!;
    };
    const before = await missing();
    expect((await unitOf(name, "de"))?.state).toBe("missing");
    expect(
      await written([{ id: name, target: "2027 edition", sourceHash: valueHash("2027 edition") }], {
        locale: "de",
        cookie: cookies.translator,
      }),
    ).toEqual([{ id: name, result: "written" }]);
    expect(await unitOf(name, "de")).toMatchObject({ state: "current", target: "2027 edition" });
    expect(await missing()).toBe(before - 1);
    expect((await units("locale=de&state=missing")).items.map((u) => u.id)).not.toContain(name);
    // Taken back: the tests below start from a German with nothing translated.
    expect(await written([{ id: name, target: null }], { locale: "de" })).toEqual([
      { id: name, result: "written" },
    ]);
    expect(await missing()).toBe(before);
  });

  it("counts, lists, exports and writes only the media the event uses", async () => {
    const mine = uid("media", "media", "alt");
    const theirs = uid("media", "otherMedia", "alt");
    const spare = uid("media", "spareMedia", "alt");
    const mediaUnits = async (event: string, query = "") => {
      const res = await req(
        `/v1/translations/units?event=${event}&locale=fr&entityType=media${query}`,
      );
      return (await json<{ items: Unit[] }>(res)).items.map((u) => u.id);
    };
    const mediaCounts = async (event: string) => {
      const p = await json<{
        locales: { locale: string; entityTypes: Record<string, Record<string, number>> }[];
      }>(await req(`/v1/translations/progress?event=${event}&locale=fr`));
      return p.locales[0]!.entityTypes.media;
    };
    const exported = async (event: string, format: string) =>
      (await req(`/v1/translations/export?event=${event}&locale=fr&format=${format}`)).text();

    // Each event sees the media its own items refer to, whatever the library holds.
    expect(await mediaUnits(eventId)).toEqual([mine]);
    expect(await mediaUnits(ids.otherEvent!)).toEqual([theirs]);
    expect((await mediaCounts(eventId))!.total).toBe(1);
    expect(await mediaCounts(ids.otherEvent!)).toEqual({
      total: 1,
      missing: 1,
      outdated: 0,
      current: 0,
    });
    // The filters and the files agree with the counts.
    expect(await mediaUnits(ids.otherEvent!, "&state=missing")).toEqual([theirs]);
    expect(await mediaUnits(eventId, `&entity=${ids.otherMedia}`)).toEqual([]);
    for (const format of ["xliff", "csv"]) {
      const file = await exported(eventId, format);
      expect(file, format).toContain(mine);
      expect(file, format).not.toContain(theirs);
      expect(file, format).not.toContain(spare);
      expect(await exported(ids.otherEvent!, format), format).toContain(theirs);
    }
    // Another event's media is not a unit of this one.
    expect(
      await written([
        { id: theirs, target: "L'affiche" },
        { id: spare, target: "Rien" },
      ]),
    ).toEqual([
      { id: theirs, result: "failed", code: "unit_not_found" },
      { id: spare, result: "failed", code: "unit_not_found" },
    ]);
    expect(await written([{ id: theirs, target: "L'affiche" }], { event: ids.otherEvent })).toEqual(
      [{ id: theirs, result: "written" }],
    );

    // Use follows the content: a markdown reference brings an item in, deleting the row takes it
    // out, and an item two events use is in both views.
    const article = await created(`/v1/articles?event=${eventId}`, {
      slug: { en: "poster" },
      title: { en: "Poster" },
      body: { en: `![Poster](media:${ids.otherMedia}) and media:${ids.spareMedia}` },
    });
    expect(await mediaUnits(eventId)).toEqual([mine, theirs, spare].sort());
    expect(await mediaUnits(ids.otherEvent!)).toEqual([theirs]);
    expect(await mediaCounts(eventId)).toMatchObject({ total: 3, missing: 1 });
    await req(`/v1/articles/${article.id}`, { method: "DELETE" });
    expect(await mediaUnits(eventId)).toEqual([mine]);
    expect((await mediaCounts(eventId))!.total).toBe(1);
  });
});

describe("glossary", () => {
  it("is managed with translations:write and read by every member", async () => {
    const term = await json<{ id: string; term: string }>(
      await req("/v1/glossary", {
        method: "POST",
        cookie: cookies.translator,
        json: { term: "Night Owls", keepLocales: ["fr"], translations: { de: "Nachteulen" } },
      }),
    );
    expect(term.term).toBe("Night Owls");
    const dup = await req("/v1/glossary", { method: "POST", json: { term: "Night Owls" } });
    expect(dup.status).toBe(409);
    const both = await req("/v1/glossary", {
      method: "POST",
      json: { term: "Owls", keepLocales: ["fr"], translations: { fr: "Hiboux" } },
    });
    expect(((await both.json()) as { error: { code: string } }).error.code).toBe("locale_in_both");
    const viewer = await req("/v1/glossary", {
      method: "POST",
      cookie: cookies.viewer,
      json: { term: "Stage" },
    });
    expect(viewer.status).toBe(403);
    const updated = await req(`/v1/glossary/${term.id}`, {
      method: "PATCH",
      json: { note: "Band name" },
    });
    expect(await updated.json()).toMatchObject({ note: "Band name", keepLocales: ["fr"] });
    const list = await json<{ items: { term: string }[] }>(
      await req("/v1/glossary", { cookie: cookies.viewer }),
    );
    expect(list.items.map((t) => t.term)).toEqual(["Night Owls"]);
    const match = await json<{ items: unknown[] }>(
      await req("/v1/glossary/match", {
        method: "POST",
        json: { text: "Tonight: the night owls!", locale: "de" },
      }),
    );
    expect(match.items).toEqual([
      {
        id: term.id,
        term: "Night Owls",
        rule: "translate",
        translation: "Nachteulen",
        note: "Band name",
      },
    ]);
    // Units list the terms found in their source.
    const bio = await unitOf(uid("participant", "participant", "bio"));
    expect(bio?.glossary).toEqual([
      { id: term.id, term: "Night Owls", rule: "keep", note: "Band name" },
    ]);
    const tmp = await json<{ id: string }>(
      await req("/v1/glossary", { method: "POST", json: { term: "Temp" } }),
    );
    expect((await req(`/v1/glossary/${tmp.id}`, { method: "DELETE" })).status).toBe(204);
    expect((await req(`/v1/glossary/${tmp.id}`)).status).toBe(404);
  });
});

describe("string overrides", () => {
  const path = (locale: string, id: string, catalog = "site") =>
    `/v1/string-overrides/${catalog}/${locale}/${id}?event=${eventId}`;

  it("are checked against the catalog and its placeholders", async () => {
    const ok = await req(path("fr", "site.language.banner.text"), {
      method: "PUT",
      cookie: cookies.translator,
      json: { value: "Cette page se lit en {language}." },
    });
    expect(ok.status, await ok.clone().text()).toBe(200);
    for (const [p, value, status, code] of [
      [path("fr", "site.nope"), "x", 404, "unknown_message"],
      [path("fr", "site.language.banner.text"), "Cette page ({language", 400, "invalid_message"],
      [path("fr", "site.language.banner.text"), "Cette page", 400, "placeholder_mismatch"],
      [path("it", "site.error.notFound.title"), "Programma", 400, "locale_not_enabled"],
      [path("fr", "site.error.notFound.title", "admin"), "x", 400, "invalid_body"],
    ] as const) {
      const res = await req(p, { method: "PUT", json: { value } });
      expect(res.status, p).toBe(status);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe(code);
    }
    // The source locale is content: a translator cannot override it, an editor can.
    expect(
      (
        await req(path("en", "site.error.notFound.title"), {
          method: "PUT",
          cookie: cookies.translator,
          json: { value: "Line-up" },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await req(path("en", "site.error.notFound.title"), {
          method: "PUT",
          cookie: cookies.editor,
          json: { value: "Line-up" },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await req(path("de", "site.error.notFound.title"), {
          method: "PUT",
          cookie: cookies.viewer,
          json: { value: "Programm" },
        })
      ).status,
    ).toBe(403);
    const list = await json<{ items: { locale: string; messageId: string; value: string }[] }>(
      await req(`/v1/string-overrides?event=${eventId}&catalog=site`),
    );
    expect(list.items.map((o) => [o.locale, o.messageId, o.value])).toEqual([
      ["en", "site.error.notFound.title", "Line-up"],
      ["fr", "site.language.banner.text", "Cette page se lit en {language}."],
    ]);
    // What the snapshot will read: the locale's overrides, with its less specific tags under them.
    const fr = await withOrg(s.db, s.orgId, (tx) =>
      stringOverridesFor(tx, { eventId, catalog: "site", locale: "fr-CA" }),
    );
    expect(fr).toEqual({ "site.language.banner.text": "Cette page se lit en {language}." });
    const messages = await json<{
      items: { id: string; source: string; override: string | null }[];
    }>(await req(`/v1/string-overrides/messages?catalog=site&locale=fr&event=${eventId}`));
    expect(messages.items.find((m) => m.id === "site.language.banner.text")).toMatchObject({
      source: "This page is available in {language}.",
      override: "Cette page se lit en {language}.",
    });
    expect((await req(path("fr", "site.language.banner.text"), { method: "DELETE" })).status).toBe(
      204,
    );
    expect((await req(path("fr", "site.language.banner.text"))).status).toBe(404);
  });
});

describe("XLIFF and CSV", () => {
  async function exportFile(query: string) {
    const res = await req(`/v1/translations/export?event=${eventId}&${query}`);
    expect(res.status, await res.clone().text()).toBe(200);
    return res.text();
  }
  async function importFile(body: string, query: string, type = "application/xliff+xml") {
    return s.request(`/v1/translations/import?event=${eventId}&${query}`, {
      method: "POST",
      cookie: s.cookie,
      body,
      headers: { "content-type": type },
    });
  }
  const stateRows = () =>
    ownerQuery<{ n: string; latest: string }>(
      "SELECT count(*) AS n, max(updated_at)::text AS latest FROM translation_state",
    );

  it("round-trips XLIFF: unchanged writes nothing, translations fill units", async () => {
    const xliff = await exportFile("locale=de&format=xliff");
    expect(xliff).toContain('srcLang="en" trgLang="de"');
    const before = await stateRows();
    const res = await importFile(xliff, "locale=de&format=xliff");
    expect(res.status, await res.clone().text()).toBe(200);
    const unchanged = await json<{ mode: string; report: { counts: Record<string, number> } }>(res);
    expect(unchanged.mode).toBe("sync");
    expect(Object.keys(unchanged.report.counts)).toEqual(["skipped"]);
    expect(await stateRows()).toEqual(before);

    // Fill the activity title's target.
    const titleId = uid("activity", "activity", "title");
    const filled = xliff.replace(
      new RegExp(`(<unit id="${titleId}"[\\s\\S]*?<source xml:space="preserve">[^<]*</source>)`),
      `$1<target xml:space="preserve">Eröffnungsabend &amp; mehr</target>`,
    );
    expect(filled).not.toBe(xliff);
    const r2 = await json<{ report: { counts: Record<string, number> } }>(
      await importFile(filled, "locale=de&format=xliff"),
    );
    expect(r2.report.counts.written).toBe(1);
    expect(await unitOf(titleId, "de")).toMatchObject({
      state: "current",
      target: "Eröffnungsabend & mehr",
    });
    // The same file again: unchanged.
    const r3 = await json<{ report: { counts: Record<string, number> } }>(
      await importFile(filled, "locale=de&format=xliff"),
    );
    expect(r3.report.counts.unchanged).toBe(1);
    expect(r3.report.counts.written).toBeUndefined();
  });

  it("reports an outdated source, tampered ids and wrong locales", async () => {
    const xliff = await exportFile("locale=de&format=xliff&scope=todo");
    const bioId = uid("participant", "participant", "bio");
    const withTarget = xliff.replace(
      new RegExp(`(<unit id="${bioId}"[\\s\\S]*?</source>)`),
      `$1<target>Die Nachteulen</target>`,
    );
    await req(`/v1/participants/${ids.participant}`, {
      method: "PATCH",
      json: { bio: { en: "New bio" } },
    });
    const tampered = withTarget.replace(
      `<unit id="${uid("activity", "activity", "description")}"`,
      `<unit id="activity:${crypto.randomUUID()}:description"`,
    );
    const r = await json<{ report: { units: Result[] } }>(
      await importFile(
        tampered
          .replace(/(<unit id="media:[^"]+)"/, '$1:x"')
          .replace(
            /(<source xml:space="preserve">The main stage at night<\/source>)/,
            "$1<target>Die Hauptbühne</target>",
          ),
        "locale=de&format=xliff",
      ),
    );
    const byCode = Object.fromEntries(r.report.units.map((u) => [u.id, u.result + (u.code ?? "")]));
    expect(byCode[bioId]).toBe("outdated");
    expect(Object.values(byCode)).toContain("failedunit_not_found");
    expect(Object.values(byCode)).toContain("failedinvalid_unit_id");
    expect((await unitOf(bioId, "de"))?.state).toBe("missing");

    const wrongTarget = await importFile(xliff, "locale=fr&format=xliff");
    expect(wrongTarget.status).toBe(400);
    expect(((await wrongTarget.json()) as { error: { code: string } }).error.code).toBe(
      "locale_mismatch",
    );
    const wrongSource = await importFile(
      xliff.replace('srcLang="en"', 'srcLang="fr"'),
      "locale=de&format=xliff",
    );
    expect(((await wrongSource.json()) as { error: { code: string } }).error.code).toBe(
      "source_locale_mismatch",
    );
  });

  it("refuses XML with a DTD (external entities, entity bombs)", async () => {
    const xxe = `<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><xliff xmlns="urn:oasis:names:tc:xliff:document:2.0" version="2.0" srcLang="en" trgLang="de"><file id="f"><unit id="u"><segment><source>a</source><target>&e;</target></segment></unit></file></xliff>`;
    const res = await importFile(xxe, "locale=de&format=xliff");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: { code: "invalid_xliff", reason: "doctype_refused" },
    });
  });

  it("round-trips CSV, with a BOM for spreadsheets, and checks each row's locale", async () => {
    const raw = await req(`/v1/translations/export?event=${eventId}&locale=de&format=csv&bom=true`);
    expect(raw.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    const bytes = new Uint8Array(await raw.arrayBuffer());
    expect(Array.from(bytes.subarray(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    const csv = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
    expect(csv.startsWith("\uFEFFid,source_locale,target_locale,state")).toBe(true);
    const before = await stateRows();
    const r = await json<{ report: { counts: Record<string, number> } }>(
      await importFile(csv, "locale=de&format=csv", "text/csv"),
    );
    expect(r.report.counts.written).toBeUndefined();
    expect(await stateRows()).toEqual(before);
    const lines = csv.split("\r\n");
    const tagLine = lines.findIndex((l) => l.startsWith(uid("collection_item", "item", "name")));
    const cells = lines[tagLine]!.split(",");
    cells[cells.length - 1] = "Bäckerei";
    lines[tagLine] = cells.join(",");
    const wrong = lines.findIndex((l, i) => i > 0 && i !== tagLine && l.includes(",de,"));
    lines[wrong] = lines[wrong]!.replace(",de,", ",fr,");
    const r2 = await json<{ report: { counts: Record<string, number>; units: Result[] } }>(
      await importFile(lines.join("\r\n"), "locale=de&format=csv", "text/csv"),
    );
    expect(r2.report.counts.written).toBe(1);
    expect(r2.report.units.map((u) => u.code)).toContain("locale_mismatch");
    expect((await unitOf(uid("collection_item", "item", "name"), "de"))?.target).toBe("Bäckerei");
  });

  it("runs a large import as a resumable job with a report", async () => {
    const bulk = await req(`/v1/participants/bulk?event=${eventId}`, {
      method: "POST",
      json: {
        items: Array.from({ length: 300 }, (_, i) => ({
          kind: "person",
          name: { en: `Artist ${i}` },
          bio: { en: `Bio ${i}` },
        })),
      },
    });
    expect(bulk.status).toBe(200);
    const csv = await exportFile("locale=de&format=csv&scope=todo");
    const rows = csv.split("\r\n").filter(Boolean);
    expect(rows.length).toBeGreaterThan(601);
    const filled = rows
      .map((l, i) =>
        /^participant:[^,]+:name,/.test(l) && /,Artist \d+,$/.test(l) ? `${l}Künstler ${i}` : l,
      )
      .join("\r\n");
    const res = await importFile(filled, "locale=de&format=csv", "text/csv");
    expect(res.status, await res.clone().text()).toBe(202);
    const started = await json<{ mode: string; import: ImportStatus }>(res);
    expect(started.mode).toBe("job");
    const worker = await startWorker({
      connectionString: s.appUrl,
      pool: s.pool,
      jobs: s.jobs,
      log: s.log,
      concurrency: 1,
      pollInterval: 100,
    });
    let status: ImportStatus;
    try {
      const until = Date.now() + 30_000;
      for (;;) {
        status = await json<ImportStatus>(
          await req(`/v1/translations/imports/${started.import.id}`),
        );
        if (status.status === "succeeded" || status.status === "failed") break;
        if (Date.now() > until) throw new Error("import job timed out");
        await new Promise((r) => setTimeout(r, 100));
      }
    } finally {
      await worker.stop();
    }
    expect(status.status).toBe("succeeded");
    expect(status.progress.done).toBe(status.progress.total);
    expect(status.report.counts.written).toBe(300);
    expect(status.report.counts.skipped).toBe(status.report.total - 300);
    const [stored] = await ownerQuery<{ units: unknown[]; finished: boolean }>(
      "SELECT units, finished_at IS NOT NULL AS finished FROM translation_imports WHERE id = $1",
      [started.import.id],
    );
    expect(stored).toEqual({ units: [], finished: true });
    const origins = await ownerQuery<{ origin: string; n: string }>(
      `SELECT origin, count(*) AS n FROM translation_state WHERE locale = 'de'
        AND entity_type = 'participant' AND field = 'name' GROUP BY origin`,
    );
    expect(origins).toEqual([{ origin: "import", n: "300" }]);
  });
});

describe("tenant isolation", () => {
  it("another organization sees none of it and writes nothing", async () => {
    const other = await s.signIn("other@trn.test");
    await s.createOrg(other, "trn-other");
    const res = await req(`/v1/translations/units?event=${eventId}&locale=fr`, { cookie: other });
    expect(res.status).toBe(404);
    const theirEvent = await json<{ id: string }>(
      await req("/v1/events", {
        method: "POST",
        cookie: other,
        json: {
          name: { en: "Fest" },
          slug: "trn-other-fest",
          perpetual: false,
          locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
        },
      }),
    );
    const id = uid("activity", "activity", "title");
    expect(
      await written([{ id, target: "Piraté" }], { cookie: other, event: theirEvent.id }),
    ).toEqual([{ id, result: "failed", code: "unit_not_found" }]);
    const theirs = await json<{ items: Unit[] }>(
      await req(`/v1/translations/units?event=${theirEvent.id}&locale=fr`, { cookie: other }),
    );
    // Their event's own name, and nothing of ours.
    expect(theirs.items.map((u) => u.id)).toEqual([`event:${theirEvent.id}:name`]);
    const glossary = await json<{ items: unknown[] }>(await req("/v1/glossary", { cookie: other }));
    expect(glossary.items).toEqual([]);
    expect((await req(`/v1/string-overrides?event=${eventId}`, { cookie: other })).status).toBe(
      404,
    );
  });
});

describe("catalog", () => {
  it("asks to confirm a glossary delete and declares what an update of units needs", () => {
    const ops = resourceCatalog().translations;
    expect(ops.find((o) => o.name === "glossary.delete")?.confirm).toBe(true);
    expect(ops.find((o) => o.name === "translations.updateUnits")).toMatchObject({
      permission: "translations:write",
    });
  });
});
