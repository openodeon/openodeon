// The website over /v1: the site document, pages and their blocks, slug rules, the
// publish transaction, rollback and unpublish, the `pages` feed from the live version, the
// narrowed notification, the pointer per surface with its index, and permissions per role.
import { createHash } from "node:crypto";
import { createServices, loadCore } from "@openodeon/core";
import { compileSite, previewInput } from "@openodeon/document";
import { canonicalJson, layoutSnapshotSchema, type LayoutSnapshot } from "@openodeon/schema";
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

  it("refuses reserved slugs and locale tags, and a locale that is a page's slug", async () => {
    for (const slug of ["healthz", "fr", "en"]) {
      const res = await post(`/v1/pages?event=${eventId}`, {
        slug: { en: slug },
        title: { en: "X" },
      });
      expect(res.status, slug).toBe(409);
      expect(res.body.error).toEqual({ code: "slug_reserved", field: "slug" });
    }
    const renamed = await patch(`/v1/pages/${about}`, { slug: { en: "about", fr: "fr" } });
    expect(renamed.body.error?.code).toBe("slug_reserved");
    for (const slug of ["_", "a.b"]) {
      const res = await post(`/v1/pages?event=${eventId}`, {
        slug: { en: slug },
        title: { en: "X" },
      });
      expect(res.status, slug).toBe(400);
    }
    const de = (
      await ok(
        post(`/v1/pages?event=${eventId}`, { slug: { en: "pt-br" }, title: { en: "Brazil" } }),
      )
    ).id;
    const enable = await patch(`/v1/events/${eventId}`, {
      locales: { defaultLocale: "en", enabledLocales: ["en", "fr", "pt-BR"] },
    });
    expect(enable.status).toBe(409);
    expect(enable.body.error).toEqual({ code: "locale_conflicts_with_slug", field: "locales" });
    await call("DELETE", `/v1/pages/${de}`);
    // A deleted page releases its slug.
    await ok(
      patch(`/v1/events/${eventId}`, {
        locales: { defaultLocale: "en", enabledLocales: ["en", "fr", "pt-BR"] },
      }),
    );
    await ok(
      patch(`/v1/events/${eventId}`, {
        locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
      }),
    );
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

  it("tracks every translatable leaf by its path, and forgets those of a removed block", async () => {
    const rows = async () =>
      (
        await s.pool.query(
          `SELECT field, locale, source_locale FROM translation_state
           WHERE entity_type = 'page' AND entity_id = $1 ORDER BY field, locale`,
          [home],
        )
      ).rows.map((r) => `${r.field} ${r.locale}${r.source_locale ? ` < ${r.source_locale}` : ""}`);
    expect(await rows()).toEqual([
      "blocks:hero:heading en",
      "blocks:hero:heading fr < en",
      "slug en",
      "slug fr < en",
      "title en",
      "title fr < en",
    ]);
    await ok(
      patch(`/v1/pages/${home}`, {
        blocks: [
          {
            id: "cards",
            type: "cards@1",
            props: { items: [{ id: "one", heading: { en: "One" } }] },
          },
        ],
      }),
    );
    expect((await rows()).filter((r) => r.startsWith("blocks"))).toEqual([
      "blocks:cards:items:one:heading en",
    ]);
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

  it("checks its design and what it names, and tracks its translatable leaves", async () => {
    const design = await patch(site(), { design: { id: "neon", settings: {} } });
    expect(design.body.error).toEqual({ code: "invalid_body", field: "design.id" });
    // The design's manifest names its settings and their types.
    const unknown = await patch(site(), { design: { id: "default", settings: { sparkle: true } } });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error).toEqual({
      code: "invalid_body",
      field: "design.settings.sparkle",
      reason: "unknown_setting",
    });
    const wrong = await patch(site(), { design: { id: "default", settings: { wideHeader: 1 } } });
    expect(wrong.body.error).toEqual({
      code: "invalid_body",
      field: "design.settings.wideHeader",
      reason: "wrong_type",
    });
    const wide = await ok(
      patch(site(), { design: { id: "default", settings: { wideHeader: true } } }),
    );
    expect(wide.design.settings).toEqual({ wideHeader: true });
    await ok(patch(site(), { design: { id: "default", settings: {} } }));
    const missing = "00000000-0000-4000-8000-00000000dead";
    expect((await patch(site(), { homePageId: missing })).body.error).toEqual({
      code: "reference_not_found",
      field: "homePageId",
    });
    const nav = await patch(site(), {
      navigation: [{ id: "x", link: { kind: "page", pageId: missing }, children: [] }],
    });
    expect(nav.body.error).toEqual({
      code: "reference_not_found",
      field: "navigation",
      path: "/0/link/pageId",
    });
    // A page holds the detail pages of one type: two would give an artist and their show one address.
    const shared = await patch(site(), { detailPages: { participants: about, activities: about } });
    expect(shared.status).toBe(400);
    expect(shared.body.error).toEqual({ code: "invalid_body", field: "detailPages.activities" });
    const collection = await patch(site(), {
      detailPages: { places: about, collections: { stands: about } },
    });
    expect(collection.body.error).toEqual({
      code: "invalid_body",
      field: "detailPages.collections.stands",
    });
    const state = await s.pool.query(
      `SELECT field, locale FROM translation_state WHERE entity_type = 'site' ORDER BY field, locale`,
    );
    expect(state.rows.map((r) => `${r.field} ${r.locale}`)).toEqual([
      "navigation:about:label en",
      "navigation:about:label fr",
      "title en",
      "title fr",
    ]);
    const audit = await s.pool.query(
      `SELECT summary FROM audit_log WHERE action = 'site.update' ORDER BY created_at LIMIT 1`,
    );
    expect(audit.rows[0].summary.changes.title).toEqual({ to: { en: "Fest", fr: "Le Fest" } });
  });
});

describe("publishing", () => {
  let cursor = "";

  it("a web pointer needs a published site; the app pointer does not", async () => {
    const web = await pointer("surface=web");
    expect(web.status).toBe(404);
    expect(await json(web)).toEqual({ error: { code: "site_not_published" } });
    expect((await pointer("surface=tv")).status).toBe(400);
    const app = await pointer("locale=fr&caps=schedule@1");
    expect(app.status).toBe(200);
    // No app version is live either: the festival pack's default app, indexed like any build.
    expect(await count("layout_snapshot_index")).toBe(1);
  });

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

  it("the diff warns about a form block whose form is not public", async () => {
    const form = await ok(
      post(`/v1/forms?event=${eventId}`, { key: "contact", name: "Contact", fields: [] }),
    );
    await ok(
      post(`/v1/page-blocks/${about}`, {
        block: { id: "form", type: "form@1", props: { formId: form.id } },
      }),
    );
    const diff = () => ok(get(`/v1/site/diff?event=${eventId}`));
    expect((await diff()).warnings.forms).toEqual([
      { formId: form.id, pageId: about, blockId: "form" },
    ]);
    await ok(post(`/v1/forms/${form.id}/publish`));
    expect((await diff()).warnings.forms).toEqual([]);
    // A form removed after the block was placed warns again.
    await ok(call("DELETE", `/v1/forms/${form.id}`));
    expect((await diff()).warnings.forms).toHaveLength(1);
    await ok(call("DELETE", `/v1/page-blocks/${about}/form`));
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
    // The scheduled page and the deleted one are tombstones.
    expect(feed.tombstones).toHaveLength(2);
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

  it("the draft preview compiles what is not published yet", async () => {
    const res = await get(`/v1/site/preview?event=${eventId}&locale=fr`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.res.headers.get("cache-control")).toBe("private, no-store");
    const snap = layoutSnapshotSchema.parse(res.body);
    expect(snap.site!.version).toBe(2);
    expect(snap.pages!.map((p) => [p.title, p.draft])).toEqual([
      ["Accueil modifié", undefined],
      ["About", undefined],
      ["Later", true],
    ]);
    expect(snap.pages![0]!.blocks.map((b) => b.id)).toEqual(["hero", "web", "draft-only"]);
    const one = await get(`/v1/site/preview?event=${eventId}&page=${about}`);
    expect(one.body.pages.map((p: Body) => p.blocks.length)).toEqual([0, 3, 0]);
    expect(await count("layout_snapshots")).toBe(
      Number(
        (await s.pool.query("SELECT count(DISTINCT name) AS n FROM layout_snapshot_index")).rows[0]
          .n,
      ),
    );
  });

  it("the browser gets the same snapshot from the documents the API returns", async () => {
    // What the admin does: previewInput over API documents, compiled with wasm.
    const [doc, pages, event, edition, server] = await Promise.all([
      ok(get(site())),
      ok(get(`/v1/pages?event=${eventId}`)),
      ok(get(`/v1/events/${eventId}`)),
      ok(get(`/v1/editions/${editionId}`)),
      ok(get(`/v1/site/preview?event=${eventId}&locale=fr`)),
    ]);
    const local = compileSite(
      loadCore("wasm"),
      previewInput({
        site: doc as never,
        pages: pages.items,
        event: event as never,
        edition: edition as never,
        locale: "fr",
        now: new Date().toISOString(),
      }),
    ).snapshot;
    expect(JSON.parse(canonicalJson(local))).toEqual(JSON.parse(canonicalJson(server)));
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

describe("the pointer", () => {
  it("builds lazily and indexes what a publish did not build", async () => {
    const stored = await count("layout_snapshots");
    const indexed = await count("layout_snapshot_index");
    const first = await json<{ name: string }>(
      await pointer("surface=web&locale=fr&caps=richText@1"),
    );
    expect(await count("layout_snapshots")).toBe(stored + 1);
    expect(await count("layout_snapshot_index")).toBe(indexed + 1);
    const snap = await snapshot(first.name);
    // No hero for this client: its fallback hides it.
    expect(snap.pages![0]!.blocks.map((b) => b.id)).toEqual(["web"]);
    const again = await json<{ name: string }>(
      await pointer("surface=web&locale=fr&caps=richText@1"),
    );
    expect(again.name).toBe(first.name);
    expect(await count("layout_snapshots")).toBe(stored + 1);
    expect(await count("layout_snapshot_index")).toBe(indexed + 1);
    // Another locale of the same version is another build.
    await pointer("surface=web&locale=de&caps=richText@1");
    expect(await count("layout_snapshot_index")).toBe(indexed + 2);
  });

  it("an app snapshot holds screens, no pages, and the live app version's overrides", async () => {
    const before = await json<{ name: string }>(await pointer("locale=fr&caps=schedule@1"));
    const snap = await snapshot(before.name);
    expect(snap).not.toHaveProperty("pages");
    expect(snap).not.toHaveProperty("site");
    // The festival pack's default app: nothing is published.
    expect(snap.screens.map((x) => x.id)).toEqual([
      "home",
      "schedule",
      "lineup",
      "map",
      "news",
      "info",
    ]);
    expect(snap.screens[1]!.title).toBe("Programme");
    expect(snap.app).not.toHaveProperty("version");
    expect(snap.strings).toEqual({});

    const key = `/v1/string-overrides/app/fr/app.schedule.title?event=${eventId}`;
    await ok(call("PUT", key, { value: "Horaires" }));
    // An app override waits for a publish of the app: a site publish does not carry it.
    const siteDiff = await ok(get(`/v1/site/diff?event=${eventId}`));
    expect(siteDiff.strings).toEqual([]);
    expect((await json<{ name: string }>(await pointer("locale=fr&caps=schedule@1"))).name).toBe(
      before.name,
    );
    const diff = await ok(get(`/v1/app/diff?event=${eventId}`));
    expect(diff.strings).toEqual([
      { catalog: "app", locale: "fr", messageId: "app.schedule.title" },
    ]);
    expect(await ok(post(`/v1/app/publish?event=${eventId}`, {}))).toEqual({
      status: "published",
      liveVersion: 1,
    });
    const after = await snapshot(
      (await json<{ name: string }>(await pointer("locale=fr&caps=schedule@1"))).name,
    );
    expect(after.strings).toEqual({ "app.schedule.title": "Horaires" });
    expect(after.app).toMatchObject({ version: 1 });
    expect(after).not.toHaveProperty("pages");
    await ok(call("DELETE", key));
  });
});

describe("the event of a web snapshot", () => {
  const web = async (locale: string) =>
    snapshot((await json<{ name: string }>(await pointer(`surface=web&locale=${locale}`))).name);

  it("names the event and the current edition, in the snapshot's locale", async () => {
    const before = await web("fr");
    // No French names: the default locale's.
    expect(before.event).toMatchObject({ name: "Fest", editionName: "2027" });
    await ok(patch(`/v1/editions/${editionId}`, { name: { en: "2027", fr: "Édition 2027" } }));
    // The edition is an input of the build: the pointer names another snapshot.
    const fr = await web("fr");
    expect(fr.event).toMatchObject({
      editionId,
      startsOn: "2027-07-09",
      name: "Fest",
      editionName: "Édition 2027",
    });
    expect((await web("en")).event.editionName).toBe("2027");
    // The draft preview carries the same event.
    const preview = await ok(get(`/v1/site/preview?event=${eventId}&locale=fr`));
    expect(preview.event).toEqual((await web("fr")).event);
  });

  it("an app snapshot's event is the web's: name and dates", async () => {
    const app = await snapshot(
      (await json<{ name: string }>(await pointer("locale=fr&caps=schedule@1"))).name,
    );
    expect(app.event).toEqual((await web("fr")).event);
  });
});

describe("another edition on the site", () => {
  const web = async (locale: string) =>
    snapshot((await json<{ name: string }>(await pointer(`surface=web&locale=${locale}`))).name);
  const lineup = (edition: string) => ({
    id: "past-lineup",
    type: "lineup@1",
    props: { query: { source: "participants", sort: "position", edition } },
  });

  it("a web snapshot lists the editions its blocks name, and such an edition cannot be deleted", async () => {
    const past = (
      await ok(
        post(`/v1/editions?event=${eventId}`, {
          timeZone: "Europe/London",
          name: { en: "2025", fr: "Édition 2025" },
          startsOn: "2025-07-04",
          endsOn: "2025-07-06",
        }),
      )
    ).id as string;
    const unnamed = (
      await ok(
        post(`/v1/editions?event=${eventId}`, {
          timeZone: "Europe/Paris",
          name: { en: "2024" },
          startsOn: "2024-07-05",
          endsOn: "2024-07-07",
        }),
      )
    ).id as string;
    expect((await web("fr")).event).not.toHaveProperty("editions");

    const page = await ok(
      post(`/v1/pages?event=${eventId}`, {
        slug: { en: "last-year" },
        title: { en: "Last year" },
        blocks: [lineup(past)],
        status: "published",
      }),
    );
    // The draft names it: nothing is live yet, and the preview lists it already.
    expect((await web("fr")).event).not.toHaveProperty("editions");
    const preview = await ok(get(`/v1/site/preview?event=${eventId}&locale=fr`));
    expect(Object.keys(preview.event.editions)).toEqual([past]);

    await ok(post(`/v1/site/publish?event=${eventId}`, {}));
    const fr = await web("fr");
    // The edition still shown is the current one: the other is only listed, with its own zone.
    expect(fr.event.editionId).toBe(editionId);
    expect(fr.event.editions).toEqual({
      [past]: {
        name: "Édition 2025",
        timeZone: "Europe/London",
        dayStartsAt: "00:00",
        startsOn: "2025-07-04",
        endsOn: "2025-07-06",
      },
    });
    // Its name is an input of the build, like the current edition's.
    await ok(patch(`/v1/editions/${past}`, { name: { en: "Fest 2025" } }));
    expect((await web("fr")).event.editions![past]!.name).toBe("Fest 2025");

    const refused = await call("DELETE", `/v1/editions/${past}`);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe("edition_in_use");
    // An edition no block names goes as before.
    expect((await call("DELETE", `/v1/editions/${unnamed}`)).status).toBeLessThan(300);

    // Out of the draft is not out of the site: the live version still shows it.
    await ok(patch(`/v1/pages/${page.id}`, { blocks: [] }));
    expect((await call("DELETE", `/v1/editions/${past}`)).status).toBe(409);
    await ok(post(`/v1/site/publish?event=${eventId}`, {}));
    expect((await web("fr")).event).not.toHaveProperty("editions");
    expect((await call("DELETE", `/v1/editions/${past}`)).status).toBeLessThan(300);
  });

  it("an app snapshot lists the edition a block of a screen names, and its heads stay its own edition's", async () => {
    const past = (
      await ok(
        post(`/v1/editions?event=${eventId}`, {
          timeZone: "Europe/Paris",
          name: { en: "2023" },
          startsOn: "2023-07-07",
          endsOn: "2023-07-09",
        }),
      )
    ).id as string;
    const screens = [
      {
        id: "home",
        title: { en: "Home" },
        blocks: [
          { ...lineup(past), id: "then" },
          { id: "now", type: "lineup@1", props: { query: { source: "participants" } } },
        ],
      },
    ];
    await ok(
      patch(`/v1/app?event=${eventId}`, {
        screens,
        homeScreenId: "home",
        tabs: [{ id: "home", screenId: "home", icon: "home" }],
        more: [],
      }),
    );
    await ok(post(`/v1/app/publish?event=${eventId}`, {}));
    const current = await json<{ name: string; heads: Record<string, string> }>(
      await pointer("locale=en&caps=lineup@1"),
    );
    const app = await snapshot(current.name);
    expect(app.screens.find((x) => x.id === "home")!.blocks.map((b) => b.id)).toEqual([
      "then",
      "now",
    ]);
    expect(app.event.editionId).toBe(editionId);
    expect(app.event.editions).toEqual({
      [past]: {
        name: "2023",
        timeZone: "Europe/Paris",
        dayStartsAt: "00:00",
        startsOn: "2023-07-07",
        endsOn: "2023-07-09",
      },
    });
    // The heads are those of the edition the snapshot is of: a write in the listed edition
    // moves none of them.
    const band = await ok(
      post(`/v1/participants?event=${eventId}`, { kind: "group", name: { en: "Then" } }),
    );
    await ok(
      post("/v1/lineup-entries", { editionId: past, participantId: band.id, status: "published" }),
    );
    await feedSettled(s.pool);
    const after = await json<{ heads: Record<string, string> }>(
      await pointer("locale=en&caps=lineup@1"),
    );
    expect(after.heads.participants).toBe(current.heads.participants);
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

  it("everyone who reads content reads the site, its diff, preview, versions and the catalog", async () => {
    for (const role of ["admin", "editor", "translator", "viewer"]) {
      for (const path of [
        site(),
        `/v1/site/diff?event=${eventId}`,
        `/v1/site/preview?event=${eventId}`,
        `/v1/site-versions?event=${eventId}`,
        "/v1/blocks",
      ]) {
        expect((await get(path, as(role))).status, `${role} ${path}`).toBe(200);
      }
    }
  });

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

  it("a translator changes translatable leaves outside the default locale, and nothing else", async () => {
    const t = as("translator");
    const page = await ok(
      patch(`/v1/page-blocks/${home}/hero`, { props: { heading: { fr: "Salut" } } }, t),
    );
    expect(page.blocks.find((b: Body) => b.id === "hero").props.heading).toEqual({
      en: "Welcome",
      fr: "Salut",
    });
    denied(
      await patch(`/v1/page-blocks/${home}/hero`, { props: { heading: { en: "Hi" } } }, t),
      "site:write",
    );
    denied(await patch(`/v1/page-blocks/${home}/hero`, { variant: "poster" }, t), "site:write");
    denied(await patch(`/v1/page-blocks/${home}/hero`, { moments: null }, t), "site:write");
    await ok(patch(`/v1/pages/${home}`, { title: { en: "Home", fr: "Maison" } }, t));

    const doc = await ok(get(site()));
    const nav = structuredClone(doc.navigation);
    nav[0].label.fr = "Infos";
    await ok(patch(site(), { navigation: nav, title: { ...doc.title, de: "Das Fest" } }, t));
    nav[0].label.en = "Info";
    denied(await patch(site(), { navigation: nav }, t), "site:write");
    denied(
      await patch(site(), { theme: { colors: {}, fonts: {}, motion: "off" } }, t),
      "site:write",
    );
    const state = await s.pool.query(
      `SELECT origin FROM translation_state
       WHERE entity_type = 'page' AND entity_id = $1 AND field = 'blocks:hero:heading' AND locale = 'fr'`,
      [home],
    );
    expect(state.rows).toHaveLength(1);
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

  it("a token holding only content:write no longer writes pages", async () => {
    const pages = createServices({ db: s.db }).resource("pages");
    const token = (scopes: string[]) => ({
      orgId: s.orgId,
      userId: null,
      role: "editor",
      scopes,
      source: "api" as const,
    });
    const input = { eventId, slug: { en: "by-token" }, title: { en: "By token" } };
    await expect(
      pages.create(token(["content:read", "content:write", "content:publish"]), input),
    ).rejects.toMatchObject({ code: "forbidden", details: { permission: "site:write" } });
    const made = await pages.create(token(["content:read", "site:write"]), input);
    // Its status needs no content:publish either.
    await pages.publish(token(["site:write"]), made.id as string);
    await pages.delete(token(["site:write"]), made.id as string);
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
