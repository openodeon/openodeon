/**
 * `promo@1` in the app: one promo, drawn when the screen appears among those placed in the
 * `block` slot, or among `promoIds` alone. Two promo blocks of a screen never show the same promo
 * while another candidate is left. With no candidate the block shows nothing.
 */
import { promoBlock } from "@openodeon/schema";
import { defineAppBlock } from "../contract.ts";
import { appPromoOf } from "../promo.tsx";

export default defineAppBlock({
  definition: promoBlock,
  promo: ({ props }) => ({
    slot: "block",
    ...(props.promoIds?.length ? { promoIds: props.promoIds } : {}),
  }),
  render: ({ ctx, block }) => appPromoOf(ctx, block.id, "block"),
});
