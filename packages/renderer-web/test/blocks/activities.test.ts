import { describe, expect, it } from "vitest";
import { renderBlock } from "../../src/index.ts";
import { filterNames, filtersOf, fixtureContext, goldenBlock } from "../harness.ts";

goldenBlock("activities");

const block = (variant: string | undefined, props: Record<string, unknown>) => ({
  id: "b",
  type: "activities@1",
  ...(variant ? { variant } : {}),
  props,
});
const ALL = { source: "activities", sort: "position" } as const;
const TALK = "ac770000-0000-4000-8000-000000000001";
const MAIN = "91ace000-0000-4000-8000-000000000003";
const ELECTRONIC = "7a900000-0000-4000-8000-000000000001";
/** The fixture page detail pages of activities live under, once the site names it. */
const withPages = (query?: string) =>
  fixtureContext("en", {
    ...(query ? { query } : {}),
    change: (s) => {
      s.site!.detailPages = { activities: s.pages![0]!.id };
    },
  });
const titles = (html: string) =>
  [...html.matchAll(/class="activities-title">(?:<a [^>]*>)?([^<]+)/g)].map((m) => m[1]);
const hidden = (html: string) =>
  [
    ...html.matchAll(
      /<li class="activities-item"[^>]* hidden=""[^>]*>.*?class="activities-title">(?:<a [^>]*>)?([^<]+)/g,
    ),
  ].map((m) => m[1]);

describe("activities@1", () => {
  it("lists the public activities in the query's order, with their type", () => {
    const html = renderBlock(fixtureContext(), block(undefined, { query: ALL }));
    expect(html).toMatch(/^<section data-block-id="b" class="band activities activities-grid">/);
    // Night shorts' entry is a draft: not in the feed.
    expect(titles(html)).toEqual([
      "Making of the festival",
      "Sound engineering 101",
      "Midnight Choir",
      "Summer opera",
    ]);
    expect(html).toContain('<p class="activities-type">Talk</p>');
    // Without a heading, the list is named by what the event calls its activities.
    expect(html).toContain('<ul class="activities-items" aria-label="Activities">');
  });

  it("shows who is in it, how long it lasts, its next session and how many times it is on", () => {
    const html = renderBlock(fixtureContext(), block(undefined, { query: ALL }));
    expect(html).toContain('<p class="activities-who">Léa Martin</p>');
    expect(html).toContain('<p class="activities-who">Aurore · 150 min</p>');
    // Its only session is over (it is Saturday afternoon): no next one.
    const making = html.slice(html.indexOf("Making of"), html.indexOf("Sound engineering"));
    expect(making).not.toContain("activities-next");
    expect(html).toContain(
      '<p class="activities-next">Next: Saturday, July 10, 11:30 PM · Main stage</p><p class="activities-times">2 times</p>',
    );
  });

  it("renders nothing, the heading included, when the query is empty", () => {
    const query = { source: "activities", filter: { activityTypeId: "nope" } };
    expect(renderBlock(fixtureContext(), block(undefined, { heading: "Films", query }))).toBe("");
  });

  it("links a title to the activity's page, opened in the quick view", () => {
    expect(renderBlock(fixtureContext(), block(undefined, { query: ALL }))).not.toContain("<a ");
    const html = renderBlock(withPages(), block("list", { query: ALL }));
    expect(html).toContain('class="band activities activities-list"');
    expect(html).toContain(
      '<a href="/practical-info/sound-engineering-101" data-card-link="" data-odeon-quick="">Sound engineering 101</a>',
    );
    expect(html).toContain("data-odeon-quick-dialog");
  });

  describe("visitor filters", () => {
    const SHOW = "ac770000-0000-4000-8000-000000000002";
    const FILTERS = {
      query: ALL,
      filterByTagKinds: [
        { id: "g", tagKind: "genre", label: "Style" },
        { id: "f", tagKind: "faq-category" },
      ],
      filterByType: true,
      filterByPlace: true,
      filterByDay: true,
      search: true,
    };
    const at = (query?: string, props: Record<string, unknown> = FILTERS) =>
      renderBlock(withPages(query), block(undefined, props));

    it("offers the types, one filter per tag kind held, the days and the places, as a bar", () => {
      const html = at();
      expect(html).toContain('data-odeon-filtered=""');
      expect(html).toContain('data-odeon-filter-search="" hidden=""');
      // No activity holds a FAQ category: no filter for it.
      expect(Object.keys(filtersOf(html))).toEqual(["type", "tag.genre", "day", "place"]);
      // A tag filter is named by its label; the others in the visitor's language.
      expect(filterNames(html)).toEqual(["Type", "Style", "Day", "Place"]);
      const { type, place } = filtersOf(html);
      expect(type!.map((o) => [o.label, o.href, o.count])).toEqual([
        ["Talk", `/?type=${TALK}`, 2],
        ["Show", `/?type=${SHOW}`, 2],
      ]);
      expect(place!.map((o) => [o.label, o.count])).toEqual([
        ["Main stage", 1],
        ["Talks tent", 2],
      ]);
      expect(filtersOf(html)["tag.genre"]![0]).toMatchObject({
        label: "Electronic",
        href: `/?tag.genre=${ELECTRONIC}`,
      });
      expect(html).toContain(`data-odeon-types="${TALK}"`);
      expect(html).toContain(`data-odeon-places="${MAIN}" data-odeon-name="Midnight Choir"`);
      expect(html).toContain('data-odeon-days="2027-07-10 2027-07-11"');
      expect(html).toContain(
        'data-other="Show # results" data-one="Show # result">Show 4 results<',
      );
    });

    it("names a tag filter without a label by its kind read as words", () => {
      const html = at(undefined, { ...FILTERS, filterByTagKinds: [{ id: "g", tagKind: "genre" }] });
      expect(filterNames(html)).toEqual(["Type", "Genre", "Day", "Place"]);
    });

    it("hides what the picks leave out, or within a filter and and across", () => {
      expect(hidden(at(`type=${TALK}`))).toEqual(["Midnight Choir", "Summer opera"]);
      expect(hidden(at(`place=${MAIN}`))).toEqual([
        "Making of the festival",
        "Sound engineering 101",
        "Summer opera",
      ]);
      expect(hidden(at("day=2027-07-10"))).toEqual(["Making of the festival", "Summer opera"]);
      expect(hidden(at("day=2027-07-09,2027-07-10"))).toEqual(["Summer opera"]);
      expect(hidden(at(`tag.genre=${ELECTRONIC}`))).toEqual([
        "Making of the festival",
        "Sound engineering 101",
        "Summer opera",
      ]);
      expect(hidden(at(`type=${TALK},${SHOW}`))).toEqual([]);
      // A value the block does not offer picks nothing.
      expect(hidden(at("type=nope"))).toEqual([]);
    });

    it("counts each option with the other filters' picks, dimming one that keeps nothing", () => {
      const html = at(`type=${TALK}`);
      const filters = filtersOf(html);
      // The type's own counts leave its pick out.
      expect(filters.type!.map((o) => o.count)).toEqual([2, 2]);
      // No talk holds a genre: neither genre can be picked, nor reached through a link.
      expect(filters["tag.genre"]!.map((o) => [o.count, o.disabled, o.href])).toEqual([
        [0, true, undefined],
        [0, true, undefined],
      ]);
      expect(filters.place!.map((o) => o.count)).toEqual([0, 2]);
      expect(html).toContain('<p><span data-odeon-filter-results=""');
      expect(html).toContain(">2 results</span>");
    });

    it("replaces the list by the empty state when nothing is kept, with Clear all", () => {
      const both = at(`type=${TALK}&tag.genre=${ELECTRONIC}&page=2`);
      expect(hidden(both)).toHaveLength(4);
      expect(both).toMatch(
        /<div class="filter-empty" role="status" data-odeon-filter-empty=""><p>Nothing matches these filters.<\/p><a class="cta cta-secondary" href="\/" data-odeon-filter-clear-all="">Clear all<\/a><\/div>/,
      );
      // The empty state takes the status line's place.
      expect(both).toContain(
        '<div class="filter-status" role="status" data-odeon-filter-status=""><p hidden="">',
      );
      // A picked option that keeps nothing can still be taken out.
      expect(filtersOf(both)["tag.genre"]![0]).toMatchObject({
        checked: true,
        disabled: false,
        href: `/?type=${TALK}`,
      });
    });

    it("draws a filter alone of at most six options as chips", () => {
      const html = at(undefined, { query: ALL, filterByType: true });
      expect(html).toContain('<div class="chips filter-chips" role="group" aria-label="Type"');
      expect(html).not.toContain("<details");
    });

    it("offers nothing with filters off", () => {
      const html = renderBlock(withPages(), block(undefined, { query: ALL }));
      expect(html).not.toContain("data-odeon-filter");
      expect(html).not.toContain("data-odeon-item");
    });
  });
});
