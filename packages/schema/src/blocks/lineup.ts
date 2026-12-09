import { z } from "zod";
import { slug } from "../common.ts";
import { field } from "../fields.ts";
import { msg } from "../i18n.ts";
import { defineBlock } from "./define.ts";
import { booleanField, headingField, queryField, textField } from "./shared.ts";

/**
 * Participants of the edition's lineup. A data block whose query resolves to nothing renders
 * nothing, its heading included. The default query is the first fixture's.
 *
 * `filterByTagKind` (named `filterLabel`, else the group's slug read as words), `filterByDay` and
 * `search` give visitors a way through a long lineup: a filter by the tags of a group and one by
 * festival day (by month, past `DAY_CHIPS_MAX` days), drawn as every visitor filter is
 * (`filters.ts`), and a search box.
 */
export const lineupBlock = defineBlock({
  type: "lineup@1",
  label: msg("block.lineup.label", "Lineup"),
  surfaces: ["web", "app"],
  variants: ["grid", "list", "directory"],
  props: z.object({
    heading: headingField(),
    query: queryField("participants", msg("field.lineup.query.label", "Participants")),
    groupByTagKind: field(slug.optional(), {
      kind: "slug",
      label: msg("field.lineup.groupByTagKind.label", "Group by tags of"),
      help: msg("field.lineup.groupByTagKind.help", "A tag group, e.g. genre."),
    }),
    showDays: booleanField(msg("field.lineup.showDays.label", "Show days")),
    filterByTagKind: field(slug.optional(), {
      kind: "slug",
      label: msg("field.lineup.filterByTagKind.label", "Let visitors filter by tags of"),
      help: msg("field.lineup.filterByTagKind.help", "A tag group, e.g. genre."),
    }),
    filterLabel: textField(
      msg("field.lineup.filterLabel.label", "Filter name"),
      msg(
        "field.lineup.filterLabel.help",
        "What visitors see on the filter, e.g. Genre. Empty: the group's name.",
      ),
    ),
    filterByDay: booleanField(
      msg("field.lineup.filterByDay.label", "Let visitors filter by day"),
      msg("field.lineup.filterByDay.help", "The days come from the schedule."),
    ),
    search: booleanField(msg("field.lineup.search.label", "Search box")),
  }),
  fallback: "hide",
  fixtures: [
    {
      name: "default",
      block: {
        id: "fx-lineup-default",
        type: "lineup@1",
        props: { query: { source: "participants", sort: "rank" } },
      },
    },
    {
      name: "headliners-list",
      block: {
        id: "fx-lineup-headliners",
        type: "lineup@1",
        variant: "list",
        props: {
          heading: { en: "Headliners", fr: "Têtes d'affiche" },
          query: { source: "participants", filter: { rank: 1 }, sort: "rank" },
          showDays: true,
        },
      },
    },
    {
      name: "directory-by-genre",
      block: {
        id: "fx-lineup-directory",
        type: "lineup@1",
        variant: "directory",
        props: {
          query: { source: "participants", sort: "title" },
          groupByTagKind: "genre",
        },
      },
    },
    {
      name: "directory-filters",
      block: {
        id: "fx-lineup-filters",
        type: "lineup@1",
        variant: "directory",
        props: {
          heading: { en: "Who plays", fr: "Qui joue" },
          query: { source: "participants", sort: "title" },
          filterByTagKind: "genre",
          filterLabel: { en: "Genre", fr: "Genre" },
          filterByDay: true,
          search: true,
        },
      },
    },
  ],
});
