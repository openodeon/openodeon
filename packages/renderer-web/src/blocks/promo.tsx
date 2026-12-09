/**
 * `promo@1`: one promo, drawn when the page renders among those placed in the `block` slot, or
 * among `promoIds` alone. Two promo blocks of a page never show the same promo while another
 * candidate is left: the page draws all its slots in one call (`ctx.promos`). With no candidate
 * the block renders nothing, no wrapper and no space.
 *
 * The promo (`PromoView`) takes the width of the content column at the image's own ratio.
 */
import { promoBlock } from "@openodeon/schema";
import { promoBand } from "../promo-view.tsx";
import { defineBlockRenderer } from "./contract.ts";

export default defineBlockRenderer({
  definition: promoBlock,
  promo: ({ props }) => ({
    slot: "block",
    ...(props.promoIds?.length ? { promoIds: props.promoIds } : {}),
  }),
  render: ({ ctx, block }) => promoBand(ctx, block.id, "block"),
});
