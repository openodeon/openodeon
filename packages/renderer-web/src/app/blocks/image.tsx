/**
 * `image@1` in the app (`ImageBlockView`, `ContentBlocks.swift`): pictures with their captions,
 * one under the other in their own proportions (`single`), two square ones a row (`grid`), or a
 * row of 4:3 ones that pages sideways, the next one showing at the edge (`carousel`). Nothing
 * without a picture.
 */
import { imageBlock } from "@openodeon/schema";
import { mediaItem } from "../../media.ts";
import { defineAppBlock, type AppContext } from "../contract.ts";
import { Heading, MediaFill, sp, text } from "../ui.tsx";

const css = `
.oa-image{display:flex;flex-direction:column;gap:${sp(12)}}
.oa-image>.oa-image-figure{padding-inline:var(--inset)}
.oa-image-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;align-items:start;padding-inline:var(--inset)}
.oa-image-carousel{display:flex;align-items:flex-start;gap:12px;overflow-x:auto;padding-inline:var(--inset);scroll-padding-inline:var(--inset);scroll-snap-type:x mandatory;scrollbar-width:none}
.oa-image-carousel::-webkit-scrollbar{display:none}
.oa-image-carousel>.oa-image-figure{flex:none;inline-size:calc(100% - 24px);scroll-snap-align:start}
.oa-image-figure{display:flex;flex-direction:column;gap:6px;min-inline-size:0}
.oa-image-picture{aspect-ratio:var(--ratio);border-radius:var(--radius-small)}
.oa-image-caption{${text("footnote")};color:var(--muted);unicode-bidi:plaintext;text-align:match-parent}
`;

/** Width over height of a picture shown whole: its own, between 1:2 and 3:1, 3:2 when unknown. */
function ownRatio(ctx: AppContext, id: string): number {
  const media = mediaItem(ctx, id);
  if (!media?.width || !media.height || media.width <= 0 || media.height <= 0) return 3 / 2;
  return Math.min(3, Math.max(0.5, media.width / media.height));
}

export default defineAppBlock({
  definition: imageBlock,
  css,
  render: ({ ctx, props, variant }) => {
    const items = props.items;
    if (items.length === 0) return null;
    const layout = variant === "grid" || variant === "carousel" ? variant : "single";
    const figures = items.map((item) => {
      const ratio =
        layout === "grid" ? 1 : layout === "carousel" ? 4 / 3 : ownRatio(ctx, item.imageId);
      return (
        <figure class="oa-image-figure" style={`--ratio:${Math.round(ratio * 10000) / 10000}`}>
          <MediaFill
            ctx={ctx}
            id={item.imageId}
            seed={item.id}
            class="oa-image-picture"
            // Cropped to its box in a grid and a carousel; whole, in its own proportions, alone.
            {...(layout === "single" ? {} : { ratio })}
            {...(layout === "grid" ? { width: 480, sizes: "50vw" } : {})}
          />
          {item.caption ? <figcaption class="oa-image-caption">{item.caption}</figcaption> : null}
        </figure>
      );
    });
    return (
      <div class="oa-image">
        <Heading text={props.heading} />
        {layout === "single" ? figures : <div class={`oa-image-${layout}`}>{figures}</div>}
      </div>
    );
  },
});
