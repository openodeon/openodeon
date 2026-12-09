// The pages of custom collection items: the path segment, routing and redirects, what
// the page shows, its head, the sitemap, the feeds it reads, and what links to it.
import { FIXTURE_PLACES, fixturePages, type LayoutSnapshot } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { collectionItemSegment, findCollectionItem, segmentIdPrefix } from "../src/links.ts";
import { dataFeeds, renderBlock, routeFeeds, sitemap } from "../src/index.ts";
import type { SiteData } from "../src/types.ts";
import { memoryData } from "./memory-data.ts";
import {
  addPage,
  fixtureContext,
  fixtureFeeds,
  fixtureSnapshot,
  ORIGIN,
  render,
  resolver,
} from "./harness.ts";

const HOME = fixturePages[0]!.id;
const LEGAL = fixturePages[1]!.id;
const MEDIA = "3ed1a000-0000-4000-8000-000000000001";
const LANTERN = "3f2a9c01-0000-4000-8000-000000000001";
const FJORD = "8b7e0000-0000-4000-8000-000000000002";
const TRUCK = "c0111000-0000-4000-8000-000000000001";

const exhibitorSchema = {
  type: "object",
  properties: {
    name: { type: "string", title: "Name", "x-odeon-role": "title", "x-odeon-translatable": true },
    tagline: { type: "string", "x-odeon-role": "subtitle" },
    about: { type: "string", "x-odeon-role": "text" },
    logo: { type: "string", "x-odeon-ref": "media", "x-odeon-role": "image" },
    website: { type: "string", format: "uri", "x-odeon-role": "link" },
    stand: { type: "string", title: "Stand", "x-odeon-ref": "place" },
    truck: { type: "string", title: "Truck", "x-odeon-ref": "collection:food-trucks" },
    gallery: { type: "array", title: "Gallery", items: { type: "string", "x-odeon-ref": "media" } },
    employees: { type: "integer", title: "Employees" },
    hiring: { type: "boolean", title: "Hiring" },
  },
  "x-odeon-order": [
    "name",
    "tagline",
    "about",
    "logo",
    "website",
    "stand",
    "truck",
    "gallery",
    "employees",
    "hiring",
  ],
};

/** The fixture feeds of a locale, with exhibitors whose names are translated. */
function exhibitorData(locale: string, locales?: Record<string, SiteData>): SiteData {
  const feeds = fixtureFeeds(locale);
  const fr = locale === "fr";
  return memoryData({
    feeds: {
      ...feeds,
      collections: [
        ...(feeds.collections ?? []),
        {
          id: "c1",
          key: "exhibitors",
          name: fr ? "Exposants" : "Exhibitors",
          jsonSchema: exhibitorSchema,
          schemaVersion: 1,
        },
      ],
      "collection:exhibitors": [
        {
          id: LANTERN,
          data: {
            name: fr ? "Systèmes Lanterne" : "Lantern Systems",
            tagline: "Deploy previews",
            about: "First paragraph.\n\nSecond paragraph.",
            logo: MEDIA,
            website: "https://www.lantern.example/about",
            stand: FIXTURE_PLACES.main,
            truck: TRUCK,
            gallery: [MEDIA],
            employees: 12500,
            hiring: true,
          },
        },
        // A name in a script without Latin letters: the segment is the id prefix alone.
        { id: FJORD, data: { name: "Фьорд" } },
      ],
    },
    resolve: resolver(),
    ...(locales ? { locales } : {}),
  });
}

function data(locale: string): SiteData {
  const other = locale === "en" ? "fr" : "en";
  return exhibitorData(locale, { [other]: exhibitorData(other) });
}

/** Exhibitors' pages live under the legal page, food trucks' under the home page, places' under `/places`. */
const withPages = (s: LayoutSnapshot) => {
  s.site!.detailPages = {
    places: addPage(s, "places"),
    collections: { exhibitors: LEGAL, "food-trucks": HOME },
  };
};

const page = (path: string, locale = "en", change = withPages) =>
  render(path, { locale, change, data: data(locale) });

describe("an item's path segment", () => {
  it("is the title's slug and the id's first eight hex characters", () => {
    expect(collectionItemSegment("Lantern Systems", LANTERN)).toBe("lantern-systems-3f2a9c01");
    expect(collectionItemSegment("  La Crêpe Mobile!  ", TRUCK)).toBe("la-crepe-mobile-c0111000");
    expect(collectionItemSegment("Ça & Là — 2027", TRUCK)).toBe("ca-la-2027-c0111000");
  });

  it("is the id prefix alone when the title slugs to nothing", () => {
    expect(collectionItemSegment("Фьорд", FJORD)).toBe("8b7e0000");
    expect(collectionItemSegment("東京ブース", FJORD)).toBe("8b7e0000");
    expect(collectionItemSegment("معرض", FJORD)).toBe("8b7e0000");
    expect(collectionItemSegment("", FJORD)).toBe("8b7e0000");
  });

  it("cuts a long title at a word's dash", () => {
    const segment = collectionItemSegment(`${"word ".repeat(30)}end`, LANTERN);
    expect(segment.length).toBeLessThanOrEqual(60 + 9);
    expect(segment).toMatch(/^word(-word)*-3f2a9c01$/);
  });

  it("is read back by the prefix after the last dash", () => {
    expect(segmentIdPrefix("lantern-systems-3f2a9c01")).toBe("3f2a9c01");
    expect(segmentIdPrefix("3F2A9C01")).toBe("3f2a9c01");
    expect(segmentIdPrefix("lantern-systems")).toBeNull();
    expect(segmentIdPrefix("lantern-3f2a9c0")).toBeNull();
  });

  it("names one item when two ids share the prefix: the canonical segment, else the lowest id", () => {
    const a = { id: "abcdef01-0000-4000-8000-000000000002", title: "Beta" };
    const b = { id: "abcdef01-0000-4000-8000-000000000001", title: "Alpha" };
    const items = [a, b];
    const title = (i: { title: string }) => i.title;
    expect(findCollectionItem(items, "beta-abcdef01", title)).toEqual({ item: a, exact: true });
    expect(findCollectionItem(items, "alpha-abcdef01", title)).toEqual({ item: b, exact: true });
    expect(findCollectionItem(items, "abcdef01", title)).toEqual({ item: b, exact: false });
    expect(findCollectionItem(items, "x-abcdef02", title)).toBeUndefined();
  });
});

describe("an item's page", () => {
  it("is served under the page the site names for its collection", () => {
    const r = page("/legal/lantern-systems-3f2a9c01");
    expect(r).toMatchObject({ status: 200, kind: "collectionItem", pageId: LEGAL });
    expect(r.html).toContain('data-page="collectionItem"');
    expect(r.html).toContain(
      '<article class="band detail detail-collection" data-odeon-detail="">',
    );
    expect(r.html).toContain('<h1 class="display">Lantern Systems</h1>');
    expect(r.html).toContain('<p class="meta">Deploy previews</p>');
    expect(r.html).toContain(
      '<div class="detail-text"><p>First paragraph.</p><p>Second paragraph.</p></div>',
    );
    expect(r.html).toContain('<img class="detail-image"');
    expect(r.html).toContain(
      '<a href="https://www.lantern.example/about" rel="noopener">lantern.example</a>',
    );
    expect(r.html.match(/<h1/g)).toHaveLength(1);
  });

  it("lists every field it can show, labelled, in the schema's order, references linked", () => {
    const { html } = page("/legal/lantern-systems-3f2a9c01");
    const facts = html.slice(html.indexOf('<dl class="detail-facts">'), html.indexOf("</dl>"));
    expect([...facts.matchAll(/<dt>([^<]+)<\/dt>/g)].map((m) => m[1])).toEqual([
      "Stand",
      "Truck",
      "Gallery",
      "Employees",
      "Hiring",
    ]);
    // Places have pages under the legal page, food trucks under the home page.
    expect(facts).toContain('<dd><a href="/places/main-stage">Main stage</a></dd>');
    expect(facts).toContain(
      '<dd><a href="/practical-info/la-crepe-mobile-c0111000">La Crêpe Mobile</a></dd>',
    );
    // A media item is a picture.
    expect(facts).toMatch(
      /<dd><span class="detail-pictures"><picture><source type="image\/avif" [^>]+><img src="\/_\/media\//,
    );
    expect(facts).toContain("<dd>12,500</dd>");
    expect(facts).toContain("<dd>Yes</dd>");
  });

  it("writes the head: title, description from the text, canonical, alternates, image, breadcrumbs", () => {
    const { html } = page("/legal/lantern-systems-3f2a9c01");
    expect(html).toContain("<title>Lantern Systems · ");
    expect(html).toContain(
      '<meta name="description" content="First paragraph. Second paragraph."/>',
    );
    expect(html).toContain(
      `<link rel="canonical" href="${ORIGIN}/legal/lantern-systems-3f2a9c01"/>`,
    );
    expect(html).toContain(
      `<link rel="alternate" hreflang="fr" href="${ORIGIN}/fr/legal/systemes-lanterne-3f2a9c01"/>`,
    );
    expect(html).toContain(`hreflang="x-default" href="${ORIGIN}/legal/lantern-systems-3f2a9c01"`);
    expect(html).toContain('<meta property="og:image" content="');
    expect(html).toContain('"@type":"BreadcrumbList"');
    expect(html).not.toMatch(/"@type":"(Thing|Organization|Place)"/);
  });

  it("is named in its locale, and its segment of another locale redirects", () => {
    const fr = page("/legal/systemes-lanterne-3f2a9c01", "fr");
    expect(fr).toMatchObject({ status: 200, kind: "collectionItem" });
    expect(fr.html).toContain('<h1 class="display">Systèmes Lanterne</h1>');
    expect(page("/legal/lantern-systems-3f2a9c01", "fr")).toMatchObject({
      status: 301,
      location: "/fr/legal/systemes-lanterne-3f2a9c01",
    });
  });

  it("redirects any other spelling of the segment to the canonical one", () => {
    for (const path of [
      "/legal/3f2a9c01",
      "/legal/old-name-3f2a9c01",
      "/legal/LANTERN-SYSTEMS-3F2A9C01",
    ]) {
      expect(page(path)).toMatchObject({
        status: 301,
        location: "/legal/lantern-systems-3f2a9c01",
      });
    }
    expect(page("/Legal/lantern-systems-3f2a9c01").location).toBe(
      "/legal/lantern-systems-3f2a9c01",
    );
  });

  it("is the id prefix alone for a title without Latin letters", () => {
    const r = page("/legal/8b7e0000");
    expect(r).toMatchObject({ status: 200, kind: "collectionItem" });
    expect(r.html).toContain('<h1 class="display">Фьорд</h1>');
  });

  it("answers 404 for an item that is not public, an unknown prefix and a collection without pages", () => {
    // Burger Bus is a draft, so its prefix names only La Crêpe Mobile (the fixtures' ids share
    // their first eight characters, which random ids do not).
    expect(page("/practical-info/burger-bus-c0111000").location).toBe(
      "/practical-info/la-crepe-mobile-c0111000",
    );
    expect(page("/legal/lantern-systems-00000000").status).toBe(404);
    expect(page("/legal/lantern-systems").status).toBe(404);
    const without = (s: LayoutSnapshot) => {
      s.site!.detailPages = { collections: { "food-trucks": HOME } };
    };
    expect(page("/legal/lantern-systems-3f2a9c01", "en", without).status).toBe(404);
    // A key that names no collection of the event gives no pages.
    const unknown = (s: LayoutSnapshot) => {
      s.site!.detailPages = { collections: { nope: LEGAL } };
    };
    expect(page("/legal/lantern-systems-3f2a9c01", "en", unknown).status).toBe(404);
  });
});

describe("the feeds of an item's page", () => {
  it("reads the collection and the definitions, then what its references point at", () => {
    const s = fixtureSnapshot("en", withPages);
    const feeds = routeFeeds(s, "/legal/lantern-systems-3f2a9c01");
    expect(feeds).toEqual(
      expect.arrayContaining(["collection:exhibitors", "collections", "media", "places"]),
    );
    expect(dataFeeds(feeds, data("en"))).toEqual(
      expect.arrayContaining(["collection:food-trucks"]),
    );
  });
});

describe("the sitemap", () => {
  it("lists each public item with its alternates", () => {
    const snapshot = fixtureSnapshot("fr", withPages);
    const xml = sitemap({ snapshot, data: data("fr"), origin: ORIGIN });
    expect(xml).toContain(`<loc>${ORIGIN}/fr/legal/systemes-lanterne-3f2a9c01</loc>`);
    expect(xml).toContain(`hreflang="en" href="${ORIGIN}/legal/lantern-systems-3f2a9c01"`);
    expect(xml).toContain(`<loc>${ORIGIN}/fr/legal/8b7e0000</loc>`);
    expect(xml).toContain(`<loc>${ORIGIN}/fr/infos-pratiques/la-crepe-mobile-c0111000</loc>`);
    expect(xml).not.toContain("burger");
  });
});

describe("links to an item's page", () => {
  const block = (collection: string) => ({
    id: "b",
    type: "collection@1",
    props: { query: { source: "custom", collection } },
  });

  it("make a card a link, the link out and the values' links staying their own", () => {
    const ctx = fixtureContext("en", { change: withPages });
    ctx.data = data("en");
    const html = renderBlock(ctx, block("exhibitors"));
    expect(html).toContain(
      '<li class="collection-item" data-card=""><picture><source type="image/avif"',
    );
    expect(html).toContain(
      '<h3 class="collection-title"><a href="/legal/lantern-systems-3f2a9c01" data-card-link="">Lantern Systems</a></h3>',
    );
    expect(html).toContain('<dd><a href="/places/main-stage">Main stage</a></dd>');
    expect(html).toContain('<a href="https://www.lantern.example/about" rel="noopener">');
    // No anchor inside another.
    expect(html).not.toMatch(/<a [^>]*>[^<]*<a /);
  });

  it("are none without a page for the collection", () => {
    const ctx = fixtureContext("en");
    ctx.data = data("en");
    const html = renderBlock(ctx, block("exhibitors"));
    expect(html).not.toContain("data-card");
    expect(html).toContain('<h3 class="collection-title">Lantern Systems</h3>');
  });
});
