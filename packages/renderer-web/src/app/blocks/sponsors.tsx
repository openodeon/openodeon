/**
 * `sponsors@1` in the app (`SponsorsBlockView`, `NewsFaqSponsorsBlocks.swift`): the partners of
 * the block's query as logos on tiles.
 *
 * - `tiers`: under a heading per tag of `tierKind`, in the tags' order: the first tier two tiles
 *   to a row, the second three, the others four. Partners without a tier come last under "More
 *   partners". Without `tierKind`, or when no partner holds a tag of it, one group without a
 *   heading.
 * - `strip`: one row of small tiles that scrolls sideways.
 *
 * A tile (`PartnerLogo`) shows the logo whole, never cropped, and the partner's name where there
 * is no logo. It opens the partner's detail screen in the app; the frame draws it and it leads
 * nowhere. A query that resolves to nothing renders nothing, the heading included.
 */
import { msg, sponsorsBlock, type PartnerItem } from "@openodeon/schema";
import type { AppContext } from "../contract.ts";
import { defineAppBlock } from "../contract.ts";
import { alpha } from "../css.ts";
import { TEXT_STYLES, type TextStyle } from "../tokens.ts";
import {
  Card,
  cx,
  GroupHeading,
  Heading,
  MediaFill,
  queryItems,
  sp,
  tagGroups,
  text,
} from "../ui.tsx";

const messages = {
  other: msg("app.sponsors.other", "More partners"),
};

function PartnerLogo({ ctx, item }: { ctx: AppContext; item: PartnerItem }) {
  return (
    <Card flat class="oa-sponsors-tile">
      <MediaFill
        ctx={ctx}
        id={item.logoId}
        seed={item.id}
        fit="contain"
        class="oa-sponsors-logo"
        width={320}
        widths={[160, 320, 480]}
      >
        <span class="oa-sponsors-name">{item.name}</span>
      </MediaFill>
    </Card>
  );
}

/**
 * What a text style's box is trimmed by, above and below, to be as tall as the app's: SwiftUI
 * gives a line of text the font's own height (1.1934 of its size) and keeps the style's leading
 * between lines only.
 */
function trim(style: TextStyle): number {
  const [size, line] = TEXT_STYLES[style];
  return Math.round(((size * 1.1934 - line) / 2) * 100) / 100;
}

const css = `
/* A text reads in its own direction, aligned as the screen is (as a SwiftUI Text). */
.oa-sponsors :is(.oa-sponsors-name){unicode-bidi:plaintext;text-align:match-parent}
.oa-sponsors>.oa-heading{line-height:${TEXT_STYLES.title2[1]}px;margin-block:${trim("title2")}px}
.oa-sponsors{display:flex;flex-direction:column;gap:${sp(12)}}
.oa-sponsors-strip{display:flex;gap:10px;overflow-x:auto;padding-inline:var(--inset);scrollbar-width:none}
.oa-sponsors-strip::-webkit-scrollbar{display:none}
.oa-sponsors-strip>.oa-sponsors-tile{flex:none;inline-size:120px;block-size:72px}
.oa-sponsors-tiers{display:flex;flex-direction:column;gap:${sp(18)}}
.oa-sponsors-tier{display:flex;flex-direction:column;gap:8px}
.oa-sponsors-tier-heading{padding-inline:calc(var(--inset) + 4px)}
.oa-sponsors-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;padding-inline:var(--inset)}
.oa-sponsors-grid>.oa-sponsors-tile{aspect-ratio:1.3}
.oa-sponsors-rank-0{grid-template-columns:repeat(2,minmax(0,1fr))}
.oa-sponsors-rank-0>.oa-sponsors-tile{aspect-ratio:1.6}
.oa-sponsors-rank-1{grid-template-columns:repeat(3,minmax(0,1fr))}
.oa-sponsors-tile{display:flex;padding:12px;min-inline-size:0}
.oa-sponsors .oa-sponsors-logo{display:grid;place-items:center;flex:1;min-inline-size:0}
.oa-sponsors-name{padding:6px;text-align:center;${text("subheadline", "heavy")};color:${alpha("var(--text)", 75)}}
`;

export default defineAppBlock({
  definition: sponsorsBlock,
  css,
  reads: ["tags"],
  render: ({ ctx, props, variant }) => {
    const items = queryItems(ctx, "partners", props.query, { sort: "position" });
    if (items.length === 0) return null;
    return (
      <div class="oa-sponsors">
        <Heading text={props.heading} />
        {variant === "strip" ? (
          <div class="oa-sponsors-strip">
            {items.map((item) => (
              <PartnerLogo ctx={ctx} item={item} />
            ))}
          </div>
        ) : (
          <div class="oa-sponsors-tiers">
            {tagGroups(ctx, items, props.tierKind, ctx.t(messages.other)).map((group, rank) => (
              <div class="oa-sponsors-tier">
                {group.label ? (
                  <GroupHeading text={group.label} class="oa-sponsors-tier-heading" />
                ) : null}
                <div class={cx("oa-sponsors-grid", rank < 2 && `oa-sponsors-rank-${rank}`)}>
                  {group.items.map((item) => (
                    <PartnerLogo ctx={ctx} item={item} />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  },
});
