/**
 * `faq@1` in the app (`FaqBlockView`, `NewsFaqSponsorsBlocks.swift`): the questions of the
 * block's query with their answers (markdown, in the muted colour).
 *
 * - `accordion`: folded rows on one card, a chevron at the trailing edge that turns once a row is
 *   open. Each row is a native `<details>`, closed as the app starts them.
 * - `list`: every answer in view under its question.
 *
 * `groupByTagKind` puts them under a heading per tag of that kind, in the tags' order, and those
 * without one under "Other". A query that resolves to nothing renders nothing, the heading
 * included.
 */
import { faqBlock, msg, type FaqItem } from "@openodeon/schema";
import type { AppContext } from "../contract.ts";
import { defineAppBlock } from "../contract.ts";
import { alpha } from "../css.ts";
import { TEXT_STYLES, type TextStyle, type TextWeight } from "../tokens.ts";
import {
  AppMarkdown,
  Card,
  GroupHeading,
  Heading,
  Icon,
  queryItems,
  sp,
  tagGroups,
  text,
} from "../ui.tsx";

const messages = {
  other: msg("app.lineup.other", "Other"),
};

function Accordion({ ctx, items }: { ctx: AppContext; items: FaqItem[] }) {
  return (
    <Card class="oa-faq-folded">
      {items.map((item) => (
        <details class="oa-faq-row">
          <summary class="oa-faq-summary">
            <span class="oa-faq-row-question">{item.question}</span>
            <Icon name="chevronDown" class="oa-faq-chevron" />
          </summary>
          <div class="oa-faq-row-answer">
            <AppMarkdown ctx={ctx} text={item.answer} />
          </div>
        </details>
      ))}
    </Card>
  );
}

function Open({ ctx, items }: { ctx: AppContext; items: FaqItem[] }) {
  return (
    <div class="oa-faq-open">
      {items.map((item) => (
        <div class="oa-faq-item">
          <h4 class="oa-faq-question">{item.question}</h4>
          <AppMarkdown ctx={ctx} text={item.answer} />
        </div>
      ))}
    </div>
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
.oa-faq :is(.oa-faq-row-question,.oa-faq-question,.oa-md blockquote){unicode-bidi:plaintext;text-align:match-parent}
.oa-faq>.oa-heading{line-height:${TEXT_STYLES.title2[1]}px;margin-block:${trim("title2")}px}
.oa-faq .oa-md :is(p,li){line-height:25px;margin-block:${Math.round((TEXT_STYLES.body[0] * 1.1934 - 25) * 50) / 100}px}
.oa-faq{display:flex;flex-direction:column;gap:${sp(12)}}
.oa-faq-groups{display:flex;flex-direction:column;gap:${sp(18)}}
.oa-faq-group{display:flex;flex-direction:column;gap:8px}
.oa-faq-group-heading{padding-inline:calc(var(--inset) + 4px)}
.oa-faq .oa-md,.oa-faq .oa-md :is(h3,h4,h5,h6){color:var(--muted)}
.oa-faq-folded{margin-inline:var(--inset);overflow:hidden}
.oa-faq-row{position:relative}
.oa-faq-row+.oa-faq-row{margin-block-start:1px}
.oa-faq-row+.oa-faq-row::before{content:"";position:absolute;inset-block-start:-1px;inset-inline:16px 0;block-size:1px;background:${alpha("var(--border)", 80)}}
.oa-faq-summary{display:flex;align-items:baseline;gap:12px;padding:14px 16px;list-style:none;cursor:pointer}
.oa-faq-summary::-webkit-details-marker{display:none}
.oa-faq-row-question{flex:1;min-inline-size:0;margin-inline-end:8px;${tight("body", "semibold")};color:var(--text)}
.oa-faq-chevron{align-self:center;font-size:22px;stroke-width:2.4;margin:-4px;color:var(--muted);transition:transform .2s}
.oa-faq-row[open] .oa-faq-chevron{transform:rotate(180deg)}
.oa-faq-row-answer{padding-inline:16px;padding-block-end:14px}
.oa-faq-open{display:flex;flex-direction:column;gap:${sp(18)};padding-inline:var(--inset)}
.oa-faq-item{display:flex;flex-direction:column;gap:6px}
.oa-faq-question{${tight("headline")};color:var(--text)}
`;

export default defineAppBlock({
  definition: faqBlock,
  css,
  reads: ["tags"],
  render: ({ ctx, props, variant }) => {
    const items = queryItems(ctx, "faqs", props.query, { sort: "position" });
    if (items.length === 0) return null;
    return (
      <div class="oa-faq">
        <Heading text={props.heading} />
        <div class="oa-faq-groups">
          {tagGroups(ctx, items, props.groupByTagKind, ctx.t(messages.other)).map((group) => (
            <div class="oa-faq-group">
              {group.label ? (
                <GroupHeading text={group.label} class="oa-faq-group-heading" />
              ) : null}
              {variant === "list" ? (
                <Open ctx={ctx} items={group.items} />
              ) : (
                <Accordion ctx={ctx} items={group.items} />
              )}
            </div>
          ))}
        </div>
      </div>
    );
  },
});
