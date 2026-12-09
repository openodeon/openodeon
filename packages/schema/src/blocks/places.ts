import { z } from "zod";
import { msg } from "../i18n.ts";
import { defineBlock } from "./define.ts";
import { booleanField, headingField, queryField } from "./shared.ts";

/**
 * Places of the edition. The map is a variant: a renderer without one shows the grid. The default
 * query is the first fixture's.
 */
export const placesBlock = defineBlock({
  type: "places@1",
  label: msg("block.places.label", "Places"),
  surfaces: ["web", "app"],
  variants: ["grid", "list", "map"],
  props: z.object({
    heading: headingField(),
    query: queryField("places", msg("field.places.query.label", "Places")),
    groupByKind: booleanField(msg("field.places.groupByKind.label", "Group by kind")),
  }),
  fallback: "hide",
  fixtures: [
    {
      name: "default",
      block: {
        id: "fx-places-default",
        type: "places@1",
        props: { query: { source: "places", sort: "position" } },
      },
    },
    {
      name: "stages-list",
      block: {
        id: "fx-places-stages",
        type: "places@1",
        variant: "list",
        props: {
          heading: { en: "Stages", fr: "Scènes" },
          query: { source: "places", filter: { kind: "stage" }, sort: "position" },
        },
      },
    },
    {
      name: "map",
      block: {
        id: "fx-places-map",
        type: "places@1",
        variant: "map",
        props: {
          heading: { en: "Site map", fr: "Plan du site" },
          query: { source: "places", sort: "title" },
          groupByKind: true,
        },
      },
    },
  ],
});
