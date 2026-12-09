import { z } from "zod";
import { slug } from "../common.ts";
import { field, named } from "../fields.ts";
import { msg } from "../i18n.ts";
import { defineBlock } from "./define.ts";

export const SECTION_BACKGROUNDS = ["none", "surface", "accent"] as const;
export type SectionBackground = (typeof SECTION_BACKGROUNDS)[number];

/**
 * Groups the blocks of a page, stacked or side by side, on an optional background. The only block
 * with children, one level deep, and a block of the website alone: an app screen is a flat list.
 * A renderer that lacks it shows its children in its place.
 */
export const sectionBlock = defineBlock({
  type: "section@1",
  label: msg("block.section.label", "Section"),
  surfaces: ["web"],
  variants: ["stack", "columns"],
  children: true,
  props: z.object({
    background: field(named("SectionBackground", z.enum(SECTION_BACKGROUNDS)).optional(), {
      kind: "enum",
      label: msg("field.section.background.label", "Background"),
      options: [
        { value: "none", label: msg("enum.SectionBackground.none", "None") },
        { value: "surface", label: msg("enum.SectionBackground.surface", "Surface") },
        { value: "accent", label: msg("enum.SectionBackground.accent", "Accent") },
      ],
    }),
    anchor: field(slug.optional(), {
      kind: "slug",
      label: msg("field.section.anchor.label", "Anchor"),
      help: msg("field.section.anchor.help", "A name links can jump to on the page."),
    }),
  }),
  fallback: "unwrap",
  fixtures: [
    {
      name: "stack",
      block: {
        id: "fx-section-stack",
        type: "section@1",
        props: { background: "surface", anchor: "about" },
        children: [
          {
            id: "fx-section-stack-text",
            type: "richText@1",
            props: {
              heading: { en: "About", fr: "À propos" },
              body: { en: "Three days by the lake.", fr: "Trois jours au bord du lac." },
            },
          },
        ],
      },
    },
    {
      name: "columns",
      block: {
        id: "fx-section-columns",
        type: "section@1",
        variant: "columns",
        props: {},
        moments: ["before", "during"],
        children: [
          {
            id: "fx-section-columns-text",
            type: "richText@1",
            props: { body: { en: "Come **early**.", fr: "Venez **tôt**." } },
          },
          {
            id: "fx-section-columns-image",
            type: "image@1",
            props: {
              items: [
                {
                  id: "i1",
                  imageId: "3ed1a000-0000-4000-8000-000000000001",
                  caption: { en: "Last year", fr: "L'an dernier" },
                },
              ],
            },
          },
        ],
      },
    },
    {
      name: "empty",
      block: { id: "fx-section-empty", type: "section@1", props: {} },
    },
  ],
});
