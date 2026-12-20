// The pages of custom collection items: where one is served, the redirect to its one address, and
// the items that have none.
import { FIXTURE_PLACES, fixturePages, type LayoutSnapshot } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import type { SiteData } from "../src/types.ts";
import { memoryData } from "./memory-data.ts";
import { addPage, fixtureFeeds, render, resolver } from "./harness.ts";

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
