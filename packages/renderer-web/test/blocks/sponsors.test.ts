import type { PartnerItem } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { renderBlock } from "../../src/index.ts";
import { memoryData } from "../memory-data.ts";
import { fixtureContext, fixtureFeeds, goldenBlock, resolver } from "../harness.ts";

goldenBlock("sponsors");

const block = (variant: string | undefined, props: Record<string, unknown>) => ({
  id: "b",
  type: "sponsors@1",
  ...(variant ? { variant } : {}),
  props,
});
const ALL = { source: "partners", sort: "position" } as const;
const MEDIA = "3ed1a000-0000-4000-8000-00000000000";
const GOLD = "7a900000-0000-4000-8000-000000000098";

/**
 * The fixtures plus partners: one of a second tier with a logo that has no text alternative of
 * its own, and one with nothing but a name.
 */
function morePartners() {
  const feeds = fixtureFeeds("en");
  const partner = (n: number, name: string, more: Partial<PartnerItem>): PartnerItem => ({
    id: `ba470000-0000-4000-8000-${String(100 + n).padStart(12, "0")}`,
    name,
    position: 10 + n,
    schemaVersion: 1,
    ...more,
  });
  const ctx = fixtureContext("en");
  ctx.data = memoryData({
    feeds: {
      ...feeds,
      tags: [
        ...feeds.tags!,
        { id: GOLD, kind: "partner-tier", name: "Gold", position: 2, schemaVersion: 1 },
      ],
      media: [
        ...feeds.media!,
        {
          ...feeds.media![2]!,
          id: `${MEDIA}9`,
          alt: undefined,
          url: feeds.media![2]!.url!.replace(`${MEDIA}3`, `${MEDIA}9`),
        } as never,
      ],
      partners: [
        ...feeds.partners!,
        partner(1, "Radio Lac", {
          tagIds: [GOLD],
          logoId: `${MEDIA}9`,
          links: [
            { kind: "social", url: "https://social.example/radio-lac" },
            { kind: "website", url: "https://radio-lac.example" },
          ],
        }),
        partner(2, "Ville de Lyon", {}),
      ],
    },
    resolve: resolver(),
  });
  return ctx;
}

describe("sponsors@1", () => {
  it("shows logos linked to the partner's website, in one group without tiers", () => {
    const html = renderBlock(fixtureContext(), block(undefined, { query: ALL }));
    expect(html).toMatch(/^<section data-block-id="b" class="band sponsors sponsors-tiers">/);
    expect(html).toContain(
      '<a href="https://brasserie.example" rel="noopener"><img src="/_/media/',
    );
    expect(html).toContain('width="240" height="80" alt="Brasserie du Coin logo"');
    expect(html).not.toContain("<h3");
    expect(html).not.toContain("sponsors-tier-first");
    // The default query is the same one.
    expect(renderBlock(fixtureContext(), block(undefined, {}))).toBe(html);
  });

  it("renders nothing, the heading included, when the query is empty", () => {
    const query = { source: "partners", filter: { tagId: "none" } };
    const props = { heading: "Partners", query };
    expect(renderBlock(fixtureContext(), block(undefined, props))).toBe("");
  });

  it("groups by tier in the tags' order, the first largest, the rest under Other partners", () => {
    const html = renderBlock(
      morePartners(),
      block(undefined, { query: ALL, tierKind: "partner-tier" }),
    );
    expect([...html.matchAll(/<h3 class="sponsors-tier-name">([^<]+)/g)].map((m) => m[1])).toEqual([
      "Main partner",
      "Gold",
      "Other partners",
    ]);
    expect(html.match(/sponsors-tier-first/g)).toHaveLength(1);
    expect(html.indexOf("sponsors-tier-first")).toBeLessThan(html.indexOf("Main partner"));
    // A partner without a logo shows its name, and without a link is not one.
    expect(html).toContain('<span class="sponsors-name">Ville de Lyon</span></li>');
    // The website wins over the first link.
    expect(html).toContain('<a href="https://radio-lac.example" rel="noopener">');
  });

  it("the strip shows one row without tier headings", () => {
    const html = renderBlock(
      morePartners(),
      block("strip", { query: ALL, tierKind: "partner-tier" }),
    );
    expect(html).toMatch(/^<section data-block-id="b" class="band sponsors sponsors-strip">/);
    expect(html).not.toContain("<h3");
    expect(html.match(/class="sponsors-logos"/g)).toHaveLength(1);
    expect(html.match(/class="sponsors-logo"/g)).toHaveLength(3);
  });

  it("names a logo without alt text after the partner", () => {
    const html = renderBlock(morePartners(), block(undefined, { query: ALL }));
    expect(html).toContain(`${MEDIA}9/sig3" width="240" height="80" alt="Radio Lac"`);
  });
});
