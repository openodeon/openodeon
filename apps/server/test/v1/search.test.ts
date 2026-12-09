/**
 * Text search on lists: `q` on `GET /v1/{resource}`. Accents, case, prefixes, several
 * words and locales, locales without a Postgres configuration, non-Latin scripts, filters and
 * cursors, deleted items, custom collection items, relations (lineup entries and sessions by their
 * participants), tenant isolation, the triggers that keep `search_terms`, and the
 * index lookups under row-level security.
 */
import { resourceDefs, searchTriggerArgs, searchTriggerSql } from "@openodeon/core";
import { withOrg } from "@openodeon/db";
import { sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { headliners, json, sliceServer, type SliceServer } from "./helpers.ts";

let s: SliceServer;
let eventId: string;
let editionId: string;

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
  editionId = (
    await created(`/v1/editions?event=${eventId}`, {
      timeZone: "Europe/Paris",
      name: { en: "Summer 2027" },
      startsOn: "2027-07-09",
      endsOn: "2027-07-11",
    })
  ).id;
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
  it("ignores case and accents, both ways", async () => {
    expect(await names("beyonce")).toEqual(["Beyoncé"]);
    expect(await names("BEYONCÉ")).toEqual(["Beyoncé"]);
    expect(await names("zurich")).toEqual(["Zürich Chamber Orchestra"]);
    expect(await names("étoiles")).toEqual(["Les Étoiles"]);
    expect(await names("etoiles")).toEqual(["Les Étoiles"]);
  });

  it("takes the last word as a prefix, and needs every word", async () => {
    expect(await names("bey")).toEqual(["Beyoncé"]);
    expect(await names("zurich cham")).toEqual(["Zürich Chamber Orchestra"]);
    expect(await names("chamber zur")).toEqual(["Zürich Chamber Orchestra"]);
    // Only the last word is a prefix.
    expect(await names("zur chamber")).toEqual([]);
    expect(await names("zurich missing")).toEqual([]);
  });

  it("matches every locale of an item, stems the launch languages, never loses exact names", async () => {
    expect(await names("orchestre chambre")).toEqual(["Zürich Chamber Orchestra"]);
    // English stemming: "concert" finds "Concerts"; the exact word still matches.
    expect(await names("concert collective")).toEqual(["The Concerts Collective"]);
    expect(await names("concerts")).toEqual(["The Concerts Collective"]);
    // Stop words of a language still match through the unstemmed configuration.
    expect(await names("the concerts")).toEqual(["The Concerts Collective"]);
    // The sort name is searched too.
    expect(await names("collective, the")).toEqual(["The Concerts Collective"]);
  });

  it("matches locales without a Postgres configuration and non-Latin scripts", async () => {
    // Swiss German (gsw) has no configuration: unaccented, unstemmed.
    expect(await names("chuchichaschtli")).toEqual(["Chuchichäschtli Trio"]);
    // Greek: case and accents (tonos) ignored.
    expect(await names("ΟΡΧΗΣΤΡΑ αθηνων")).toEqual(["Ορχήστρα Αθηνών"]);
    expect(await names("ορχη")).toEqual(["Ορχήστρα Αθηνών"]);
    // Japanese has no spaces: a run of characters is one word, matched from its start only.
    expect(await names("東京")).toEqual(["東京スカパラダイスオーケストラ"]);
    expect(await names("オーケストラ")).toEqual([]);
  });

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

  it("refuses a query longer than 200 characters", async () => {
    const res = await s.request(`/v1/participants?q=${"a".repeat(201)}`, { cookie: s.cookie });
    expect(res.status).toBe(400);
    expect(await json(res)).toEqual({ error: { code: "invalid_query", field: "q" } });
  });
});

describe("lists", () => {
  it("combines with filters, keeps the sort, and pages without gaps or repeats", async () => {
    const ids: string[] = [];
    for (let n = 1; n <= 7; n++) {
      ids.push(
        (
          await created(`/v1/faqs?event=${eventId}`, {
            question: { en: `Where is gate ${n}?`, fr: `Où est la porte ${n} ?` },
            answer: { en: "Ask the gate staff." },
            status: n % 2 ? "published" : "draft",
          })
        ).id,
      );
    }
    await created(`/v1/faqs?event=${eventId}`, {
      question: { en: "Lost and found" },
      answer: { en: "At the gate." },
    });
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: Page = await list("faqs", {
        event: eventId,
        q: "porte",
        sort: "-position",
        limit: "2",
        ...(cursor ? { cursor } : {}),
      });
      seen.push(...page.items.map((i) => i.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toEqual([...ids].reverse());
    // Answers are not searched.
    expect((await list("faqs", { event: eventId, q: "staff" })).items).toEqual([]);
    const published = await list("faqs", { event: eventId, q: "gate", status: "published" });
    expect(published.items.map((i) => i.id)).toEqual([ids[0], ids[2], ids[4], ids[6]]);
  });

  it("searches deleted items with deleted=true, and only them", async () => {
    const p = await created(`/v1/participants?event=${eventId}`, {
      kind: "person",
      name: { en: "Ghostly" },
    });
    expect(await names("ghost")).toEqual(["Ghostly"]);
    await s.request(`/v1/participants/${p.id}`, { method: "DELETE", cookie: s.cookie });
    expect(await names("ghost")).toEqual([]);
    expect(await names("ghost", { deleted: "true" })).toEqual(["Ghostly"]);
  });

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

  it("finds lineup entries and sessions by their participants' names", async () => {
    const [a, b] = await Promise.all(
      [{ en: "Mélodie Rouge" }, { en: "Kraftwerk Revival" }].map((name) =>
        created(`/v1/participants?event=${eventId}`, { kind: "group", name }),
      ),
    );
    const titled = await created("/v1/sessions", {
      editionId,
      label: { en: "Melody workshop" },
    });
    const untitled = await created("/v1/sessions", {
      editionId,
      participants: headliners(a!.id, b!.id),
    });
    const sessions = await list("sessions", { edition: editionId, q: "melod" });
    expect(sessions.items.map((i) => i.id).sort()).toEqual([titled.id, untitled.id].sort());
    expect(
      (await list("sessions", { edition: editionId, q: "kraftwerk" })).items.map((i) => i.id),
    ).toEqual([untitled.id]);
    const lineup = await list("lineup-entries", { edition: editionId, q: "rouge" });
    expect(lineup.items.map((i) => i.participantId)).toEqual([a!.id]);
  });

  it("searches the string values of custom collection items, translatable ones in any locale", async () => {
    const col = await created(`/v1/collections?event=${eventId}`, {
      key: "exhibitors",
      name: { en: "Exhibitors" },
      jsonSchema: {
        type: "object",
        properties: {
          name: { type: "string", "x-odeon-translatable": true },
          city: { type: "string" },
          booth: { type: "integer" },
          host: { type: "string", "x-odeon-ref": "participant" },
        },
        required: ["name"],
      },
    });
    const one = await created("/v1/collection-items", {
      collectionId: col.id,
      data: { name: { en: "Bakery", fr: "Boulangerie Crème" }, city: "Genève", booth: 12 },
    });
    await created("/v1/collection-items", {
      collectionId: col.id,
      data: { name: { en: "Brewery" }, city: "Lyon" },
    });
    const find = async (q: string) =>
      (await list("collection-items", { collection: col.id, q })).items.map((i) => i.id);
    expect(await find("creme")).toEqual([one.id]);
    expect(await find("geneve bak")).toEqual([one.id]);
    expect(await find("12")).toEqual([]);
    expect(await find("b")).toHaveLength(2);
    expect((await list("collections", { event: eventId, q: "exhib" })).items).toHaveLength(1);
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

describe("terms", () => {
  async function owner<T = Record<string, unknown>>(text: string, values: unknown[] = []) {
    const c = new pg.Client({ connectionString: s.ownerUrl });
    await c.connect();
    try {
      return (await c.query(text, values)).rows as T[];
    } finally {
      await c.end();
    }
  }

  it("has a trigger with the definition's columns on every searched table", async () => {
    const rows = await owner<{ table: string; args: Buffer }>(`
      SELECT c.relname AS table, t.tgargs AS args
      FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
      WHERE t.tgname = c.relname || '_search' AND NOT t.tgisinternal`);
    // tgargs: each argument followed by a NUL byte.
    const actual = Object.fromEntries(
      rows.map((r) => [r.table, r.args.toString("utf8").split("\0").slice(0, -1)]),
    );
    for (const def of resourceDefs) {
      const args = searchTriggerArgs(def);
      if (!args.length) continue;
      expect(actual[def.tableName], `add to a migration: ${searchTriggerSql(def)}`).toEqual(args);
    }
  });

  it("keeps terms on writes", async () => {
    const p = await created(`/v1/participants?event=${eventId}`, {
      kind: "person",
      name: { en: "Indexed Person" },
    });
    // A write that changes no searched column leaves the terms alone.
    const terms = () =>
      owner<{ term: string }>("SELECT term FROM search_terms WHERE id = $1 ORDER BY term", [p.id]);
    const first = await terms();
    expect(first.map((t) => t.term)).toEqual(expect.arrayContaining(["indexed", "person"]));
    await s.request(`/v1/participants/${p.id}`, {
      method: "PATCH",
      cookie: s.cookie,
      json: { kind: "group" },
    });
    expect(await terms()).toEqual(first);
  });

  it("looks terms up through the index as the server's role, under row-level security", async () => {
    const plan = await withOrg(s.db, s.orgId, async (tx) => {
      await tx.execute(sql`SET LOCAL enable_seqscan = off`);
      const r = await tx.execute(sql`EXPLAIN SELECT st.id FROM search_terms st
        WHERE st.entity = 'participants' AND st.term ^@ ${"bey"}`);
      return r.rows.map((x) => x["QUERY PLAN"]).join("\n");
    });
    // `^@` is leakproof: it becomes a range of the index, after the policy's own condition.
    expect(plan).toContain("search_terms_pkey");
    expect(plan).toMatch(/Index Cond: .*\(term >= 'bey'::text\) AND \(term < 'bez'::text\)/);
  });
});
