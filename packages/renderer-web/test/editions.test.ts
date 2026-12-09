// Other editions on a site: a block whose query names one, the pages of its items, the feeds a
// path reads and the sitemap.
import { fixturePages, type BlockJson, type LayoutSnapshot } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { detailFeedNames, renderBlock, routeFeeds, sitemap } from "../src/index.ts";
import {
  addPage,
  fixtureContext,
  fixtureFeeds,
  fixtureSnapshot,
  NOW,
  ORIGIN,
  promoItem,
  render,
  resolver,
} from "./harness.ts";
import { memoryData } from "./memory-data.ts";
import { dataWithPast, GONE, PAST, PAST_EDITION, pastData } from "./past-edition.ts";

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

  it("is the edition shown when it names that one", () => {
    const c = ctx();
    expect(renderBlock(c, lineupOf(c.event.editionId!))).toBe(renderBlock(c, lineupOf()));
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

  it("reads the categories for a schedule, whose rows and calendar days carry their colours", () => {
    const schedule = (variant: string): BlockJson => ({
      id: `schedule-${variant}`,
      type: "schedule@1",
      variant,
      props: { query: { source: "sessions", sort: "start" } },
    });
    for (const variant of ["list", "agenda", "calendar"])
      expect(routeFeeds(page([schedule(variant)]), "/legal"), variant).toContain("categories");
  });

  it("reads nothing for a block that names an edition the snapshot does not list", () => {
    const feeds = routeFeeds(page([lineupOf(GONE)]), "/legal");
    expect(feeds.some((f) => f.endsWith(`@${GONE}`))).toBe(false);
  });

  it("reads an item's page in every edition, and so does the sitemap", () => {
    const snapshot = page([]);
    expect(routeFeeds(snapshot, "/legal/the-old-band")).toEqual(
      expect.arrayContaining([
        "participants",
        "sessions",
        `participants@${PAST}`,
        `sessions@${PAST}`,
        `places@${PAST}`,
      ]),
    );
    expect(detailFeedNames(snapshot)).toEqual(
      expect.arrayContaining(["participants", `participants@${PAST}`, `places@${PAST}`]),
    );
  });
});

describe("the page of an item", () => {
  const at = (path: string) => render(path, { change: withPast, data: dataWithPast() });

  it("is found in a listed edition when the edition shown does not hold it, and says which", () => {
    const res = at("/legal/the-old-band");
    expect(res.status).toBe(200);
    expect(res.kind).toBe("participant");
    expect(res.html).toContain("<h1");
    expect(res.html).toContain("The Old Band");
    // Its sessions under the edition's name, on the festival day they belong to, in London time.
    expect(res.html).toMatch(/<h2 class="small-heading">Fest 2025<\/h2>/);
    expect(res.html).toContain('datetime="2025-07-04"');
    expect(res.html).toContain("Lake stage");
    expect(at("/places/lake-stage").kind).toBe("place");
    expect(at("/legal/nobody").status).toBe(404);
  });

  it("is the one of the edition shown for an item of both, with the other edition's sessions after its own", () => {
    const res = at("/legal/les-etoiles");
    expect(res.status).toBe(200);
    const own = res.html.indexOf('<h2 class="small-heading">On the schedule</h2>');
    const past = res.html.indexOf('<h2 class="small-heading">Fest 2025</h2>');
    expect(own).toBeGreaterThan(-1);
    expect(past).toBeGreaterThan(own);
    expect(res.html.slice(past)).toContain("Lake stage");
  });

  it("lists an activity's sessions of another edition after its own, under that edition's name", () => {
    const res = at("/programme/sound-engineering-101");
    expect(res.kind).toBe("activity");
    const own = res.html.indexOf('<h2 class="small-heading">On the schedule</h2>');
    const past = res.html.indexOf('<h2 class="small-heading">Fest 2025</h2>');
    expect(own).toBeGreaterThan(-1);
    expect(past).toBeGreaterThan(own);
    // In London time, on the stage of that year.
    expect(res.html.slice(past)).toContain('datetime="2025-07-06"');
    expect(res.html.slice(past)).toContain("Lake stage");
  });

  it("draws the promos of the edition shown only when it is rendered in that edition", () => {
    const everywhere = promoItem(1, [
      { slot: "participant", weight: 1 },
      { slot: "place", weight: 1 },
    ]);
    const data = memoryData({
      feeds: { ...fixtureFeeds("en"), promos: [everywhere] },
      resolve: resolver(NOW),
      editions: { [PAST]: pastData("en") },
    });
    const page = (path: string) => render(path, { change: withPast, data });
    expect(page("/legal/les-etoiles").html).toContain(`data-odeon-promo="${everywhere.id}"`);
    for (const path of ["/legal/the-old-band", "/places/lake-stage"]) {
      const res = page(path);
      expect(res.status, path).toBe(200);
      expect(res.html, path).not.toContain("data-odeon-promo");
      expect(res.promos, path).toBeUndefined();
    }
  });

  it("is 404 without the edition's data", () => {
    expect(render("/legal/the-old-band", { change: withPast }).status).toBe(404);
  });
});

describe("the sitemap", () => {
  it("lists once each item with a page, those only a listed edition holds included", () => {
    const snapshot = fixtureSnapshot("en", withPast);
    const xml = sitemap({ snapshot, data: dataWithPast(), origin: ORIGIN });
    expect(xml).toContain(`${ORIGIN}/legal/the-old-band`);
    expect(xml).toContain(`${ORIGIN}/places/lake-stage`);
    expect(xml.split(`<loc>${ORIGIN}/legal/les-etoiles</loc>`).length - 1).toBe(1);
  });
});
