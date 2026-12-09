import { z } from "zod";
import { uuid } from "../common.ts";
import { field } from "../fields.ts";
import { msg } from "../i18n.ts";
import { defineBlock } from "./define.ts";
import { headingField } from "./shared.ts";

/**
 * A map of the edition: its features, and its places with coordinates. `mapId` names the
 * map; absent, the edition's map (its first public one by `position`). `inline` draws it in the
 * page or screen; `full` fills the screen, and an app screen whose only block is a `full` map is
 * the map screen, with its sheet.
 */
export const mapBlock = defineBlock({
  type: "map@1",
  label: msg("block.map.label", "Map"),
  surfaces: ["web", "app"],
  variants: ["inline", "full"],
  props: z.object({
    heading: headingField(),
    mapId: field(uuid.optional(), {
      kind: "relation",
      ref: "map",
      label: msg("field.map.mapId.label", "Map"),
      help: msg("field.map.mapId.help", "Leave empty for the edition's first published map."),
    }),
  }),
  fallback: "hide",
  fixtures: [
    {
      name: "default",
      block: { id: "fx-map-default", type: "map@1", props: {} },
    },
    {
      name: "full",
      block: {
        id: "fx-map-full",
        type: "map@1",
        variant: "full",
        props: {
          heading: { en: "Site map", fr: "Plan du site" },
          mapId: "3a900000-0000-4000-8000-000000000001",
        },
      },
    },
  ],
});
