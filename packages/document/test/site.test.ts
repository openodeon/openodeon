// Version bodies, block operations, translatable leaves and references, and the diff of a
// publish. What needs the Rust core (compileSite) is tested in packages/core/test/site.test.ts.
import {
  fixtureEdition,
  fixtureEvent,
  fixturePages,
  fixtureSite,
  type Page,
  type SiteVersionBody,
  type StoredBlock,
} from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import {
  addBlock,
  blockRefs,
  bodyHash,
  buildVersionBody,
  liveItemOf,
  moveBlock,
  removeBlock,
  ServiceError,
  siteDiff,
  siteRefs,
  updateBlock,
} from "../src/index.ts";

const body: SiteVersionBody = {
  schemaVersion: 1,
  site: fixtureSite,
  pages: fixturePages,
  strings: { site: { fr: { "site.nav.menu": "Menu" }, en: { "site.nav.menu": "Open" } } },
};

describe("version bodies", () => {
  const draftPages = [
    { ...fixturePages[1]!, position: 5 },
    { ...fixturePages[0]!, position: 9, blocks: [{ id: "t", type: "richText@1", props: {} }] },
    { ...fixturePages[0]!, id: fixtureEdition.id, slug: { en: "draft" }, status: "draft" },
    {
      ...fixturePages[0]!,
      id: fixtureEvent.id,
      slug: { en: "later" },
      publishedAt: "2030-01-01T00:00:00Z",
    },
  ];
  const draft = { site: fixtureSite, pages: draftPages, strings: body.strings };

  it("hold the published pages whose time has come, in position order", () => {
    const b = buildVersionBody(draft, Date.parse("2027-01-01T00:00:00Z"));
    expect(b.pages.map((p) => p.id)).toEqual([fixturePages[1]!.id, fixturePages[0]!.id]);
    expect(b.schemaVersion).toBe(1);
    expect(bodyHash(b)).toMatch(/^[0-9a-f]{64}$/);
    expect(bodyHash(b)).toBe(bodyHash(buildVersionBody(draft, Date.parse("2027-06-01T00:00:00Z"))));
    const later = buildVersionBody(draft, Date.parse("2030-01-02T00:00:00Z"));
    expect(later.pages).toHaveLength(3);
    expect(liveItemOf(b.pages[1]!)).not.toHaveProperty("blocks");
    expect(liveItemOf(b.pages[1]!)).toMatchObject({ id: fixturePages[0]!.id, position: 9 });
  });

  it("refuse blocks that fail their stored schema, naming pages and blocks", () => {
    const bad = {
      ...draft,
      pages: [
        {
          ...fixturePages[1]!,
          blocks: [
            { id: "ok", type: "richText@1", props: {} },
            { id: "gone", type: "carousel@7", props: {} },
            { id: "props", type: "video@1", props: { url: "not a url" } },
          ],
        },
      ],
    };
    try {
      buildVersionBody(bad, Date.now());
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ServiceError);
      expect(err).toMatchObject({
        code: "invalid_blocks",
        status: 422,
        details: { pages: [fixturePages[1]!.id], blocks: ["gone", "props"] },
      });
    }
  });
});

describe("block operations", () => {
  const t = (id: string): StoredBlock => ({ id, type: "richText@1", props: {} });
  const sec = (id: string, children: StoredBlock[]): StoredBlock => ({
    id,
    type: "section@1",
    props: {},
    children,
  });
  const blocks = [t("a"), sec("s", [t("s1"), t("s2")]), t("b")];
  const ids = (list: StoredBlock[]) =>
    list.map((b) => (b.children ? `${b.id}(${b.children.map((c) => c.id).join(",")})` : b.id));
  const code = (fn: () => unknown) => {
    try {
      fn();
    } catch (err) {
      return (err as ServiceError).code;
    }
    return null;
  };

  it("add: at a position, in a section, with ids for a block and children that have none", () => {
    expect(ids(addBlock(blocks, t("n")))).toEqual(["a", "s(s1,s2)", "b", "n"]);
    expect(ids(addBlock(blocks, t("n"), { position: 0 }))).toEqual(["n", "a", "s(s1,s2)", "b"]);
    expect(ids(addBlock(blocks, t("n"), { parentId: "s", position: 1 }))).toEqual([
      "a",
      "s(s1,n,s2)",
      "b",
    ]);
    const added = addBlock(blocks, {
      type: "section@1",
      props: {},
      children: [{ type: "richText@1", props: {} }],
    }).at(-1)!;
    expect(added.id).toMatch(/^[A-Za-z0-9_-]{12}$/);
    expect(added.children![0]!.id).toMatch(/^[A-Za-z0-9_-]{12}$/);
    expect(added.children![0]!.id).not.toBe(added.id);
    expect(code(() => addBlock(blocks, t("n"), { parentId: "nope" }))).toBe("parent_not_found");
    expect(code(() => addBlock(blocks, { ...t("n"), id: "bad id" }))).toBe("invalid_body");
  });

  it("update: merge patch on props, null removes, placement keys", () => {
    const start = [
      {
        id: "a",
        type: "hero@1",
        variant: "poster",
        props: { heading: { en: "Hi", fr: "Salut" }, shade: "light" },
        moments: ["before" as const],
      },
    ];
    const [next] = updateBlock(start, "a", {
      props: { heading: { fr: null, de: "Hallo" }, shade: null, text: { en: "T" } },
      variant: null,
      moments: ["after"],
    });
    expect(next).toEqual({
      id: "a",
      type: "hero@1",
      props: { heading: { en: "Hi", de: "Hallo" }, text: { en: "T" } },
      moments: ["after"],
    });
    expect(updateBlock(blocks, "s2", { variant: "centered" })[1]!.children![1]).toMatchObject({
      id: "s2",
      variant: "centered",
    });
    expect(code(() => updateBlock(blocks, "nope", {}))).toBe("block_not_found");
  });

  it("move and remove", () => {
    expect(ids(moveBlock(blocks, "b", { position: 0 }))).toEqual(["b", "a", "s(s1,s2)"]);
    expect(ids(moveBlock(blocks, "s1", {}))).toEqual(["a", "s(s2)", "b", "s1"]);
    expect(ids(moveBlock(blocks, "a", { parentId: "s", position: 9 }))).toEqual([
      "s(s1,s2,a)",
      "b",
    ]);
    expect(ids(moveBlock(blocks, "s2", { parentId: "s", position: 0 }))).toEqual([
      "a",
      "s(s2,s1)",
      "b",
    ]);
    expect(code(() => moveBlock(blocks, "s", { parentId: "s" }))).toBe("parent_not_found");
    expect(code(() => moveBlock(blocks, "nope", {}))).toBe("block_not_found");
    expect(ids(removeBlock(blocks, "s1"))).toEqual(["a", "s(s2)", "b"]);
    expect(ids(removeBlock(blocks, "s"))).toEqual(["a", "b"]);
    expect(code(() => removeBlock(blocks, "nope"))).toBe("block_not_found");
  });
});

describe("translatable leaves and references", () => {
  const page = fixturePages[0]!;

  it("finds the media, pages and items that props and the site document name", () => {
    const refs = blockRefs([
      {
        id: "h",
        type: "hero@1",
        props: { imageId: "m1", link: { kind: "page", pageId: "p1" } },
      },
      {
        id: "s",
        type: "section@1",
        props: {},
        children: [
          {
            id: "l",
            type: "linkList@1",
            props: {
              items: [
                { id: "x", link: { kind: "entity", entity: "place", id: "pl1" } },
                { id: "y", link: { kind: "url", url: "https://example.org" } },
              ],
            },
          },
        ],
      },
    ]);
    expect(refs).toEqual([
      { target: "media", id: "m1", path: "/0/props/imageId" },
      { target: "page", id: "p1", path: "/0/props/link/pageId" },
      { target: "place", id: "pl1", path: "/1/children/0/props/items/0/link/id" },
    ]);
    const site = siteRefs(fixtureSite);
    expect(site).toContainEqual({ target: "media", id: fixtureSite.logoId, path: "/logoId" });
    expect(site).toContainEqual({
      target: "page",
      id: fixturePages[1]!.id,
      path: "/navigation/1/children/0/link/pageId",
    });
    expect(site).toContainEqual({ target: "page", id: page.id, path: "/homePageId" });
    expect(site).toContainEqual({ target: "page", id: page.id, path: "/detailPages/articles" });
    expect(site.filter((r) => r.target === "place")).toHaveLength(1);
    const withCollection = siteRefs({
      ...fixtureSite,
      detailPages: { collections: { exhibitors: page.id } },
    });
    expect(withCollection).toContainEqual({
      target: "page",
      id: page.id,
      path: "/detailPages/collections/exhibitors",
    });
  });
});

describe("siteDiff", () => {
  const ctx = { defaultLocale: "en", enabledLocales: ["en", "fr"] };

  it("lists page, block, site, slug and string changes, and the warnings", () => {
    const [info, legal] = fixturePages as [Page, Page];
    const extra: Page = { ...legal, id: fixtureEdition.id, slug: { en: "extra" }, position: 3 };
    const to: SiteVersionBody = {
      schemaVersion: 1,
      site: {
        ...fixtureSite,
        theme: { ...fixtureSite.theme, colors: { text: "#777777", background: "#888888" } },
        footer: { links: [] },
      },
      pages: [
        {
          ...info,
          slug: { en: "info", fr: "infos-pratiques", de: "infos" },
          blocks: [
            ...info.blocks!.slice(1),
            {
              id: "out",
              type: "button@1",
              props: { link: { kind: "page", pageId: legal.id } },
            },
          ] as Page["blocks"],
        },
        extra,
      ],
      strings: { site: { fr: { "site.nav.menu": "Carte" } } },
    };
    const d = siteDiff(body, to, {
      ...ctx,
      outdated: { fr: 2 },
      scheduled: [{ id: "p", title: "Later", publishedAt: "2030-01-01T00:00:00Z" }],
    });
    expect(d.pages.added).toEqual([{ id: extra.id, title: "Legal notice" }]);
    expect(d.pages.removed).toEqual([{ id: legal.id, title: "Legal notice" }]);
    expect(d.pages.changed).toEqual([
      {
        id: info.id,
        title: "Practical information",
        fields: ["slug"],
        blocks: { added: ["out"], removed: [info.blocks![0]!.id], changed: [], moved: [] },
      },
    ]);
    expect(d.site).toEqual(["footer", "theme"]);
    expect(d.slugs).toEqual([
      { pageId: info.id, locale: "en", from: "practical-info", to: "info" },
      { pageId: info.id, locale: "de", from: null, to: "infos" },
    ]);
    expect(d.strings).toEqual([
      { catalog: "site", locale: "en", messageId: "site.nav.menu" },
      { catalog: "site", locale: "fr", messageId: "site.nav.menu" },
    ]);
    // The removed page is still linked from the menu and from the new button.
    expect(d.warnings.links).toContainEqual({
      target: legal.id,
      pageId: null,
      blockId: null,
      path: "/navigation/1/children/0/link/pageId",
    });
    expect(d.warnings.links).toContainEqual({
      target: legal.id,
      pageId: info.id,
      blockId: "out",
      path: "/link/pageId",
    });
    expect(d.warnings.contrast).toEqual([
      { text: "text", on: "background", ratio: expect.any(Number) },
    ]);
    expect(d.warnings.scheduled).toHaveLength(1);
    expect(d.warnings.translations).toEqual([
      { locale: "fr", missing: expect.any(Number), outdated: 2 },
    ]);
    expect(d.warnings.translations[0]!.missing).toBeGreaterThan(0);
    // The home page is in both versions; forms are only known when the caller says which are public.
    expect(d.blockers).toEqual([]);
    expect(d.warnings.forms).toEqual([]);
  });

  it("names what blocks a publish, a markdown link out of the version, and a form that is not public", () => {
    const F = "44444444-4444-4444-8444-444444444444";
    const [first, second] = fixturePages as [Page, Page];
    const to: SiteVersionBody = {
      schemaVersion: 1,
      site: { ...fixtureSite, homePageId: second.id, footer: { links: [] } },
      pages: [
        {
          ...first,
          blocks: [
            { id: "md", type: "richText@1", props: { body: { en: `[x](page:${second.id})` } } },
            { id: "f", type: "form@1", props: { formId: F } },
          ] as Page["blocks"],
        },
      ],
      strings: { site: {} },
    };
    const d = siteDiff(null, to, { ...ctx, publicForms: new Set() });
    expect(d.blockers).toEqual(["home_page_missing"]);
    expect(d.warnings.links).toContainEqual({
      target: second.id,
      pageId: first.id,
      blockId: "md",
      path: "/body/en",
    });
    expect(d.warnings.forms).toEqual([{ formId: F, pageId: first.id, blockId: "f" }]);
    expect(siteDiff(null, to, { ...ctx, publicForms: new Set([F]) }).warnings.forms).toEqual([]);
    const { homePageId: _none, ...noHome } = to.site;
    expect(siteDiff(null, { ...to, site: noHome as never }, ctx).blockers).toEqual([
      "home_page_missing",
    ]);
  });
});
