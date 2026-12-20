// Other editions on a site: a block whose query names one, and the feeds a path reads.
import { fixturePages, type BlockJson, type LayoutSnapshot } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { renderBlock, routeFeeds } from "../src/index.ts";
import { addPage, fixtureContext, fixtureSnapshot } from "./harness.ts";
import { dataWithPast, GONE, PAST, PAST_EDITION } from "./past-edition.ts";

const LEGAL = fixturePages.find((p) => p.slug.en === "legal")!.id;

/**
 * The fixture site with detail pages, participants' under the legal page, places' under `/places`
 * and activities' under `/programme`, listing a 2025 edition held in London.
 */
const withPast = (s: LayoutSnapshot) => {
  s.site!.detailPages = {
    participants: LEGAL,
    places: addPage(s, "places"),
    activities: addPage(s, "programme"),
  };
  s.event.editions = { [PAST]: PAST_EDITION };
};

const lineupOf = (edition?: string): BlockJson => ({
  id: "past-lineup",
  type: "lineup@1",
  props: {
    heading: "Who played",
    query: { source: "participants", sort: "position", ...(edition ? { edition } : {}) },
  },
});

describe("a block whose query names another edition", () => {
  const ctx = () => ({ ...fixtureContext("en", { change: withPast }), data: dataWithPast() });

  it("shows that edition's items, linked to their pages", () => {
    const html = renderBlock(ctx(), lineupOf(PAST));
    expect(html).toContain("The Old Band");
    expect(html).toContain('href="/legal/the-old-band"');
    expect(html).toContain("Les Étoiles");
    // Nobody of this year's lineup who was not there.
    expect(html).not.toContain("Camille Roy");
    expect(renderBlock(ctx(), lineupOf())).not.toContain("The Old Band");
  });

  it("renders nothing for an edition the snapshot does not list, or the caller does not hold", () => {
    expect(renderBlock(ctx(), lineupOf(GONE))).toBe("");
    const without = { ...fixtureContext("en", { change: withPast }) };
    expect(renderBlock(without, lineupOf(PAST))).toBe("");
  });
});

describe("the feeds a path reads", () => {
  const page = (blocks: BlockJson[]) =>
    fixtureSnapshot("en", (s) => {
      withPast(s);
      s.pages!.find((p) => p.id === LEGAL)!.blocks = blocks as never;
    });

  it("names another edition's feeds `<feed>@<id>`, and the feeds every edition shares once", () => {
    const feeds = routeFeeds(page([lineupOf(PAST)]), "/legal");
    expect(feeds).toContain(`participants@${PAST}`);
    expect(feeds).toContain("media");
    expect(feeds.filter((f) => f.startsWith("tags") || f.startsWith("media@"))).toEqual(["tags"]);
    // Links resolve against the items of every listed edition.
    expect(feeds).toEqual(expect.arrayContaining(["places", `places@${PAST}`]));
  });
});
