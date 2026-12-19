// The app over /v1: the default document, merge patches, screens and blocks with
// If-Match, reference checks, the diff, publishing and rolling back independently of the site, the
// controls that apply at once, the `layout` notification, and permissions per role.
import { createHash } from "node:crypto";
import { layoutSnapshotSchema, type LayoutSnapshot } from "@openodeon/schema";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appClient, json, sliceServer, type SliceServer } from "./helpers.ts";

let s: SliceServer;
let listener: pg.Client;
const heard: { scope: string; id: string; collection: string }[] = [];
let eventId = "";
let mediaId = "";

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
const del = (path: string, o?: Body) => call("DELETE", path, undefined, o);
const ok = async (p: ReturnType<typeof call>) => {
  const r = await p;
  expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
  return r.body;
};
const ev = () => `event=${eventId}`;
const ifMatch = (updatedAt: string) => ({ headers: { "if-match": `"${updatedAt}"` } });

async function settled() {
  await listener.query("SELECT 1");
  await new Promise((r) => setTimeout(r, 60));
}

async function appSnapshot(locale = "fr", headers = appClient(1)): Promise<LayoutSnapshot> {
  const p = await s.request(
    `/v1/snapshots/current?slug=app-fest&locale=${locale}&caps=schedule@1,richText@1`,
    {
      headers,
    },
  );
  expect(p.status).toBe(200);
  const { name } = await json<{ name: string }>(p);
  const res = await s.request(`/v1/snapshots/${name}`);
  const text = await res.text();
  expect(createHash("sha256").update(text).digest("hex")).toBe(name);
  return layoutSnapshotSchema.parse(JSON.parse(text)) as LayoutSnapshot;
}

beforeAll(async () => {
  s = await sliceServer("app-org");
  s.pool = new pg.Pool({ connectionString: s.ownerUrl }) as never;
  eventId = (
    await ok(
      post("/v1/events", {
        name: { en: "Fest" },
        slug: "app-fest",
        perpetual: false,
        locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
      }),
    )
  ).id;
  await ok(
    post(`/v1/editions?event=${eventId}`, {
      timeZone: "Europe/Paris",
      name: { en: "2027" },
      startsOn: "2027-07-09",
      endsOn: "2027-07-11",
    }),
  );
  const file = await s.pool.query(
    `INSERT INTO files (org_id, key, content_type, size, sha256)
     VALUES ($1, 'app/icon.png', 'image/png', 10, $2) RETURNING id`,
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

describe("the app document", () => {
  it("is the festival pack's default until the first write, in the event's locales", async () => {
    const doc = await ok(get(`/v1/app?${ev()}`));
    expect(doc).toMatchObject({ id: null, eventId, liveVersion: null, updatedAt: null });
    expect(doc.screens.map((x: Body) => x.id)).toEqual([
      "home",
      "schedule",
      "lineup",
      "map",
      "news",
      "info",
    ]);
    expect(doc.screens[1].title).toEqual({ en: "Schedule", fr: "Programme" });
    expect(doc.tabs.map((t: Body) => t.icon)).toEqual(["home", "calendar", "music", "map"]);
    expect(doc.more.map((t: Body) => t.screenId)).toEqual(["news", "info"]);
    expect(await s.pool.query("SELECT 1 FROM apps")).toMatchObject({ rowCount: 0 });
  });

  it("is updated by merge patch, checked whole, its references and contrast", async () => {
    const r = await patch(`/v1/app?${ev()}`, {
      name: { en: "App Fest" },
      iconId: mediaId,
      splashColor: "#0a1b2c",
      theme: {
        colors: { text: "#777777", background: "#888888" },
        density: "compact",
        fontDesign: "serif",
        motion: "off",
      },
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.id).toEqual(expect.any(String));
    expect(r.res.headers.get("etag")).toBe(`"${r.body.updatedAt}"`);
    expect(r.body.warnings.contrast).toEqual([
      expect.objectContaining({ text: "text", on: "background" }),
    ]);
    // The launch image is a PNG file: an SVG is refused, as nothing draws it at launch.
    const svgFile = await s.pool.query(
      `INSERT INTO files (org_id, key, content_type, size, sha256)
       VALUES ($1, 'app/logo.svg', 'image/svg+xml', 10, $2) RETURNING id`,
      [s.orgId, "1".repeat(64)],
    );
    const svg = await ok(
      post("/v1/media", { fileId: svgFile.rows[0].id, contentType: "image/svg+xml", size: 10 }),
    );
    const notPng = await patch(`/v1/app?${ev()}`, { splashId: svg.id });
    expect(notPng.status).toBe(422);
    expect(notPng.body.error).toMatchObject({ code: "unsupported_type", field: "splashId" });
    // The icon takes it, and the launch image takes a PNG.
    expect((await patch(`/v1/app?${ev()}`, { iconId: svg.id })).status).toBe(200);
    expect((await patch(`/v1/app?${ev()}`, { iconId: mediaId, splashId: mediaId })).status).toBe(
      200,
    );
    const colour = await patch(`/v1/app?${ev()}`, { splashColor: "navy" });
    expect(colour.status).toBe(400);
    // Dangling references and broken tab bars are refused.
    const missing = await patch(`/v1/app?${ev()}`, { splashId: crypto.randomUUID() });
    expect(missing.status).toBe(422);
    expect(missing.body.error).toMatchObject({ code: "reference_not_found", field: "splashId" });
    const tab = await patch(`/v1/app?${ev()}`, {
      tabs: [{ id: "x", screenId: "nowhere", icon: "home" }],
    });
    expect(tab.status).toBe(400);
    expect(tab.body.error).toEqual({ code: "invalid_body", field: "tabs" });
    const icon = await patch(`/v1/app?${ev()}`, {
      tabs: [{ id: "x", screenId: "home", icon: "rocket" }],
    });
    expect(icon.status).toBe(400);
    // null removes an optional part.
    const removed = await ok(patch(`/v1/app?${ev()}`, { name: null }));
    expect(removed).not.toHaveProperty("name");
    await ok(patch(`/v1/app?${ev()}`, { name: { en: "App Fest", fr: "Fest App" } }));
  });

  it("screens and blocks are edited by id, with If-Match", async () => {
    const doc = await ok(get(`/v1/app?${ev()}`));
    const added = await post(
      `/v1/app-screens?${ev()}`,
      {
        screen: {
          id: "faq2",
          title: { en: "Help" },
          blocks: [{ type: "richText@1", props: { body: { en: "Ask us" } } }],
        },
        position: 1,
      },
      ifMatch(doc.updatedAt),
    );
    expect(added.status, JSON.stringify(added.body)).toBe(200);
    expect(added.body.screens[1]).toMatchObject({ id: "faq2", title: { en: "Help" } });
    expect(added.body.screens[1].blocks[0].id).toMatch(/^[A-Za-z0-9_-]{12}$/);
    // The old version is stale now.
    const stale = await post(
      `/v1/app-blocks/faq2?${ev()}`,
      { block: { type: "richText@1", props: {} } },
      ifMatch(doc.updatedAt),
    );
    expect(stale.status).toBe(412);
    // A screen is a flat list of app blocks: a section is a block of the website.
    const section = await post(`/v1/app-blocks/faq2?${ev()}`, {
      block: { id: "sec", type: "section@1", props: {} },
    });
    expect(section.status).toBe(400);
    expect(section.body.error).toMatchObject({ code: "invalid_body", field: "screens.1.blocks" });
    const inner = await ok(
      post(`/v1/app-blocks/faq2?${ev()}`, {
        block: {
          id: "inner",
          type: "richText@1",
          props: { body: { en: "Now" } },
          moments: ["during"],
        },
      }),
    );
    expect(inner.screens[1].blocks.map((b: Body) => b.id)).toEqual([
      inner.screens[1].blocks[0].id,
      "inner",
    ]);
    await ok(
      patch(`/v1/app-blocks/faq2/inner?${ev()}`, {
        props: { body: { en: "Now", fr: "Maintenant" } },
      }),
    );
    const moved = await ok(post(`/v1/app-blocks/faq2/inner/move?${ev()}`, { position: 0 }));
    expect(moved.screens[1].blocks[0].id).toBe("inner");
    await ok(patch(`/v1/app-screens/faq2?${ev()}`, { title: { en: "Help", fr: "Aide" } }));
    expect((await del(`/v1/app-blocks/faq2/nope?${ev()}`)).body.error.code).toBe("block_not_found");
    expect((await del(`/v1/app-blocks/nope/inner?${ev()}`)).body.error.code).toBe(
      "screen_not_found",
    );
    // A block links to a screen of the app, never to a page of the website.
    const linked = await ok(
      post(`/v1/app-blocks/faq2?${ev()}`, {
        block: {
          id: "go",
          type: "button@1",
          props: { link: { kind: "screen", screenId: "home" } },
        },
      }),
    );
    expect(linked.screens[1].blocks.at(-1).props.link).toEqual({
      kind: "screen",
      screenId: "home",
    });
    const toPage = await patch(`/v1/app-blocks/faq2/go?${ev()}`, {
      props: { link: { kind: "page", pageId: "9a9e0000-0000-4000-8000-000000000001" } },
    });
    expect(toPage.status, JSON.stringify(toPage.body)).toBe(400);
    expect(toPage.body.error.code).toBe("invalid_body");
    await ok(del(`/v1/app-blocks/faq2/go?${ev()}`));
    // A screen the tab bar names cannot go; one it does not name can.
    const inUse = await del(`/v1/app-screens/home?${ev()}`);
    expect(inUse.status).toBe(400);
    expect(inUse.body.error.field).toBe("homeScreenId");
    await ok(
      patch(`/v1/app?${ev()}`, {
        more: [
          { id: "news", screenId: "news", icon: "news" },
          { id: "help", screenId: "faq2", icon: "question" },
        ],
      }),
    );
  });
});

describe("publishing", () => {
  it("publishes on its own: the site is untouched, the pointer moves, `layout` is announced", async () => {
    const before = await appSnapshot();
    expect(before.app).not.toHaveProperty("version");
    const diff = await ok(get(`/v1/app/diff?${ev()}`));
    expect(diff).toMatchObject({ from: null, to: null, unchanged: false, nextVersion: 1 });
    expect(diff.screens.added.map((x: Body) => x.id)).toContain("faq2");
    await settled();
    heard.length = 0;
    expect(await ok(post(`/v1/app/publish?event=${eventId}`, { note: "First" }))).toEqual({
      status: "published",
      liveVersion: 1,
    });
    await settled();
    expect(heard).toEqual([
      { scope: "event", id: eventId, collection: "layout", xid: expect.stringMatching(/^\d+$/) },
    ]);
    expect(await s.pool.query("SELECT 1 FROM sites")).toMatchObject({ rowCount: 0 });
    const after = await appSnapshot();
    expect(after.app).toMatchObject({
      version: 1,
      name: "Fest App",
      iconId: mediaId,
      splashColor: "#0a1b2c",
    });
    expect(after.app!.navigation.more.map((t) => [t.screenId, t.label])).toEqual([
      ["news", "Actualités"],
      ["faq2", "Aide"],
    ]);
    expect(after.app!.theme).toMatchObject({
      colors: { text: "#777777", background: "#888888" },
      density: "compact",
    });
    const faq = after.screens.find((x) => x.id === "faq2")!;
    expect(faq.blocks.map((b) => b.id)).toEqual(["inner", expect.any(String)]);
    expect(faq.blocks[0]).toMatchObject({ props: { body: "Maintenant" } });
    expect(await ok(post(`/v1/app/publish?event=${eventId}`, {}))).toEqual({
      status: "unchanged",
      liveVersion: 1,
    });
  });

  it("rolls back to a version, and lists versions", async () => {
    await ok(patch(`/v1/app-screens/faq2?${ev()}`, { title: { en: "Support", fr: "Support" } }));
    expect(await ok(post(`/v1/app/publish?event=${eventId}`, {}))).toMatchObject({
      liveVersion: 2,
    });
    expect((await appSnapshot()).screens.find((x) => x.id === "faq2")!.title).toBe("Support");
    const versions = await ok(get(`/v1/app-versions?${ev()}`));
    expect(versions.items.map((v: Body) => [v.version, v.live])).toEqual([
      [2, true],
      [1, false],
    ]);
    const one = await ok(get(`/v1/app-versions/1?${ev()}`));
    expect(one.body.app.screens.length).toBe(7);
    expect(await ok(post(`/v1/app/rollback?event=${eventId}`, { version: 1 }))).toEqual({
      status: "rolled_back",
      liveVersion: 1,
    });
    expect((await appSnapshot()).screens.find((x) => x.id === "faq2")!.title).toBe("Aide");
    expect((await post(`/v1/app/rollback?event=${eventId}`, { version: 9 })).status).toBe(404);
    // The draft is untouched.
    const doc = await ok(get(`/v1/app?${ev()}`));
    expect(doc.screens.find((x: Body) => x.id === "faq2").title.en).toBe("Support");
  });

  it("previews the draft without storing it", async () => {
    const res = await get(`/v1/app/preview?${ev()}&locale=fr`);
    expect(res.status).toBe(200);
    expect(res.res.headers.get("cache-control")).toBe("private, no-store");
    const snap = layoutSnapshotSchema.parse(res.body);
    expect(snap.app!.version).toBe(2);
    expect(snap.screens.find((x) => x.id === "faq2")!.title).toBe("Support");
  });

  it("carries the launch screen, and neither its image nor its background once it is off", async () => {
    const preview = async () =>
      layoutSnapshotSchema.parse((await get(`/v1/app/preview?${ev()}&locale=fr`)).body).app!;
    expect(await preview()).toMatchObject({ splashId: mediaId, splashColor: "#0a1b2c" });
    const off = await ok(patch(`/v1/app?${ev()}`, { splashEnabled: false }));
    // The document keeps both for when it is turned on again.
    expect(off).toMatchObject({ splashEnabled: false, splashId: mediaId, splashColor: "#0a1b2c" });
    const without = await preview();
    expect(without.splashId).toBeUndefined();
    expect(without.splashColor).toBeUndefined();
    await ok(patch(`/v1/app?${ev()}`, { splashEnabled: null }));
    expect(await preview()).toMatchObject({ splashId: mediaId, splashColor: "#0a1b2c" });
  });
});

describe("controls", () => {
  it("apply at once, without a publish, per platform", async () => {
    const before = await ok(get(`/v1/app-controls?${ev()}`));
    expect(before).toMatchObject({
      minSupportedBuild: {},
      maintenance: { enabled: false },
      killSwitches: [],
      notificationsAtLaunch: "off",
    });
    await settled();
    heard.length = 0;
    const bad = await patch(`/v1/app-controls?${ev()}`, { killSwitches: ["feature:live"] });
    expect(bad.status).toBe(400);
    const r = await patch(
      `/v1/app-controls?${ev()}`,
      {
        minSupportedBuild: { ios: 12 },
        maintenance: { enabled: true, message: { en: "Back at noon", fr: "Retour à midi" } },
        killSwitches: ["block:richText@1"],
      },
      ifMatch(before.updatedAt),
    );
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.res.headers.get("etag")).toBe(`"${r.body.updatedAt}"`);
    await settled();
    expect(heard).toEqual([
      { scope: "event", id: eventId, collection: "layout", xid: expect.stringMatching(/^\d+$/) },
    ]);
    const ios = await appSnapshot();
    expect(ios.minSupportedBuild).toBe(12);
    expect(ios.maintenance).toEqual({ message: "Retour à midi" });
    expect(ios.killSwitches).toEqual(["block:richText@1"]);
    expect(ios.screens.flatMap((x) => x.blocks).some((b) => b.type === "richText@1")).toBe(false);
    const android = await appSnapshot("fr", {
      "X-Odeon-Client": "android/1.0.0 (build 3; proto 1)",
    });
    expect(android.minSupportedBuild).toBe(0);
    // The version did not move.
    expect((await ok(get(`/v1/app?${ev()}`))).liveVersion).toBe(1);
    await ok(
      patch(`/v1/app-controls?${ev()}`, { maintenance: { enabled: false }, killSwitches: [] }),
    );
    expect((await appSnapshot()).maintenance).toBeUndefined();
  });
});

describe("permissions", () => {
  const cookies: Record<string, string> = {};
  beforeAll(async () => {
    for (const role of ["editor", "translator", "viewer"]) {
      cookies[role] = await s.memberWithRole(`${role}@app.test`, s.orgId, role);
    }
  });
  const as = (role: string) => ({ cookie: cookies[role] });

  it("reading needs content:read, writing app:write, publishing and controls app:publish", async () => {
    expect((await get(`/v1/app?${ev()}`, as("viewer"))).status).toBe(200);
    expect((await get(`/v1/app-controls?${ev()}`, as("viewer"))).status).toBe(200);
    for (const role of ["viewer", "translator"]) {
      const w = await patch(`/v1/app?${ev()}`, { name: { en: "X" } }, as(role));
      expect(w.body.error).toEqual({ code: "forbidden", permission: "app:write" });
      const p = await post(`/v1/app/publish?event=${eventId}`, {}, as(role));
      expect(p.body.error).toEqual({ code: "forbidden", permission: "app:publish" });
      const c = await patch(`/v1/app-controls?${ev()}`, { killSwitches: [] }, as(role));
      expect(c.body.error).toEqual({ code: "forbidden", permission: "app:publish" });
    }
    expect((await patch(`/v1/app?${ev()}`, { name: { en: "Editor" } }, as("editor"))).status).toBe(
      200,
    );
    expect((await post(`/v1/app/publish?event=${eventId}`, {}, as("editor"))).status).toBe(200);
  });
});
