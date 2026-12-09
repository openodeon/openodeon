import { z } from "zod";
import { msg } from "../i18n.ts";
import { defineBlock } from "./define.ts";
import { headingField, queryField } from "./shared.ts";

/**
 * Items of one custom collection, each as a card of what `presentCollectionItem` gives:
 * image, title, subtitle, text and link. `grid` lays the cards out in columns, `list` one under
 * the other. The query names the collection (`source: "custom"`, `collection: <key>`); a renderer
 * reads the `collections` feed for its schema. The default query is the first fixture's.
 */
export const collectionBlock = defineBlock({
  type: "collection@1",
  label: msg("block.collection.label", "Collection"),
  surfaces: ["web", "app"],
  variants: ["grid", "list"],
  props: z.object({
    heading: headingField(),
    query: queryField("custom", msg("field.collectionBlock.query.label", "Items")),
  }),
  fallback: "hide",
  fixtures: [
    {
      name: "default",
      block: {
        id: "fx-collection-default",
        type: "collection@1",
        props: { query: { source: "custom", collection: "food-trucks", sort: "position" } },
      },
    },
    {
      name: "vegetarian-list",
      block: {
        id: "fx-collection-vegetarian",
        type: "collection@1",
        variant: "list",
        props: {
          heading: { en: "Vegetarian food", fr: "Cuisine végétarienne" },
          query: {
            source: "custom",
            collection: "food-trucks",
            filter: { data: { vegetarian: true } },
            sort: "position",
            limit: 12,
          },
        },
      },
    },
  ],
});
