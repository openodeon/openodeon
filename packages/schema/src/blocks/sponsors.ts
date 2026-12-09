import { z } from "zod";
import { slug } from "../common.ts";
import { field } from "../fields.ts";
import { msg } from "../i18n.ts";
import { defineBlock } from "./define.ts";
import { headingField, queryField } from "./shared.ts";

/** Partners, by tier or as one strip of logos. The default query is the first fixture's. */
export const sponsorsBlock = defineBlock({
  type: "sponsors@1",
  label: msg("block.sponsors.label", "Sponsors"),
  surfaces: ["web", "app"],
  variants: ["tiers", "strip"],
  props: z.object({
    heading: headingField(),
    query: queryField("partners", msg("field.sponsors.query.label", "Partners")),
    tierKind: field(slug.optional(), {
      kind: "slug",
      label: msg("field.sponsors.tierKind.label", "Tiers"),
      help: msg("field.sponsors.tierKind.help", "The tag group that names the tiers."),
    }),
  }),
  fallback: "hide",
  fixtures: [
    {
      name: "default",
      block: {
        id: "fx-sponsors-default",
        type: "sponsors@1",
        props: { query: { source: "partners", sort: "position" } },
      },
    },
    {
      name: "tiers",
      block: {
        id: "fx-sponsors-tiers",
        type: "sponsors@1",
        props: {
          heading: { en: "Our partners", fr: "Nos partenaires" },
          query: { source: "partners", sort: "position" },
          tierKind: "partner-tier",
        },
      },
    },
    {
      name: "strip",
      block: {
        id: "fx-sponsors-strip",
        type: "sponsors@1",
        variant: "strip",
        props: { query: { source: "partners", sort: "title", limit: 12 } },
      },
    },
  ],
});
