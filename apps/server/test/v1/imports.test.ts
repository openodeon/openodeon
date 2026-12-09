/**
 * CSV and ICS imports through the API: upload and inspect, mapping to each target,
 * locales, relations, preview, the apply job (resumable, idempotent), re-imports, roles and tenant
 * isolation.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runBatches } from "../../src/jobs/batch.ts";
import { startWorker, type WorkerHandle } from "../../src/jobs/index.ts";
import { importApplyTask } from "../../src/jobs/tasks/import.ts";
import { json, sliceServer, type SliceServer } from "./helpers.ts";

let s: SliceServer;
let owner: pg.Pool;
let worker: WorkerHandle;
let eventId: string;
let editionId: string;

type Imp = {
  id: string;
  kind: string;
  status: string;
  mapping: Record<string, any>;
  mappingProblems: { code: string; field?: string }[];
  inspection?: { rows: number; columns: { name: string; samples: string[] }[]; dialect?: any };
  suggestedMapping?: Record<string, any>;
  preview: {
    totals: Record<string, number>;
    rows: { row: number; result: string; errors?: any[]; ref?: string; id?: string }[];
    related: { resource: string; count: number; items: { name: string }[] }[];
    samples: Record<string, unknown>[];
  } | null;
  counts: Record<string, number>;
  job: { id: string; status: string; done: number; total: number | null } | null;
  error: string | null;
};

beforeAll(async () => {
  s = await sliceServer("imports-org");
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  const ev = await json<{ id: string }>(
    await s.request("/v1/events", {
      method: "POST",
      cookie: s.cookie,
      json: {
        name: { en: "Fest" },
        slug: "import-fest",
        perpetual: false,
        locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
      },
    }),
  );
  eventId = ev.id;
  const ed = await json<{ id: string }>(
    await s.request(`/v1/editions?event=${eventId}`, {
      method: "POST",
      cookie: s.cookie,
      json: {
        timeZone: "Europe/Paris",
        name: { en: "2027" },
        startsOn: "2027-07-09",
        endsOn: "2027-07-11",
      },
    }),
  );
  editionId = ed.id;
  worker = await startWorker({
    connectionString: s.appUrl,
    pool: s.pool,
    jobs: s.jobs,
    log: s.log,
    concurrency: 1,
    pollInterval: 100,
  });
});

afterAll(async () => {
  await worker?.stop();
  await owner?.end();
  await s?.close();
});

const q = async <T = any>(text: string, values: unknown[] = []) =>
  (await owner.query(text, values)).rows as T[];

async function upload(content: string, extra: Record<string, unknown> = {}, cookie = s.cookie) {
  return s.request(`/v1/imports?event=${eventId}`, {
    method: "POST",
    cookie,
    json: { editionId, content, ...extra },
  });
}

async function created(content: string, extra: Record<string, unknown> = {}): Promise<Imp> {
  const res = await upload(content, extra);
  if (res.status !== 201) throw new Error(`upload: ${res.status} ${await res.text()}`);
  return json<Imp>(res);
}

async function setMapping(id: string, mapping: unknown, cookie = s.cookie) {
  const res = await s.request(`/v1/imports/${id}/mapping`, {
    method: "PUT",
    cookie,
    json: mapping,
  });
  if (res.status !== 200) throw new Error(`mapping: ${res.status} ${await res.text()}`);
  return json<Imp>(res);
}

async function preview(id: string, cookie = s.cookie): Promise<Imp> {
  const res = await s.request(`/v1/imports/${id}/preview`, { method: "POST", cookie });
  if (res.status !== 200) throw new Error(`preview: ${res.status} ${await res.text()}`);
  return json<Imp>(res);
}

async function get(id: string, cookie = s.cookie): Promise<Imp> {
  return json<Imp>(await s.request(`/v1/imports/${id}`, { cookie }));
}

async function waitFor<T>(fn: () => Promise<T | undefined | null | false>, ms = 30_000) {
  const until = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > until) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 100));
  }
}

async function apply(id: string, cookie = s.cookie): Promise<Imp> {
  const res = await s.request(`/v1/imports/${id}/apply`, { method: "POST", cookie });
  if (res.status !== 202) throw new Error(`apply: ${res.status} ${await res.text()}`);
  return waitFor(async () => {
    const i = await get(id, cookie);
    return ["applied", "failed"].includes(i.status) && i;
  });
}

type Item = {
  row: number;
  kind: "row" | "related";
  outcome: string;
  resource: string;
  id: string | null;
  ref: string | null;
  label: string | null;
  exists: boolean;
  deleted: boolean;
  errors: { code: string; field?: string; column?: string }[];
};
type ItemPage = { items: Item[]; nextCursor: string | null };

async function items(id: string, query = "", cookie = s.cookie): Promise<ItemPage> {
  const res = await s.request(`/v1/imports/${id}/items${query ? `?${query}` : ""}`, { cookie });
  if (res.status !== 200) throw new Error(`items: ${res.status} ${await res.text()}`);
  return json<ItemPage>(res);
}

/** The applied sessions import, for the item tests at the end. */
let sessionsImport: string;

/** Upload, map, preview and apply; returns the applied import with its preview. */
async function run(content: string, mapping: Record<string, unknown>, extra = {}) {
  const imp = await created(content, extra);
  await setMapping(imp.id, mapping);
  const p = await preview(imp.id);
  const done = await apply(imp.id);
  return { id: imp.id, preview: p.preview!, done };
}

const PARTICIPANTS = [
  "ID,Name,Nom,Bio,Website,Genre,Rank",
  "p1,Ada,Ada (fr),Pioneer,ada.example,Rock;Pop,1",
  "p2,Bob,,Drummer,,Jazz,2",
  "",
].join("\n");

const participantMapping = {
  target: "participants",
  key: { column: "ID" },
  fields: {
    kind: { constant: "person" },
    name: [{ column: "Name" }, { column: "Nom", locale: "fr" }],
    bio: { column: "Bio" },
    links: { column: "Website" },
    tagIds: { column: "Genre", kind: "genre", separator: ";", create: true },
    rank: { column: "Rank" },
  },
};

describe("upload and inspect", () => {
  it("inspects the file and suggests a mapping", async () => {
    const imp = await created("Name;Stage\nAda;Main\n", { target: "sessions" });
    expect(imp.status).toBe("uploaded");
    expect(imp.inspection).toMatchObject({ rows: 1, dialect: { delimiter: ";" } });
    expect(imp.mapping).toMatchObject({
      target: "sessions",
      fields: { placeId: { column: "Stage" } },
    });
    const other = await get(imp.id + "?suggest=participants");
    expect(other.suggestedMapping).toMatchObject({
      target: "participants",
      fields: { name: { column: "Name" } },
    });
  });

  it("refuses files that are not UTF-8, with a code", async () => {
    const file = await s.request("/v1/files", {
      method: "POST",
      cookie: s.cookie,
      headers: { "content-type": "text/csv" },
      body: new Uint8Array([0x6e, 0x0a, 0xc9, 0x6c, 0x6f]),
    });
    const { id } = await json<{ id: string }>(file);
    const res = await s.request(`/v1/imports?event=${eventId}`, {
      method: "POST",
      cookie: s.cookie,
      json: { fileId: id },
    });
    expect(res.status).toBe(422);
    expect(await json(res)).toEqual({ error: { code: "invalid_encoding" } });
    const bad = await upload("a,b\n", { editionId: "00000000-0000-4000-8000-000000000000" });
    expect(await json(bad)).toEqual({ error: { code: "edition_not_found", field: "editionId" } });
  });

  it("imports a file uploaded through /v1/files, detecting ICS", async () => {
    const file = await s.request("/v1/files", {
      method: "POST",
      cookie: s.cookie,
      headers: { "content-type": "text/calendar" },
      body: "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:x\r\nSUMMARY:X\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n",
    });
    const { id } = await json<{ id: string }>(file);
    const imp = await json<Imp>(
      await s.request(`/v1/imports?event=${eventId}`, {
        method: "POST",
        cookie: s.cookie,
        json: { editionId, fileId: id },
      }),
    );
    expect(imp).toMatchObject({
      kind: "ics",
      mapping: { target: "sessions", key: { column: "UID" } },
    });
  });
});

describe("participants", () => {
  it("maps locales, tags and the lineup, and a re-import updates instead of duplicating", async () => {
    const first = await run(PARTICIPANTS, participantMapping);
    expect(first.preview.totals).toEqual({ rows: 2, create: 2, update: 0, unchanged: 0, error: 0 });
    expect(first.preview.related).toEqual([
      {
        resource: "tags",
        count: 3,
        items: [
          { name: "Rock", kind: "genre" },
          { name: "Pop", kind: "genre" },
          { name: "Jazz", kind: "genre" },
        ],
      },
    ]);
    expect(first.preview.samples[0]).toMatchObject({
      name: { en: "Ada", fr: "Ada (fr)" },
      links: { en: [{ kind: "website", url: "https://ada.example" }] },
    });
    expect(first.done).toMatchObject({
      status: "applied",
      counts: { created: 2, "related.tags": 3 },
    });
    const ada = (await q("SELECT * FROM participants WHERE name->>'en' = 'Ada'"))[0];
    expect(ada.name).toEqual({ en: "Ada", fr: "Ada (fr)" });
    expect(ada.tag_ids).toHaveLength(2);
    expect(
      await q("SELECT rank, status FROM lineup_entries WHERE participant_id = $1", [ada.id]),
    ).toEqual([{ rank: 1, status: "draft" }]);
    // Audit and translation state name the import.
    const audit = await q(
      "SELECT DISTINCT source, request_id FROM audit_log WHERE entity_id = $1",
      [ada.id],
    );
    expect(audit).toEqual([{ source: "job", request_id: `import:${first.id}` }]);
    expect(
      await q("SELECT DISTINCT origin FROM translation_state WHERE entity_id = $1", [ada.id]),
    ).toEqual([{ origin: "import" }]);

    // A translation added in the admin survives a re-import that only has English names.
    await s.request(`/v1/participants/${ada.id}`, {
      method: "PATCH",
      cookie: s.cookie,
      json: { bio: { en: "Pioneer", fr: "Pionnière" } },
    });
    const again = await run(PARTICIPANTS.replace("Drummer", "Drums"), participantMapping);
    expect(again.preview.totals).toMatchObject({ create: 0, update: 1, unchanged: 1 });
    expect(again.done.counts).toMatchObject({ updated: 1, unchanged: 1 });
    expect(await q("SELECT count(*)::int AS n FROM participants WHERE deleted_at IS NULL")).toEqual(
      [{ n: 2 }],
    );
    expect((await q("SELECT bio FROM participants WHERE id = $1", [ada.id]))[0].bio).toEqual({
      en: "Pioneer",
      fr: "Pionnière",
    });
  });
});

/** What is on, by key: a file of activities, imported before the sessions that name them. */
const ACTIVITIES = ["Key,Title,Speakers", "f1,Talk,Bob", ""].join("\n");

const activityMapping = {
  target: "activities",
  key: { column: "Key" },
  status: "published",
  fields: {
    title: { column: "Title" },
    participants: { column: "Speakers", separator: "|" },
  },
};

const SESSIONS = [
  "Key,Label,Activities,Tickets,Date,Start,End,Stage,Category,Artists,Guests,Genre",
  "s1,Opening,,,09/07/2027,21:00,22:30,Main,,Ada|Zoe,,Rock",
  "s2,Late set,,Sold out,09/07/2027,23:30,01:00,Club,,Bob,Ada,",
  "s3,,f1,,10/07/2027,,,Main,,,,",
  "s4,Broken,,party,10/07/2027,25:00,,Main,Nope,,,",
  "s5,Tracked,,,10/07/2027,10:00,,Main,Nope,,,",
  "",
].join("\n");

const sessionMapping = {
  target: "sessions",
  key: { column: "Key" },
  dateFormat: "dmy",
  status: "published",
  fields: {
    label: { column: "Label" },
    // By the keys the activities' import recorded.
    activityIds: { column: "Activities", separator: "|" },
    availability: { column: "Tickets", values: { "Sold out": "soldOut" } },
    date: { column: "Date" },
    startTime: { column: "Start" },
    endTime: { column: "End" },
    placeId: { column: "Stage", create: true, kind: "stage" },
    categoryId: { column: "Category" },
    participants: [
      { column: "Artists", separator: "|", create: true },
      { column: "Guests", separator: "|", billing: "support" },
    ],
    tagIds: { column: "Genre", kind: "genre", create: true },
  },
};

describe("sessions", () => {
  it("previews exactly what applying does, and resolves relations by name and activities by key", async () => {
    // The activities first: by key, in the edition, with their speaker on its lineup.
    const films = await run(ACTIVITIES, activityMapping);
    expect(films.done.counts).toEqual({ created: 1 });
    const [talk] = await q(
      `SELECT a.id, a.slug, e.status FROM activities a
       JOIN activity_entries e ON e.activity_id = a.id AND e.edition_id = $1
       WHERE a.title->>'en' = 'Talk'`,
      [editionId],
    );
    expect(talk).toMatchObject({ slug: { en: "talk" }, status: "published" });
    const { id, preview: p, done } = await run(SESSIONS, sessionMapping);
    expect(p.totals).toEqual({ rows: 5, create: 3, update: 0, unchanged: 0, error: 2 });
    expect(p.rows.filter((r) => r.result === "error")).toEqual([
      {
        row: 4,
        ref: "s4",
        result: "error",
        errors: [
          { code: "invalid_time", field: "startTime", column: "Start" },
          { code: "invalid_enum", field: "availability", column: "Tickets" },
        ],
      },
      {
        row: 5,
        ref: "s5",
        result: "error",
        errors: [{ code: "reference_not_found", field: "categoryId", column: "Category" }],
      },
    ]);
    // Nothing was written by the preview: only the participant created earlier exists.
    expect(p.related.map((r) => [r.resource, r.count])).toEqual([
      ["places", 2],
      ["participants", 1],
    ]);
    // Applying did the same.
    expect(done.counts).toEqual({
      created: 3,
      failed: 2,
      "related.places": 2,
      "related.participants": 1,
    });
    // Which item each row became, and the related items rows created.
    sessionsImport = id;
    const all = await items(id);
    expect(all.nextCursor).toBeNull();
    expect(
      all.items.map((i) => [i.row, i.kind, i.outcome, i.resource, i.ref, i.label, i.exists]),
    ).toEqual([
      // Named as the schedule names them: by their artists, their label beside.
      [1, "row", "created", "sessions", "s1", "Ada and Zoe", true],
      [1, "related", "created", "places", null, "Main", true],
      [1, "related", "created", "participants", null, "Zoe", true],
      [2, "row", "created", "sessions", "s2", "Bob", true],
      [2, "related", "created", "places", null, "Club", true],
      [3, "row", "created", "sessions", "s3", "Talk", true],
      [4, "row", "failed", "sessions", "s4", null, false],
      [5, "row", "failed", "sessions", "s5", null, false],
    ]);
    // The ids are the stored items'; failed rows name none and carry the preview's codes.
    const [opening] = await q("SELECT id FROM sessions WHERE label->>'en' = 'Opening'");
    expect(all.items[0]!.id).toBe(opening.id);
    expect(all.items.find((i) => i.row === 5)).toMatchObject({
      id: null,
      deleted: false,
      errors: [{ code: "reference_not_found", field: "categoryId", column: "Category" }],
    });
    expect(all.items.find((i) => i.row === 1 && i.kind === "row")!.errors).toEqual([]);
    expect((await items(id, "outcome=failed")).items.map((i) => i.row)).toEqual([4, 5]);
    expect((await items(id, "kind=related&resource=places")).items.map((i) => i.label)).toEqual([
      "Main",
      "Club",
    ]);
    // Page by page, in row order.
    const seen: string[] = [];
    let cursor: string | null = "";
    while (cursor !== null) {
      const page: ItemPage = await items(id, `limit=3${cursor ? `&cursor=${cursor}` : ""}`);
      expect(page.items.length).toBeLessThanOrEqual(3);
      seen.push(...page.items.map((i) => `${i.row}:${i.kind}:${i.label}`));
      cursor = page.nextCursor;
    }
    expect(seen).toEqual(all.items.map((i) => `${i.row}:${i.kind}:${i.label}`));
    expect(
      (await s.request(`/v1/imports/${id}/items?cursor=nope`, { cookie: s.cookie })).status,
    ).toBe(400);
    expect(
      (await s.request(`/v1/imports/${id}/items?resource=nope`, { cookie: s.cookie })).status,
    ).toBe(400);
    // The preview recorded nothing: only the applied run did.
    expect(
      await q("SELECT count(*)::int AS n FROM import_items WHERE import_id = $1", [id]),
    ).toEqual([{ n: 8 }]);
    const rows = await q(
      `SELECT s.label->>'en' AS label, s.availability, s.status,
         to_char(s.starts_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI') AS starts,
         to_char(s.ends_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI') AS ends, s.day::text AS day,
         p.name->>'en' AS place,
         (SELECT array_agg(sa.activity_id) FROM session_activities sa WHERE sa.session_id = s.id)
           AS activities
       FROM sessions s LEFT JOIN places p ON p.id = s.place_id
       WHERE s.edition_id = $1 AND s.deleted_at IS NULL ORDER BY s.starts_at, s.day`,
      [editionId],
    );
    expect(rows).toEqual([
      {
        label: "Opening",
        availability: null,
        status: "published",
        starts: "2027-07-09T19:00",
        ends: "2027-07-09T20:30",
        day: null,
        place: "Main",
        activities: null,
      },
      {
        label: "Late set",
        availability: "soldOut",
        status: "published",
        starts: "2027-07-09T21:30",
        ends: "2027-07-09T23:00",
        day: null,
        place: "Club",
        activities: null,
      },
      {
        label: null,
        availability: null,
        status: "published",
        starts: null,
        ends: null,
        day: "2027-07-10",
        place: "Main",
        activities: [talk.id],
      },
    ]);
    const artists = await q(
      `SELECT p.name->>'en' AS name FROM session_participants sp JOIN participants p ON p.id = sp.participant_id
       JOIN sessions s ON s.id = sp.session_id WHERE s.label->>'en' = 'Opening' ORDER BY sp.position`,
    );
    // Ada existed (matched by name), Zoe was created.
    expect(artists.map((a) => a.name)).toEqual(["Ada", "Zoe"]);
    // Each source bills its participants: Bob headlines the late set, with Ada as a guest.
    expect(
      await q(
        `SELECT p.name->>'en' AS name, sp.billing FROM session_participants sp
         JOIN participants p ON p.id = sp.participant_id
         JOIN sessions s ON s.id = sp.session_id WHERE s.label->>'en' = 'Late set'
         ORDER BY sp.position`,
      ),
    ).toEqual([
      { name: "Bob", billing: "headliner" },
      { name: "Ada", billing: "support" },
    ]);
    expect(
      await q(
        "SELECT count(*)::int AS n FROM import_refs WHERE source = $1 AND entity_type = 'session'",
        [`csv:${editionId}`],
      ),
    ).toEqual([{ n: 3 }]);

    // Applying the same import again changes nothing; a new upload of the same file is unchanged.
    expect(
      (await s.request(`/v1/imports/${id}/apply`, { method: "POST", cookie: s.cookie })).status,
    ).toBe(202);
    const again = await run(SESSIONS, sessionMapping);
    expect(again.preview.totals).toMatchObject({ create: 0, unchanged: 3, error: 2 });
    expect(again.done.counts).toEqual({ unchanged: 3, failed: 2 });
    // Applying again recorded nothing more; the new upload names the same items, unchanged.
    expect(
      await q("SELECT count(*)::int AS n FROM import_items WHERE import_id = $1", [id]),
    ).toEqual([{ n: 8 }]);
    const unchanged = await items(again.id, "kind=row&outcome=unchanged");
    expect(unchanged.items.map((i) => i.id)).toEqual(
      all.items.filter((i) => i.kind === "row" && i.id).map((i) => i.id),
    );
    expect((await items(again.id, "kind=related")).items).toEqual([]);
    expect(
      await q(
        "SELECT count(*)::int AS n FROM sessions WHERE deleted_at IS NULL AND edition_id = $1",
        [editionId],
      ),
    ).toEqual([{ n: 3 }]);
  });

  it("refuses to preview a mapping with problems, and to apply without a preview", async () => {
    const imp = await created(SESSIONS);
    await setMapping(imp.id, { target: "sessions", fields: { label: { column: "Nope" } } });
    const i = await get(imp.id);
    expect(i.mappingProblems).toEqual([{ code: "unknown_column", field: "label", column: "Nope" }]);
    const res = await s.request(`/v1/imports/${imp.id}/preview`, {
      method: "POST",
      cookie: s.cookie,
    });
    expect(res.status).toBe(409);
    expect(await json(res)).toEqual({
      error: { code: "mapping_invalid", problem: "unknown_column", field: "label" },
    });
    const ap = await s.request(`/v1/imports/${imp.id}/apply`, { method: "POST", cookie: s.cookie });
    expect(await json(ap)).toEqual({ error: { code: "preview_required" } });
    const bad = await s.request(`/v1/imports/${imp.id}/mapping`, {
      method: "PUT",
      cookie: s.cookie,
      json: { target: "sessions", fields: { label: { column: "a", constant: "b" } } },
    });
    expect(bad.status).toBe(400);
  });
});

describe("every target", () => {
  it("imports places, categories, tags, partners, FAQs and articles", async () => {
    const cases: [string, string, Record<string, unknown>, string, unknown][] = [
      [
        "places",
        "Name,Lat,Lng\nForest,48.1,2.2\n",
        {
          kind: { constant: "venue" },
          name: { column: "Name" },
          latitude: { column: "Lat" },
          longitude: { column: "Lng" },
        },
        "SELECT kind, latitude, longitude FROM places WHERE name->>'en' = 'Forest'",
        { kind: "venue", latitude: 48.1, longitude: 2.2 },
      ],
      [
        "categories",
        "Name,Color\nJazz category,#112233\n",
        { name: { column: "Name" }, color: { column: "Color" } },
        "SELECT color FROM categories WHERE name->>'en' = 'Jazz category'",
        { color: "#112233" },
      ],
      [
        "tags",
        "Name,Group\nVegan,food\n",
        { name: { column: "Name" }, kind: { column: "Group" } },
        "SELECT kind FROM tags WHERE name->>'en' = 'Vegan'",
        { kind: "food" },
      ],
      [
        "partners",
        "Name,Site\nAcme,https://acme.example\n",
        { name: { column: "Name" }, links: { column: "Site" } },
        "SELECT links FROM partners WHERE name->>'en' = 'Acme'",
        { links: { en: [{ kind: "website", url: "https://acme.example" }] } },
      ],
      [
        "faqs",
        "Q,A,QF,AF\nWhen?,Now,Quand ?,Maintenant\n",
        {
          question: [{ column: "Q" }, { column: "QF", locale: "fr" }],
          answer: [{ column: "A" }, { column: "AF", locale: "fr" }],
        },
        "SELECT question, answer FROM faqs WHERE question->>'en' = 'When?'",
        { question: { en: "When?", fr: "Quand ?" }, answer: { en: "Now", fr: "Maintenant" } },
      ],
      [
        "articles",
        "Title,Body,Pinned\nHello World,Text,yes\n",
        {
          title: { column: "Title" },
          slug: { column: "Title", slugify: true },
          body: { column: "Body" },
          pinned: { column: "Pinned" },
        },
        "SELECT slug, pinned FROM articles WHERE title->>'en' = 'Hello World'",
        { slug: { en: "hello-world" }, pinned: true },
      ],
    ];
    for (const [target, content, fields, check, expected] of cases) {
      const { done, preview: p } = await run(content, { target, fields });
      expect(p.totals, target).toMatchObject({ create: 1, error: 0 });
      expect(done.counts, target).toEqual({ created: 1 });
      expect((await q(check))[0], target).toEqual(expected);
    }
    // The place and the partner belong to the event, and the import put them in its edition.
    expect(
      await q(
        `SELECT 'place' AS kind, e.status, e.edition_id FROM place_entries e
           JOIN places p ON p.id = e.place_id WHERE p.name->>'en' = 'Forest'
         UNION ALL
         SELECT 'partner', e.status, e.edition_id FROM partner_entries e
           JOIN partners p ON p.id = e.partner_id WHERE p.name->>'en' = 'Acme'
         ORDER BY 1`,
      ),
    ).toEqual([
      { kind: "partner", status: "draft", edition_id: editionId },
      { kind: "place", status: "draft", edition_id: editionId },
    ]);
  });

  it("puts a place it already knows in the edition, once, and adds to the event alone without one", async () => {
    const mapping = {
      target: "places",
      key: { column: "ID" },
      source: "venues",
      fields: { kind: { constant: "stage" }, name: { column: "Name" } },
    };
    const entries = (name: string) =>
      q(
        `SELECT e.edition_id FROM place_entries e JOIN places p ON p.id = e.place_id
         WHERE p.name->>'en' = $1 AND e.deleted_at IS NULL`,
        [name],
      );
    // No edition: the place is the event's, in no edition.
    const alone = await run("ID,Name\nv1,Lakeside\n", mapping, { editionId: undefined });
    expect(alone.done.counts).toEqual({ created: 1 });
    expect(await entries("Lakeside")).toEqual([]);
    // The same file for an edition: the place is there already, and the row puts it in.
    const entered = await run("ID,Name\nv1,Lakeside\n", mapping);
    expect(entered.preview.totals).toMatchObject({ create: 0, update: 1 });
    expect(await entries("Lakeside")).toEqual([{ edition_id: editionId }]);
    // Again: nothing to do.
    const again = await run("ID,Name\nv1,Lakeside\n", mapping);
    expect(again.preview.totals).toMatchObject({ create: 0, update: 0, unchanged: 1 });
    expect(await entries("Lakeside")).toHaveLength(1);
    expect(await q("SELECT count(*)::int AS n FROM places WHERE name->>'en' = 'Lakeside'")).toEqual(
      [{ n: 1 }],
    );
  });
});

const ICS = (summary: string) =>
  [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "BEGIN:VEVENT",
    "UID:ev-1@test",
    `SUMMARY:${summary}`,
    "DESCRIPTION:Line one\\nline two\\, with a comma",
    "DTSTART;TZID=America/New_York:20270709T150000",
    "DTEND;TZID=America/New_York:20270709T160000",
    "LOCATION:Big Tent",
    "CATEGORIES:Talk,Science",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "UID:ev-2@test",
    "SUMMARY:All day",
    "DTSTART;VALUE=DATE:20270710",
    "DTEND;VALUE=DATE:20270711",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "UID:ev-3@test",
    "SUMMARY:Floating and a very long title folded",
    "  over two lines",
    "DTSTART:20270711T120000",
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");

describe("ICS", () => {
  it("imports events, then updates them by UID", async () => {
    const imp = await created(ICS("Keynote"));
    expect(imp.kind).toBe("ics");
    await preview(imp.id);
    const done = await apply(imp.id);
    expect(done.counts).toMatchObject({ created: 3, "related.places": 1, "related.tags": 2 });
    const second = await created(ICS("Keynote, updated"));
    const p = await preview(second.id);
    expect(p.preview!.totals).toMatchObject({ create: 0, update: 1, unchanged: 2 });
    await apply(second.id);
    expect(
      await q("SELECT count(*)::int AS n FROM sessions WHERE label->>'en' LIKE 'Keynote%'"),
    ).toEqual([{ n: 1 }]);
  });
});

describe("the apply job", () => {
  it("resumes after a worker dies mid-batch, without duplicates", async () => {
    const lines = ["ID,Name"];
    for (let i = 1; i <= 250; i++) lines.push(`k${i},Mass ${i}`);
    const imp = await created(lines.join("\n"));
    await setMapping(imp.id, {
      target: "participants",
      key: { column: "ID" },
      fields: { kind: { constant: "group" }, name: { column: "Name" } },
    });
    await preview(imp.id);
    // Apply without the worker: stop it, so the run waits for the batches this test drives.
    await worker.stop();
    try {
      const res = await s.request(`/v1/imports/${imp.id}/apply`, {
        method: "POST",
        cookie: s.cookie,
      });
      const applying = await json<Imp>(res);
      const runId = applying.job!.id;
      const b = importApplyTask.batch;
      const [{ created_by }] = await q("SELECT created_by FROM imports WHERE id = $1", [imp.id]);
      const payload = { importId: imp.id, userId: created_by as string };
      const ctx = (attempts: number) => ({
        log: s.log,
        deps: s.container.taskDeps,
        jobs: s.jobs,
        job: { id: "test", attempts, maxAttempts: 5 },
        signal: new AbortController().signal,
      });
      let calls = 0;
      // The second batch writes its rows, then the worker "dies" before it commits.
      await expect(
        runBatches({
          db: s.db,
          log: s.log,
          runId,
          orgId: s.orgId,
          ctx: ctx(1),
          cursor: b.cursor,
          start: () => b.start(payload),
          batch: async (cursor, tx) => {
            const step = await b.batch(payload, cursor, tx, ctx(1));
            if (++calls === 2) throw new Error("killed");
            return step;
          },
        }),
      ).rejects.toThrow("killed");
      expect(
        await q("SELECT count(*)::int AS n FROM participants WHERE name->>'en' LIKE 'Mass %'"),
      ).toEqual([{ n: 100 }]);
      expect(
        (await q("SELECT done::int AS done, status FROM job_runs WHERE id = $1", [runId]))[0],
      ).toEqual({ done: 100, status: "running" });
      await runBatches({
        db: s.db,
        log: s.log,
        runId,
        orgId: s.orgId,
        ctx: ctx(2),
        cursor: b.cursor,
        start: () => b.start(payload),
        batch: (cursor, tx) => b.batch(payload, cursor, tx, ctx(2)),
      });
      expect(
        await q("SELECT count(*)::int AS n FROM participants WHERE name->>'en' LIKE 'Mass %'"),
      ).toEqual([{ n: 250 }]);
      expect(
        await q(
          "SELECT count(*)::int AS n FROM lineup_entries le JOIN participants p ON p.id = le.participant_id WHERE p.name->>'en' LIKE 'Mass %'",
        ),
      ).toEqual([{ n: 250 }]);
      const done = await get(imp.id);
      expect(done).toMatchObject({
        status: "applied",
        counts: { created: 250 },
        job: { status: "succeeded", done: 250 },
      });
      // The redone batch recorded its rows once, with the writes that committed.
      expect(
        await q(
          "SELECT count(*)::int AS n, count(DISTINCT entity_id)::int AS ids, min(row_number) AS lo, max(row_number) AS hi FROM import_items WHERE import_id = $1",
          [imp.id],
        ),
      ).toEqual([{ n: 250, ids: 250, lo: 1, hi: 250 }]);
      const last = await items(imp.id, "limit=500");
      expect(last.items.every((i) => i.outcome === "created" && i.exists)).toBe(true);
      expect(
        await q(
          "SELECT count(*)::int AS n FROM audit_log WHERE action = 'import.applied' AND entity_id = $1",
          [imp.id],
        ),
      ).toEqual([{ n: 1 }]);
    } finally {
      worker = await startWorker({
        connectionString: s.appUrl,
        pool: s.pool,
        jobs: s.jobs,
        log: s.log,
        concurrency: 1,
        pollInterval: 100,
      });
    }
  });
});

describe("roles and tenants", () => {
  it("needs import:run, and the job writes with the applying member's current role", async () => {
    const viewer = await s.memberWithRole("viewer@imports.test", s.orgId, "viewer");
    const translator = await s.memberWithRole("translator@imports.test", s.orgId, "translator");
    const editor = await s.memberWithRole("editor@imports.test", s.orgId, "editor");
    for (const cookie of [viewer, translator]) {
      const res = await upload("Name\nX\n", {}, cookie);
      expect(res.status).toBe(403);
      expect(await json(res)).toEqual({ error: { code: "forbidden", permission: "import:run" } });
      expect((await s.request("/v1/imports", { cookie })).status).toBe(403);
    }
    const res = await upload("ID,Name\nr1,Role test\n", { target: "participants" }, editor);
    expect(res.status).toBe(201);
    const imp = await json<Imp>(res);
    await setMapping(
      imp.id,
      {
        target: "participants",
        key: { column: "ID" },
        fields: { kind: { constant: "person" }, name: { column: "Name" } },
      },
      editor,
    );
    await preview(imp.id, editor);
    // Demoted before the job runs: the job fails with the code, and the import shows it.
    await worker.stop();
    try {
      expect(
        (await s.request(`/v1/imports/${imp.id}/apply`, { method: "POST", cookie: editor })).status,
      ).toBe(202);
      await q(
        "UPDATE members SET role = 'viewer' WHERE user_id = (SELECT id FROM users WHERE email = 'editor@imports.test')",
      );
      await q(
        "UPDATE graphile_worker._private_jobs SET max_attempts = 1 WHERE task_id = (SELECT id FROM graphile_worker._private_tasks WHERE identifier = 'import.apply')",
      );
    } finally {
      worker = await startWorker({
        connectionString: s.appUrl,
        pool: s.pool,
        jobs: s.jobs,
        log: s.log,
        concurrency: 1,
        pollInterval: 100,
      });
    }
    const failed = await waitFor(async () => {
      const i = await get(imp.id);
      return i.status === "failed" && i;
    });
    expect(failed.error).toBe("forbidden");
    expect(
      await q("SELECT count(*)::int AS n FROM participants WHERE name->>'en' = 'Role test'"),
    ).toEqual([{ n: 0 }]);
  });

  it("keeps each organization's imports and files to itself", async () => {
    const imp = await created("Name\nMine\n");
    const otherCookie = await s.signIn("other@imports.test");
    await s.createOrg(otherCookie, "imports-other");
    expect((await s.request(`/v1/imports/${imp.id}`, { cookie: otherCookie })).status).toBe(404);
    expect(await json(await s.request("/v1/imports", { cookie: otherCookie }))).toEqual({
      items: [],
      nextCursor: null,
    });
    const theirs = await s.request(`/v1/imports?event=${eventId}`, {
      method: "POST",
      cookie: otherCookie,
      json: { content: "Name\nX\n" },
    });
    expect(await json(theirs)).toEqual({ error: { code: "event_not_found", field: "event" } });
    const [{ file_id }] = await q("SELECT file_id FROM imports WHERE id = $1", [imp.id]);
    const own = await json<{ id: string }>(
      await s.request("/v1/events", {
        method: "POST",
        cookie: otherCookie,
        json: {
          name: { en: "Fest" },
          slug: "other-fest",
          perpetual: false,
          locales: { defaultLocale: "en", enabledLocales: ["en"] },
        },
      }),
    );
    const steal = await s.request(`/v1/imports?event=${own.id}`, {
      method: "POST",
      cookie: otherCookie,
      json: { fileId: file_id },
    });
    expect(await json(steal)).toEqual({ error: { code: "reference_not_found", field: "fileId" } });
  });

  it("lists imports newest first, page by page", async () => {
    const first = await json<{ items: Imp[]; nextCursor: string }>(
      await s.request(`/v1/imports?event=${eventId}&limit=2`, { cookie: s.cookie }),
    );
    expect(first.items).toHaveLength(2);
    expect(first.items[0]!.preview).toBeNull();
    const next = await json<{ items: Imp[] }>(
      await s.request(`/v1/imports?event=${eventId}&limit=2&cursor=${first.nextCursor}`, {
        cookie: s.cookie,
      }),
    );
    expect(next.items[0]!.id).not.toBe(first.items[1]!.id);
  });
});

describe("import items", () => {
  it("names deleted items", async () => {
    // A deleted item is still listed, as deleted.
    const opening = (await items(sessionsImport)).items[0]!;
    const del = await s.request(`/v1/sessions/${opening.id}`, {
      method: "DELETE",
      cookie: s.cookie,
    });
    expect(del.status).toBe(204);
    expect((await items(sessionsImport, "limit=1")).items[0]).toMatchObject({
      id: opening.id,
      label: "Ada and Zoe",
      exists: true,
      deleted: true,
    });
  });

  it("needs import:run and stays in its organization", async () => {
    const viewer = await s.memberWithRole("items-viewer@imports.test", s.orgId, "viewer");
    const res = await s.request(`/v1/imports/${sessionsImport}/items`, { cookie: viewer });
    expect(res.status).toBe(403);
    expect(await json(res)).toEqual({ error: { code: "forbidden", permission: "import:run" } });
    const other = await s.signIn("items-other@imports.test");
    await s.createOrg(other, "imports-items-other");
    expect((await s.request(`/v1/imports/${sessionsImport}/items`, { cookie: other })).status).toBe(
      404,
    );
  });
});
