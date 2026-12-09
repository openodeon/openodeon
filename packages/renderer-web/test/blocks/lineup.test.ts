import { describe, expect, it } from "vitest";
import { renderBlock } from "../../src/index.ts";
import {
  filterNames,
  filtersOf,
  fixtureContext,
  fixtureFeeds,
  goldenBlock,
  resolver,
} from "../harness.ts";
import { memoryData } from "../memory-data.ts";

goldenBlock("lineup");

const block = (variant: string | undefined, props: Record<string, unknown>) => ({
  id: "b",
  type: "lineup@1",
  ...(variant ? { variant } : {}),
  props,
});
const RANKED = { source: "participants", sort: "rank" } as const;
/** The fixture page detail pages of participants live under, once the site names it. */
const withPages = () =>
  fixtureContext("en", {
    change: (s) => {
      s.site!.detailPages = { participants: s.pages![0]!.id };
    },
  });

describe("lineup@1", () => {
  it("keeps the order of the query and marks the headliner", () => {
    const html = renderBlock(fixtureContext(), block(undefined, { query: RANKED }));
    expect(html).toMatch(/^<section data-block-id="b" class="band lineup lineup-grid">/);
    expect([...html.matchAll(/class="lineup-name">([^<]+)/g)].map((m) => m[1])).toEqual([
      "Les Étoiles",
      "Aurore",
      "Léa Martin",
    ]);
    expect(html.match(/lineup-headliner/g)).toHaveLength(1);
    expect(html).toContain('<li class="lineup-card lineup-headliner" data-card="">');
  });

  it("uses the default query without one", () => {
    const html = renderBlock(fixtureContext(), block(undefined, {}));
    expect(html.indexOf("Les Étoiles")).toBeLessThan(html.indexOf("Aurore"));
  });

  it("renders nothing, the heading included, when the query is empty", () => {
    const query = { source: "participants", filter: { rank: 9 } };
    expect(renderBlock(fixtureContext(), block(undefined, { heading: "Lineup", query }))).toBe("");
    const other = { source: "places" };
    expect(renderBlock(fixtureContext(), block(undefined, { query: other }))).toBe("");
  });

  it("links a name only when participants have detail pages", () => {
    expect(renderBlock(fixtureContext(), block(undefined, { query: RANKED }))).not.toContain("<a ");
    const html = renderBlock(withPages(), block(undefined, { query: RANKED }));
    expect(html).toContain(
      '<a href="/practical-info/les-etoiles" data-card-link="" data-odeon-quick="">Les Étoiles</a>',
    );
    // No slug, no page.
    expect(html).toContain('<span class="lineup-name">Aurore</span>');
    const list = renderBlock(withPages(), block("list", { query: RANKED }));
    expect(list).toContain(
      '<a href="/practical-info/les-etoiles" data-odeon-quick="">Les Étoiles</a>',
    );
  });

  it("groups by the tags of a kind, the rest under Other", () => {
    const html = renderBlock(
      fixtureContext(),
      block("directory", { query: RANKED, groupByTagKind: "genre" }),
    );
    expect([...html.matchAll(/<h3 class="lineup-group">([^<]+)/g)].map((m) => m[1])).toEqual([
      "Electronic",
      "French pop",
      "Other",
    ]);
    // Aurore holds both genres: she is under the first one only.
    expect(html.match(/Aurore/g)).toHaveLength(1);
    expect(html.indexOf("Aurore")).toBeLessThan(html.indexOf("French pop"));
    const none = renderBlock(
      fixtureContext(),
      block("directory", { query: RANKED, groupByTagKind: "nothing" }),
    );
    expect(none).not.toContain("lineup-group");
    expect(none.match(/class="lineup-index"/g)).toHaveLength(1);
  });

  it("shows the festival days each participant plays", () => {
    const html = renderBlock(fixtureContext(), block("list", { query: RANKED, showDays: true }));
    // Les Étoiles play on Friday and Sunday.
    expect(html).toContain(
      'Les Étoiles <span class="lineup-days"><time datetime="2027-07-09">Fri</time> · <time datetime="2027-07-11">Sun</time></span>',
    );
    // Aurore starts at 00:30 on Saturday, before the day starts at 06:00: Friday's night.
    expect(html).toContain(
      'Aurore <span class="lineup-days"><time datetime="2027-07-09">Fri</time> · <time datetime="2027-07-11">Sun</time></span>',
    );
    // Léa Martin is in no session's participants: she is on Friday through the activity she
    // takes part in.
    expect(html).toContain(
      'Léa Martin <span class="lineup-days"><time datetime="2027-07-09">Fri</time></span>',
    );
    expect(renderBlock(fixtureContext(), block("list", { query: RANKED }))).not.toContain("<time");
  });

  it("sizes the wall by rank, and evenly without ranks", () => {
    const html = renderBlock(fixtureContext(), block("list", { query: RANKED }));
    expect(html).toContain('<li class="lineup-rank-1">Les Étoiles</li>');
    expect(html).toContain('<li class="lineup-rank-2">Aurore</li>');
    expect(html).toContain('<li class="lineup-rank-3">Léa Martin</li>');
  });

  describe("visitor filters", () => {
    const ELECTRONIC = "7a900000-0000-4000-8000-000000000001";
    const POP = "7a900000-0000-4000-8000-000000000002";
    const FILTERS = { query: RANKED, filterByTagKind: "genre", filterByDay: true, search: true };
    const at = (query?: string, props: Record<string, unknown> = FILTERS) =>
      renderBlock(fixtureContext("en", { query }), block("directory", props));
    const hiddenNames = (html: string) =>
      [...html.matchAll(/<li [^>]*data-odeon-name="([^"]+)"[^>]*>/g)]
        .filter((m) => m[0].includes(" hidden"))
        .map((m) => m[1]);

    it("renders nothing of them without the props", () => {
      const html = at(undefined, { query: RANKED });
      expect(html).not.toContain("data-odeon-filter");
      expect(html).not.toContain("data-odeon-item");
      expect(html).not.toContain('class="filters"');
    });

    it("offers the tags then the days in a bar, with counts, and a search box for the runtime", () => {
      const html = at();
      expect(html).toContain('data-odeon-filtered=""');
      // Two filters: one bar, the tag filter named after its kind.
      expect(html).toContain('<div class="filter-bar">');
      expect(filterNames(html)).toEqual(["Genre", "Day"]);
      const { tag, day } = filtersOf(html);
      expect(tag).toEqual([
        {
          value: ELECTRONIC,
          label: "Electronic",
          href: `/?tag=${ELECTRONIC}`,
          checked: false,
          disabled: false,
          count: 1,
        },
        {
          value: POP,
          label: "French pop",
          href: `/?tag=${POP}`,
          checked: false,
          disabled: false,
          count: 2,
        },
      ]);
      expect(day!.map((o) => [o.value, o.count])).toEqual([
        ["2027-07-09", 3],
        ["2027-07-11", 2],
      ]);
      // No "All": no pick is every participant.
      expect(html).not.toContain('data-odeon-filter-value=""');
      // Searching needs the runtime, which shows the box.
      expect(html).toContain(
        '<div class="filter-search" role="search" data-odeon-filter-search="" hidden="">',
      );
      expect(hiddenNames(html)).toEqual([]);
      // Nothing narrows the list: the status line is there, empty for the eye.
      expect(html).toContain(
        '<div class="filter-status" role="status" data-odeon-filter-status=""><p hidden="">',
      );
      expect(html).toContain('data-odeon-filter-empty="" hidden=""');
    });

    it("names the tag filter by `filterLabel`, and draws a filter alone as chips", () => {
      const html = at(undefined, {
        query: RANKED,
        filterByTagKind: "genre",
        filterLabel: "Style",
      });
      expect(html).not.toContain("filter-bar");
      expect(html).toContain(
        `<div class="chips filter-chips" role="group" aria-label="Style" data-odeon-filter="tag"><a href="/?tag=${ELECTRONIC}" role="checkbox" aria-checked="false" data-odeon-filter-value="${ELECTRONIC}">Electronic</a>`,
      );
      // No counts on chips.
      expect(html).not.toContain("data-odeon-filter-count");
    });

    it("hides what the picks leave out, several values of a filter keeping either", () => {
      const html = at(`tag=${ELECTRONIC}`);
      expect(hiddenNames(html)).toEqual(["Les Étoiles", "Léa Martin"]);
      const { tag, day } = filtersOf(html);
      expect(tag![0]).toMatchObject({ checked: true, href: "/" });
      // Adding a value keeps the options' order in the address.
      expect(tag![1]!.href).toBe(`/?tag=${ELECTRONIC},${POP}`);
      // A day's link keeps the tag; its count is what it keeps with the tag picked.
      expect(day!.map((o) => [o.href, o.count])).toEqual([
        [`/?tag=${ELECTRONIC}&day=2027-07-09`, 1],
        [`/?tag=${ELECTRONIC}&day=2027-07-11`, 1],
      ]);
      // The control says what is picked; the status line how many are kept.
      expect(html).toContain('aria-label="Genre, Electronic"');
      expect(html).toContain('<span data-odeon-filter-label="">Electronic</span>');
      expect(html).toContain('data-one="# result">1 result</span>');
      expect(html).toContain('<a href="/" data-odeon-filter-clear-all="">Clear all</a>');
      expect(html).toContain(
        '<a class="filter-clear" href="/" data-odeon-filter-clear="">Clear</a>',
      );

      const both = at(`tag=${POP},${ELECTRONIC}`);
      expect(hiddenNames(both)).toEqual(["Léa Martin"]);
      expect(both).toContain('aria-label="Genre, 2 selected"');
      expect(both).toContain('<span class="filter-badge" data-odeon-filter-badge="">2</span>');
      expect(filtersOf(both).tag!.map((o) => o.href)).toEqual([
        `/?tag=${POP}`,
        `/?tag=${ELECTRONIC}`,
      ]);
      // Sunday: Léa Martin only plays on Friday.
      expect(hiddenNames(at("day=2027-07-11"))).toEqual(["Léa Martin"]);
    });

    it("ignores a pick it does not offer", () => {
      const html = at("tag=7a900000-0000-4000-8000-000000000003&day=2027-01-01");
      expect(hiddenNames(html)).toEqual([]);
      expect(html).not.toContain('aria-checked="true"');
    });

    it("hides a group left empty, and ignores a day nobody plays on", () => {
      const grouped = at(`tag=${ELECTRONIC}`, { ...FILTERS, groupByTagKind: "genre" });
      expect(
        grouped.match(/<div class="lineup-set" data-odeon-filter-group="" hidden="">/g),
      ).toHaveLength(2);
      // Nobody plays on Saturday, so the day is not offered and picking it changes nothing.
      expect(at("day=2027-07-10")).toContain('data-odeon-filter-empty="" hidden=""');
    });

    it("offers months instead of days past 14 days, `?day=` then naming a month", () => {
      // Les Étoiles on a Friday of every week from January to April, besides the festival.
      const feeds = fixtureFeeds("en");
      const fridays = Array.from({ length: 16 }, (_, i) => ({
        id: `5e550000-0000-4000-8000-${String(900 + i).padStart(12, "0")}`,
        title: "Les Étoiles",
        startsAt: new Date(Date.UTC(2027, 0, 8 + 7 * i, 19)).toISOString().replace(".000", ""),
        participants: [
          { participantId: "9a470000-0000-4000-8000-000000000001", billing: "headliner" },
        ],
        position: 0,
        status: "published",
        schemaVersion: 1,
      }));
      const ctx = (query?: string) => ({
        ...fixtureContext("en", { query }),
        data: memoryData({
          feeds: { ...feeds, sessions: [...feeds.sessions!, ...fridays] as typeof feeds.sessions },
          resolve: resolver(),
        }),
      });
      const html = renderBlock(ctx(), block("directory", FILTERS));
      expect(filtersOf(html).day!.map((o) => [o.href, o.label])).toEqual([
        ["/?day=2027-01", "January"],
        ["/?day=2027-02", "February"],
        ["/?day=2027-03", "March"],
        ["/?day=2027-04", "April"],
        ["/?day=2027-07", "July"],
      ]);
      expect(html).toContain('data-odeon-days="2027-01 2027-02 2027-03 2027-04 2027-07"');
      expect(hiddenNames(renderBlock(ctx("day=2027-02"), block("directory", FILTERS)))).toEqual([
        "Aurore",
        "Léa Martin",
      ]);
    });

    it("offers no filter for a single choice", () => {
      const html = at(undefined, { query: RANKED, filterByTagKind: "partner-tier" });
      expect(html).not.toContain("data-odeon-filter=");
      expect(html).not.toContain("data-odeon-filtered");
    });
  });

  it("renders the quick view's dialog only when a name leads to a page", () => {
    expect(renderBlock(fixtureContext(), block(undefined, { query: RANKED }))).not.toContain(
      "<dialog",
    );
    const html = renderBlock(withPages(), block(undefined, { query: RANKED }));
    expect(html).toContain(
      '<dialog class="quick" aria-label="Preview" data-odeon-quick-dialog="">',
    );
    expect(html).toContain(
      '<a class="quick-open" href="" data-odeon-quick-open="">Open the full page</a>',
    );
    expect(html).toContain('<div class="quick-body" data-odeon-quick-body=""></div>');
  });
});
