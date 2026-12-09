/**
 * The app's texts as translation units: the app document's leaves under entity type
 * `app` and the maintenance message under `app_controls`, both named by path with the app row's
 * id. The default app (no row) has none; the first write tracks every leaf. Outdated tracking on
 * every write path, bulk writes through the app service, the translator rule through the app
 * routes, the maintenance message's live write, XLIFF and CSV.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sliceServer, type SliceServer } from "./helpers.ts";

type Unit = {
  id: string;
  entityType: string;
  entityId: string;
  field: string;
  state: "missing" | "outdated" | "current";
  source: string;
  target: string | null;
  context: { kind: string; entityLabel: string | null; maxLength: number | null };
};
type Result = { id: string; result: string; code?: string };

let s: SliceServer;
let owner: pg.Pool;
let translator: string;
let eventId = "";
let appId = "";

async function call(method: string, path: string, body?: unknown, cookie = s.cookie) {
  const res = await s.request(path, { method, cookie, json: body });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, text };
}
async function ok(method: string, path: string, body?: unknown, cookie?: string) {
  const r = await call(method, path, body, cookie);
  expect(r.status, `${method} ${path} ${r.text}`).toBeLessThan(300);
  return r.body;
}
async function units(query: string): Promise<Unit[]> {
  const out: Unit[] = [];
  for (let cursor: string | null = null; ;) {
    const page: { items: Unit[]; nextCursor: string | null } = await ok(
      "GET",
      `/v1/translations/units?event=${eventId}&limit=4&${query}${cursor ? `&cursor=${cursor}` : ""}`,
    );
    out.push(...page.items);
    if (!(cursor = page.nextCursor)) return out;
  }
}
const appUnits = (locale = "fr") => units(`locale=${locale}&entityType=app,app_controls`);
const unit = async (id: string, locale = "fr") => (await appUnits(locale)).find((u) => u.id === id);
async function write(
  list: { id: string; target: string | null; sourceHash?: string }[],
  cookie = translator,
  locale = "fr",
): Promise<Result[]> {
  const body = await ok(
    "POST",
    `/v1/translations/units?event=${eventId}`,
    { locale, units: list },
    cookie,
  );
  return body.results;
}
const states = async (type: string) =>
  (
    await owner.query(
      `SELECT field, locale FROM translation_state WHERE entity_type = $1 AND entity_id = $2
       ORDER BY field, locale`,
      [type, appId],
    )
  ).rows.map((r) => `${r.field} ${r.locale}`);
const ev = () => `event=${eventId}`;
const a = (path: string) => `app:${appId}:${path}`;
const mm = () => `app_controls:${appId}:maintenance:message`;

beforeAll(async () => {
  s = await sliceServer("translation-app-org");
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  translator = await s.memberWithRole("translator@app-units.test", s.orgId, "translator");
  eventId = (
    await ok("POST", "/v1/events", {
      name: { en: "Fest" },
      slug: "app-units-fest",
      perpetual: false,
      locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
    })
  ).id;
});
afterAll(async () => {
  await owner?.end();
  await s?.close();
});

describe("the default app", () => {
  it("has no units until its first write, and a translator cannot make that write", async () => {
    expect(await appUnits()).toEqual([]);
    const progress = await ok("GET", `/v1/translations/progress?${ev()}&locale=fr`);
    expect(progress.locales[0].entityTypes.app).toBeUndefined();
    const app = await ok("GET", `/v1/app?${ev()}`);
    expect(app.id).toBeNull();
    const title = structuredClone(app.screens[0].title);
    title.fr = "Accueil !";
    const r = await call("PATCH", `/v1/app-screens/home?${ev()}`, { title }, translator);
    expect(r.status, r.text).toBe(403);
    expect(r.body.error).toEqual({ code: "forbidden", permission: "app:write" });
  });

  it("the first write tracks every leaf: the catalog's translations start current", async () => {
    appId = (await ok("PATCH", `/v1/app?${ev()}`, { name: { en: "Units Fest" } })).id;
    const list = await appUnits();
    expect(list.map((u) => u.id)).toEqual([
      a("name"),
      a("screens:home:title"),
      a("screens:home:blocks:home-countdown:heading"),
      a("screens:home:blocks:home-up-next:heading"),
      a("screens:home:blocks:home-news:heading"),
      a("screens:schedule:title"),
      a("screens:lineup:title"),
      a("screens:map:title"),
      a("screens:news:title"),
      a("screens:info:title"),
      a("screens:info:blocks:partners:heading"),
    ]);
    const by = Object.fromEntries(list.map((u) => [u.field, u]));
    expect(by.name).toMatchObject({ state: "missing", source: "Units Fest", target: null });
    expect(by["screens:home:title"]).toMatchObject({ state: "current", source: "Home" });
    expect(list.filter((u) => u.state !== "current").map((u) => u.field)).toEqual(["name"]);
    expect(by.name!.context.entityLabel).toBe("Units Fest");
    expect(await states("app")).toContain("screens:home:title fr");
    const progress = await ok("GET", `/v1/translations/progress?${ev()}&locale=fr`);
    expect(progress.locales[0].entityTypes.app).toMatchObject({ total: 11, missing: 1 });
  });
});

describe("outdated tracking on the app's write paths", () => {
  it("a screen title, a block heading and a tab label edited in the source", async () => {
    const app = await ok("GET", `/v1/app?${ev()}`);
    await ok("PATCH", `/v1/app-screens/home?${ev()}`, {
      title: { ...app.screens[0].title, en: "Today" },
    });
    await ok("PATCH", `/v1/app-blocks/home/home-news?${ev()}`, {
      props: { heading: { en: "News", fr: app.screens[0].blocks[2].props.heading.fr } },
    });
    const tabs = structuredClone(app.tabs);
    tabs[0].label = { en: "Start" };
    await ok("PATCH", `/v1/app?${ev()}`, { tabs });
    const outdated = await units("locale=fr&entityType=app&state=outdated");
    expect(outdated.map((u) => u.field)).toEqual([
      "screens:home:title",
      "screens:home:blocks:home-news:heading",
    ]);
    expect(await unit(a("tabs:home:label"))).toMatchObject({ state: "missing", source: "Start" });
    expect((await unit(a("screens:schedule:title")))!.state).toBe("current");
  });

  it("a removed screen takes its units and state rows with it", async () => {
    await ok("POST", `/v1/app-screens?${ev()}`, {
      screen: { id: "extra", title: { en: "Extra" } },
    });
    expect(await unit(a("screens:extra:title"))).toMatchObject({ state: "missing" });
    await write([{ id: a("screens:extra:title"), target: "En plus" }]);
    expect(await states("app")).toContain("screens:extra:title fr");
    await ok("DELETE", `/v1/app-screens/extra?${ev()}`);
    expect(await unit(a("screens:extra:title"))).toBeUndefined();
    expect((await states("app")).filter((x) => x.startsWith("screens:extra"))).toEqual([]);
  });
});

describe("writing app units", () => {
  it("a translator writes the document's texts in one call, through the app service", async () => {
    const before = await ok("GET", `/v1/app?${ev()}`);
    const results = await write([
      { id: a("name"), target: "Fête des unités" },
      { id: a("screens:home:title"), target: "Aujourd’hui" },
      { id: a("tabs:home:label"), target: "Début" },
      { id: a("screens:home:blocks:home-countdown:heading"), target: "Ça commence dans" },
      { id: a("screens:nope:title"), target: "x" },
      { id: a("theme"), target: "x" },
    ]);
    expect(results.map((r) => r.code ?? r.result)).toEqual([
      "written",
      "written",
      "written",
      "written",
      "unit_not_found",
      "unit_not_found",
    ]);
    const app = await ok("GET", `/v1/app?${ev()}`);
    expect(app.name).toEqual({ en: "Units Fest", fr: "Fête des unités" });
    expect(app.screens[0].title).toEqual({ en: "Today", fr: "Aujourd’hui" });
    expect(app.tabs[0].label).toEqual({ en: "Start", fr: "Début" });
    expect(app.screens[0].blocks[0].props.heading.fr).toBe("Ça commence dans");
    expect(app.updatedAt).not.toBe(before.updatedAt);
    // The draft changed; nothing was published.
    expect(app.liveVersion).toBe(before.liveVersion);
    expect((await unit(a("screens:home:title")))!.state).toBe("current");
    const audit = await owner.query(
      `SELECT action FROM audit_log WHERE entity_id = $1
         AND actor_user_id = (SELECT id FROM users WHERE email = $2)`,
      [appId, "translator@app-units.test"],
    );
    // One `app.update` per call, as the app service audits it: the extra screen's title, then this.
    expect(audit.rows.map((r) => r.action)).toEqual(["app.update", "app.update"]);
  });

  it("an unchanged outdated translation is confirmed", async () => {
    const heading = await unit(a("screens:home:blocks:home-news:heading"));
    expect(heading!.state).toBe("outdated");
    const [r] = await write([{ id: heading!.id, target: heading!.target }]);
    expect(r!.result).toBe("confirmed");
    expect((await unit(heading!.id))!.state).toBe("current");
  });

  it("the translator rule through the app routes", async () => {
    const app = await ok("GET", `/v1/app?${ev()}`);
    const denied = (r: { status: number; body: any }, permission = "app:write") => {
      expect(r.status, JSON.stringify(r.body)).toBe(403);
      expect(r.body.error).toEqual({ code: "forbidden", permission });
    };
    const tabs = structuredClone(app.tabs);
    tabs[1].icon = "star";
    denied(await call("PATCH", `/v1/app?${ev()}`, { tabs }, translator));
    tabs[1].icon = app.tabs[1].icon;
    tabs[0].label.fr = "Départ";
    await ok("PATCH", `/v1/app?${ev()}`, { tabs }, translator);
    denied(
      await call(
        "PATCH",
        `/v1/app-blocks/home/home-news?${ev()}`,
        { props: { heading: { en: "Changed" } } },
        translator,
      ),
    );
    denied(
      await call(
        "PATCH",
        `/v1/app-blocks/home/home-news?${ev()}`,
        { moments: ["before"] },
        translator,
      ),
    );
    await ok(
      "PATCH",
      `/v1/app-blocks/home/home-news?${ev()}`,
      { props: { heading: { en: "News", fr: "Les nouvelles" } } },
      translator,
    );
    denied(
      await call(
        "POST",
        `/v1/app-blocks/home?${ev()}`,
        { block: { type: "richText@1", props: {} } },
        translator,
      ),
    );
    denied(await call("DELETE", `/v1/app-screens/news?${ev()}`, undefined, translator));
    denied(await call("POST", `/v1/app/publish?event=${eventId}`, {}, translator), "app:publish");
    expect((await unit(a("tabs:home:label")))!.target).toBe("Départ");
  });
});

describe("the maintenance message", () => {
  it("is a unit once written, and a translator's translation is live at once", async () => {
    expect(await unit(mm())).toBeUndefined();
    await ok("PATCH", `/v1/app-controls?${ev()}`, {
      maintenance: { enabled: true, message: { en: "Back soon." } },
    });
    expect(await unit(mm())).toMatchObject({
      entityType: "app_controls",
      field: "maintenance:message",
      state: "missing",
      source: "Back soon.",
      context: { kind: "text", maxLength: 2000 },
    });
    const [r] = await write([{ id: mm(), target: "Bientôt de retour." }]);
    expect(r!.result).toBe("written");
    const controls = await ok("GET", `/v1/app-controls?${ev()}`);
    expect(controls.maintenance).toEqual({
      enabled: true,
      message: { en: "Back soon.", fr: "Bientôt de retour." },
    });
    expect(await states("app_controls")).toEqual([
      "maintenance:message en",
      "maintenance:message fr",
    ]);
    // The source changes: the translation is outdated.
    await ok("PATCH", `/v1/app-controls?${ev()}`, {
      maintenance: { enabled: true, message: { en: "Back at noon.", fr: "Bientôt de retour." } },
    });
    expect((await unit(mm()))!.state).toBe("outdated");
  });

  it("a translator may change the message's translations through the controls, nothing else", async () => {
    const denied = (r: { status: number; body: any }) => {
      expect(r.status, JSON.stringify(r.body)).toBe(403);
      expect(r.body.error).toEqual({ code: "forbidden", permission: "app:publish" });
    };
    const path = `/v1/app-controls?${ev()}`;
    await ok(
      "PATCH",
      path,
      { maintenance: { enabled: true, message: { en: "Back at noon.", fr: "De retour à midi." } } },
      translator,
    );
    expect((await unit(mm()))!.state).toBe("current");
    denied(
      await call(
        "PATCH",
        path,
        { maintenance: { enabled: false, message: { en: "Back at noon.", fr: "x" } } },
        translator,
      ),
    );
    denied(
      await call(
        "PATCH",
        path,
        { maintenance: { enabled: true, message: { en: "Hi", fr: "De retour à midi." } } },
        translator,
      ),
    );
    denied(await call("PATCH", path, { killSwitches: [] }, translator));
  });
});
