// The website over /v1: the site document, pages and their blocks, slug rules, the
// publish transaction, rollback and unpublish, the `pages` feed from the live version, the
// narrowed notification, the pointer per surface with its index, and permissions per role.
import { createHash } from "node:crypto";
import { layoutSnapshotSchema, type LayoutSnapshot } from "@openodeon/schema";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { feedSettled, json, sliceServer, type SliceServer } from "./helpers.ts";

let s: SliceServer;
let listener: pg.Client;
const heard: { scope: string; id: string; collection: string }[] = [];
let eventId = "";
let editionId = "";
let home = "";
let about = "";
let mediaId = "";
let placeId = "";

type Body = Record<string, any>;
const call = async (method: string, path: string, body?: unknown, o: Body = {}) => {
  const res = await s.request(path, {
    method,
    cookie: o.cookie ?? s.cookie,
    ...(body === undefined ? {} : { json: body }),
    headers: o.headers,
  });
  return { status: res.status, body: (await res.json().catch(() => null)) as Body, res };
};
const get = (path: string, o?: Body) => call("GET", path, undefined, o);
const post = (path: string, body: unknown = {}, o?: Body) => call("POST", path, body, o);
const patch = (path: string, body: unknown, o?: Body) => call("PATCH", path, body, o);
const ok = async (p: ReturnType<typeof call>) => {
  const r = await p;
  expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
  return r.body;
};
const site = () => `/v1/site?event=${eventId}`;
const text = (id: string, body: Body = { en: "Hello", fr: "Bonjour" }) => ({
  id,
  type: "richText@1",
  props: { body },
});

/** Notifications are delivered at commit; one round trip later they have arrived. */
async function settled() {
  await listener.query("SELECT 1");
  await new Promise((r) => setTimeout(r, 60));
}

async function pagesFeed(since?: string) {
  await feedSettled(s.pool);
  const res = await s.request(
    `/v1/feeds/pages?edition=${editionId}&locale=fr${since ? `&since=${since}` : ""}`,
  );
  expect(res.status).toBe(200);
  return json<{ cursor: string; upserts: Body[]; tombstones: Body[] }>(res);
}

const pointer = (query: string) => s.request(`/v1/snapshots/current?slug=site-fest&${query}`);
async function snapshot(name: string) {
  const res = await s.request(`/v1/snapshots/${name}`);
  expect(res.status).toBe(200);
  const body = await res.text();
  expect(createHash("sha256").update(body).digest("hex")).toBe(name);
  return layoutSnapshotSchema.parse(JSON.parse(body)) as LayoutSnapshot;
}
const count = async (table: string) =>
  Number((await s.pool.query(`SELECT count(*) AS n FROM ${table}`)).rows[0].n);

beforeAll(async () => {
  s = await sliceServer("site-org");
  // The server's role sees rows only inside an organization: counts in these tests run as owner.
  s.pool = new pg.Pool({ connectionString: s.ownerUrl }) as never;
  eventId = (
    await ok(
      post("/v1/events", {
        name: { en: "Fest" },
        slug: "site-fest",
        perpetual: false,
        locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
      }),
    )
  ).id;
  editionId = (
    await ok(
      post(`/v1/editions?event=${eventId}`, {
        timeZone: "Europe/Paris",
        name: { en: "2027" },
        startsOn: "2027-07-09",
        endsOn: "2027-07-11",
        dayStartsAt: "06:00",
      }),
    )
  ).id;
  placeId = (
    await ok(post(`/v1/places?event=${eventId}`, { name: { en: "Main stage" }, kind: "stage" }))
  ).id;
  const file = await s.pool.query(
    `INSERT INTO files (org_id, key, content_type, size, sha256)
     VALUES ($1, 'site/test.png', 'image/png', 10, $2) RETURNING id`,
    [s.orgId, "0".repeat(64)],
  );
  mediaId = (
    await ok(post("/v1/media", { fileId: file.rows[0].id, contentType: "image/png", size: 10 }))
  ).id;
  listener = new pg.Client({ connectionString: s.ownerUrl });
  await listener.connect();
  listener.on("notification", (m) => heard.push(JSON.parse(m.payload ?? "{}")));
  await listener.query("LISTEN odeon_feed");
});

afterAll(async () => {
  await listener?.end();
  await (s?.pool as unknown as pg.Pool)?.end();
  await s?.close();
});

describe("pages and their blocks", () => {
  it("a page holds blocks, checked against the stored schema", async () => {
    const created = await ok(
      post(`/v1/pages?event=${eventId}`, {
        slug: { en: "home", fr: "accueil" },
        title: { en: "Home", fr: "Accueil" },
        blocks: [
          {
            id: "hero",
            type: "hero@1",
            props: { heading: { en: "Welcome", fr: "Bienvenue" }, imageId: mediaId },
          },
        ],
      }),
    );
    home = created.id;
    expect(created.status).toBe("draft");
    expect(created.blocks).toHaveLength(1);
    about = (
      await ok(
        post(`/v1/pages?event=${eventId}`, { slug: { en: "about" }, title: { en: "About" } }),
      )
    ).id;
    expect((await ok(get(`/v1/pages/${about}`))).blocks).toBeUndefined();

    const bad = await patch(`/v1/pages/${about}`, {
      blocks: [{ id: "v", type: "video@1", props: { url: "nope" } }],
    });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toMatchObject({ code: "invalid_body" });
    expect(bad.body.error.field).toMatch(/^blocks/);
    const nested = await patch(`/v1/pages/${about}`, {
      blocks: [
        {
          id: "s",
          type: "section@1",
          props: {},
          children: [{ id: "s2", type: "section@1", props: {}, children: [] }],
        },
      ],
    });
    expect(nested.status).toBe(400);
    const twice = await patch(`/v1/pages/${about}`, { blocks: [text("a"), text("a")] });
    expect(twice.status).toBe(400);
  });

  it("checks the pages, items and media that props name, with the prop's path", async () => {
    const missing = "00000000-0000-4000-8000-00000000dead";
    const button = (link: Body) => ({ id: "b", type: "button@1", props: { link } });
    const refuse = async (blocks: unknown[], path: string) => {
      const res = await patch(`/v1/pages/${about}`, { blocks });
      expect(res.status, JSON.stringify(res.body)).toBe(422);
      expect(res.body.error).toEqual({ code: "reference_not_found", field: "blocks", path });
    };
    await refuse([button({ kind: "page", pageId: missing })], "/0/props/link/pageId");
    await refuse(
      [text("a"), button({ kind: "entity", entity: "place", id: missing })],
      "/1/props/link/id",
    );
    await refuse(
      [
        {
          id: "s",
          type: "section@1",
          props: {},
          children: [{ id: "h", type: "hero@1", props: { imageId: missing } }],
        },
      ],
      "/0/children/0/props/imageId",
    );
    // Markdown destinations are read like links, in every locale; a `form` block names a form.
    await refuse([text("md", { en: "Fine", fr: `[Infos](page:${missing})` })], "/0/props/body/fr");
    await refuse([text("md", { en: `![Map](media:${missing})` })], "/0/props/body/en");
    await refuse([text("md", { en: `See [her](participant:${missing}).` })], "/0/props/body/en");
    await refuse([{ id: "f", type: "form@1", props: { formId: missing } }], "/0/props/formId");
    // Text that only looks like a reference, outside a destination, names nothing.
    await ok(patch(`/v1/pages/${about}`, { blocks: [text("md", { en: `page:${missing}` })] }));
    await ok(
      patch(`/v1/pages/${about}`, {
        blocks: [text("md", { en: `[Home](page:${home}) ![Pic](media:${mediaId})` })],
      }),
    );
    // A link to a draft page is allowed, and so is a page linking to itself.
    await ok(
      patch(`/v1/pages/${about}`, {
        blocks: [
          button({ kind: "page", pageId: home }),
          {
            id: "p",
            type: "button@1",
            props: { link: { kind: "entity", entity: "place", id: placeId } },
          },
          { id: "self", type: "button@1", props: { link: { kind: "page", pageId: about } } },
        ],
      }),
    );
  });
});

describe("block operations", () => {
  const blocks = (page: Body) =>
    (page.blocks ?? []).map((b: Body) =>
      b.children ? `${b.id}(${b.children.map((c: Body) => c.id).join(",")})` : b.id,
    );
  let version = "";
  const op = async (method: string, path: string, body?: unknown, ifMatch = version) => {
    const r = await call(method, `/v1/page-blocks/${home}${path}`, body, {
      headers: ifMatch ? { "if-match": `"${ifMatch}"` } : {},
    });
    if (r.status === 200) version = r.body.updatedAt;
    return r;
  };

  it("add, update, move and remove a block by id, with the page's version", async () => {
    await ok(patch(`/v1/pages/${home}`, { blocks: null }));
    version = (await ok(get(`/v1/pages/${home}`))).updatedAt;
    const first = await op("POST", "", { block: text("a") });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.res.headers.get("etag")).toBe(`"${first.body.updatedAt}"`);
    await op("POST", "", {
      block: { type: "section@1", props: {}, children: [{ type: "richText@1", props: {} }] },
      position: 0,
    });
    const page = await ok(get(`/v1/pages/${home}`));
    const section = page.blocks[0];
    expect(section.id).toMatch(/^[A-Za-z0-9_-]{12}$/);
    expect(section.children[0].id).toMatch(/^[A-Za-z0-9_-]{12}$/);
    const child = section.children[0].id;
    await op("POST", "", { block: text("b"), parentId: section.id, position: 0 });
    expect(blocks(await ok(get(`/v1/pages/${home}`)))).toEqual([`${section.id}(b,${child})`, "a"]);

    const stale = await op("POST", "", { block: text("late") }, "2020-01-01T00:00:00Z");
    expect(stale.status).toBe(412);
    expect(stale.body.error.code).toBe("version_mismatch");

    const updated = await op("PATCH", "/b", {
      props: { body: { fr: "Salut", en: null }, heading: { en: "Title" } },
      variant: "centered",
      moments: ["before"],
    });
    expect(updated.body.blocks[0].children[0]).toEqual({
      id: "b",
      type: "richText@1",
      variant: "centered",
      props: { body: { fr: "Salut" }, heading: { en: "Title" } },
      moments: ["before"],
    });
    expect((await op("PATCH", "/b", { variant: "nope" })).status).toBe(400);
    expect((await op("PATCH", "/zzz", { variant: null })).body.error.code).toBe("block_not_found");

    const moved = await op("POST", "/b/move", { position: 9 });
    expect(blocks(moved.body)).toEqual([`${section.id}(${child})`, "a", "b"]);
    const into = await op("POST", "/a/move", { parentId: section.id });
    expect(blocks(into.body)).toEqual([`${section.id}(${child},a)`, "b"]);
    const wrong = await op("POST", "/b/move", { parentId: "nope" });
    expect(wrong.status).toBe(422);
    expect(wrong.body.error).toMatchObject({ code: "parent_not_found" });
    // A section cannot hold a section: the stored schema refuses the result.
    const nested = await op("POST", "", {
      block: { id: "inner", type: "section@1", props: {} },
      parentId: section.id,
    });
    expect(nested.status).toBe(400);

    const removed = await op("DELETE", `/${section.id}`);
    expect(blocks(removed.body)).toEqual(["b"]);
    expect((await op("DELETE", "/b")).body.blocks).toBeUndefined();
    expect((await op("DELETE", "/b")).status).toBe(404);
    const ref = await op("POST", "", {
      block: { type: "hero@1", props: { imageId: "00000000-0000-4000-8000-00000000dead" } },
    });
    expect(ref.body.error).toMatchObject({ code: "reference_not_found", field: "blocks" });

    const audit = await s.pool.query(
      `SELECT action, count(*)::int AS n FROM audit_log
       WHERE entity_type = 'page' AND entity_id = $1 GROUP BY action ORDER BY action`,
      [home],
    );
    expect(audit.rows.map((r) => r.action)).toEqual(["page.create", "page.update"]);
  });
});

describe("the site document", () => {
  it("is created by its first write, then patched with ifMatch", async () => {
    expect((await get(site())).body.error).toEqual({ code: "site_not_found" });
    expect((await get(`/v1/site?event=${home}`)).body.error.code).toBe("event_not_found");
    const noTitle = await patch(site(), { homePageId: home });
    expect(noTitle.status).toBe(400);
    expect(noTitle.body.error).toMatchObject({ code: "invalid_body", field: "title" });

    const created = await patch(site(), { title: { en: "Fest", fr: "Le Fest" }, homePageId: home });
    expect(created.status, JSON.stringify(created.body)).toBe(200);
    expect(created.body).toMatchObject({
      eventId,
      title: { en: "Fest", fr: "Le Fest" },
      theme: { colors: {}, fonts: {}, motion: "full" },
      design: { id: "default", settings: {} },
      navigation: [],
      footer: { links: [] },
      redirects: [],
      detailPages: {},
      liveVersion: null,
      schemaVersion: 1,
      warnings: { contrast: [] },
    });
    expect(created.res.headers.get("etag")).toBe(`"${created.body.updatedAt}"`);
    const read = await get(site());
    expect(read.body.updatedAt).toBe(created.body.updatedAt);

    const stale = await patch(
      site(),
      { logoId: mediaId },
      { headers: { "if-match": '"2020-01-01T00:00:00Z"' } },
    );
    expect(stale.status).toBe(412);
    const next = await patch(
      site(),
      {
        logoId: mediaId,
        theme: { colors: { text: "#777777", background: "#888888" }, fonts: {}, motion: "off" },
        navigation: [
          {
            id: "about",
            label: { en: "About", fr: "À propos" },
            link: { kind: "page", pageId: about },
            children: [],
          },
        ],
      },
      { headers: { "if-match": `"${read.body.updatedAt}"` } },
    );
    expect(next.status, JSON.stringify(next.body)).toBe(200);
    // A warning, never a refusal: brand colours are the organizer's to choose.
    // Every pair is checked, the design's own colours standing in for the ones left out: its
    // muted grey on the theme's background fails too.
    const pairs = next.body.warnings.contrast.map((i: any) => `${i.text} on ${i.on}`);
    expect(pairs).toEqual(expect.arrayContaining(["text on background", "muted on background"]));
    expect(pairs).not.toContain("onPrimary on primary");
    expect(next.body.warnings.contrast[0]).toEqual({
      text: "text",
      on: "background",
      ratio: expect.any(Number),
    });
    expect(next.body.title).toEqual({ en: "Fest", fr: "Le Fest" });
    expect((await ok(patch(site(), { logoId: null }))).logoId).toBeUndefined();
    await ok(patch(site(), { theme: { colors: {}, fonts: {}, motion: "full" } }));
  });
});

describe("publishing", () => {
  let cursor = "";

  it("refuses a draft without a home page in the version, and blocks that fail their schema", async () => {
    // Both pages are drafts: the version would hold no page. The diff says so before a publish.
    expect((await ok(get(`/v1/site/diff?event=${eventId}`))).blockers).toEqual([
      "home_page_missing",
    ]);
    const none = await post(`/v1/site/publish?event=${eventId}`, {});
    expect(none.status).toBe(422);
    expect(none.body.error).toEqual({ code: "home_page_missing" });
    await ok(post(`/v1/pages/${about}/publish`));
    expect((await post(`/v1/site/publish?event=${eventId}`, {})).body.error.code).toBe(
      "home_page_missing",
    );
    await ok(post(`/v1/pages/${home}/publish`));
    expect((await ok(get(`/v1/site/diff?event=${eventId}`))).blockers).toEqual([]);

    // A block of a version this code does not know.
    await s.pool.query(
      `UPDATE pages SET blocks = blocks || '[{"id":"old","type":"carousel@9","props":{}}]'::jsonb
       WHERE id = $1`,
      [about],
    );
    const invalid = await post(`/v1/site/publish?event=${eventId}`, {});
    expect(invalid.status).toBe(422);
    expect(invalid.body.error).toEqual({ code: "invalid_blocks", pages: [about], blocks: ["old"] });
    expect((await get(`/v1/site/diff?event=${eventId}`)).body.error.code).toBe("invalid_blocks");
    await s.pool.query(`UPDATE pages SET blocks = blocks - 3 WHERE id = $1`, [about]);
    expect(await count("site_versions")).toBe(0);
    expect((await pagesFeed()).upserts).toEqual([]);
  });

  it("publishes in one transaction: version, live items, snapshots, notifications", async () => {
    await ok(
      patch(`/v1/pages/${home}`, {
        blocks: [
          {
            id: "hero",
            type: "hero@1",
            props: { heading: { en: "Welcome", fr: "Bienvenue" }, imageId: mediaId },
            moments: ["before"],
          },
          text("web"),
        ],
      }),
    );
    await ok(
      post(`/v1/pages?event=${eventId}`, {
        slug: { en: "later" },
        title: { en: "Later" },
        status: "published",
        publishedAt: "2999-01-01T00:00:00Z",
      }),
    );
    const before = await ok(get(`/v1/site/diff?event=${eventId}`));
    expect(before).toMatchObject({ from: null, to: null, unchanged: false, nextVersion: 1 });
    expect(before.pages.added.map((p: Body) => p.title)).toEqual(["Home", "About"]);
    expect(before.warnings.scheduled.map((p: Body) => p.title)).toEqual(["Later"]);
    expect(before.warnings.translations).toEqual([
      { locale: "fr", missing: expect.any(Number), outdated: 0 },
    ]);
    const snapshots = await count("layout_snapshots");
    const indexedBefore = await count("layout_snapshot_index");
    await settled();
    heard.length = 0;

    const published = await post(`/v1/site/publish?event=${eventId}`, { note: "First" });
    expect(published.status, JSON.stringify(published.body)).toBe(200);
    expect(published.body).toEqual({ status: "published", liveVersion: 1 });
    await settled();
    expect(heard.map((h) => h.collection).toSorted()).toEqual(["layout", "pages"]);
    expect(heard.every((h) => h.scope === "event" && h.id === eventId)).toBe(true);

    // The web snapshot of every enabled locale is stored and indexed: the pointer builds nothing.
    expect(await count("layout_snapshots")).toBe(snapshots + 2);
    expect(await count("layout_snapshot_index")).toBe(indexedBefore + 2);
    const web = await pointer("surface=web&locale=fr");
    expect(web.status).toBe(200);
    expect(await count("layout_snapshots")).toBe(snapshots + 2);
    const snap = await snapshot((await json<{ name: string }>(web)).name);
    expect(snap.site).toMatchObject({ version: 1, title: "Le Fest", homePageId: home });
    expect(snap.event).toMatchObject({ startsOn: "2027-07-09", endsOn: "2027-07-11" });
    expect(snap.screens).toEqual([]);
    expect(snap.pages!.map((p) => [p.slug, p.slugs])).toEqual([
      ["accueil", { en: "home", fr: "accueil" }],
      ["about", { en: "about", fr: "about" }],
    ]);
    expect(snap.pages![0]!.blocks).toEqual([
      {
        id: "hero",
        type: "hero@1",
        props: { heading: "Bienvenue", imageId: mediaId },
        moments: ["before"],
      },
      { id: "web", type: "richText@1", props: { body: "Bonjour" } },
    ]);
    expect(snap.navigation!.header[0]).toMatchObject({ label: "À propos" });

    const site1 = await ok(get(site()));
    expect(site1.liveVersion).toBe(1);
    const versions = await ok(get(`/v1/site-versions?event=${eventId}`));
    expect(versions.items).toHaveLength(1);
    expect(versions.items[0]).toMatchObject({ version: 1, note: "First", live: true });
    expect(versions.items[0].diffSummary.pages.added).toHaveLength(2);
    const v1 = await ok(get(`/v1/site-versions/1?event=${eventId}`));
    expect(v1.body.pages.map((p: Body) => p.id)).toEqual([home, about]);
    expect(v1.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect((await get(`/v1/site-versions/7?event=${eventId}`)).body.error.code).toBe(
      "version_not_found",
    );

    const audit = await s.pool.query(`SELECT summary FROM audit_log WHERE action = 'site.publish'`);
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0].summary).toMatchObject({ version: 1, from: null, note: "First" });
  });

  it("the pages feed serves the live version, not the draft", async () => {
    const feed = await pagesFeed();
    cursor = feed.cursor;
    expect(feed.upserts.map((p) => [p.id, p.title, p.slug])).toEqual(
      expect.arrayContaining([
        [home, "Accueil", "accueil"],
        [about, "About", "about"],
      ]),
    );
    expect(feed.upserts).toHaveLength(2);
    expect(feed.upserts[0]).not.toHaveProperty("blocks");
    // The scheduled page is a tombstone.
    expect(feed.tombstones).toHaveLength(1);
  });

  it("a draft save notifies nobody, and the next sync gets the same upsert", async () => {
    await settled();
    heard.length = 0;
    await ok(patch(`/v1/pages/${home}`, { title: { en: "Home, edited", fr: "Accueil modifié" } }));
    await ok(post(`/v1/page-blocks/${home}`, { block: text("draft-only") }));
    await ok(patch(site(), { seoTitle: { en: "Fest 2027" } }));
    await settled();
    expect(heard).toEqual([]);
    const feed = await pagesFeed(cursor);
    expect(feed.upserts.map((p) => [p.id, p.title])).toEqual([[home, "Accueil"]]);
    expect(feed.tombstones).toEqual([]);
    cursor = feed.cursor;
    // Nor does the web pointer move.
    const snap = await snapshot((await json<{ name: string }>(await pointer("surface=web"))).name);
    expect(snap.pages![0]!.title).toBe("Home");
    expect(snap.site!.seo).toEqual({});
  });

  it("an unchanged publish writes nothing; a changed one is version 2 with its diff", async () => {
    await ok(patch(`/v1/pages/${home}`, { title: { en: "Home", fr: "Accueil" } }));
    await ok(call("DELETE", `/v1/page-blocks/${home}/draft-only`));
    await ok(patch(site(), { seoTitle: null }));
    expect((await ok(get(`/v1/site/diff?event=${eventId}`))).unchanged).toBe(true);
    await settled();
    heard.length = 0;
    const same = await ok(post(`/v1/site/publish?event=${eventId}`, {}));
    expect(same).toEqual({ status: "unchanged", liveVersion: 1 });
    await settled();
    expect(heard).toEqual([]);
    expect(await count("site_versions")).toBe(1);

    await ok(post(`/v1/pages/${about}/unpublish`));
    await ok(patch(`/v1/pages/${home}`, { slug: { en: "start", fr: "accueil" } }));
    await ok(post(`/v1/page-blocks/${home}/hero/move`, { position: 5 }));
    const diff = await ok(get(`/v1/site/diff?event=${eventId}`));
    expect(diff).toMatchObject({ from: 1, nextVersion: 2, unchanged: false });
    expect(diff.pages.removed.map((p: Body) => p.id)).toEqual([about]);
    expect(diff.pages.changed).toEqual([
      {
        id: home,
        title: "Home",
        fields: ["slug"],
        blocks: { added: [], removed: [], changed: [], moved: ["hero"] },
      },
    ]);
    expect(diff.slugs).toEqual([{ pageId: home, locale: "en", from: "home", to: "start" }]);
    // The menu still links to the page that is leaving.
    expect(diff.warnings.links).toEqual([
      { target: about, pageId: null, blockId: null, path: "/navigation/0/link/pageId" },
    ]);
    expect(await ok(post(`/v1/site/publish?event=${eventId}`, {}))).toEqual({
      status: "published",
      liveVersion: 2,
    });
    const feed = await pagesFeed(cursor);
    expect(feed.upserts.map((p) => [p.id, p.slug])).toEqual([[home, "accueil"]]);
    expect(feed.tombstones.map((t) => t.id)).toEqual([about]);
    cursor = feed.cursor;
  });

  it("rolls back and unpublishes without touching the draft", async () => {
    // Writing `live_item` moves a page up its feed, so its `updatedAt` grows: nothing else does.
    const draftOf = async () => {
      const { updatedAt: _updatedAt, ...page } = await ok(get(`/v1/pages/${home}`));
      return page;
    };
    const draft = await draftOf();
    expect((await post(`/v1/site/rollback?event=${eventId}`, { version: 9 })).body.error.code).toBe(
      "version_not_found",
    );
    await settled();
    heard.length = 0;
    expect(await ok(post(`/v1/site/rollback?event=${eventId}`, { version: 1 }))).toEqual({
      status: "rolled_back",
      liveVersion: 1,
    });
    await settled();
    expect(heard.map((h) => h.collection).toSorted()).toEqual(["layout", "pages"]);
    expect(await ok(post(`/v1/site/rollback?event=${eventId}`, { version: 1 }))).toEqual({
      status: "unchanged",
      liveVersion: 1,
    });
    let feed = await pagesFeed(cursor);
    expect(feed.upserts.map((p) => p.id).toSorted()).toEqual([about, home].toSorted());
    cursor = feed.cursor;
    // The pointer is one move: version 1's snapshots were stored when it was published.
    const stored = await count("layout_snapshots");
    const snap = await snapshot((await json<{ name: string }>(await pointer("surface=web"))).name);
    expect(snap.site!.version).toBe(1);
    expect(snap.pages!.map((p) => p.slug)).toEqual(["home", "about"]);
    expect(await count("layout_snapshots")).toBe(stored);
    expect(await draftOf()).toEqual(draft);
    expect(
      (await ok(get(`/v1/site-versions?event=${eventId}`))).items.map((v: Body) => v.live),
    ).toEqual([false, true]);

    expect(await ok(post(`/v1/site/unpublish?event=${eventId}`, {}))).toEqual({
      status: "unpublished",
      liveVersion: null,
    });
    expect(await ok(post(`/v1/site/unpublish?event=${eventId}`, {}))).toEqual({
      status: "unchanged",
      liveVersion: null,
    });
    feed = await pagesFeed(cursor);
    expect(feed.upserts).toEqual([]);
    expect(feed.tombstones.map((t) => t.id).toSorted()).toEqual([about, home].toSorted());
    expect((await pointer("surface=web")).status).toBe(404);
    expect(await draftOf()).toEqual(draft);
    const actions = await s.pool.query(
      `SELECT action FROM audit_log WHERE action LIKE 'site.%' AND action <> 'site.update'
       ORDER BY created_at`,
    );
    expect(actions.rows.map((r) => r.action)).toEqual([
      "site.publish",
      "site.publish",
      "site.rollback",
      "site.unpublish",
    ]);
    // Back live for the tests below.
    await ok(post(`/v1/site/rollback?event=${eventId}`, { version: 2 }));
  });
});

describe("permissions", () => {
  const cookies: Record<string, string> = {};
  beforeAll(async () => {
    for (const role of ["admin", "editor", "translator", "viewer"]) {
      cookies[role] = await s.memberWithRole(`${role}@site.test`, s.orgId, role);
    }
  });
  const as = (role: string) => ({ cookie: cookies[role] });
  const denied = (r: { status: number; body: Body }, permission: string) => {
    expect(r.status, JSON.stringify(r.body)).toBe(403);
    expect(r.body.error).toEqual({ code: "forbidden", permission });
  };

  it("site:write writes the draft: editors and admins, not viewers or translators", async () => {
    for (const role of ["viewer", "translator"]) {
      denied(
        await patch(site(), { redirects: [{ from: "/a", to: "/b" }] }, as(role)),
        "site:write",
      );
      denied(
        await post(
          `/v1/pages?event=${eventId}`,
          { slug: { en: "x" }, title: { en: "X" } },
          as(role),
        ),
        "site:write",
      );
      denied(await post(`/v1/page-blocks/${home}`, { block: text("x") }, as(role)), "site:write");
      denied(
        await call("DELETE", `/v1/page-blocks/${home}/hero`, undefined, as(role)),
        "site:write",
      );
      denied(await post(`/v1/pages/${about}/publish`, {}, as(role)), "site:write");
    }
    // This install has no base domain and no ODEON_SITE_URL: there is nowhere to make a link on.
    const link = await post(`/v1/site/preview-links?event=${eventId}`, {});
    expect(link.status).toBe(409);
    expect(link.body.error).toEqual({ code: "site_url_missing" });
    denied(
      await post(`/v1/site/preview-links?event=${eventId}`, {}, as("translator")),
      "site:write",
    );
    for (const role of ["editor", "admin"]) {
      await ok(patch(site(), { redirects: [{ from: "/old", to: "/start" }] }, as(role)));
      const added = await ok(
        post(`/v1/page-blocks/${home}`, { block: text(`by-${role}`) }, as(role)),
      );
      expect(added.blocks.at(-1).id).toBe(`by-${role}`);
      // A page's status makes nothing public: it takes site:write, not content:publish.
      await ok(post(`/v1/pages/${about}/publish`, {}, as(role)));
      await ok(post(`/v1/pages/${about}/unpublish`, {}, as(role)));
    }
  });

  it("site:publish publishes, unpublishes and rolls back: editors and admins only", async () => {
    for (const role of ["viewer", "translator"]) {
      denied(await post(`/v1/site/publish?event=${eventId}`, {}, as(role)), "site:publish");
      denied(await post(`/v1/site/unpublish?event=${eventId}`, {}, as(role)), "site:publish");
      denied(
        await post(`/v1/site/rollback?event=${eventId}`, { version: 1 }, as(role)),
        "site:publish",
      );
    }
    const live = (await ok(get(site()))).liveVersion;
    expect(
      (await ok(post(`/v1/site/publish?event=${eventId}`, {}, as("editor")))).liveVersion,
    ).toBe(live + 1);
    expect(
      (await ok(post(`/v1/site/rollback?event=${eventId}`, { version: live }, as("admin")))).status,
    ).toBe("rolled_back");
    const me = await ok(get("/v1/me", as("editor")));
    expect(me.permissions).toEqual(expect.arrayContaining(["site:write", "site:publish"]));
    expect((await ok(get("/v1/me", as("translator")))).permissions).not.toContain("site:write");
  });

  it("another organization sees nothing of it", async () => {
    const other = await s.signIn("other@site.test");
    await s.createOrg(other, "site-other");
    expect((await get(site(), { cookie: other })).status).toBe(404);
    expect((await post(`/v1/site/publish?event=${eventId}`, {}, { cookie: other })).status).toBe(
      404,
    );
    expect(
      (await post(`/v1/page-blocks/${home}`, { block: text("x") }, { cookie: other })).status,
    ).toBe(404);
  });
});
