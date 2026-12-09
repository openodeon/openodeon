// Website storage: `live_item`, the narrowed `pages` notification, append-only versions
// and the snapshot index.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureAppRole } from "../src/roles.ts";
import { migrate } from "../src/runner.ts";
import { asUser, freshDatabase } from "./helpers.ts";

let owner: pg.Pool;
let app: pg.Pool;
let listener: pg.Client;
let ev = "";
const heard: string[] = [];
const before: Record<string, { seq: string; updated_at: string }> = {};

/** Runs `fn` as the server's role in one transaction scoped to org_a. */
async function inOrg<T>(
  fn: (q: (text: string, params?: unknown[]) => Promise<any[]>) => Promise<T>,
): Promise<T> {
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
const q = (text: string, params?: unknown[]) => inOrg((x) => x(text, params));

async function pgCode(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (err) {
    return (err as { code?: string }).code;
  }
  return undefined;
}

const page = (slug: string, status: string, publishedAt: string | null, deleted = false) =>
  q(
    `INSERT INTO pages (org_id, event_id, slug, title, noindex, position, status, published_at,
       deleted_at, schema_version)
     VALUES ('org_a', $1, $2, $3, $4, 1, $5, $6, $7, 1) RETURNING id`,
    [
      ev,
      { en: slug },
      { en: slug, fr: `${slug} fr` },
      slug === "live" ? true : null,
      status,
      publishedAt,
      deleted ? new Date() : null,
    ],
  ).then((r) => r[0].id as string);

/** Notifications are delivered at commit; one round trip later they have arrived. */
async function settle() {
  await listener.query("SELECT 1");
  await new Promise((r) => setTimeout(r, 50));
}

const ids: Record<string, string> = {};

beforeAll(async () => {
  const url = await freshDatabase();
  await migrate(url);
  await ensureAppRole(url, { user: "odeon_test_sites_app", password: "app-pw" });
  owner = new pg.Pool({ connectionString: url });
  await owner.query(
    "INSERT INTO organizations (id, name, slug, created_at) VALUES ('org_a', 'A', 'a', now())",
  );
  app = new pg.Pool({ connectionString: asUser(url, "odeon_test_sites_app", "app-pw") });
  ev = (
    await q(
      `INSERT INTO events (org_id, slug, perpetual, default_locale, enabled_locales, schema_version)
       VALUES ('org_a', 'fest', false, 'en', '{en,fr}', 1) RETURNING id`,
    )
  )[0].id;
  ids.live = await page("live", "published", null);
  ids.past = await page("past", "published", "2020-01-02T03:04:05.5Z");
  ids.draft = await page("draft", "draft", null);
  ids.later = await page("later", "published", "2999-01-01T00:00:00Z");
  ids.gone = await page("gone", "published", null, true);
  // The page that is part of the live version.
  await q("UPDATE pages SET live_item = $2 WHERE id = $1", [ids.live, { id: ids.live }]);
  for (const r of await q(
    "SELECT id, seq::text AS seq, updated_at::text AS updated_at FROM pages",
  )) {
    before[r.id] = { seq: r.seq, updated_at: r.updated_at };
  }
  listener = new pg.Client({ connectionString: url });
  await listener.connect();
  listener.on("notification", (m) => heard.push(m.payload ?? ""));
  await listener.query("LISTEN odeon_feed");
});

afterAll(async () => {
  await listener?.end();
  await app?.end();
  await owner?.end();
});

describe("the pages notification", () => {
  it("is not sent for a draft save, which still moves the row up the feed", async () => {
    heard.length = 0;
    await q("UPDATE pages SET title = $2, blocks = $3 WHERE id = $1", [
      ids.live,
      { en: "changed" },
      JSON.stringify([{ id: "a", type: "richText@1", props: {} }]),
    ]);
    await q("UPDATE pages SET live_item = live_item WHERE id = $1", [ids.live]);
    await settle();
    expect(heard).toEqual([]);
    const [r] = await q("SELECT seq::text AS seq FROM pages WHERE id = $1", [ids.live]);
    expect(BigInt(r.seq)).toBeGreaterThan(BigInt(before[ids.live!]!.seq));
  });

  it("is sent once per transaction when live_item changes", async () => {
    heard.length = 0;
    await inOrg(async (x) => {
      await x("UPDATE pages SET live_item = $2 WHERE id = $1", [ids.draft, { id: ids.draft }]);
      await x("UPDATE pages SET live_item = NULL WHERE id = $1", [ids.live]);
    });
    await settle();
    expect(heard.map((p) => JSON.parse(p))).toEqual([
      { scope: "event", id: ev, collection: "pages", xid: expect.stringMatching(/^\d+$/) },
    ]);
  });
});

describe("draft pages", () => {
  it("creating, removing and purging a page that is not live sends nothing", async () => {
    heard.length = 0;
    const id = await page("fresh", "draft", null);
    await q("UPDATE pages SET deleted_at = now() WHERE id = $1", [id]);
    await q("DELETE FROM pages WHERE id = $1", [id]);
    await settle();
    expect(heard).toEqual([]);
  });

  it("a page that enters or leaves the live version still notifies", async () => {
    heard.length = 0;
    const id = await page("entering", "published", null);
    await q("UPDATE pages SET live_item = $2 WHERE id = $1", [id, { id }]);
    await settle();
    expect(heard.map((p) => JSON.parse(p))).toEqual([
      { scope: "event", id: ev, collection: "pages", xid: expect.stringMatching(/^\d+$/) },
    ]);
    heard.length = 0;
    await q("UPDATE pages SET live_item = NULL WHERE id = $1", [id]);
    await settle();
    expect(heard.map((p) => JSON.parse(p))).toEqual([
      { scope: "event", id: ev, collection: "pages", xid: expect.stringMatching(/^\d+$/) },
    ]);
  });
});

describe("versions and the snapshot index", () => {
  it("a site names a version of its own event as live, and a version is never rewritten", async () => {
    await q(
      "INSERT INTO sites (org_id, event_id, doc, schema_version) VALUES ('org_a', $1, '{}', 1)",
      [ev],
    );
    expect(await pgCode(q("UPDATE sites SET live_version = 1 WHERE event_id = $1", [ev]))).toBe(
      "23503",
    );
    await q(
      `INSERT INTO site_versions (org_id, event_id, version, body, schema_version, content_hash,
         diff_summary) VALUES ('org_a', $1, 1, '{}', 1, $2, '{}')`,
      [ev, "0".repeat(64)],
    );
    await q("UPDATE sites SET live_version = 1 WHERE event_id = $1", [ev]);
    expect(await pgCode(q("UPDATE site_versions SET note = 'x'"))).toBe("42501");
    expect(await pgCode(q("DELETE FROM site_versions"))).toBe("42501");
    expect(
      await pgCode(
        q(
          "INSERT INTO sites (org_id, event_id, doc, schema_version) VALUES ('org_a', $1, '{}', 1)",
          [ev],
        ),
      ),
    ).toBe("23505");
  });

  it("a removed site document takes its translation state with it", async () => {
    const [site] = await q("SELECT id FROM sites WHERE event_id = $1", [ev]);
    await q(
      `INSERT INTO translation_state (org_id, event_id, entity_type, entity_id, field, locale,
         value_hash, origin) VALUES ('org_a', $1, 'site', $2, 'title', 'en', 'h', 'api')`,
      [ev, site.id],
    );
    await q("DELETE FROM sites WHERE id = $1", [site.id]);
    expect(await q("SELECT 1 FROM translation_state WHERE entity_type = 'site'")).toEqual([]);
  });

  it("the snapshot index keeps one name per key and names a stored snapshot", async () => {
    const name = "a".repeat(64);
    const key = "b".repeat(64);
    const insert = () =>
      q(
        `INSERT INTO layout_snapshot_index (org_id, event_id, key, name) VALUES ('org_a', $1, $2, $3)
         ON CONFLICT (org_id, event_id, key) DO NOTHING RETURNING key`,
        [ev, key, name],
      );
    expect(await pgCode(insert())).toBe("23503");
    await q(
      `INSERT INTO layout_snapshots (org_id, name, event_id, proto, schema_version, locale, caps_hash, body)
       VALUES ('org_a', $1, $2, 3, 1, 'en', 'c', '{}')`,
      [name, ev],
    );
    expect(await insert()).toHaveLength(1);
    expect(await insert()).toHaveLength(0);
  });
});
