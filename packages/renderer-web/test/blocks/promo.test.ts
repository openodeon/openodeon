import type {
  LayoutSnapshot,
  ParticipantItem,
  PlaceItem,
  PromoItem,
  SessionItem,
} from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { dataFeeds, renderBlock, routeFeeds } from "../../src/index.ts";
import type { RenderContext } from "../../src/types.ts";
import type { MemoryFeeds } from "../memory-data.ts";
import {
  addPage,
  dataWithPromos,
  fixtureContext,
  fixtureFeeds,
  fixtureSnapshot,
  goldenBlock,
  NOW,
  promoDrawer,
  promoItem,
  render,
  withPromos,
} from "../harness.ts";

goldenBlock("promo");

const BLOCK = { slot: "block" } as const;
const promoBlock = (id = "p", promoIds?: string[]) => ({
  id,
  type: "promo@1",
  props: promoIds ? { promoIds } : {},
});
const HOME = "9a9e0000-0000-4000-8000-000000000001";

/** A context over `promos`, with the promos of `blocks` drawn, as a page draws them. */
function ctxWith(
  promos: PromoItem[],
  blocks: { id: string; type: string; variant?: string; props: Record<string, unknown> }[],
  options: { seed?: number; query?: string; feeds?: MemoryFeeds } = {},
): RenderContext {
  const ctx = fixtureContext("en", {
    ...(options.query ? { query: options.query } : {}),
    change: (s) => {
      s.site!.detailPages = { participants: HOME, places: addPage(s, "places") };
    },
  });
  ctx.data = dataWithPromos(promos, options.feeds ? { feeds: options.feeds } : {});
  return withPromos(ctx, blocks as never, promoDrawer(options.seed));
}

const ids = (html: string) => [...html.matchAll(/data-odeon-promo="([^"]+)"/g)].map((m) => m[1]);

describe("promo@1", () => {
  it("draws a promo placed in blocks, at the content width and the image's ratio", () => {
    const item = promoItem(1, [BLOCK]);
    const ctx = ctxWith([item], [promoBlock()]);
    const html = renderBlock(ctx, promoBlock());
    expect(html).toMatch(/^<div data-block-id="p" class="band promo-band"><div class="wrap">/);
    expect(html).toContain(
      `<div class="promo" data-odeon-promo="${item.id}" data-odeon-promo-slot="block">`,
    );
    // Responsive variants under the site's media path, the size reserved, the item's alt text.
    expect(html).toMatch(
      /src="\/_\/media\/[^"]+\/sig1\/w1280\.webp" srcset="[^"]+\/sig1\/w288\.webp 288w, [^"]+\/sig1\/w960\.webp 960w, [^"]+\/sig1\/w1280\.webp 1200w"/,
    );
    expect(html).toContain('sizes="(min-width: 76rem) 70rem, 92vw" width="1200" height="360"');
    expect(html).toContain('alt="Promo 1"');
    // The image is the whole promo: no words with it.
    expect(html).toMatch(/<img [^>]*><\/a><\/div><\/div><\/div>$/);
  });

  it("renders nothing, no wrapper, without a candidate", () => {
    // Placed elsewhere, outside its dates, or none at all.
    const elsewhere = promoItem(1, [{ slot: "lineup", weight: 1 }]);
    const ended = promoItem(2, [BLOCK], { endsAt: "2027-07-01T00:00:00Z" });
    for (const promos of [[elsewhere, ended], []]) {
      expect(renderBlock(ctxWith(promos, [promoBlock()]), promoBlock())).toBe("");
    }
    // Without the core's draw (the caller passes none), the same.
    const ctx = fixtureContext();
    ctx.data = dataWithPromos([promoItem(1, [BLOCK])]);
    expect(renderBlock(ctx, promoBlock())).toBe("");
  });

  it("with promoIds, rotates those only", () => {
    const promos = [1, 2, 3].map((n) => promoItem(n, [BLOCK]));
    const chosen = promoBlock("p", [promos[2]!.id]);
    for (const seed of [1, 2, 3, 4, 5]) {
      expect(ids(renderBlock(ctxWith(promos, [chosen], { seed }), chosen))).toEqual([
        promos[2]!.id,
      ]);
    }
  });

  it("two blocks of a page never show the same promo while another is left", () => {
    const promos = [1, 2].map((n) => promoItem(n, [BLOCK]));
    const blocks = [promoBlock("a"), promoBlock("b")];
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const ctx = ctxWith(promos, blocks, { seed });
      const shown = blocks.flatMap((b) => ids(renderBlock(ctx, b)));
      expect(new Set(shown).size).toBe(2);
    }
    // One candidate for two blocks: both show it.
    const one = ctxWith(promos.slice(0, 1), blocks);
    expect(blocks.flatMap((b) => ids(renderBlock(one, b)))).toEqual([promos[0]!.id, promos[0]!.id]);
  });

  describe("links", () => {
    it("a web address opens in a new tab as a sponsored link", () => {
      const html = renderBlock(ctxWith([promoItem(1, [BLOCK])], [promoBlock()]), promoBlock());
      expect(html).toContain(
        '<a href="https://brand-1.example/" rel="sponsored noopener" target="_blank"><img',
      );
    });

    it("an item or a form is an ordinary link to its page", () => {
      const entity = promoItem(1, [BLOCK], {
        link: { kind: "entity", entity: "participant", id: "9a470000-0000-4000-8000-000000000001" },
      });
      const html = renderBlock(ctxWith([entity], [promoBlock()]), promoBlock());
      expect(html).toContain('<a href="/practical-info/les-etoiles"><img');
      const form = promoItem(2, [BLOCK], {
        link: { kind: "form", formId: "f0a00000-0000-4000-8000-000000000001" },
      });
      expect(renderBlock(ctxWith([form], [promoBlock()]), promoBlock())).toContain(
        '<a href="/form/contact"><img',
      );
    });

    it("a promo without a link, or whose link leads to nothing public, is no link", () => {
      const { link: _, ...bare } = promoItem(1, [BLOCK]);
      const gone = promoItem(2, [BLOCK], {
        link: { kind: "form", formId: "f0a00000-0000-4000-8000-0000000000ff" },
      });
      for (const item of [bare as PromoItem, gone]) {
        const html = renderBlock(ctxWith([item], [promoBlock()]), promoBlock());
        expect(html).toContain("<img");
        expect(html).not.toContain("<a ");
      }
    });

    it("a linked image without alt text is named after where it leads", () => {
      const item = promoItem(1, [BLOCK]);
      const { alt: _, ...image } = item.image;
      const html = renderBlock(ctxWith([{ ...item, image }], [promoBlock()]), promoBlock());
      expect(html).toContain('alt="brand-1.example"');
    });
  });

  it("names nothing a filter list hides by: no ad, ads, banner or sponsor as a word", () => {
    const html = renderBlock(ctxWith([promoItem(1, [BLOCK])], [promoBlock()]), promoBlock());
    const names = [...html.matchAll(/\s([a-z-]+)="([^"]*)"/g)]
      .filter(([, attr]) => attr !== "rel" && attr !== "href" && attr !== "alt")
      .flatMap(([, attr, value]) => [attr!, ...value!.split(/\s+/)]);
    for (const name of names)
      expect(name).not.toMatch(/(^|[^a-z])(ads?|banner|sponsor)([^a-z]|$)/i);
  });
});

/** `n` participants as the feed serves them, `P01` to `Pnn`. */
const participants = (n: number): ParticipantItem[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `9a470000-0000-4000-8000-${String(500 + i).padStart(12, "0")}`,
    name: `P${String(i + 1).padStart(2, "0")}`,
    schemaVersion: 1,
  })) as ParticipantItem[];

const LINEUP = (n: number) => promoItem(n, [{ slot: "lineup", weight: 1 }]);
const lineup = (variant: string, props: Record<string, unknown> = {}) => ({
  id: "l",
  type: "lineup@1",
  variant,
  props: { query: { source: "participants", sort: "title" }, ...props },
});

/** The promos and list elements of a block in order: `P` for a promo, a number for a list's rows. */
function shape(html: string, list: string): (string | number)[] {
  const out: (string | number)[] = [];
  const re = new RegExp(`<div class="promo"[^>]*>|<${list}[^>]*>([\\s\\S]*?)</${list}>`, "g");
  for (const m of html.matchAll(re)) {
    if (m[0].startsWith("<div")) out.push("P");
    else out.push((m[1]!.match(/<li[\s>]/g) ?? []).length);
  }
  return out;
}

describe("lists", () => {
  it("lineup cards and directory: one promo per 12 rows, the first above the first row", () => {
    const feeds = { participants: participants(26) };
    for (const variant of ["grid", "directory"]) {
      const block = lineup(variant);
      const ctx = ctxWith([LINEUP(1), LINEUP(2)], [block], { feeds });
      const html = renderBlock(ctx, block);
      expect(shape(html, "ul"), variant).toEqual(["P", 13, "P", 13]);
      expect(html).toContain('data-odeon-promo-slot="lineup"');
    }
  });

  it("a grouped lineup puts promos before a group, never inside one", () => {
    const block = lineup("directory", { groupByTagKind: "genre" });
    const html = renderBlock(ctxWith([LINEUP(1)], [block]), block);
    const first = html.indexOf('<div class="lineup-set">');
    expect(html.indexOf('<div class="promo"')).toBeLessThan(first);
    expect(html.match(/<div class="promo"/g)).toHaveLength(1);
  });

  it("the wall of names takes one promo, above it", () => {
    const block = lineup("list");
    const ctx = ctxWith([LINEUP(1)], [block], { feeds: { participants: participants(30) } });
    const html = renderBlock(ctx, block);
    expect(html.match(/<div class="promo"/g)).toHaveLength(1);
    expect(html.indexOf('<div class="promo"')).toBeLessThan(
      html.indexOf('<ul class="lineup-names">'),
    );
  });

  it("a pick that leaves rows out keeps the promo above the list only, and none for nothing", () => {
    const tagged = participants(26).map((p, i) => ({
      ...p,
      tagIds: [
        i < 3 ? "7a900000-0000-4000-8000-000000000001" : "7a900000-0000-4000-8000-000000000002",
      ],
    }));
    const block = lineup("grid", { filterByTagKind: "genre" });
    const options = { feeds: { participants: tagged } };
    const hidden = (html: string) =>
      [...html.matchAll(/<div class="promo"[^>]*?( hidden="")?>/g)].map((m) => !!m[1]);
    const all = renderBlock(ctxWith([LINEUP(1)], [block], options), block);
    expect(hidden(all)).toEqual([false, false]);
    const picked = ctxWith([LINEUP(1)], [block], {
      ...options,
      query: "tag=7a900000-0000-4000-8000-000000000001",
    });
    expect(hidden(renderBlock(picked, block))).toEqual([false, true]);
  });

  it("the schedule's list gets them, grouped by day before a day; the timetable none", () => {
    const sessions = Array.from({ length: 25 }, (_, i) => ({
      id: `5e550000-0000-4000-8000-${String(700 + i).padStart(12, "0")}`,
      title: `S${i}`,
      startsAt: `2027-07-10T${String(10 + Math.floor(i / 4)).padStart(2, "0")}:${String((i % 4) * 15).padStart(2, "0")}:00Z`,
      schemaVersion: 1,
    })) as unknown as SessionItem[];
    const promos = [promoItem(1, [{ slot: "schedule", weight: 1 }])];
    const list = {
      id: "s",
      type: "schedule@1",
      variant: "list",
      props: { query: { source: "sessions", sort: "start" } },
    };
    const html = renderBlock(ctxWith(promos, [list], { feeds: { sessions } }), list);
    expect(shape(html, "ol")).toEqual(["P", 13, "P", 12]);
    expect(html).toContain('data-odeon-promo-slot="schedule"');

    const byDay = { ...list, props: { ...list.props, groupBy: "day" } };
    const grouped = renderBlock(ctxWith(promos, [byDay]), byDay);
    expect(grouped.indexOf('<div class="promo"')).toBeLessThan(
      grouped.indexOf('<div class="schedule-set">'),
    );

    const timetable = { ...list, variant: "timetable" };
    expect(renderBlock(ctxWith(promos, [timetable]), timetable)).not.toContain(
      '<div class="promo"',
    );
    // A timetable whose sessions have no day is drawn as the list, with its promos.
    const untimed = sessions.map(({ startsAt: _, ...s }) => s) as SessionItem[];
    const fallback = renderBlock(
      ctxWith(promos, [timetable], { feeds: { sessions: untimed } }),
      timetable,
    );
    expect(fallback).toContain('class="band schedule schedule-list"');
    expect(fallback).toContain('<div class="promo"');
  });

  it("a list that shows a few of its items holds no slot: a limited lineup, what is on now or next", () => {
    const feeds = { participants: participants(26) };
    const preview = lineup("grid", {
      query: { source: "participants", sort: "title", limit: 6 },
    });
    const whole = { ...lineup("grid"), id: "whole" };
    const ctx = ctxWith([LINEUP(1), LINEUP(2)], [preview, whole], { feeds });
    expect(renderBlock(ctx, preview)).not.toContain('<div class="promo"');
    expect(shape(renderBlock(ctx, whole), "ul")).toEqual(["P", 13, "P", 13]);

    const promos = [promoItem(1, [{ slot: "schedule", weight: 1 }])];
    for (const when of ["now", "next"]) {
      const block = {
        id: `s-${when}`,
        type: "schedule@1",
        variant: "list",
        props: {
          query: { source: "sessions", filter: { when }, sort: "start" },
        },
      };
      const at = ctxWith(promos, [block]);
      expect(at.promos?.slots.has(block.id) ?? false, when).toBe(false);
    }
    const places = {
      id: "pl",
      type: "places@1",
      variant: "list",
      props: { query: { source: "places", limit: 3 } },
    };
    expect(
      renderBlock(ctxWith([promoItem(1, [{ slot: "places", weight: 1 }])], [places]), places),
    ).not.toContain('<div class="promo"');
  });

  it("places: through the rows, the cards and the list under the map; before a kind", () => {
    const places = Array.from({ length: 24 }, (_, i) => ({
      id: `91ace000-0000-4000-8000-${String(900 + i).padStart(12, "0")}`,
      name: `Place ${i}`,
      kind: "stage",
      position: i,
      schemaVersion: 1,
    })) as unknown as PlaceItem[];
    const promos = [promoItem(1, [{ slot: "places", weight: 1 }])];
    for (const variant of ["list", "grid", "map"]) {
      const block = { id: "pl", type: "places@1", variant, props: {} };
      const html = renderBlock(ctxWith(promos, [block], { feeds: { places } }), block);
      expect(
        shape(html, "ul").filter((x) => x === "P" || (typeof x === "number" && x > 0)),
        variant,
      ).toEqual(["P", 12, "P", 12]);
    }
    const grouped = { id: "pl", type: "places@1", variant: "list", props: { groupByKind: true } };
    const html = renderBlock(ctxWith(promos, [grouped]), grouped);
    expect(html.indexOf('<div class="promo"')).toBeLessThan(
      html.indexOf('<div class="places-group"'),
    );
  });

  it("each slot draws for itself: a promo of the lineup shows nowhere else", () => {
    const block = lineup("grid");
    const places = { id: "pl", type: "places@1", variant: "list", props: {} };
    const ctx = ctxWith([LINEUP(1)], [block, places]);
    expect(renderBlock(ctx, places)).not.toContain('<div class="promo"');
  });
});

describe("pages", () => {
  const withPages = (s: LayoutSnapshot) => {
    s.site!.detailPages = { participants: HOME, places: addPage(s, "places") };
  };
  const ETOILES = "9a470000-0000-4000-8000-000000000001";

  it("a participant's page shows the promo of its slot after the detail, outside the quick view", () => {
    const all = promoItem(1, [{ slot: "participant", weight: 1 }]);
    const html = render("/practical-info/les-etoiles", {
      change: withPages,
      data: dataWithPromos([all]),
    }).html;
    const article = html.indexOf("</article>");
    expect(
      html.indexOf(`data-odeon-promo="${all.id}" data-odeon-promo-slot="participant"`),
    ).toBeGreaterThan(article);
    // Limited to another participant: not here.
    const other = promoItem(2, [
      { slot: "participant", weight: 1, targetIds: ["9a470000-0000-4000-8000-000000000003"] },
    ]);
    const none = render("/practical-info/les-etoiles", {
      change: withPages,
      data: dataWithPromos([other]),
    });
    expect(none.html).not.toContain('<div class="promo"');
    expect(none.promos).toEqual({ shown: false });
    const mine = promoItem(3, [{ slot: "participant", weight: 1, targetIds: [ETOILES] }]);
    expect(
      render("/practical-info/les-etoiles", { change: withPages, data: dataWithPromos([mine]) })
        .html,
    ).toContain(mine.id);
  });

  it("a place's page shows the promo of its slot", () => {
    const item = promoItem(1, [{ slot: "place", weight: 1 }]);
    const html = render("/places/main-stage", {
      change: withPages,
      data: dataWithPromos([item]),
    }).html;
    expect(html).toContain('data-odeon-promo-slot="place"');
  });

  it("dates apply when the page renders, and the page says when its promos next change", () => {
    const item = promoItem(1, [BLOCK], {
      startsAt: "2027-07-10T14:00:00Z",
      endsAt: "2027-07-10T18:00:00Z",
    });
    const at = (iso: string) => {
      const now = new Date(iso);
      return render("/", {
        now,
        data: dataWithPromos([item], { now }),
        change: (s) => {
          s.pages![0]!.blocks = [promoBlock() as never];
        },
      });
    };
    const before = at("2027-07-10T12:00:00Z");
    expect(before.html).not.toContain('<div class="promo"');
    expect(before.promos).toEqual({ shown: false, nextChange: "2027-07-10T14:00:00Z" });
    const during = at("2027-07-10T15:00:00Z");
    expect(during.html).toContain(`data-odeon-promo="${item.id}"`);
    expect(during.promos).toEqual({ shown: true, nextChange: "2027-07-10T18:00:00Z" });
    const after = at("2027-07-10T18:00:00Z");
    expect(after.html).not.toContain('<div class="promo"');
    expect(after.promos).toEqual({ shown: false });
  });

  it("a page without a slot draws nothing", () => {
    const result = render("/legal", { data: dataWithPromos([promoItem(1, [BLOCK])]) });
    expect(result.promos).toBeUndefined();
  });
});

describe("feeds", () => {
  it("asks for promos only where a promo can show", () => {
    const snapshot = fixtureSnapshot("en", (s) => {
      s.site!.detailPages = { participants: HOME, places: addPage(s, "places") };
    });
    expect(routeFeeds(snapshot, "/")).toContain("promos");
    expect(routeFeeds(snapshot, "/legal")).not.toContain("promos");
    expect(routeFeeds(snapshot, "/practical-info/les-etoiles")).toContain("promos");
    expect(routeFeeds(snapshot, "/places/main-stage")).toContain("promos");
    // An article's page holds no slot.
    const articles = fixtureSnapshot("en", (s) => {
      s.site!.detailPages = { articles: HOME };
    });
    expect(routeFeeds(articles, "/practical-info/lineup-announced")).not.toContain("promos");
  });

  it("reads the forms a promo opens", () => {
    const form = promoItem(1, [BLOCK], {
      link: { kind: "form", formId: "f0a00000-0000-4000-8000-000000000001" },
    });
    expect(dataFeeds(["media", "promos"], dataWithPromos([form]))).toEqual(["forms"]);
    expect(dataFeeds(["media", "promos"], dataWithPromos([promoItem(2, [BLOCK])]))).toEqual([]);
  });
});

it("the fixture data has its promo", () => {
  expect(fixtureFeeds("en").promos).toHaveLength(1);
  expect(NOW.toISOString()).toBe("2027-07-10T12:00:00.000Z");
});
