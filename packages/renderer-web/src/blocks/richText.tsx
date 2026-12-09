/**
 * `richText@1`: an optional heading and markdown text, as a reading column (`prose`) or centred
 * (`centered`). Links and images in the text resolve as `markdown.ts` says. A block with
 * neither heading nor text renders nothing.
 */
import { richTextBlock } from "@openodeon/schema";
import { defineBlockRenderer } from "./contract.ts";
import { BlockHeading, cx, Markdown } from "./helpers.tsx";
import { richTextCss } from "./richText.css.ts";

export default defineBlockRenderer({
  definition: richTextBlock,
  css: richTextCss,
  render: ({ ctx, props, variant }) =>
    props.heading || props.body?.trim() ? (
      <section class={cx("band richtext", `richtext-${variant}`)}>
        <div class="wrap">
          <BlockHeading text={props.heading} />
          <Markdown ctx={ctx} text={props.body} />
        </div>
      </section>
    ) : null,
});
