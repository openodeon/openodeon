/**
 * `news@1`: the articles of the block's data query, newest first by default.
 *
 * - `list`: one row per article, the date beside the title and the first lines.
 * - `grid`: cards with the cover on top.
 *
 * `paginate` shows every article of the query a page at a time, `PAGE_SIZE` per page, with the
 * request's `?page=` (clamped to a page that exists) and links to the previous and next page. A
 * title links to the article's page when the site has detail pages for articles, and
 * the link covers the entry.
 *
 * A query that resolves to nothing renders nothing, the heading included.
 */
import { msg, newsBlock, type ArticleItem } from "@openodeon/schema";
import type { RenderContext } from "../types.ts";
import { defineBlockRenderer } from "./contract.ts";
import {
  BlockHeading,
  cx,
  detailHref,
  markdownExcerpt,
  mediaImage,
  MediaImage,
  Pager,
  paginate,
  queryItems,
  Time,
} from "./helpers.tsx";
import { pagesOf } from "../page-query.ts";
import { newsCss } from "./news.css.ts";

const messages = {
  pages: msg("site.block.news.pages", "News pages"),
};

/** Articles per page with `paginate`: full rows of the grid at two and three columns. */
export const PAGE_SIZE = 12;

const initial = (title: string) => Array.from(title.trim())[0] ?? "";

function Entry({ ctx, item, grid }: { ctx: RenderContext; item: ArticleItem; grid: boolean }) {
  const to = detailHref(ctx, "articles", item);
  const excerpt = markdownExcerpt(item.body, 160);
  return (
    <li class="news-item" data-card="">
      {!grid ? null : mediaImage(ctx, item.coverId) ? (
        <MediaImage
          ctx={ctx}
          id={item.coverId}
          class="news-cover"
          ratio={3 / 2}
          width={480}
          sizes="(min-width: 720px) 33vw, 100vw"
          // The title is beside it.
          decorative
        />
      ) : (
        <span class="news-ph" aria-hidden="true">
          {initial(item.title)}
        </span>
      )}
      <div class="news-body">
        {item.publishedAt ? (
          <Time ctx={ctx} instant={item.publishedAt} format="date" class="news-date" />
        ) : null}
        <h3 class="news-title">
          {to ? (
            <a href={to} data-card-link="">
              {item.title}
            </a>
          ) : (
            item.title
          )}
        </h3>
        {excerpt ? <p class="news-excerpt">{excerpt}</p> : null}
      </div>
    </li>
  );
}

export default defineBlockRenderer({
  definition: newsBlock,
  css: newsCss,
  query: ({ scope, props }) =>
    props.paginate ? { pages: pagesOf(scope, "articles", PAGE_SIZE) } : {},
  render: ({ ctx, props, variant }) => {
    const all = queryItems(ctx, "articles", props.query, { sort: "published", limit: 3 });
    if (all.length === 0) return null;
    const paged = props.paginate
      ? paginate(ctx, all, PAGE_SIZE)
      : { items: all, page: 1, pages: 1 };
    return (
      <section class={cx("band news", `news-${variant}`)}>
        <div class="wrap">
          <BlockHeading text={props.heading} />
          <ul class="news-items">
            {paged.items.map((item) => (
              <Entry ctx={ctx} item={item} grid={variant === "grid"} />
            ))}
          </ul>
          <Pager ctx={ctx} page={paged.page} pages={paged.pages} label={ctx.t(messages.pages)} />
        </div>
      </section>
    );
  },
});
