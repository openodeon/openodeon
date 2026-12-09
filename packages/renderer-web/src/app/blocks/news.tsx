/**
 * `news@1` in the app (`NewsBlockView`, `NewsFaqSponsorsBlocks.swift`): the articles of the
 * block's query, as rows with the date on one card (`list`, `ArticleRow`) or as cards with the
 * cover on top (`grid`, `ArticleCard`). A pinned article carries a badge.
 *
 * `paginate` shows `PAGE_SIZE` articles and a "Show more" button while there are more: the button
 * is a link to this screen with the next `page`, which shows that many pages. An article opens
 * its detail screen in the app; the frame draws it and it leads nowhere.
 *
 * A query that resolves to nothing renders nothing, the heading included.
 */
import { msg, newsBlock, type ArticleItem } from "@openodeon/schema";
import type { AppContext } from "../contract.ts";
import { defineAppBlock } from "../contract.ts";
import { alpha } from "../css.ts";
import { TEXT_STYLES, type TextStyle, type TextWeight } from "../tokens.ts";
import {
  ActionLabel,
  Badge,
  Card,
  Heading,
  markdownPlain,
  MediaFill,
  queryItems,
  selfHref,
  sp,
  text,
} from "../ui.tsx";

const messages = {
  more: msg("app.news.more", "Show more"),
  pinned: msg("app.news.pinned", "Pinned"),
};

/** Articles per page with `paginate` (`NewsBlockView.pageSize`). */
export const PAGE_SIZE = 10;

/** The pinned badge and the date an article was published. */
function Meta({ ctx, item }: { ctx: AppContext; item: ArticleItem }) {
  const date = item.publishedAt;
  if (!item.pinned && !date) return null;
  return (
    <span class="oa-news-meta">
      {item.pinned ? <Badge text={ctx.t(messages.pinned)} /> : null}
      {date ? (
        <time class="oa-news-date" datetime={date}>
          {ctx.format.date(date)}
        </time>
      ) : null}
    </span>
  );
}

function Row({ ctx, item }: { ctx: AppContext; item: ArticleItem }) {
  const excerpt = markdownPlain(item.body, 140);
  return (
    <div class="oa-news-row">
      <div class="oa-news-texts">
        <Meta ctx={ctx} item={item} />
        <h3 class="oa-news-row-title">{item.title}</h3>
        {excerpt ? <p class="oa-news-excerpt oa-news-excerpt-2">{excerpt}</p> : null}
      </div>
      {item.coverId ? (
        <MediaFill ctx={ctx} id={item.coverId} seed={item.id} class="oa-news-thumb" width={160} />
      ) : null}
    </div>
  );
}

function Article({ ctx, item }: { ctx: AppContext; item: ArticleItem }) {
  const excerpt = markdownPlain(item.body, 160);
  return (
    <Card class="oa-news-card">
      <MediaFill
        ctx={ctx}
        id={item.coverId}
        seed={item.id}
        class="oa-news-cover"
        ratio={16 / 9}
        widths={[480, 960]}
        width={480}
      />
      <div class="oa-news-texts oa-news-card-texts">
        <Meta ctx={ctx} item={item} />
        <h3 class="oa-news-card-title">{item.title}</h3>
        {excerpt ? <p class="oa-news-excerpt oa-news-excerpt-3">{excerpt}</p> : null}
      </div>
    </Card>
  );
}

/**
 * A text style in a box as tall as the app's: SwiftUI gives a line of text the font's own height
 * (1.1934 of its size) and keeps the style's leading between lines only, so the box is trimmed by
 * the difference, half above and half below.
 */
function trim(style: TextStyle): number {
  const [size, line] = TEXT_STYLES[style];
  return Math.round(((size * 1.1934 - line) / 2) * 100) / 100;
}
function tight(style: TextStyle, weight?: TextWeight): string {
  return `${text(style, weight)};margin-block:${trim(style)}px`;
}

const css = `
/* A text reads in its own direction, aligned as the screen is (as a SwiftUI Text). */
.oa-news :is(.oa-news-row-title,.oa-news-card-title,.oa-news-excerpt){unicode-bidi:plaintext;text-align:match-parent}
.oa-news>.oa-heading{line-height:${TEXT_STYLES.title2[1]}px;margin-block:${trim("title2")}px}
.oa-news .oa-badge{line-height:${TEXT_STYLES.caption[1] + 2 * trim("caption")}px}
.oa-news{display:flex;flex-direction:column;gap:${sp(12)}}
.oa-news-list{margin-inline:var(--inset)}
.oa-news-row{position:relative;display:flex;align-items:flex-start;gap:12px;padding:14px}
.oa-news-row+.oa-news-row{margin-block-start:1px}
.oa-news-row+.oa-news-row::before{content:"";position:absolute;inset-block-start:-1px;inset-inline:16px 0;block-size:1px;background:${alpha("var(--border)", 80)}}
.oa-news-texts{display:flex;flex-direction:column;align-items:flex-start;gap:4px;flex:1;min-inline-size:0}
.oa-news-meta{display:flex;align-items:center;gap:6px}
.oa-news-date{${tight("caption", "semibold")};color:var(--muted)}
.oa-news-row-title{${tight("body", "semibold")};color:var(--text)}
.oa-news-card-title{${tight("headline")};color:var(--text)}
.oa-news-excerpt{${tight("subheadline")};color:var(--muted);display:-webkit-box;-webkit-box-orient:vertical;overflow:hidden}
.oa-news-excerpt-2{-webkit-line-clamp:2}
.oa-news-excerpt-3{-webkit-line-clamp:3}
.oa-news-thumb{inline-size:72px;block-size:72px;flex:none;border-radius:var(--radius-small)}
.oa-news-grid{display:flex;flex-direction:column;gap:14px;padding-inline:var(--inset)}
.oa-news-card{overflow:hidden}
.oa-news-cover{aspect-ratio:16/9}
.oa-news-card-texts{padding:14px}
.oa-news-more{padding-inline:var(--inset)}
`;

export default defineAppBlock({
  definition: newsBlock,
  css,
  render: ({ ctx, props, variant }) => {
    const all = queryItems(ctx, "articles", props.query, { sort: "published", limit: 3 });
    if (all.length === 0) return null;
    const asked = Number.parseInt(ctx.query.get("page") ?? "", 10);
    const pages = Number.isFinite(asked) && asked > 1 ? asked : 1;
    const shown = props.paginate ? all.slice(0, pages * PAGE_SIZE) : all;
    return (
      <div class="oa-news">
        <Heading text={props.heading} />
        {variant === "grid" ? (
          <div class="oa-news-grid">
            {shown.map((item) => (
              <Article ctx={ctx} item={item} />
            ))}
          </div>
        ) : (
          <Card class="oa-news-list">
            {shown.map((item) => (
              <Row ctx={ctx} item={item} />
            ))}
          </Card>
        )}
        {shown.length < all.length ? (
          <div class="oa-news-more">
            <ActionLabel
              title={ctx.t(messages.more)}
              secondary
              href={selfHref(ctx, { page: String(pages + 1) })}
            />
          </div>
        ) : null}
      </div>
    );
  },
});
