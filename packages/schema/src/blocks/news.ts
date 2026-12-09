import { z } from "zod";
import { msg } from "../i18n.ts";
import { defineBlock } from "./define.ts";
import { booleanField, headingField, queryField } from "./shared.ts";

/** Articles, newest first. The default query is the first fixture's. */
export const newsBlock = defineBlock({
  type: "news@1",
  label: msg("block.news.label", "News"),
  surfaces: ["web", "app"],
  variants: ["list", "grid"],
  props: z.object({
    heading: headingField(),
    query: queryField("articles", msg("field.news.query.label", "Articles")),
    paginate: booleanField(
      msg("field.news.paginate.label", "Page by page"),
      msg("field.news.paginate.help", "Shows every article of the query, a page at a time."),
    ),
  }),
  fallback: "hide",
  fixtures: [
    {
      name: "default",
      block: {
        id: "fx-news-default",
        type: "news@1",
        props: { query: { source: "articles", sort: "published", limit: 3 } },
      },
    },
    {
      name: "all-grid",
      block: {
        id: "fx-news-all",
        type: "news@1",
        variant: "grid",
        props: {
          heading: { en: "News", fr: "Actualités" },
          query: { source: "articles", sort: "published" },
          paginate: true,
        },
      },
    },
  ],
});
