/**
 * The preview engine in Node with the wasm binding, over the schema's fixture
 * site and the renderer's fixture feeds: what it renders, how long a keystroke's render takes, and
 * parity with the server's pipeline (the napi binding) on snapshots and HTML.
 */
import * as napi from "@openodeon/core-node";
import { compileSite, previewInput } from "@openodeon/document";
import { readFileSync } from "node:fs";
import { join } from "node:path";
// The browser glue itself (the package's Node entry reads its file through `import.meta.url`).
import * as wasm from "../../../../crates/bindings-wasm/pkg/core.js";
import {
  canonicalJson,
  fixtureEdition,
  fixtureEvent,
  fixturePages,
  fixtureSite,
  PROTOCOL,
} from "@openodeon/schema";
import { beforeAll, describe, expect, it } from "vitest";
import { previewCore, type CoreModule } from "../../src/editor/preview/core.ts";
import { PreviewEngine, type EngineDocuments } from "../../src/editor/preview/engine.ts";
import { median } from "../../src/editor/preview/timings.ts";
import type { PageDoc, SiteDoc } from "../../src/site/draft/edits.ts";

wasm.initSync({
  module: readFileSync(join(process.cwd(), "../../crates/bindings-wasm/pkg/core_bg.wasm")),
});
// The renderer's fixture feeds (flattened and resolved as the API serves them). Its harness is
// Hono JSX, which this package's compiler does not check: imported by a path tsc does not follow.
const harness = join(process.cwd(), "../../packages/renderer-web/test/harness.ts");
const { fixtureFeeds, NOW } = (await import(/* @vite-ignore */ harness)) as {
  fixtureFeeds(locale: string): Record<string, unknown[]>;
  NOW: Date;
};

const core = previewCore(wasm as unknown as CoreModule);
const server = previewCore(napi as unknown as CoreModule);

const ASSETS = {
  base: "/admin/assets/site/",
  css: "site.css",
  fonts: { "inter.woff2": "fonts/inter.woff2" },
};
const home = fixtureSite.homePageId!;

const docs = (): EngineDocuments => ({
  site: { ...fixtureSite, liveVersion: 2, updatedAt: "2027-01-01T00:00:00Z" } as unknown as SiteDoc,
  pages: fixturePages.map((p, i) => ({ ...p, updatedAt: `2027-01-01T00:00:0${i}Z` }) as PageDoc),
  strings: { fr: { "site.nav.menu": "Le menu" } },
});

/** The fixture feeds of a locale as the API serves them: one page per feed. */
const fetchFeed = async (feed: string, p: { locale: string }) => {
  const items = fixtureFeeds(p.locale)[feed] ?? [];
  return JSON.stringify({
    proto: PROTOCOL.current,
    collection: feed,
    cursor: "c1",
    upserts: items,
    tombstones: [],
  });
};

function engineWith(c = core) {
  return new PreviewEngine({
    core: c,
    event: fixtureEvent,
    edition: fixtureEdition,
    assets: ASSETS,
    fetchFeed,
  });
}

describe("the preview engine", () => {
  let engine: PreviewEngine;
  beforeAll(async () => {
    engine = engineWith();
    await engine.prepare();
  });

  it("renders the draft home page with every block, over the published feeds", async () => {
    const out = await engine.render({
      docs: docs(),
      pageId: home,
      locale: "en",
      moment: "during",
      now: NOW,
    });
    expect(out.status).toBe(200);
    expect(out.source).toBe("draft");
    expect(out.errors).toEqual([]);
    expect(out.html).toContain('data-block-id="fx-hero-image"');
    expect(out.html).toContain("Demo Festival");
    // The admin's prefixes, the stylesheet and fonts by name, no script, no frame of another site.
    expect(out.html).toContain('href="/admin/assets/site/site.css"');
    expect(out.html).toContain("/v1/media-files/");
    expect(out.html).not.toMatch(/<script(?![^>]*type="application\/(ld\+)?json")/);
    expect(out.html).not.toContain("<iframe");
    expect(out.html).toContain("data-odeon-frame-placeholder");
  });

  it("shows an edit made in the draft, in the locale asked, with the event's overrides", async () => {
    const d = docs();
    const page = d.pages.find((p) => p.id === home)!;
    page.blocks = page.blocks!.map((b) =>
      b.id === "fx-hero-image"
        ? { ...b, props: { ...b.props, heading: { en: "Typed", fr: "Tapé" } } }
        : b,
    );
    const fr = await engine.render({
      docs: d,
      pageId: home,
      locale: "fr",
      moment: "auto",
      now: NOW,
    });
    expect(fr.html).toContain("Tapé");
    expect(fr.html).toContain("Le menu");
    expect(fr.moment).toBe("during");
    const before = await engine.render({
      docs: d,
      pageId: home,
      locale: "en",
      moment: "auto",
      now: new Date("2027-01-01T00:00:00Z"),
    });
    expect(before.moment).toBe("before");
  });

  it("renders a custom item's page read-only, as the site does", async () => {
    const d = docs();
    d.site = {
      ...d.site,
      // The articles' pages leave the home page to the food trucks': a page holds one type's.
      detailPages: { collections: { "food-trucks": home } },
    } as SiteDoc;
    const out = await engine.render({
      docs: d,
      pageId: home,
      path: "/practical-info/la-crepe-mobile-c0111000",
      locale: "en",
      moment: "during",
      now: NOW,
    });
    expect(out).toMatchObject({ status: 200, kind: "collectionItem", pageId: home });
    expect(out.html).toContain('<h1 class="display">La Crêpe Mobile</h1>');
    expect(out.html).toContain("<dt>Vegetarian</dt>");
  });

  it("reports a draft compileSite refuses", async () => {
    const d = docs();
    d.site = { ...d.site, homePageId: "missing" };
    await expect(
      engine.render({ docs: d, pageId: home, locale: "en", moment: "during", now: NOW }),
    ).rejects.toMatchObject({ name: "CompileFailure", code: "home_page_missing" });
  });

  it("renders a keystroke of the fixture home page in a few milliseconds", async () => {
    const d = docs();
    const totals: number[] = [];
    for (let i = 0; i < 40; i++) {
      const page = d.pages.find((p) => p.id === home)!;
      page.blocks = page.blocks!.map((b) =>
        b.id === "fx-hero-image" ? { ...b, props: { ...b.props, heading: { en: `T${i}` } } } : b,
      );
      const out = await engine.render({
        docs: d,
        pageId: home,
        locale: "en",
        moment: "during",
        now: NOW,
      });
      totals.push(out.timings.total);
    }
    const ms = median(totals.slice(5));
    process.stdout.write(`preview engine (Node, wasm): median ${ms.toFixed(2)} ms per render\n`);
    expect(ms).toBeLessThan(200);
  });
});

describe("parity with the server's pipeline", () => {
  it("compiles the same snapshot with the wasm and the napi binding, in every locale", () => {
    for (const locale of ["en", "fr"]) {
      const input = previewInput({
        site: docs().site as never,
        pages: docs().pages as never,
        strings: docs().strings,
        event: fixtureEvent,
        edition: fixtureEdition,
        locale,
        now: NOW.toISOString(),
      });
      const browser = compileSite(core, input);
      const node = compileSite(server, input);
      expect(canonicalJson(browser.snapshot)).toBe(canonicalJson(node.snapshot));
      expect(browser.name).toBe(node.name);
    }
  });

  it("renders the same HTML from the snapshot compiled here and the one compiled by the server", async () => {
    const browser = engineWith(core);
    const node = engineWith(server);
    await browser.prepare();
    for (const locale of ["en", "fr"]) {
      const req = { pageId: home, locale, moment: "during" as const, now: NOW };
      const a = await browser.render({ ...req, docs: docs() });
      const serverSnapshot = node.compile({ ...req, docs: docs() });
      const b = await browser.renderSnapshot(serverSnapshot, req);
      expect(a.html).toBe(b.html);
    }
  });
});
