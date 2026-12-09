/**
 * `richText@1` in the app (`RichTextBlockView`, `ContentBlocks.swift`): a heading and markdown
 * (`MarkdownText`), leading or centred (`centered`). Nothing without a heading and a body.
 *
 * The app's line spacing of a paragraph (3 points) lies between its lines only, and its last line
 * is as tall as the font (20.3 points), where a CSS line box is 25 points for every line: the
 * margin of a paragraph takes the 4.7 points back, so long texts are as tall as in the app.
 */
import { richTextBlock } from "@openodeon/schema";
import { defineAppBlock } from "../contract.ts";
import { AppMarkdown, cx, sp, text } from "../ui.tsx";

const css = `
.oa-richtext{display:flex;flex-direction:column;gap:${sp(10)};padding-inline:var(--inset)}
.oa-richtext-heading{${text("title2", "bold")};color:var(--text)}
.oa-richtext-heading,.oa-richtext .oa-md :is(p,li,h3,h4,h5,h6){unicode-bidi:plaintext;text-align:match-parent}
.oa-richtext-centered :is(.oa-richtext-heading,p,li,h3,h4,h5,h6){text-align:center}
.oa-richtext .oa-md :is(p,li){margin-block:-2.35px}
`;

export default defineAppBlock({
  definition: richTextBlock,
  css,
  render: ({ ctx, props, variant }) => {
    const body = (props.body ?? "").trim();
    if (!body && !props.heading) return null;
    const centered = variant === "centered";
    return (
      <div class={cx("oa-richtext", centered && "oa-richtext-centered")}>
        {props.heading ? <h2 class="oa-richtext-heading">{props.heading}</h2> : null}
        {body ? (
          <AppMarkdown ctx={ctx} text={body} {...(centered ? { class: "oa-md-center" } : {})} />
        ) : null}
      </div>
    );
  },
});
