import { z } from "zod";
import { msg } from "../i18n.ts";
import { defineBlock } from "./define.ts";
import {
  headingField,
  itemsField,
  markdownField,
  mediaField,
  optionalLinkField,
  textField,
} from "./shared.ts";

/** Cards with an image, a heading, a text and a link, as a grid or a list. */
export const cardsBlock = defineBlock({
  type: "cards@1",
  label: msg("block.cards.label", "Cards"),
  surfaces: ["web", "app"],
  variants: ["grid", "list"],
  props: z.object({
    heading: headingField(),
    items: itemsField("CardsBlockItem", msg("field.cards.items.label", "Cards"), {
      imageId: mediaField(msg("field.cardsItem.imageId.label", "Image"), {
        width: 1600,
        height: 1200,
      }),
      heading: textField(msg("field.cardsItem.heading.label", "Heading")),
      body: markdownField(msg("field.cardsItem.body.label", "Text")),
      link: optionalLinkField(msg("field.cardsItem.link.label", "Link")),
    }),
  }),
  fallback: "hide",
  fixtures: [
    {
      name: "grid",
      block: {
        id: "fx-cards-grid",
        type: "cards@1",
        props: {
          heading: { en: "On site", fr: "Sur place" },
          items: [
            {
              id: "camping",
              imageId: "3ed1a000-0000-4000-8000-000000000001",
              heading: { en: "Camping", fr: "Camping" },
              body: { en: "Open from *Thursday*.", fr: "Ouvert dès *jeudi*." },
              link: {
                kind: "page",
                pageId: "9a9e0000-0000-4000-8000-000000000001",
                label: { en: "Read more", fr: "En savoir plus" },
              },
            },
            { id: "food", heading: { en: "Food trucks" } },
          ],
        },
      },
    },
    {
      name: "list",
      block: {
        id: "fx-cards-list",
        type: "cards@1",
        variant: "list",
        props: {
          items: [
            {
              id: "volunteer",
              heading: { en: "Volunteer", fr: "Bénévolat" },
              link: { kind: "email", email: "volunteers@festival.example" },
            },
          ],
        },
      },
    },
  ],
});
