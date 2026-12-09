import { z } from "zod";
import { slug } from "../common.ts";
import { field } from "../fields.ts";
import { msg } from "../i18n.ts";
import { defineBlock } from "./define.ts";
import { headingField, queryField } from "./shared.ts";

/** Questions and answers. The default query is the first fixture's. */
export const faqBlock = defineBlock({
  type: "faq@1",
  label: msg("block.faq.label", "FAQ"),
  surfaces: ["web", "app"],
  variants: ["accordion", "list"],
  props: z.object({
    heading: headingField(),
    query: queryField("faqs", msg("field.faq.query.label", "Questions")),
    groupByTagKind: field(slug.optional(), {
      kind: "slug",
      label: msg("field.faq.groupByTagKind.label", "Group by tags of"),
      help: msg("field.faq.groupByTagKind.help", "A tag group, e.g. faq-category."),
    }),
  }),
  fallback: "hide",
  fixtures: [
    {
      name: "default",
      block: {
        id: "fx-faq-default",
        type: "faq@1",
        props: { query: { source: "faqs", sort: "position" } },
      },
    },
    {
      name: "grouped-list",
      block: {
        id: "fx-faq-grouped",
        type: "faq@1",
        variant: "list",
        props: {
          heading: { en: "Questions", fr: "Questions fréquentes" },
          query: { source: "faqs", sort: "position" },
          groupByTagKind: "faq-category",
        },
      },
    },
  ],
});
