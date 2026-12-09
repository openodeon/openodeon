import { FIXTURE_PLACES } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { dataFeeds, renderBlock } from "../../src/index.ts";
import { memoryData } from "../memory-data.ts";
import { fixtureContext, fixtureFeeds, goldenBlock, resolver } from "../harness.ts";

goldenBlock("collection");

const block = (variant: string | undefined, props: Record<string, unknown>) => ({
  id: "b",
  type: "collection@1",
  ...(variant ? { variant } : {}),
  props,
});
const TRUCKS = {
  source: "custom",
  collection: "food-trucks",
  sort: "position",
} as const;
const MEDIA = "3ed1a000-0000-4000-8000-000000000001";

/** A collection of exhibitors with every role, and two items: one with every value, one bare. */
function exhibitors(locale = "en", feeds = fixtureFeeds(locale), employees = 12500) {
  const ctx = fixtureContext(locale);
  const jsonSchema = {
    type: "object",
    properties: {
      name: { type: "string", title: "Name", "x-odeon-role": "title" },
      tagline: { type: "string", title: "Tagline", "x-odeon-role": "subtitle" },
      about: { type: "string", title: "About", "x-odeon-role": "text" },
      logo: { type: "string", "x-odeon-ref": "media", "x-odeon-role": "image" },
      website: { type: "string", format: "uri", "x-odeon-role": "link" },
      stand: { type: "string", title: "Stand", "x-odeon-ref": "place" },
      contact: {
        type: "string",
        title: "Contact",
        "x-odeon-ref": "participant",
      },
      employees: { type: "integer", title: "Employees" },
      founded: { type: "string", format: "date", title: "Founded" },
      demo: { type: "string", format: "date-time", title: "Demo" },
      hiring: { type: "boolean", title: "Hiring" },
    },
    "x-odeon-order": [
      "name",
      "tagline",
      "about",
      "logo",
      "website",
      "stand",
      "contact",
      "employees",
      "founded",
      "demo",
      "hiring",
    ],
  };
  ctx.data = memoryData({
    feeds: {
      ...feeds,
      collections: [
        {
          id: "c1",
          key: "exhibitors",
          name: "Exhibitors",
          jsonSchema,
          schemaVersion: 1,
        },
      ],
      "collection:exhibitors": [
        {
          id: "i1",
          data: {
            name: "Lantern Systems",
            tagline: "Deploy previews for every branch",
            about: "First paragraph,\nsame paragraph.\n\nSecond paragraph.",
            logo: MEDIA,
            website: "https://www.lantern.example/about",
            stand: FIXTURE_PLACES.main,
            contact: "00000000-0000-4000-8000-00000000dead",
            employees,
            founded: "2019-03-04",
            demo: "2027-07-10T14:30:00Z",
            hiring: true,
          },
        },
        { id: "i2", data: { name: "Fjordbase" } },
      ],
    },
    resolve: resolver(),
  });
  return ctx;
}
const EXHIBITORS = { source: "custom", collection: "exhibitors" } as const;

describe("collection@1", () => {
  it("shows the items of the query as cards, named and written by the schema's roles", () => {
    const html = renderBlock(
      fixtureContext(),
      block(undefined, { heading: "Food", query: TRUCKS }),
    );
    expect(html).toMatch(
      /^<section data-block-id="b" class="band collection collection-grid collection-bare">/,
    );
    expect(html).toContain('<h2 class="block-heading">Food</h2>');
    expect(html).toContain('<h3 class="collection-title">La Crêpe Mobile</h3>');
    expect(html).toContain('<div class="collection-text"><p>Sweet and savoury crêpes.</p></div>');
    // The draft item is not in the feed.
    expect(html).not.toContain("Burger Bus");
    // The pitch is a draft place, so its name is not in the page: the reference is left out, and
    // three other values are shown, in the schema's order (by name, without `x-odeon-order`).
    expect(
      [...html.matchAll(/<dt>([^<]+)<\/dt><dd>([^<]+)<\/dd>/g)].map((m) => [m[1], m[2]]),
    ).toEqual([
      ["Cuisines", "crepes"],
      ["Price from", "4.5"],
      ["Vegetarian", "Yes"],
    ]);
    expect(html).not.toContain("Pitch");
    // No item has a picture: no placeholder either.
    expect(html).not.toMatch(/collection-(image|ph)/);
  });

  it("renders nothing, the heading included, for an empty query or an unknown collection", () => {
    const empty = { ...TRUCKS, filter: { data: { vegetarian: false } } };
    expect(renderBlock(fixtureContext(), block(undefined, { heading: "Food", query: empty }))).toBe(
      "",
    );
    const unknown = { ...TRUCKS, collection: "exhibitors" };
    expect(renderBlock(fixtureContext(), block(undefined, { heading: "X", query: unknown }))).toBe(
      "",
    );
    // Items whose collection's definition is not in the `collections` feed are not shown.
    const ctx = fixtureContext();
    ctx.data = memoryData({
      feeds: { ...fixtureFeeds("en"), collections: [] },
    });
    expect(renderBlock(ctx, block(undefined, { query: TRUCKS }))).toBe("");
  });

  it("draws the picture, subtitle, paragraphs and the link out of every role", () => {
    const html = renderBlock(exhibitors(), block(undefined, { query: EXHIBITORS }));
    expect(html).toContain('<img class="collection-image" src="/_/media/');
    expect(html).toContain('<p class="collection-subtitle">Deploy previews for every branch</p>');
    expect(html).toContain(
      '<div class="collection-text"><p>First paragraph,<br/>same paragraph.</p><p>Second paragraph.</p></div>',
    );
    expect(html).toContain(
      '<p class="collection-link"><a href="https://www.lantern.example/about" rel="noopener">lantern.example<span class="visually-hidden">: Lantern Systems</span></a></p>',
    );
    // The item without a picture gets a placeholder, so the cards line up.
    expect(html).toContain('<span class="collection-ph" aria-hidden="true">F</span>');
    expect(html).not.toContain("collection-bare");
  });

  it("names a reference from the page's feeds, leaves out one it cannot name, and stops at three", () => {
    const html = renderBlock(exhibitors(), block(undefined, { query: EXHIBITORS }));
    const fields = [...html.matchAll(/<dt>([^<]+)<\/dt><dd>(.*?)<\/dd>/g)].map((m) => [m[1], m[2]]);
    // The contact names nobody the lineup holds: left out. Founded, Demo and Hiring are for the
    // item's own page.
    expect(fields).toEqual([
      ["Stand", "Main stage"],
      ["Employees", "12,500"],
      ["Founded", "March 4, 2019"],
    ]);
  });

  it("groups a number's digits from five of them, so a year reads as one", () => {
    const html = renderBlock(
      exhibitors("en", fixtureFeeds("en"), 2026),
      block(undefined, { query: EXHIBITORS }),
    );
    expect(html).toContain("<dt>Employees</dt><dd>2026</dd>");
  });

  it("formats values for the page's locale and the edition's time zone", () => {
    const fields = (html: string) =>
      [...html.matchAll(/<dd>(.*?)<\/dd>/g)].map((m) => m[1]!.replace(/<[^>]+>/g, ""));
    const de = renderBlock(exhibitors("de"), block(undefined, { query: EXHIBITORS }));
    expect(fields(de)).toEqual(["Main stage", "12.500", "4. März 2019"]);
    const trucks = renderBlock(fixtureContext("de"), block(undefined, { query: TRUCKS }));
    expect(fields(trucks)).toEqual(["crepes", "4,5", "Ja"]);
    // A date and time, in the edition's zone (Paris, summer time).
    const ctx = exhibitors();
    const schema = ctx.data.list!("collections")[0]!.jsonSchema as {
      "x-odeon-order": string[];
    };
    schema["x-odeon-order"] = ["name", "demo", "hiring", "website"];
    const html = renderBlock(ctx, block(undefined, { query: EXHIBITORS }));
    expect(html).toContain(
      '<dt>Demo</dt><dd><time datetime="2027-07-10T14:30:00Z">Jul 10, 2027, 4:30 PM</time></dd>',
    );
  });

  it("the list variant puts a square picture beside the texts", () => {
    const html = renderBlock(exhibitors(), block("list", { query: EXHIBITORS }));
    expect(html).toMatch(/^<section data-block-id="b" class="band collection collection-list"/);
    expect(html).toMatch(/<img class="collection-image" [^>]*width="192" height="192"/);
  });
});

describe("dataFeeds of a collection", () => {
  it("adds the feeds the listed collection's references point at, but media", () => {
    const data = fixtureContext().data;
    expect(dataFeeds(["collection:food-trucks", "collections", "media"], data)).toEqual(["places"]);
    // A collection the path does not list adds nothing.
    expect(dataFeeds(["collections", "media"], data)).toEqual([]);
  });
});
