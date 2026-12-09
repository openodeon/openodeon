import { z } from "zod";
import { uuid } from "../common.ts";
import { field } from "../fields.ts";
import { msg } from "../i18n.ts";
import { defineBlock } from "./define.ts";
import { headingField, itemsField, textField } from "./shared.ts";

/** One image, a grid or a carousel. Alt text comes from each media item. */
export const imageBlock = defineBlock({
  type: "image@1",
  label: msg("block.image.label", "Images"),
  surfaces: ["web", "app"],
  variants: ["single", "grid", "carousel"],
  props: z.object({
    heading: headingField(),
    items: itemsField("ImageBlockItem", msg("field.image.items.label", "Images"), {
      imageId: field(uuid, {
        kind: "media",
        label: msg("field.imageItem.imageId.label", "Image"),
        image: { width: 1920 },
      }),
      caption: textField(msg("field.imageItem.caption.label", "Caption")),
    }),
  }),
  fallback: "hide",
  fixtures: [
    {
      name: "single",
      block: {
        id: "fx-image-single",
        type: "image@1",
        props: {
          items: [
            {
              id: "a",
              imageId: "3ed1a000-0000-4000-8000-000000000001",
              caption: { en: "The main stage", fr: "La grande scène" },
            },
          ],
        },
      },
    },
    {
      name: "grid",
      block: {
        id: "fx-image-grid",
        type: "image@1",
        variant: "grid",
        props: {
          heading: { en: "Last year", fr: "L'an dernier" },
          items: [
            { id: "a", imageId: "3ed1a000-0000-4000-8000-000000000001" },
            {
              id: "b",
              imageId: "3ed1a000-0000-4000-8000-000000000002",
              caption: { en: "Sunset set" },
            },
          ],
        },
      },
    },
    {
      name: "carousel-empty",
      block: {
        id: "fx-image-carousel",
        type: "image@1",
        variant: "carousel",
        props: { items: [] },
      },
    },
  ],
});
