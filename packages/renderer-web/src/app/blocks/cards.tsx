/**
 * `cards@1` in the app (`CardsBlockView`, `ContentBlocks.swift`): cards with a picture, a heading,
 * the start of a text and the title of a link, two a row with a 4:3 picture on top (`grid`) or
 * one under the other with a small square picture beside the texts (`list`). A card whose link
 * resolves is tappable as a whole. Nothing without a card.
 */
import { cardsBlock } from "@openodeon/schema";
import type { Child } from "hono/jsx";
import { micromark } from "micromark";
import { defineAppBlock } from "../contract.ts";
import { alpha } from "../css.ts";
import { Heading, MediaFill, cx, resolveAppLink, sp, text } from "../ui.tsx";

/**
 * The start of a card's text as plain text (`MarkdownText.excerpt`): its lines as one, the marks
 * of bold, italic, code and links dropped where they stand, cut at the last space before `limit`.
 */
function excerpt(markdown: string, limit: number): string {
  const plain = micromark(markdown.replace(/\n/g, " "))
    .replace(/<[^>]*>/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/#/g, "")
    .trim();
  const chars = [...plain];
  if (chars.length <= limit) return plain;
  const cut = chars.slice(0, limit).join("");
  const space = cut.lastIndexOf(" ");
  return `${space >= 0 ? cut.slice(0, space) : cut}…`;
}

const css = `
.oa-cards{display:flex;flex-direction:column;gap:${sp(12)}}
.oa-cards-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;align-items:start;padding-inline:var(--inset)}
.oa-cards-list{display:flex;flex-direction:column;gap:10px;padding-inline:var(--inset)}
.oa-cards-card{position:relative;display:flex;flex-direction:column;overflow:hidden}
.oa-cards-card::after{content:"";position:absolute;inset:0;border-radius:inherit;box-shadow:inset 0 0 0 1px ${alpha("var(--border)", 70)};pointer-events:none}
.oa-cards-card>.oa-cards-texts{padding:12px}
.oa-cards-picture{aspect-ratio:4/3}
.oa-cards-row{display:flex;align-items:flex-start;gap:12px;padding:12px}
.oa-cards-thumb{flex:none;inline-size:84px;block-size:84px;border-radius:var(--radius-small)}
.oa-cards-texts{display:flex;flex-direction:column;gap:4px;min-inline-size:0}
.oa-cards-texts>span{unicode-bidi:plaintext;text-align:match-parent}
/* Each line is as tall as SwiftUI sets it: the font's own height, 1.1934 of its size. */
.oa-cards-heading{${text("headline")};margin-block:-.86px;color:var(--text)}
.oa-cards-body{${text("subheadline")};margin-block:-1.05px;color:var(--muted)}
.oa-cards-link{${text("subheadline", "semibold")};margin-block:-1.05px;color:var(--primary-text);padding-block-start:2px}
`;

export default defineAppBlock({
  definition: cardsBlock,
  css,
  render: ({ ctx, props, variant }) => {
    const items = props.items;
    if (items.length === 0) return null;
    const list = variant === "list";
    return (
      <div class="oa-cards">
        <Heading text={props.heading} />
        <div class={list ? "oa-cards-list" : "oa-cards-grid"}>
          {items.map((item) => {
            const link = resolveAppLink(ctx, item.link);
            const summary = item.body ? excerpt(item.body, 220) : "";
            const texts = (
              <span class="oa-cards-texts">
                {item.heading ? <span class="oa-cards-heading">{item.heading}</span> : null}
                {summary ? <span class="oa-cards-body">{summary}</span> : null}
                {link ? <span class="oa-cards-link">{link.label}</span> : null}
              </span>
            );
            const body: Child = list ? (
              <>
                {item.imageId ? (
                  <MediaFill
                    ctx={ctx}
                    id={item.imageId}
                    seed={item.id}
                    class="oa-cards-thumb"
                    ratio={1}
                    width={192}
                    sizes="84px"
                  />
                ) : null}
                {texts}
              </>
            ) : (
              <>
                {item.imageId ? (
                  <MediaFill
                    ctx={ctx}
                    id={item.imageId}
                    seed={item.id}
                    class="oa-cards-picture"
                    ratio={4 / 3}
                    width={480}
                    sizes="50vw"
                  />
                ) : null}
                {texts}
              </>
            );
            const classes = cx("oa-card", list ? "oa-cards-row" : "oa-cards-card");
            return link?.href ? (
              <a class={classes} href={link.href}>
                {body}
              </a>
            ) : (
              <div class={classes} {...(link ? { role: "button" } : {})}>
                {body}
              </div>
            );
          })}
        </div>
      </div>
    );
  },
});
