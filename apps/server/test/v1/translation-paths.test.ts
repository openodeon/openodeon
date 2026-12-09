/**
 * Translation units below the top level: the leaves of a page's
 * blocks, of the site document and of a form's fields, named by a path of object keys and item
 * ids. The view, bulk writes, per-leaf state, XLIFF and CSV, and the translator rule through the
 * resource routes.
 */
import { sha256Hex } from "@openodeon/schema";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { json, sliceServer, type SliceServer } from "./helpers.ts";

type Unit = {
  id: string;
  entityType: string;
  entityId: string;
  field: string;
  state: "missing" | "outdated" | "current";
  source: string;
  sourceHash: string;
  target: string | null;
  context: { kind: string; entityLabel: string | null; fieldLabelId: string | null; link?: object };
};
type Result = { id: string; result: string; code?: string };

let s: SliceServer;
let owner: pg.Pool;
let translator: string;
let eventId = "";
let pageId = "";
let siteId = "";
let formId = "";
const OPTION = "Press & media";
const optionPart = `.${sha256Hex(OPTION).slice(0, 16)}`;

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
      `/v1/translations/units?event=${eventId}&limit=3&${query}${cursor ? `&cursor=${cursor}` : ""}`,
    );
    out.push(...page.items);
    if (!(cursor = page.nextCursor)) return out;
  }
}
const unit = async (id: string, locale = "fr") =>
  (await units(`locale=${locale}&entity=${id.split(":")[1]}`)).find((u) => u.id === id);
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
const states = async (type: string, id: string) =>
  (
    await owner.query(
      `SELECT field, locale FROM translation_state WHERE entity_type = $1 AND entity_id = $2
       ORDER BY field, locale`,
      [type, id],
    )
  ).rows
    .map((r) => `${r.field} ${r.locale}`)
    .sort();

const p = (path: string) => `page:${pageId}:${path}`;
const st = (path: string) => `site:${siteId}:${path}`;
const f = (path: string) => `form:${formId}:${path}`;

beforeAll(async () => {
  s = await sliceServer("translation-paths-org");
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  translator = await s.memberWithRole("translator@paths.test", s.orgId, "translator");
  eventId = (
    await ok("POST", "/v1/events", {
      name: { en: "Fest" },
      slug: "paths-fest",
      perpetual: false,
      locales: { defaultLocale: "en", enabledLocales: ["en", "fr", "de"] },
    })
  ).id;
  pageId = (
    await ok("POST", `/v1/pages?event=${eventId}`, {
      slug: { en: "about" },
      title: { en: "About us" },
      blocks: [
        {
          id: "hero",
          type: "hero@1",
          props: {
            heading: { en: "Welcome" },
            text: { en: "Three days of music." },
            link: { kind: "url", url: "https://tickets.test", label: { en: "Tickets" } },
          },
        },
        {
          id: "sec",
          type: "section@1",
          props: {},
          children: [
            {
              id: "pics",
              type: "cards@1",
              props: {
                items: [
                  { id: "one", heading: { en: "The main stage" } },
                  { id: "two", heading: { en: "The lake" } },
                ],
              },
            },
          ],
        },
        { id: "body", type: "richText@1", props: { body: { en: "Come **early**." } } },
      ],
    })
  ).id;
  siteId = (
    await ok("PATCH", `/v1/site?event=${eventId}`, {
      title: { en: "Paths Fest" },
      navigation: [
        {
          id: "about",
          label: { en: "About" },
          link: { kind: "page", pageId },
          children: [],
        },
      ],
      footer: { text: { en: "Made in *Lyon*." }, links: [] },
    })
  ).id;
  formId = (
    await ok("POST", `/v1/forms?event=${eventId}`, {
      key: "contact",
      name: "Contact form",
      fields: [
        { key: "name", type: "text", label: { en: "Your name" }, required: true },
        {
          key: "topic",
          type: "select",
          label: { en: "Topic" },
          options: [
            { value: "general", label: { en: "General" } },
            { value: OPTION, label: { en: "Press and media" } },
          ],
        },
      ],
      submitLabel: { en: "Send" },
      consentText: { en: "I agree to the [privacy notice](https://example.org/privacy)." },
    })
  ).id;
});
afterAll(async () => {
  await owner?.end();
  await s?.close();
});

describe("the view", () => {
  it("lists every leaf of a page, its blocks included, by its path", async () => {
    const list = await units("locale=fr&entityType=page");
    expect(list.map((u) => u.id)).toEqual([
      p("slug"),
      p("title"),
      p("blocks:hero:heading"),
      p("blocks:hero:text"),
      p("blocks:hero:link:label"),
      p("blocks:pics:items:one:heading"),
      p("blocks:pics:items:two:heading"),
      p("blocks:body:body"),
    ]);
    expect(list.every((u) => u.state === "missing" && u.entityId === pageId)).toBe(true);
    const by = Object.fromEntries(list.map((u) => [u.field, u]));
    expect(by.slug!.context.kind).toBe("slug");
    expect(by["blocks:body:body"]).toMatchObject({
      source: "Come **early**.",
      context: { kind: "markdown", entityLabel: "About us" },
    });
    // A link's kind and target are context, never translated.
    expect(by["blocks:hero:link:label"]!.context).toMatchObject({
      kind: "text",
      link: { kind: "url", url: "https://tickets.test" },
    });
    expect(by["blocks:hero:heading"]!.context.fieldLabelId).toEqual(expect.any(String));
  });

  it("lists the site document and a form's fields and options", async () => {
    const site = await units("locale=fr&entityType=site");
    expect(site.map((u) => u.id)).toEqual([
      st("title"),
      st("navigation:about:label"),
      st("footer:text"),
    ]);
    expect(site[1]!.context).toMatchObject({
      entityLabel: "Paths Fest",
      link: { kind: "page", url: `page:${pageId}` },
    });
    expect(site[2]!.context.kind).toBe("markdown");
    const form = await units("locale=fr&entityType=form");
    expect(form.map((u) => u.id)).toEqual([
      f("fields:name:label"),
      f("fields:topic:label"),
      f("fields:topic:options:general:label"),
      // A value that cannot be part of an id is named by a hash of it.
      f(`fields:topic:options:${optionPart}:label`),
      f("submitLabel"),
      f("consentText"),
    ]);
    expect(form.at(-1)!.context).toMatchObject({ kind: "markdown", entityLabel: "Contact form" });
    expect(form[3]!.source).toBe("Press and media");
    // Every id is an XML NMTOKEN.
    for (const u of [...site, ...form]) expect(u.id).toMatch(/^[\w.:-]+$/);
  });

  it("counts them in the progress of a locale", async () => {
    const progress = await ok("GET", `/v1/translations/progress?event=${eventId}&locale=de`);
    expect(progress.locales[0].entityTypes).toMatchObject({
      page: { total: 8, missing: 8 },
      site: { total: 3, missing: 3 },
      form: { total: 6, missing: 6 },
    });
  });
});

describe("writing", () => {
  it("a translator writes leaves of pages, the site and forms in one call", async () => {
    const results = await write([
      { id: p("title"), target: "À propos" },
      { id: p("blocks:hero:heading"), target: "Bienvenue" },
      { id: p("blocks:pics:items:two:heading"), target: "Le lac" },
      { id: p("blocks:hero:link:label"), target: "Billets" },
      { id: st("navigation:about:label"), target: "À propos" },
      { id: st("footer:text"), target: "Fait à *Lyon*." },
      { id: f("fields:name:label"), target: "Votre nom" },
      { id: f(`fields:topic:options:${optionPart}:label`), target: "Presse et médias" },
      { id: f("submitLabel"), target: "Envoyer" },
      { id: p("blocks:nope:heading"), target: "x" },
      { id: p("blocks:pics:items:0:heading"), target: "x" },
      { id: f("fields:topic:options:missing:label"), target: "x" },
      { id: `site:${siteId}:theme`, target: "x" },
      { id: p("blocks:hero:heading:"), target: "x" },
    ]);
    expect(results.map((r) => r.code ?? r.result)).toEqual([
      ...Array.from({ length: 9 }, () => "written"),
      "unit_not_found",
      "unit_not_found",
      "unit_not_found",
      "unit_not_found",
      "invalid_unit_id",
    ]);
    const page = await ok("GET", `/v1/pages/${pageId}`);
    expect(page.title).toEqual({ en: "About us", fr: "À propos" });
    expect(page.blocks[0].props).toMatchObject({
      heading: { en: "Welcome", fr: "Bienvenue" },
      text: { en: "Three days of music." },
      link: { kind: "url", url: "https://tickets.test", label: { en: "Tickets", fr: "Billets" } },
    });
    expect(page.blocks[1].children[0].props.items).toEqual([
      { id: "one", heading: { en: "The main stage" } },
      { id: "two", heading: { en: "The lake", fr: "Le lac" } },
    ]);
    const site = await ok("GET", `/v1/site?event=${eventId}`);
    expect(site.navigation[0].label).toEqual({ en: "About", fr: "À propos" });
    expect(site.footer.text.fr).toBe("Fait à *Lyon*.");
    const form = await ok("GET", `/v1/forms/${formId}`);
    expect(form.fields[0].label).toEqual({ en: "Your name", fr: "Votre nom" });
    expect(form.fields[1].options[1]).toEqual({
      value: OPTION,
      label: { en: "Press and media", fr: "Presse et médias" },
    });
    expect(form.submitLabel.fr).toBe("Envoyer");
    // One state row per leaf and locale, under the leaf's path.
    expect(await states("form", formId)).toEqual([
      "consentText en",
      "fields:name:label en",
      "fields:name:label fr",
      "fields:topic:label en",
      `fields:topic:options:${optionPart}:label en`,
      `fields:topic:options:${optionPart}:label fr`,
      "fields:topic:options:general:label en",
      "submitLabel en",
      "submitLabel fr",
    ]);
    expect(await states("site", siteId)).toContain("navigation:about:label fr");
    // Audited as the entity's update.
    const audit = await owner.query(
      `SELECT action, entity_type FROM audit_log WHERE entity_id IN ($1, $2, $3)
         AND actor_user_id = (SELECT id FROM users WHERE email = $4) ORDER BY action`,
      [pageId, siteId, formId, "translator@paths.test"],
    );
    expect(audit.rows.map((r) => r.action)).toEqual(["form.update", "page.update", "site.update"]);
  });

  it("tracks the source per leaf: one edited heading leaves the other leaves current", async () => {
    expect((await unit(p("blocks:hero:heading")))!.state).toBe("current");
    await ok("PATCH", `/v1/page-blocks/${pageId}/hero`, {
      props: { heading: { en: "Welcome back" } },
    });
    expect(await unit(p("blocks:hero:heading"))).toMatchObject({
      state: "outdated",
      source: "Welcome back",
      target: "Bienvenue",
    });
    expect((await unit(p("blocks:hero:link:label")))!.state).toBe("current");
    expect((await unit(p("blocks:pics:items:two:heading")))!.state).toBe("current");
    expect((await unit(p("title")))!.state).toBe("current");
    expect((await units("locale=fr&state=outdated")).map((u) => u.id)).toEqual([
      p("blocks:hero:heading"),
    ]);
    // The same for a form's option and a menu label.
    await ok("PATCH", `/v1/forms/${formId}`, {
      fields: [
        { key: "name", type: "text", label: { en: "Your name", fr: "Votre nom" }, required: true },
        {
          key: "topic",
          type: "select",
          label: { en: "Topic" },
          options: [
            { value: "general", label: { en: "General" } },
            { value: OPTION, label: { en: "Press", fr: "Presse et médias" } },
          ],
        },
      ],
    });
    expect((await unit(f(`fields:topic:options:${optionPart}:label`)))!.state).toBe("outdated");
    expect((await unit(f("fields:name:label")))!.state).toBe("current");
    const site = await ok("GET", `/v1/site?event=${eventId}`);
    site.navigation[0].label.en = "About the festival";
    await ok("PATCH", `/v1/site?event=${eventId}`, { navigation: site.navigation });
    expect((await unit(st("navigation:about:label")))!.state).toBe("outdated");
    expect((await unit(st("footer:text")))!.state).toBe("current");

    // A stale source hash is reported, not overwritten.
    const stale = await write([
      { id: p("blocks:hero:heading"), target: "Bon retour", sourceHash: "0".repeat(64) },
    ]);
    expect(stale[0]!.result).toBe("outdated");
    // Writing the same text again confirms it against the new source; a new text is written.
    const again = await write([
      { id: p("blocks:hero:heading"), target: "Bienvenue" },
      { id: st("navigation:about:label"), target: "À propos" },
      { id: f(`fields:topic:options:${optionPart}:label`), target: "Presse" },
    ]);
    expect(again.map((r) => r.result)).toEqual(["confirmed", "confirmed", "written"]);
    expect(await units("locale=fr&state=outdated")).toEqual([]);
  });

  it("checks a leaf's limits, and null removes a translation", async () => {
    const results = await write([
      { id: p("slug"), target: "Not A Slug" },
      { id: f("fields:name:label"), target: "x".repeat(121) },
      { id: p("blocks:pics:items:two:heading"), target: null },
    ]);
    expect(results.map((r) => r.code ?? r.result)).toEqual([
      "invalid_slug",
      "invalid_value",
      "written",
    ]);
    expect(await unit(p("blocks:pics:items:two:heading"))).toMatchObject({
      state: "missing",
      target: null,
    });
    expect(await states("page", pageId)).not.toContain("blocks:pics:items:two:heading fr");
  });

  it("a removed block or item takes its units and state rows with it", async () => {
    await write([{ id: p("blocks:pics:items:one:heading"), target: "La grande scène" }]);
    expect(await states("page", pageId)).toContain("blocks:pics:items:one:heading fr");
    await ok("PATCH", `/v1/page-blocks/${pageId}/pics`, {
      props: { items: [{ id: "two", heading: { en: "The lake" } }] },
    });
    expect(await unit(p("blocks:pics:items:one:heading"))).toBeUndefined();
    expect((await states("page", pageId)).filter((x) => x.includes(":one:"))).toEqual([]);
    await ok("DELETE", `/v1/page-blocks/${pageId}/body`);
    expect(await unit(p("blocks:body:body"))).toBeUndefined();
    expect((await states("page", pageId)).filter((x) => x.startsWith("blocks:body"))).toEqual([]);
  });
});

describe("the translator rule on nested leaves", () => {
  const denied = (r: { status: number; body: any }, permission: string) => {
    expect(r.status, JSON.stringify(r.body)).toBe(403);
    expect(r.body.error).toMatchObject({ code: "forbidden", permission });
  };

  it("through page_blocks.update and a page PATCH", async () => {
    await ok(
      "PATCH",
      `/v1/page-blocks/${pageId}/hero`,
      { props: { text: { de: "Drei Tage Musik." } } },
      translator,
    );
    for (const changes of [
      { props: { text: { en: "Four days." } } },
      { props: { shade: "strong" } },
      { props: { link: { url: "https://evil.test" } } },
      { variant: "poster" },
      { moments: ["before"] },
    ]) {
      denied(
        await call("PATCH", `/v1/page-blocks/${pageId}/hero`, changes, translator),
        "site:write",
      );
    }
    const page = await ok("GET", `/v1/pages/${pageId}`);
    expect(page.blocks[0].props.text).toEqual({
      en: "Three days of music.",
      de: "Drei Tage Musik.",
    });
    const blocks = structuredClone(page.blocks);
    blocks[0].props.heading.de = "Willkommen";
    await ok("PATCH", `/v1/pages/${pageId}`, { blocks }, translator);
    blocks.pop();
    denied(await call("PATCH", `/v1/pages/${pageId}`, { blocks }, translator), "site:write");
  });

  it("through site.update", async () => {
    const site = await ok("GET", `/v1/site?event=${eventId}`);
    const navigation = structuredClone(site.navigation);
    navigation[0].label.de = "Über uns";
    await ok("PATCH", `/v1/site?event=${eventId}`, { navigation }, translator);
    navigation[0].label.en = "Changed";
    denied(
      await call("PATCH", `/v1/site?event=${eventId}`, { navigation }, translator),
      "site:write",
    );
    denied(
      await call(
        "PATCH",
        `/v1/site?event=${eventId}`,
        { redirects: [], theme: { colors: { text: "#000000" }, fonts: {}, motion: "off" } },
        translator,
      ),
      "site:write",
    );
  });

  it("through a form PATCH", async () => {
    const form = await ok("GET", `/v1/forms/${formId}`);
    const fields = structuredClone(form.fields);
    fields[1].options[0].label.de = "Allgemein";
    fields[0].label.de = "Ihr Name";
    await ok("PATCH", `/v1/forms/${formId}`, { fields }, translator);
    expect(await states("form", formId)).toEqual(
      expect.arrayContaining(["fields:name:label de", "fields:topic:options:general:label de"]),
    );
    for (const change of [
      (x: any) => (x[0].required = false),
      (x: any) => (x[0].label.en = "Name"),
      (x: any) => (x[1].options[0].value = "other"),
      (x: any) => x.pop(),
    ]) {
      const next = structuredClone(fields);
      change(next);
      denied(
        await call("PATCH", `/v1/forms/${formId}`, { fields: next }, translator),
        "content:write",
      );
    }
    denied(
      await call("PATCH", `/v1/forms/${formId}`, { name: "Renamed" }, translator),
      "content:write",
    );
  });
});

describe("XLIFF and CSV", () => {
  const exported = async (query: string) => {
    const res = await s.request(`/v1/translations/export?event=${eventId}&${query}`, {
      cookie: s.cookie,
    });
    expect(res.status).toBe(200);
    return res.text();
  };
  const imported = async (body: string, query: string, type: string) => {
    const res = await s.request(`/v1/translations/import?event=${eventId}&${query}`, {
      method: "POST",
      cookie: translator,
      body,
      headers: { "content-type": type },
    });
    expect(res.status, await res.clone().text()).toBe(200);
    return json<{ report: { counts: Record<string, number>; units: Result[] } }>(res);
  };

  it("exports path units as XLIFF 2.0 and imports them back", async () => {
    const xliff = await exported("locale=de&format=xliff");
    for (const id of [
      p("blocks:hero:heading"),
      st("footer:text"),
      f(`fields:topic:options:${optionPart}:label`),
    ]) {
      expect(xliff).toContain(`<unit id="${id}"`);
    }
    expect(xliff).toContain(`<file id="site.${siteId}" original="site/${siteId}"`);
    expect(xliff).toContain('<note category="link">url https://tickets.test</note>');
    const fill = (text: string, id: string, target: string) => {
      const out = text.replace(
        new RegExp(`(<unit id="${id}"[\\s\\S]*?<source xml:space="preserve">[^<]*</source>)`),
        `$1<target xml:space="preserve">${target}</target>`,
      );
      expect(out).not.toBe(text);
      return out;
    };
    let filled = fill(xliff, st("footer:text"), "In *Lyon* gemacht.");
    filled = fill(filled, f(`fields:topic:options:${optionPart}:label`), "Presse");
    filled = fill(filled, p("blocks:pics:items:two:heading"), "Der See");
    const report = (await imported(filled, "locale=de&format=xliff", "application/xliff+xml"))
      .report;
    expect(report.counts.written).toBe(3);
    expect(report.units.filter((u) => u.result === "failed")).toEqual([]);
    expect(await unit(st("footer:text"), "de")).toMatchObject({
      state: "current",
      target: "In *Lyon* gemacht.",
    });
    expect((await ok("GET", `/v1/forms/${formId}`)).fields[1].options[1].label.de).toBe("Presse");
    const page = await ok("GET", `/v1/pages/${pageId}`);
    expect(page.blocks[1].children[0].props.items[0].heading.de).toBe("Der See");
  });
});
