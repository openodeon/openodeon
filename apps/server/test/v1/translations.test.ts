/**
 * Translation through /v1: bulk writes through the write path with the source tracked, the XLIFF
 * round trip and its refusal of a DTD, and tenant isolation.
 */
import { valueHash } from "@openodeon/core";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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

  it("refuses XML with a DTD (external entities, entity bombs)", async () => {
    const xxe = `<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><xliff xmlns="urn:oasis:names:tc:xliff:document:2.0" version="2.0" srcLang="en" trgLang="de"><file id="f"><unit id="u"><segment><source>a</source><target>&e;</target></segment></unit></file></xliff>`;
    const res = await importFile(xxe, "locale=de&format=xliff");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: { code: "invalid_xliff", reason: "doctype_refused" },
    });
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
