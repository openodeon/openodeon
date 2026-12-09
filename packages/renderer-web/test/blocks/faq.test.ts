import type { FaqItem } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { renderBlock } from "../../src/index.ts";
import { memoryData } from "../memory-data.ts";
import { fixtureContext, fixtureFeeds, goldenBlock, resolver } from "../harness.ts";

goldenBlock("faq");

const block = (variant: string | undefined, props: Record<string, unknown>) => ({
  id: "b",
  type: "faq@1",
  ...(variant ? { variant } : {}),
  props,
});
const ALL = { source: "faqs", sort: "position" } as const;

/** The fixtures plus two questions: one of another category, with links, and one without a tag. */
function moreFaqs() {
  const feeds = fixtureFeeds("en");
  const faq = (n: number, more: Partial<FaqItem>): FaqItem => ({
    id: `faa00000-0000-4000-8000-${String(100 + n).padStart(12, "0")}`,
    question: `Question ${n}?`,
    answer: `Answer ${n}.`,
    position: 10 + n,
    status: "published",
    schemaVersion: 1,
    ...more,
  });
  const tickets = {
    id: "7a900000-0000-4000-8000-000000000099",
    kind: "faq-category",
    name: "Tickets",
    position: 0,
    schemaVersion: 1,
  } as const;
  const ctx = fixtureContext();
  ctx.data = memoryData({
    feeds: {
      ...feeds,
      tags: [...feeds.tags!, tickets],
      faqs: [
        ...feeds.faqs!,
        faq(1, {
          tagIds: [tickets.id],
          answer: "# Refunds\n\nSee [the shop](https://tickets.example).",
          links: [
            { kind: "tickets", url: "https://tickets.example/demo-2027" },
            { kind: "other", url: "https://www.rail.example/timetable" },
            { kind: "website", url: "https://festival.example", label: "Read more" },
          ],
        }),
        faq(2, {}),
      ],
    },
    resolve: resolver(),
  });
  return ctx;
}
const questions = (html: string) =>
  [...html.matchAll(/class="faq-question">([^<]+)/g)].map((m) => m[1]);

describe("faq@1", () => {
  it("is an accordion of details by default, closed, with the answer as markdown", () => {
    const html = renderBlock(fixtureContext(), block(undefined, { query: ALL }));
    expect(html).toMatch(/^<section data-block-id="b" class="band faq faq-accordion">/);
    expect(html).toContain(
      '<details class="faq-item"><summary class="faq-question">Can I bring water?</summary><div class="faq-answer"><div class="md"><p>Yes, in a plastic bottle of up to <strong>1 litre</strong>.</p></div></div></details>',
    );
    expect(html).not.toContain("<details open");
    // A draft question is not in the feed.
    expect(html).not.toContain("wristband");
    // The default query is the same one.
    expect(renderBlock(fixtureContext(), block(undefined, {}))).toBe(html);
  });

  it("is a description list in the list variant", () => {
    const html = renderBlock(fixtureContext(), block("list", { query: ALL }));
    expect(html).toContain(
      '<dl class="faq-items"><div class="faq-item"><dt class="faq-question">Can I bring water?</dt><dd class="faq-answer">',
    );
    expect(html).not.toContain("<details");
  });

  it("renders nothing, the heading included, when the query is empty", () => {
    const query = { source: "faqs", filter: { tagId: "none" } };
    expect(renderBlock(fixtureContext(), block(undefined, { heading: "FAQ", query }))).toBe("");
  });

  it("groups by the tags of a kind in their order, the rest under Other", () => {
    const html = renderBlock(
      moreFaqs(),
      block(undefined, { query: ALL, groupByTagKind: "faq-category" }),
    );
    expect([...html.matchAll(/<h3 class="faq-category">([^<]+)/g)].map((m) => m[1])).toEqual([
      "Tickets",
      "Getting there",
      "Other",
    ]);
    expect(questions(html)).toEqual(["Question 1?", "Can I bring water?", "Question 2?"]);
    // Without the prop, or with a kind no question holds, there is one group and no heading.
    for (const props of [{ query: ALL }, { query: ALL, groupByTagKind: "genre" }]) {
      const flat = renderBlock(moreFaqs(), block(undefined, props));
      expect(flat).not.toContain("faq-category");
      expect(questions(flat)).toEqual(["Can I bring water?", "Question 1?", "Question 2?"]);
    }
  });

  it("shows a question's links, named by label, kind or host, and keeps headings below the block's", () => {
    const html = renderBlock(moreFaqs(), block(undefined, { query: ALL }));
    expect(html).toContain(
      '<ul class="links"><li><a href="https://tickets.example/demo-2027" rel="noopener">Tickets</a></li><li><a href="https://www.rail.example/timetable" rel="noopener">rail.example</a></li><li><a href="https://festival.example" rel="noopener">Read more</a></li></ul>',
    );
    expect(html).toContain("<h4>Refunds</h4>");
    expect(html).toContain('<a href="https://tickets.example" rel="noopener">the shop</a>');
  });
});
