import { z } from "zod";
import { uuid } from "../common.ts";
import { field } from "../fields.ts";
import { msg } from "../i18n.ts";
import { defineBlock } from "./define.ts";
import { LIST_ITEMS_MAX } from "./shared.ts";

/**
 * One promo of the `promos` feed, drawn by weight among the public entries that place a promo in
 * the `block` slot and are inside their dates, and among those of `promoIds` alone when it names
 * some: a promo of `promoIds` that is not placed in `block` is not drawn. Two
 * promo blocks of one page or screen never show the same promo while another candidate is left.
 * With no candidate it renders nothing. The block holds no copy of a promo: a promo changes
 * without publishing the site or the app.
 */
export const promoBlock = defineBlock({
  type: "promo@1",
  label: msg("block.promo.label", "Banner"),
  surfaces: ["web", "app"],
  variants: ["default"],
  props: z.object({
    promoIds: field(
      z
        .array(uuid)
        .min(1)
        .max(LIST_ITEMS_MAX)
        .refine((ids) => new Set(ids).size === ids.length)
        .optional(),
      {
        kind: "relation",
        ref: "promo",
        label: msg("field.promo.promoIds.label", "Banners"),
        help: msg(
          "field.promo.promoIds.help",
          "Leave empty to rotate every banner placed where a block is placed.",
        ),
      },
    ),
  }),
  fallback: "hide",
  fixtures: [
    { name: "default", block: { id: "fx-promo-default", type: "promo@1", props: {} } },
    {
      name: "chosen",
      block: {
        id: "fx-promo-chosen",
        type: "promo@1",
        props: { promoIds: ["9b0a0000-0000-4000-8000-000000000001"] },
      },
    },
  ],
});
