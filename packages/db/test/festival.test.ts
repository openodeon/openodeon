// Festival pack storage: feed columns on every feed table, the triggers that keep
// derived feed positions and references right, slugs, and translation state cleanup.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureAppRole } from "../src/roles.ts";
import { migrate } from "../src/runner.ts";
import { asUser, freshDatabase } from "./helpers.ts";

let owner: pg.Pool;
let app: pg.Pool;

type Q = <T extends pg.QueryResultRow = Record<string, any>>(
  text: string,
  params?: unknown[],
) => Promise<T[]>;

/** Runs `fn` as the server's role in one transaction scoped to org_a. */
async function inOrg<T>(fn: (q: Q) => Promise<T>): Promise<T> {
  const c = await app.connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('odeon.org_id', 'org_a', true)");
    const out = await fn(async (text, params) => (await c.query(text, params)).rows);
    await c.query("COMMIT");
    return out;
  } catch (err) {
    await c.query("ROLLBACK");
    throw err;
  } finally {
    c.release();
  }
}
const q: Q = (text, params) => inOrg((x) => x(text, params));
const one = async (text: string, params?: unknown[]) =>
  (await q<{ id: string }>(text, params))[0]!.id;

async function pgCode(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (err) {
    return (err as { code?: string }).code;
  }
  return undefined;
}

/** seq of a row, as a bigint. */
async function seqOf(table: string, id: string): Promise<bigint> {
  const [r] = await q<{ seq: string }>(`SELECT seq::text AS seq FROM ${table} WHERE id = $1`, [id]);
  return BigInt(r!.seq);
}

let ev = "";
let ed = "";
let fileId = "";

const participant = (name: string) =>
  one(
    `INSERT INTO participants (org_id, event_id, kind, name, schema_version)
     VALUES ('org_a', $1, 'person', $2, 1) RETURNING id`,
    [ev, { en: name }],
  );
const lineup = (participantId: string) =>
  one(
    `INSERT INTO lineup_entries (org_id, event_id, edition_id, participant_id, position, status, schema_version)
     VALUES ('org_a', $1, $2, $3, 0, 'published', 1) RETURNING id`,
    [ev, ed, participantId],
  );
const placeEntry = (placeId: string, edition = ed) =>
  one(
    `INSERT INTO place_entries (org_id, event_id, edition_id, place_id, position, status, schema_version)
     VALUES ('org_a', $1, $2, $3, 0, 'published', 1) RETURNING id`,
    [ev, edition, placeId],
  );
const partnerEntry = (partnerId: string, tagIds: string[] = []) =>
  one(
    `INSERT INTO partner_entries (org_id, event_id, edition_id, partner_id, position, tag_ids, status, schema_version)
     VALUES ('org_a', $1, $2, $3, 0, $4, 'published', 1) RETURNING id`,
    [ev, ed, partnerId, tagIds],
  );
const session = (label: object = {}) =>
  one(
    `INSERT INTO sessions (org_id, event_id, edition_id, label, position, status, schema_version)
     VALUES ('org_a', (SELECT event_id FROM editions WHERE id = $1), $1, $2, 0, 'published', 1) RETURNING id`,
    [ed, label],
  );
const activity = (title: string) =>
  one(
    `INSERT INTO activities (org_id, event_id, title, schema_version)
     VALUES ('org_a', $1, $2, 1) RETURNING id`,
    [ev, { en: title }],
  );
const activityEntry = (activityId: string, edition = ed, status = "published") =>
  one(
    `INSERT INTO activity_entries (org_id, event_id, edition_id, activity_id, position, status, schema_version)
     VALUES ('org_a', $1, $2, $3, 0, $4, 1) RETURNING id`,
    [ev, edition, activityId, status],
  );
const names = (sessionId: string, participantId: string, billing = "headliner") =>
  q(
    `INSERT INTO session_participants (org_id, event_id, session_id, participant_id, billing, position)
     VALUES ('org_a', (SELECT event_id FROM sessions WHERE id = $1), $1, $2, $3, 0)`,
    [sessionId, participantId, billing],
  );
const shows = (sessionId: string, activityId: string, position = 0) =>
  q(
    `INSERT INTO session_activities (org_id, event_id, session_id, activity_id, position)
     VALUES ('org_a', (SELECT event_id FROM sessions WHERE id = $1), $1, $2, $3)`,
    [sessionId, activityId, position],
  );
const media = () =>
  one(
    `INSERT INTO media (org_id, file_id, content_type, size, schema_version)
     VALUES ('org_a', $1, 'image/png', 1, 1) RETURNING id`,
    [fileId],
  );
const tag = () =>
  one(
    `INSERT INTO tags (org_id, event_id, kind, name, position, schema_version)
     VALUES ('org_a', $1, 'genre', '{"en":"Jazz"}', 0, 1) RETURNING id`,
    [ev],
  );
const del = (table: string, id: string) =>
  q(`UPDATE ${table} SET deleted_at = now() WHERE id = $1`, [id]);

beforeAll(async () => {
  const url = await freshDatabase();
  await migrate(url);
  await ensureAppRole(url, { user: "odeon_test_fest_app", password: "app-pw" });
  owner = new pg.Pool({ connectionString: url });
  await owner.query(
    "INSERT INTO organizations (id, name, slug, created_at) VALUES ('org_a', 'A', 'a', now())",
  );
  app = new pg.Pool({ connectionString: asUser(url, "odeon_test_fest_app", "app-pw") });
  ev = await one(
    `INSERT INTO events (org_id, slug, perpetual, default_locale, enabled_locales, schema_version)
     VALUES ('org_a', 'fest', false, 'en', '{en,fr}', 1) RETURNING id`,
  );
  ed = await one(
    "INSERT INTO editions (org_id, event_id, time_zone, schema_version) VALUES ('org_a', $1, 'Europe/Paris', 1) RETURNING id",
    [ev],
  );
  fileId = await one(
    `INSERT INTO files (org_id, key, content_type, size, sha256)
     VALUES ('org_a', 'org_a/f', 'image/png', 1, 'x') RETURNING id`,
  );
});

afterAll(async () => {
  await app?.end();
  await owner?.end();
});

/** Feed tables and the column that scopes their feed. */
const FEEDS: Record<string, string> = {
  sessions: "edition_id",
  lineup_entries: "edition_id",
  activity_entries: "edition_id",
  place_entries: "edition_id",
  partner_entries: "edition_id",
  promo_entries: "edition_id",
  places: "event_id",
  partners: "event_id",
  promos: "event_id",
  categories: "event_id",
  seasons: "event_id",
  faqs: "event_id",
  tags: "event_id",
  articles: "event_id",
  pages: "event_id",
  forms: "event_id",
  participants: "event_id",
  activities: "event_id",
  activity_types: "event_id",
  media: "org_id",
  collection_items: "collection_id",
  maps: "edition_id",
  map_features: "edition_id",
  ticket_types: "edition_id",
};

describe("feed columns", () => {
  it("every document table carries seq, xid, updated_at, deleted_at and the touch trigger", async () => {
    const tables = [...Object.keys(FEEDS), "collections"];
    const cols = await owner.query<{ table: string; cols: string[] }>(
      `SELECT c.relname AS table, array_agg(a.attname::text ORDER BY a.attname) AS cols
       FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
       WHERE c.relname = ANY($1) AND a.attname IN ('seq', 'xid', 'updated_at', 'deleted_at')
       GROUP BY c.relname`,
      [tables],
    );
    expect(cols.rows.length).toBe(tables.length);
    for (const r of cols.rows)
      expect(r.cols, r.table).toEqual(["deleted_at", "seq", "updated_at", "xid"]);

    const triggers = await owner.query<{ table: string }>(
      `SELECT c.relname AS table FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
       JOIN pg_proc p ON p.oid = t.tgfoid
       WHERE p.proname = 'odeon_touch_feed_row' AND NOT t.tgisinternal`,
    );
    expect(triggers.rows.map((r) => r.table).sort()).toEqual([...tables].sort());
  });

  it("every feed has an index on (scope, xid, seq)", async () => {
    const idx = await owner.query<{ table: string; def: string }>(
      `SELECT tablename AS table, indexdef AS def FROM pg_indexes WHERE schemaname = 'public'`,
    );
    for (const [table, scope] of Object.entries(FEEDS)) {
      const defs = idx.rows.filter((r) => r.table === table).map((r) => r.def);
      expect(
        defs.some((d) => d.includes(`(${scope}, xid, seq)`)),
        table,
      ).toBe(true);
    }
  });

  it("every entity with a status has an index for scheduled items", async () => {
    const r = await owner.query<{ table: string }>(
      `SELECT tablename AS table FROM pg_indexes WHERE schemaname = 'public'
       AND indexname LIKE '%_scheduled_idx'`,
    );
    const withStatus = await owner.query<{ table: string }>(
      `SELECT table_name AS table FROM information_schema.columns
       WHERE table_schema = 'public' AND column_name = 'published_at'`,
    );
    expect(r.rows.map((x) => x.table).sort()).toEqual(withStatus.rows.map((x) => x.table).sort());
  });

  it("every feed table is covered by odeon_feed_rebase's policies", async () => {
    const r = await owner.query<{ table: string; n: number }>(
      `SELECT c.relname AS table,
         (SELECT count(*) FROM pg_policies p WHERE p.tablename = c.relname
            AND p.policyname IN ('feed_rebase_read', 'feed_rebase_write'))::int AS n
       FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
       WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND a.attname = 'xid'`,
    );
    // The feed tables, `collections`, and the tombstones of rows removed for good.
    expect(r.rows.length).toBe(Object.keys(FEEDS).length + 2);
    for (const row of r.rows) expect(row.n, row.table).toBe(2);
  });

  it("moves a row up the feed on every write and keeps its tombstone time", async () => {
    const id = await one(
      `INSERT INTO categories (org_id, event_id, name, position, schema_version)
       VALUES ('org_a', (SELECT event_id FROM editions WHERE id = $1), '{"en":"Jazz"}', 0, 1) RETURNING id`,
      [ed],
    );
    const s1 = await seqOf("categories", id);
    await q("UPDATE categories SET color = '#ff0000' WHERE id = $1", [id]);
    const s2 = await seqOf("categories", id);
    expect(s2 > s1).toBe(true);
    await del("categories", id);
    const [r] = await q("SELECT deleted_at = updated_at AS same FROM categories WHERE id = $1", [
      id,
    ]);
    expect(r!.same).toBe(true);
  });
});

describe("participants feed", () => {
  it("touches a participant's live lineup entries on every write of it", async () => {
    const p = await participant("Ada");
    const live = await lineup(p);
    const [ed2] = await q<{ id: string }>(
      "INSERT INTO editions (org_id, event_id, time_zone, schema_version) VALUES ('org_a', $1, 'Europe/Paris', 1) RETURNING id",
      [ev],
    );
    const gone = await one(
      `INSERT INTO lineup_entries (org_id, event_id, edition_id, participant_id, position, status, schema_version)
       VALUES ('org_a', $1, $2, $3, 0, 'published', 1) RETURNING id`,
      [ev, ed2!.id, p],
    );
    await del("lineup_entries", gone);
    const [liveBefore, goneBefore] = [
      await seqOf("lineup_entries", live),
      await seqOf("lineup_entries", gone),
    ];

    await q("UPDATE participants SET sort_name = 'Z' WHERE id = $1", [p]);
    expect((await seqOf("lineup_entries", live)) > liveBefore).toBe(true);
    expect(await seqOf("lineup_entries", gone)).toBe(goneBefore);
  });

  it("allows a participant once per edition among live entries", async () => {
    const p = await participant("Once");
    const e = await lineup(p);
    expect(await pgCode(lineup(p))).toBe("23505");
    await del("lineup_entries", e);
    await lineup(p);
  });

  it("touches the sessions naming a participant when its name, picture or tags change", async () => {
    const p = await participant("Bea");
    const s = await session();
    await names(s, p);
    let before = await seqOf("sessions", s);

    // Another field: the session item does not change.
    await q("UPDATE participants SET sort_name = 'B' WHERE id = $1", [p]);
    expect(await seqOf("sessions", s)).toBe(before);

    for (const change of [
      `name = '{"en":"Beatrice"}'`,
      `image_id = '${await media()}'`,
      `tag_ids = '{${await tag()}}'`,
    ]) {
      await q(`UPDATE participants SET ${change} WHERE id = $1`, [p]);
      const after = await seqOf("sessions", s);
      expect(after > before, change).toBe(true);
      before = after;
    }
  });

  it("touches the sessions and activity entries of its edition when a lineup entry's public state or tags change", async () => {
    const p = await participant("Lou");
    const s = await session();
    await names(s, p, "support");
    const a = await activity("Talk");
    const ae = await activityEntry(a);
    await q(
      `INSERT INTO activity_participants (org_id, event_id, activity_id, participant_id, position)
       VALUES ('org_a', $1, $2, $3, 1)`,
      [ev, a, p],
    );
    const seqs = async () => [await seqOf("sessions", s), await seqOf("activity_entries", ae)];
    let before = await seqs();
    const e = await lineup(p);
    const t = await tag();
    for (const change of [
      "",
      "status = 'draft'",
      "published_at = now() + interval '1 hour'",
      `tag_ids = '{${t}}'`,
      "deleted_at = now()",
    ]) {
      if (change) await q(`UPDATE lineup_entries SET ${change} WHERE id = $1`, [e]);
      const after = await seqs();
      expect(after[0]! > before[0]! && after[1]! > before[1]!, change).toBe(true);
      before = after;
    }
    // Its position is not part of a session or an activity item.
    const e2 = await lineup(p);
    before = await seqs();
    await q("UPDATE lineup_entries SET position = 7 WHERE id = $1", [e2]);
    expect(await seqs()).toEqual(before);
  });

  it("touches a session when its participants change", async () => {
    const p = await participant("Cy");
    const s = await session();
    const s0 = await seqOf("sessions", s);
    await names(s, p);
    const s1 = await seqOf("sessions", s);
    expect(s1 > s0).toBe(true);
    await q("UPDATE session_participants SET position = 1 WHERE session_id = $1", [s]);
    const s2 = await seqOf("sessions", s);
    expect(s2 > s1).toBe(true);
    await q("DELETE FROM session_participants WHERE session_id = $1", [s]);
    expect((await seqOf("sessions", s)) > s2).toBe(true);
  });

  it("deleting a participant tombstones its entries, leaves its sessions and frees its members", async () => {
    const group = await participant("Band");
    const member = await participant("Drummer");
    await q("UPDATE participants SET member_of_id = $1 WHERE id = $2", [group, member]);
    const entry = await lineup(group);
    const s = await session({ en: "Gig" });
    await names(s, group);
    const before = { s: await seqOf("sessions", s), member: await seqOf("participants", member) };

    await del("participants", group);

    const [e] = await q(
      "SELECT deleted_at IS NOT NULL AS deleted FROM lineup_entries WHERE id = $1",
      [entry],
    );
    expect(e!.deleted).toBe(true);
    expect(
      await q("SELECT 1 FROM session_participants WHERE participant_id = $1", [group]),
    ).toEqual([]);
    expect((await seqOf("sessions", s)) > before.s).toBe(true);
    const [m] = await q("SELECT member_of_id FROM participants WHERE id = $1", [member]);
    expect(m!.member_of_id).toBeNull();
    expect((await seqOf("participants", member)) > before.member).toBe(true);
  });
});

describe("activities feed", () => {
  it("touches an activity's live entries on every write of it, and tombstones them with it", async () => {
    const a = await activity("Film");
    const e = await activityEntry(a);
    const before = await seqOf("activity_entries", e);
    await q("UPDATE activities SET duration_minutes = 90 WHERE id = $1", [a]);
    expect((await seqOf("activity_entries", e)) > before).toBe(true);
    await del("activities", a);
    const [r] = await q(
      "SELECT deleted_at IS NOT NULL AS deleted FROM activity_entries WHERE id = $1",
      [e],
    );
    expect(r!.deleted).toBe(true);
  });

  it("allows an activity once per edition among live entries", async () => {
    const a = await activity("Once");
    const e = await activityEntry(a);
    expect(await pgCode(activityEntry(a))).toBe("23505");
    await del("activity_entries", e);
    await activityEntry(a);
  });

  it("lists a participant once per role in an activity", async () => {
    const a = await activity("Duo");
    const p = await participant("Gil");
    const add = (position: number, role: string | null) =>
      q(
        `INSERT INTO activity_participants (org_id, event_id, activity_id, participant_id, role, position)
         VALUES ('org_a', $1, $2, $3, $4, $5)`,
        [ev, a, p, role, position],
      );
    await add(1, "director");
    await add(2, "writer");
    await add(3, null);
    expect(await pgCode(add(4, "director"))).toBe("23505");
    expect(await pgCode(add(4, null))).toBe("23505");
  });

  it("touches the sessions naming an activity when its title, picture or tags change, or its list", async () => {
    const a = await activity("Short");
    const s = await session();
    let before = await seqOf("sessions", s);
    await shows(s, a);
    let after = await seqOf("sessions", s);
    expect(after > before).toBe(true);
    before = after;

    await q("UPDATE activities SET duration_minutes = 12 WHERE id = $1", [a]);
    expect(await seqOf("sessions", s)).toBe(before);

    for (const change of [
      `title = '{"en":"Shorter"}'`,
      `image_id = '${await media()}'`,
      `tag_ids = '{${await tag()}}'`,
    ]) {
      await q(`UPDATE activities SET ${change} WHERE id = $1`, [a]);
      after = await seqOf("sessions", s);
      expect(after > before, change).toBe(true);
      before = after;
    }
    await q("DELETE FROM session_activities WHERE session_id = $1", [s]);
    expect((await seqOf("sessions", s)) > before).toBe(true);
  });

  it("touches the sessions of its edition when an activity entry's public state or tags change", async () => {
    const a = await activity("Feature");
    const s = await session();
    await shows(s, a);
    const [ed2] = await q<{ id: string }>(
      "INSERT INTO editions (org_id, event_id, time_zone, schema_version) VALUES ('org_a', $1, 'Europe/Paris', 1) RETURNING id",
      [ev],
    );
    let before = await seqOf("sessions", s);
    // An entry in another edition is not this session's.
    await activityEntry(a, ed2!.id);
    expect(await seqOf("sessions", s)).toBe(before);

    const e = await activityEntry(a, ed, "draft");
    let after = await seqOf("sessions", s);
    expect(after > before).toBe(true);
    before = after;
    for (const change of ["status = 'published'", `tag_ids = '{${await tag()}}'`]) {
      await q(`UPDATE activity_entries SET ${change} WHERE id = $1`, [e]);
      after = await seqOf("sessions", s);
      expect(after > before, change).toBe(true);
      before = after;
    }
    await q("UPDATE activity_entries SET position = 3 WHERE id = $1", [e]);
    expect(await seqOf("sessions", s)).toBe(before);

    // The scheduled-publication job's touch: the first write after published_at.
    await q(
      "UPDATE activity_entries SET published_at = now() + interval '50 milliseconds' WHERE id = $1",
      [e],
    );
    before = await seqOf("sessions", s);
    await new Promise((r) => setTimeout(r, 80));
    await q("UPDATE activity_entries SET seq = seq WHERE id = $1", [e]);
    after = await seqOf("sessions", s);
    expect(after > before).toBe(true);
    await q("UPDATE activity_entries SET seq = seq WHERE id = $1", [e]);
    expect(await seqOf("sessions", s)).toBe(after);
  });

  it("deleting an activity takes it out of its sessions; deleting a participant out of its activities", async () => {
    const a = await activity("Gone");
    const p = await participant("Hal");
    await q(
      `INSERT INTO activity_participants (org_id, event_id, activity_id, participant_id, position)
       VALUES ('org_a', $1, $2, $3, 1)`,
      [ev, a, p],
    );
    const s = await session();
    await shows(s, a);
    let before = { s: await seqOf("sessions", s), a: await seqOf("activities", a) };
    await del("participants", p);
    expect(await q("SELECT 1 FROM activity_participants WHERE activity_id = $1", [a])).toEqual([]);
    expect((await seqOf("activities", a)) > before.a).toBe(true);
    await del("activities", a);
    expect(await q("SELECT 1 FROM session_activities WHERE session_id = $1", [s])).toEqual([]);
    expect((await seqOf("sessions", s)) > before.s).toBe(true);
  });

  it("touches the activities of a type on every write of it", async () => {
    const t = await one(
      `INSERT INTO activity_types (org_id, event_id, name, name_plural, position, schema_version)
       VALUES ('org_a', $1, '{"en":"Film"}', '{"en":"Films"}', 0, 1) RETURNING id`,
      [ev],
    );
    const a = await activity("Typed");
    await q("UPDATE activities SET activity_type_id = $1 WHERE id = $2", [t, a]);
    const before = await seqOf("activities", a);
    await q(`UPDATE activity_types SET json_schema = '{"type":"object"}' WHERE id = $1`, [t]);
    expect((await seqOf("activities", a)) > before).toBe(true);
  });
});

describe("places and partners feeds", () => {
  const place = (name: string) =>
    one(
      `INSERT INTO places (org_id, event_id, kind, name, schema_version)
       VALUES ('org_a', $1, 'stage', $2, 1) RETURNING id`,
      [ev, { en: name }],
    );
  const partner = (name: string) =>
    one(
      `INSERT INTO partners (org_id, event_id, name, schema_version)
       VALUES ('org_a', $1, $2, 1) RETURNING id`,
      [ev, { en: name }],
    );

  it("touches the live entries of a place or a partner on every write of it", async () => {
    for (const [table, entries, id, entry] of [
      ["places", "place_entries", await place("Dome"), placeEntry],
      ["partners", "partner_entries", await partner("Brewer"), partnerEntry],
    ] as const) {
      const live = await entry(id);
      const before = await seqOf(entries, live);
      await q(`UPDATE ${table} SET name = '{"en":"Renamed"}' WHERE id = $1`, [id]);
      expect((await seqOf(entries, live)) > before, table).toBe(true);
    }
  });

  it("allows a place or a partner once per edition among live entries, and in several editions", async () => {
    const pl = await place("Tent");
    const e = await placeEntry(pl);
    expect(await pgCode(placeEntry(pl))).toBe("23505");
    await del("place_entries", e);
    await placeEntry(pl);
    const [ed2] = await q(
      "INSERT INTO editions (org_id, event_id, time_zone, schema_version) VALUES ('org_a', $1, 'Europe/Paris', 1) RETURNING id",
      [ev],
    );
    await placeEntry(pl, ed2!.id);

    const pa = await partner("Bank");
    await partnerEntry(pa);
    expect(await pgCode(partnerEntry(pa))).toBe("23505");
  });

  it("deleting a place or a partner tombstones its entries; restoring it leaves them deleted", async () => {
    for (const [table, entries, id, entry] of [
      ["places", "place_entries", await place("Barn"), placeEntry],
      ["partners", "partner_entries", await partner("Radio"), partnerEntry],
    ] as const) {
      const e = await entry(id);
      await del(table, id);
      const deleted = async () =>
        (await q(`SELECT deleted_at IS NOT NULL AS deleted FROM ${entries} WHERE id = $1`, [e]))[0]!
          .deleted;
      expect(await deleted(), table).toBe(true);
      await q(`UPDATE ${table} SET deleted_at = NULL WHERE id = $1`, [id]);
      expect(await deleted(), table).toBe(true);
    }
  });

  it("an entry names a place or a partner of its edition's event only", async () => {
    const other = await one(
      `INSERT INTO events (org_id, slug, perpetual, default_locale, enabled_locales, schema_version)
       VALUES ('org_a', 'other-fest', false, 'en', '{en}', 1) RETURNING id`,
    );
    const foreign = await one(
      `INSERT INTO places (org_id, event_id, kind, name, schema_version)
       VALUES ('org_a', $1, 'stage', '{"en":"Elsewhere"}', 1) RETURNING id`,
      [other],
    );
    expect(await pgCode(placeEntry(foreign))).toBe("23503");
  });
});

describe("promos feed", () => {
  const promo = (images: Record<string, string>, partnerId: string | null = null) =>
    one(
      `INSERT INTO promos (org_id, event_id, name, partner_id, image_id, schema_version)
       VALUES ('org_a', $1, 'Banner', $2, $3, 1) RETURNING id`,
      [ev, partnerId, images],
    );
  const promoEntry = (promoId: string) =>
    one(
      `INSERT INTO promo_entries (org_id, event_id, edition_id, promo_id, placements, status, schema_version)
       VALUES ('org_a', $1, $2, $3, '[{"slot":"block","weight":1}]', 'published', 1) RETURNING id`,
      [ev, ed, promoId],
    );

  it("touches the live entries of a promo on every write of it, and tombstones them with it", async () => {
    const p = await promo({ en: await media() });
    const e = await promoEntry(p);
    const before = await seqOf("promo_entries", e);
    await q(`UPDATE promos SET name = 'Renamed' WHERE id = $1`, [p]);
    expect((await seqOf("promo_entries", e)) > before).toBe(true);
    expect(await pgCode(promoEntry(p))).toBe("23505");
    await del("promos", p);
    const [row] = await q(
      "SELECT deleted_at IS NOT NULL AS deleted FROM promo_entries WHERE id = $1",
      [e],
    );
    expect(row!.deleted).toBe(true);
  });

  it("a deleted media item leaves the locales showing it, and new alt text touches the promo", async () => {
    const a = await media();
    const b = await media();
    const p = await promo({ en: a, fr: b });
    const e = await promoEntry(p);
    const before = await seqOf("promo_entries", e);
    await q(`UPDATE media SET alt = '{"en":"A pint"}' WHERE id = $1`, [a]);
    expect((await seqOf("promo_entries", e)) > before).toBe(true);
    await del("media", b);
    const [row] = await q("SELECT image_id FROM promos WHERE id = $1", [p]);
    expect(row!.image_id).toEqual({ en: a });
  });

  it("a deleted partner leaves its promos without one, and an end comes after a start", async () => {
    const pa = await one(
      `INSERT INTO partners (org_id, event_id, name, schema_version)
       VALUES ('org_a', $1, '{"en":"Bank"}', 1) RETURNING id`,
      [ev],
    );
    const p = await promo({ en: await media() }, pa);
    await del("partners", pa);
    const [row] = await q("SELECT partner_id FROM promos WHERE id = $1", [p]);
    expect(row!.partner_id).toBeNull();
    expect(
      await pgCode(
        q(
          `INSERT INTO promo_entries (org_id, event_id, edition_id, promo_id, starts_at, ends_at, status, schema_version)
           VALUES ('org_a', $1, $2, $3, '2027-07-02T10:00:00Z', '2027-07-01T10:00:00Z', 'draft', 1)`,
          [ev, ed, p],
        ),
      ),
    ).toBe("23514");
  });
});

describe("map features feed", () => {
  const point = '{"type":"Point","coordinates":[2.35,48.85]}';
  const newMap = () =>
    one(
      `INSERT INTO maps (org_id, event_id, edition_id, name, basemap, position, status, schema_version)
       VALUES ('org_a', (SELECT event_id FROM editions WHERE id = $1), $1, '{"en":"Site"}', 'none', 0, 'published', 1) RETURNING id`,
      [ed],
    );
  const place = () =>
    one(
      `INSERT INTO places (org_id, event_id, kind, name, schema_version)
       VALUES ('org_a', (SELECT event_id FROM editions WHERE id = $1), 'stage', '{"en":"Stage"}', 1) RETURNING id`,
      [ed],
    );
  const feature = (map: string, target?: [string, string]) =>
    one(
      `INSERT INTO map_features (org_id, edition_id, map_id, geometry, target_entity, target_id, position, status, schema_version)
       VALUES ('org_a', $1, $2, $3, $4, $5, 0, 'published', 1) RETURNING id`,
      [ed, map, point, target?.[0] ?? null, target?.[1] ?? null],
    );

  it("touches a map's features when its public state changes, and only then", async () => {
    const map = await newMap();
    const f = await feature(map);
    const s0 = await seqOf("map_features", f);
    await q(`UPDATE maps SET name = '{"en":"Ground"}', zoom = 15 WHERE id = $1`, [map]);
    expect(await seqOf("map_features", f)).toBe(s0);
    await q("UPDATE maps SET status = 'draft' WHERE id = $1", [map]);
    const s1 = await seqOf("map_features", f);
    expect(s1 > s0).toBe(true);
    // The scheduled-publication job's touch: the first write after published_at.
    await q(
      "UPDATE maps SET status = 'published', published_at = now() + interval '1 hour' WHERE id = $1",
      [map],
    );
    const s2 = await seqOf("map_features", f);
    await q("UPDATE maps SET published_at = now() - interval '1 second' WHERE id = $1", [map]);
    const s3 = await seqOf("map_features", f);
    expect(s3 > s2).toBe(true);
    await q("UPDATE maps SET seq = seq WHERE id = $1", [map]);
    expect(await seqOf("map_features", f)).toBe(s3);
  });

  it("touches the features standing for a place or a custom item when theirs changes", async () => {
    const map = await newMap();
    const pl = await place();
    const f = await feature(map, ["place", pl]);
    // The place enters the edition, and its entry there changes state: both count as the place's.
    const sNone = await seqOf("map_features", f);
    const entry = await placeEntry(pl);
    const sIn = await seqOf("map_features", f);
    expect(sIn > sNone).toBe(true);
    await q("UPDATE place_entries SET position = 3 WHERE id = $1", [entry]);
    expect(await seqOf("map_features", f)).toBe(sIn);
    await q("UPDATE place_entries SET status = 'draft' WHERE id = $1", [entry]);
    const s0 = await seqOf("map_features", f);
    expect(s0 > sIn).toBe(true);
    await q(`UPDATE places SET name = '{"en":"Main"}' WHERE id = $1`, [pl]);
    expect(await seqOf("map_features", f)).toBe(s0);
    await del("places", pl);
    const s1 = await seqOf("map_features", f);
    expect(s1 > s0).toBe(true);
    const [row] = await q("SELECT deleted_at FROM map_features WHERE id = $1", [f]);
    expect(row!.deleted_at).toBeNull();

    const c = await one(
      `INSERT INTO collections (org_id, event_id, key, name, json_schema, schema_version)
       VALUES ('org_a', $1, 'booths', '{"en":"Booths"}', '{"type":"object"}', 1) RETURNING id`,
      [ev],
    );
    const item = await one(
      `INSERT INTO collection_items (org_id, event_id, collection_id, data, position, status, schema_version)
       VALUES ('org_a', $1, $2, '{}', 0, 'published', 1) RETURNING id`,
      [ev, c],
    );
    const g = await feature(map, ["collection:booths", item]);
    const g0 = await seqOf("map_features", g);
    await q("UPDATE collection_items SET edition_id = $1 WHERE id = $2", [ed, item]);
    expect((await seqOf("map_features", g)) > g0).toBe(true);
  });

  it("holds one live feature per target on a map", async () => {
    const map = await newMap();
    const pl = await place();
    const f = await feature(map, ["place", pl]);
    expect(await pgCode(feature(map, ["place", pl]))).toBe("23505");
    await del("map_features", f);
    await feature(map, ["place", pl]);
    await feature(await newMap(), ["place", pl]);
    // A target names both its kind and its item, or neither.
    expect(
      await pgCode(
        q(
          `INSERT INTO map_features (org_id, edition_id, map_id, geometry, target_id, position, status, schema_version)
           VALUES ('org_a', $1, $2, $3, $4, 0, 'draft', 1)`,
          [ed, map, point, pl],
        ),
      ),
    ).toBe("23514");
  });
});

describe("deleting what others reference", () => {
  it("a place: sessions lose it, child places lose their parent", async () => {
    const venue = await one(
      `INSERT INTO places (org_id, event_id, kind, name, schema_version)
       VALUES ('org_a', (SELECT event_id FROM editions WHERE id = $1), 'venue', '{"en":"Park"}', 1) RETURNING id`,
      [ed],
    );
    const stage = await one(
      `INSERT INTO places (org_id, event_id, kind, parent_id, name, schema_version)
       VALUES ('org_a', (SELECT event_id FROM editions WHERE id = $1), 'stage', $2, '{"en":"Main"}', 1) RETURNING id`,
      [ed, venue],
    );
    const s = await session({ en: "Set" });
    await q("UPDATE sessions SET place_id = $1 WHERE id = $2", [venue, s]);
    const before = await seqOf("sessions", s);

    await del("places", venue);

    const [row] = await q("SELECT place_id FROM sessions WHERE id = $1", [s]);
    expect(row).toEqual({ place_id: null });
    expect((await seqOf("sessions", s)) > before).toBe(true);
    const [st] = await q("SELECT parent_id FROM places WHERE id = $1", [stage]);
    expect(st!.parent_id).toBeNull();
  });

  it("a category: sessions lose it", async () => {
    const t = await one(
      `INSERT INTO categories (org_id, event_id, name, position, schema_version)
       VALUES ('org_a', (SELECT event_id FROM editions WHERE id = $1), '{"en":"Rock"}', 0, 1) RETURNING id`,
      [ed],
    );
    const s = await session({ en: "Set" });
    await q("UPDATE sessions SET category_id = $1 WHERE id = $2", [t, s]);
    const before = await seqOf("sessions", s);
    await del("categories", t);
    const [r] = await q("SELECT category_id FROM sessions WHERE id = $1", [s]);
    expect(r).toEqual({ category_id: null });
    expect((await seqOf("sessions", s)) > before).toBe(true);
  });

  it("a tag, deleted or removed: every tag_ids array drops it", async () => {
    const [t1, t2, keep] = [await tag(), await tag(), await tag()];
    const p = await participant("Dee");
    await q("UPDATE participants SET tag_ids = $1 WHERE id = $2", [[t1, keep, t2], p]);
    const s = await session({ en: "Set" });
    await q("UPDATE sessions SET tag_ids = $1 WHERE id = $2", [[t1, keep], s]);
    const faq = await one(
      `INSERT INTO faqs (org_id, event_id, question, answer, tag_ids, position, status, schema_version)
       VALUES ('org_a', $1, '{"en":"Q"}', '{"en":"A"}', $2, 0, 'published', 1) RETURNING id`,
      [ev, [t2]],
    );
    const before = await seqOf("sessions", s);

    await del("tags", t1);
    const [pr] = await q("SELECT tag_ids FROM participants WHERE id = $1", [p]);
    expect(pr!.tag_ids).toEqual([keep, t2]);
    const [sr] = await q("SELECT tag_ids FROM sessions WHERE id = $1", [s]);
    expect(sr!.tag_ids).toEqual([keep]);
    expect((await seqOf("sessions", s)) > before).toBe(true);

    await q("DELETE FROM tags WHERE id = $1", [t2]);
    const [pr2] = await q("SELECT tag_ids FROM participants WHERE id = $1", [p]);
    expect(pr2!.tag_ids).toEqual([keep]);
    const [fr] = await q("SELECT tag_ids FROM faqs WHERE id = $1", [faq]);
    expect(fr!.tag_ids).toEqual([]);

    const partner = await one(
      `INSERT INTO partners (org_id, event_id, name, schema_version)
       VALUES ('org_a', $1, '{"en":"Tiered"}', 1) RETURNING id`,
      [ev],
    );
    const tier = await partnerEntry(partner, [keep]);
    await del("tags", keep);
    const [er] = await q("SELECT tag_ids FROM partner_entries WHERE id = $1", [tier]);
    expect(er!.tag_ids).toEqual([]);
  });

  it("a media item: every reference to it is cleared", async () => {
    const m = await media();
    const p = await participant("Eve");
    await q("UPDATE participants SET image_id = $1 WHERE id = $2", [m, p]);
    const partner = await one(
      `INSERT INTO partners (org_id, event_id, name, logo_id, schema_version)
       VALUES ('org_a', (SELECT event_id FROM editions WHERE id = $1), '{"en":"Co"}', $2, 1) RETURNING id`,
      [ed, m],
    );
    const before = await seqOf("partners", partner);
    await del("media", m);
    const [pr] = await q("SELECT image_id FROM participants WHERE id = $1", [p]);
    expect(pr!.image_id).toBeNull();
    const [pa] = await q("SELECT logo_id FROM partners WHERE id = $1", [partner]);
    expect(pa).toEqual({ logo_id: null });
    expect((await seqOf("partners", partner)) > before).toBe(true);
  });

  it("a place or a media item: maps and features lose them", async () => {
    const venue = await one(
      `INSERT INTO places (org_id, event_id, kind, name, schema_version)
       VALUES ('org_a', (SELECT event_id FROM editions WHERE id = $1), 'venue', '{"en":"Hall"}', 1) RETURNING id`,
      [ed],
    );
    const [plan, keep, icon] = [await media(), await media(), await media()];
    const overlay = (id: string, imageId: string) => ({
      id,
      imageId: imageId.toUpperCase(),
      corners: [
        [0, 1],
        [1, 1],
        [1, 0],
        [0, 0],
      ],
    });
    const map = await one(
      `INSERT INTO maps (org_id, event_id, edition_id, name, place_id, basemap, overlays, position, status, schema_version)
       VALUES ('org_a', (SELECT event_id FROM editions WHERE id = $1), $1, '{"en":"Hall"}', $2, 'none', $3, 0, 'published', 1) RETURNING id`,
      [ed, venue, JSON.stringify([overlay("a", plan), overlay("b", keep)])],
    );
    const f = await one(
      `INSERT INTO map_features (org_id, edition_id, map_id, geometry, icon_id, position, status, schema_version)
       VALUES ('org_a', $1, $2, '{"type":"Point","coordinates":[0,0]}', $3, 0, 'published', 1) RETURNING id`,
      [ed, map, icon],
    );
    await del("places", venue);
    const [m1] = await q("SELECT place_id FROM maps WHERE id = $1", [map]);
    expect(m1!.place_id).toBeNull();

    const before = await seqOf("maps", map);
    await del("media", plan);
    const [m2] = await q("SELECT overlays FROM maps WHERE id = $1", [map]);
    expect(m2!.overlays.map((o: { id: string }) => o.id)).toEqual(["b"]);
    expect((await seqOf("maps", map)) > before).toBe(true);
    await del("media", icon);
    const [fr] = await q("SELECT icon_id FROM map_features WHERE id = $1", [f]);
    expect(fr!.icon_id).toBeNull();
  });

  it("a hard delete of a referenced place is refused", async () => {
    const pl = await one(
      `INSERT INTO places (org_id, event_id, kind, name, schema_version)
       VALUES ('org_a', (SELECT event_id FROM editions WHERE id = $1), 'room', '{"en":"R"}', 1) RETURNING id`,
      [ed],
    );
    const s = await session({ en: "Set" });
    await q("UPDATE sessions SET place_id = $1 WHERE id = $2", [pl, s]);
    expect(await pgCode(q("DELETE FROM places WHERE id = $1", [pl]))).toBe("23503");
  });
});

describe("slugs", () => {
  const page = (slug: object) =>
    one(
      `INSERT INTO pages (org_id, event_id, slug, title, position, status, schema_version)
       VALUES ('org_a', $1, $2, '{"en":"T"}', 0, 'draft', 1) RETURNING id`,
      [ev, slug],
    );
  const lookup = (locale: string, slug: string) =>
    q<{ entity_id: string }>(
      `SELECT entity_id FROM slugs WHERE event_id = $1 AND entity_type = 'page' AND locale = $2 AND slug = $3`,
      [ev, locale, slug],
    );

  it("finds a page by event, locale and slug", async () => {
    const id = await page({ en: "schedule", fr: "programme" });
    expect(await lookup("fr", "programme")).toEqual([{ entity_id: id }]);
    expect(await lookup("en", "programme")).toEqual([]);
    await q(`UPDATE pages SET slug = '{"en":"timetable","fr":"programme"}' WHERE id = $1`, [id]);
    expect(await lookup("en", "schedule")).toEqual([]);
    expect(await lookup("en", "timetable")).toEqual([{ entity_id: id }]);
  });

  it("keeps a slug unique per event, locale and kind until its page is deleted", async () => {
    const id = await page({ en: "about" });
    expect(await pgCode(page({ en: "about" }))).toBe("23505");
    // Another locale, or an article, may use it.
    await page({ fr: "about" });
    await one(
      `INSERT INTO articles (org_id, event_id, slug, title, status, schema_version)
       VALUES ('org_a', $1, '{"en":"about"}', '{"en":"T"}', 'draft', 1) RETURNING id`,
      [ev],
    );
    await del("pages", id);
    expect(await lookup("en", "about")).toEqual([]);
    await page({ en: "about" });
  });
});

describe("translation state", () => {
  it("is dropped with its entity", async () => {
    const p = await participant("Fay");
    const state = (locale: string, extra: [string | null, string | null] = [null, null]) =>
      q(
        `INSERT INTO translation_state (org_id, event_id, entity_type, entity_id, field, locale,
           value_hash, source_locale, source_hash, origin)
         VALUES ('org_a', $1, 'participant', $2, 'bio', $3, 'h', $4, $5, 'mcp')`,
        [ev, p, locale, ...extra],
      );
    await state("en");
    await state("fr", ["en", "h0"]);
    // Outdated: fr was translated from a different en text.
    const outdated = await q(
      `SELECT t.entity_id FROM translation_state t JOIN translation_state s
         ON s.org_id = t.org_id AND s.entity_type = t.entity_type AND s.entity_id = t.entity_id
        AND s.field = t.field AND s.locale = t.source_locale
       WHERE t.event_id = $1 AND t.locale = 'fr' AND s.value_hash <> t.source_hash`,
      [ev],
    );
    expect(outdated).toEqual([{ entity_id: p }]);
    expect(await pgCode(state("de", ["en", null]))).toBe("23514");

    await del("participants", p);
    expect(await q("SELECT 1 FROM translation_state WHERE entity_id = $1", [p])).toEqual([]);
  });
});

describe("glossary", () => {
  it("keeps a term or translates it per locale, not both", async () => {
    await q(
      `INSERT INTO glossary_terms (org_id, term, keep_locales, translations)
       VALUES ('org_a', 'Main Stage', '{de}', '{"fr":"Grande scène"}')`,
    );
    expect(
      await pgCode(
        q(
          `INSERT INTO glossary_terms (org_id, term, keep_locales, translations)
           VALUES ('org_a', 'Food court', '{fr}', '{"fr":"Restauration"}')`,
        ),
      ),
    ).toBe("23514");
  });
});
