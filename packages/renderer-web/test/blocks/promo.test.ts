import type { PromoItem } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { renderBlock } from "../../src/index.ts";
import type { RenderContext } from "../../src/types.ts";
import type { MemoryFeeds } from "../memory-data.ts";
import {
  addPage,
  dataWithPromos,
  fixtureContext,
  promoDrawer,
  promoItem,
  render,
  withPromos,
} from "../harness.ts";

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
});
