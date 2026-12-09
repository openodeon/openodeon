import { cardsBlock, fixturePages, type BlockJson } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { renderBlock } from "../../src/index.ts";
import { fixtureContext, goldenBlock } from "../harness.ts";

goldenBlock("cards");

const LEGAL = fixturePages[1]!.id;
const IMAGE = "3ed1a000-0000-4000-8000-000000000001";
const PDF = "3ed1a000-0000-4000-8000-000000000002";
const count = (html: string, re: RegExp) => html.match(re)?.length ?? 0;

const cards = (props: Record<string, unknown>, variant?: string): BlockJson =>
  ({ id: "c", type: cardsBlock.type, variant, props }) as BlockJson;
const camping = {
  id: "camping",
  imageId: IMAGE,
  heading: "Camping",
  body: "Open from *Thursday*. See the [legal notice](page:" + LEGAL + ").",
  link: { kind: "page", pageId: LEGAL, label: "Read more" },
};

describe("cards@1", () => {
  it("draws a card with its photo, heading, text and a link that covers the card", () => {
    const html = renderBlock(fixtureContext(), cards({ heading: "On site", items: [camping] }));
    expect(html).toMatch(/^<section data-block-id="c" class="band cards cards-grid">/);
    expect(html).toContain('<h2 class="block-heading">On site</h2>');
    expect(html).toContain('<li class="cards-card cards-photo" data-card="true">');
    // The photo repeats the text beside it.
    expect(html).toMatch(/<img [^>]*alt=""/);
    expect(html).toContain('<h3 class="cards-heading">Camping</h3>');
    expect(html).toContain("<em>Thursday</em>");
    expect(html).toContain('<a class="cta" href="/legal" data-card-link="true">Read more</a>');
    expect(html.indexOf("<h3")).toBeLessThan(html.indexOf("data-card-link"));
  });

  it("keeps the alt text of a photo that stands alone", () => {
    const html = renderBlock(fixtureContext(), cards({ items: [{ id: "a", imageId: IMAGE }] }));
    expect(html).toContain('alt="The band on stage under blue lights"');
    expect(html).not.toContain("data-card");
  });

  it("leaves out a link that does not resolve and keeps the card", () => {
    const draft = fixtureContext("en", { change: (s) => (s.pages![1]!.draft = true) });
    const html = renderBlock(draft, cards({ items: [{ ...camping, body: "Open." }] }));
    expect(html).toContain("Camping</h3>");
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("data-card");
  });

  it("skips a card with nothing to show, and renders nothing without a card", () => {
    const blank = [
      { id: "a" },
      { id: "b", imageId: PDF, body: "  " },
      { id: "c", link: { kind: "page", pageId: "00000000-0000-4000-8000-000000000000" } },
    ];
    const html = renderBlock(
      fixtureContext(),
      cards({ items: [...blank, { id: "d", heading: "Food" }] }),
    );
    expect(count(html, /<li /g)).toBe(1);
    expect(html).toContain('<li class="cards-card">');
    expect(renderBlock(fixtureContext(), cards({ heading: "On site", items: blank }))).toBe("");
    expect(renderBlock(fixtureContext(), cards({ heading: "On site", items: [] }))).toBe("");
    expect(renderBlock(fixtureContext(), cards({ heading: "On site" }))).toBe("");
  });

  it("puts one card per row as a list, with a wider photo", () => {
    const html = renderBlock(fixtureContext(), cards({ items: [camping] }, "list"));
    expect(html).toContain('class="band cards cards-list"');
    expect(html).toContain('sizes="100vw"');
  });
});
