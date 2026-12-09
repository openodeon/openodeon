import { z } from "zod";
import { msg } from "../i18n.ts";
import { defineBlock } from "./define.ts";
import { headingField, markdownField } from "./shared.ts";

/** Markdown text. Long text is markdown everywhere: there is no rich text format. */
export const richTextBlock = defineBlock({
  type: "richText@1",
  label: msg("block.richText.label", "Text"),
  surfaces: ["web", "app"],
  variants: ["prose", "centered"],
  props: z.object({
    heading: headingField(),
    body: markdownField(msg("field.richText.body.label", "Text")),
  }),
  fallback: "hide",
  fixtures: [
    {
      name: "prose",
      block: {
        id: "fx-richtext-prose",
        type: "richText@1",
        props: {
          heading: { en: "Getting there", fr: "Venir" },
          body: {
            en: "Take the **shuttle** from the station. See [the map](page:9a9e0000-0000-4000-8000-000000000001).",
            fr: "Prenez la **navette** depuis la gare. Voir [le plan](page:9a9e0000-0000-4000-8000-000000000001).",
          },
        },
      },
    },
    {
      name: "centered",
      block: {
        id: "fx-richtext-centered",
        type: "richText@1",
        variant: "centered",
        props: { body: { en: "See you in July." } },
      },
    },
  ],
});
