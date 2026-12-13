import type { ArticleItem } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { PAGE_SIZE } from "../../src/blocks/news.tsx";
import { renderBlock } from "../../src/index.ts";
import { memoryData } from "../memory-data.ts";
import { fixtureContext, fixtureFeeds, goldenBlock, resolver } from "../harness.ts";

goldenBlock("news");

const block = (variant: string | undefined, props: Record<string, unknown>) => ({
  id: "b",
  type: "news@1",
  ...(variant ? { variant } : {}),
  props,
});
const NEWEST = { source: "articles", sort: "published" } as const;

/** The fixtures with `count` articles, the newest numbered 1. */
function manyArticles(count: number, query = "") {
  const articles = Array.from({ length: count }, (_, i): ArticleItem => {
    const n = i + 1;
    return {
      id: `a471c1e0-0000-4000-8000-${String(1000 + n).padStart(12, "0")}`,
      slug: `story-${n}`,
      title: `Story ${n}`,
      status: "published",
      publishedAt: new Date(Date.UTC(2027, 5, 30 - i, 9)).toISOString(),
      schemaVersion: 1,
    };
  });
  const ctx = fixtureContext("en", { query });
  ctx.data = memoryData({ feeds: { ...fixtureFeeds("en"), articles }, resolve: resolver() });
  return ctx;
}
const titles = (html: string) =>
  [...html.matchAll(/class="news-title">(?:<a [^>]*>)?([^<]+)/g)].map((m) => m[1]);

describe("news@1", () => {
  it("shows a list by default, each title linked to the article's page", () => {
    const html = renderBlock(fixtureContext(), block(undefined, { query: NEWEST }));
    expect(html).toMatch(/^<section data-block-id="b" class="band news news-list">/);
    expect(html).toContain(
      '<h3 class="news-title"><a href="/practical-info/lineup-announced" data-card-link="">The 2027 lineup is out</a></h3>',
    );
    expect(html).toContain(
      '<time class="news-date" datetime="2027-03-01T09:00:00Z">March 1, 2027</time>',
    );
    expect(html).toContain('<p class="news-excerpt">Three days, four stages.</p>');
    // A list shows no cover.
    expect(html).not.toContain("<img");
    // An article scheduled for later is not in the feed.
    expect(html).not.toContain("See you next year");
  });

  it("shows covers in the grid, and a placeholder without one", () => {
    const html = renderBlock(fixtureContext(), block("grid", { query: NEWEST }));
    expect(html).toMatch(/<img class="news-cover" [^>]*alt=""/);
    expect(html).toMatch(
      /<img class="news-cover" [^>]*sig1\/w640\.webp 640w[^>]* style="--crop:1\.5"/,
    );
    const bare = renderBlock(manyArticles(1), block("grid", { query: NEWEST }));
    expect(bare).toContain('<span class="news-ph" aria-hidden="true">S</span>');
  });

  it("leaves the title unlinked when articles have no detail pages", () => {
    const ctx = fixtureContext("en", { change: (s) => delete s.site!.detailPages });
    const html = renderBlock(ctx, block(undefined, { query: NEWEST }));
    expect(html).toContain('<h3 class="news-title">The 2027 lineup is out</h3>');
    expect(html).not.toContain("<a ");
  });

  it("renders nothing, the heading included, when the query is empty", () => {
    const query = { source: "articles", filter: { tagId: "none" } };
    expect(renderBlock(fixtureContext(), block(undefined, { heading: "News", query }))).toBe("");
  });

  it("shows the three newest without a query", () => {
    expect(titles(renderBlock(manyArticles(5), block(undefined, {})))).toEqual([
      "Story 1",
      "Story 2",
      "Story 3",
    ]);
  });

  it("shows every article without paginate, and no pager", () => {
    const html = renderBlock(
      manyArticles(PAGE_SIZE + 5, "page=2"),
      block(undefined, { query: NEWEST }),
    );
    expect(titles(html)).toHaveLength(PAGE_SIZE + 5);
    expect(html).not.toContain("pager");
  });

  it("pages through the query with ?page=", () => {
    const paged = { query: NEWEST, paginate: true };
    const first = renderBlock(manyArticles(PAGE_SIZE * 2 + 1), block("grid", paged));
    expect(titles(first)).toHaveLength(PAGE_SIZE);
    expect(titles(first)[0]).toBe("Story 1");
    expect(first).toContain('<nav class="pager" aria-label="News pages">');
    expect(first).toContain('<span class="pager-status">Page 1 of 3</span>');
    expect(first).toContain('<a href="/?page=2" rel="next">Next</a>');
    expect(first).not.toContain('rel="prev"');

    const second = renderBlock(manyArticles(PAGE_SIZE * 2 + 1, "page=2"), block("grid", paged));
    expect(titles(second)[0]).toBe(`Story ${PAGE_SIZE + 1}`);
    expect(second).toContain('<a href="/" rel="prev">Previous</a>');
    expect(second).toContain('<a href="/?page=3" rel="next">Next</a>');

    // A page past the end is the last one, and one that is not a number is the first.
    const last = renderBlock(manyArticles(PAGE_SIZE * 2 + 1, "page=99"), block("grid", paged));
    expect(titles(last)).toEqual([`Story ${PAGE_SIZE * 2 + 1}`]);
    expect(last).not.toContain('rel="next"');
    const junk = renderBlock(manyArticles(PAGE_SIZE * 2 + 1, "page=x"), block("grid", paged));
    expect(titles(junk)[0]).toBe("Story 1");
  });

  it("shows no pager when everything fits on one page", () => {
    const html = renderBlock(
      manyArticles(PAGE_SIZE),
      block(undefined, { query: NEWEST, paginate: true }),
    );
    expect(titles(html)).toHaveLength(PAGE_SIZE);
    expect(html).not.toContain("pager");
  });
});
